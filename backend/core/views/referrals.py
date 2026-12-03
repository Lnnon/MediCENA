"""Referrals views for the core app."""

from django.db import transaction
from django.db.models import Prefetch
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from core.queries.clinical import prefetch_recent_distributions
from core.serializers.clinical import ReferralVitalSignSerializer
from core.permissions import RoleAccess, CLINICAL
from core.models.referrals import Consultation, Referral, ReferralVitalSign
from core.models.patients import PatientProfile
from core.models.accounts import User
from core.serializers.referrals import CertificatePreparationSerializer, CertificateRequestSerializer, ConsultationSerializer, ReferralSerializer, WalkInIntakeSerializer
from core.services.notifications import create_notification, notify_certificate_prepared
from core.views.mixins import ActivityMixin
from core.views.patients import scope_bhc_patients


class ReferralViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    read_roles = CLINICAL
    create_roles = {User.Role.OPD, User.Role.BHC}
    update_roles = {User.Role.OPD, User.Role.BHC, User.Role.DOCTOR}
    delete_roles = set()
    queryset = Referral.objects.select_related(
        "patient",
        "patient__user",
        "referred_by",
        "source_facility",
        "destination_facility",
        "assigned_doctor",
    ).prefetch_related(
        Prefetch("vital_signs", queryset=ReferralVitalSign.objects.select_related("recorded_by")),
        prefetch_recent_distributions("patient__medicine_distributions"),
        Prefetch("consultations", queryset=Consultation.objects.select_related("doctor").order_by("-consulted_at", "-pk"), to_attr="ordered_consultations"),
    ).order_by("-created_at")
    serializer_class = ReferralSerializer

    @action(detail=False, methods=["post"], url_path="walk-in", create_roles={User.Role.OPD})
    @transaction.atomic
    def walk_in(self, request):
        serializer = WalkInIntakeSerializer(data=request.data, context=self.get_serializer_context())
        serializer.is_valid(raise_exception=True)
        visit = serializer.save()
        if serializer.created:
            self.record_activity("created", visit)
        return Response(
            self.get_serializer(visit).data,
            status=status.HTTP_201_CREATED if serializer.created else status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="vital-signs")
    @transaction.atomic
    def record_vital_signs(self, request, pk=None):
        referral = self.get_object()
        referral = Referral.objects.select_for_update().get(pk=referral.pk)
        if referral.is_walk_in and request.user.role == User.Role.BHC:
            raise PermissionDenied("OPD staff manage walk-in visits.")
        if request.user.role == User.Role.BHC and referral.status not in {Referral.Status.PENDING, Referral.Status.SEEN}:
            raise serializers.ValidationError("This referral has already been handed over to OPD.")
        if referral.status in {Referral.Status.CANCELLED, Referral.Status.REJECTED, Referral.Status.COMPLETED}:
            raise serializers.ValidationError("New vital signs require an active referral.")
        serializer = ReferralVitalSignSerializer(data=request.data, context={"source": request.user.role})
        serializer.is_valid(raise_exception=True)
        instance = serializer.save(referral=referral, source=request.user.role, recorded_by=request.user)
        self.record_activity("created", instance)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user

        if not user.is_authenticated:
            return queryset.none()

        if user.role == User.Role.PATIENT:
            try:
                return queryset.filter(patient=user.patient_profile)
            except PatientProfile.DoesNotExist:
                return queryset.none()

        if user.role == User.Role.DOCTOR:
            return queryset.filter(assigned_doctor=user)

        if user.role != User.Role.BHC:
            return queryset

        return queryset.filter(patient__in=scope_bhc_patients(PatientProfile.objects.all(), user))


class ConsultationViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    read_roles = CLINICAL
    create_roles = update_roles = {User.Role.DOCTOR}
    queryset = Consultation.objects.select_related("referral", "referral__patient__user", "referral__destination_facility", "doctor__staff_profile").prefetch_related("prescriptions").order_by("-consulted_at")
    serializer_class = ConsultationSerializer

    def get_latest_completed_consultation_for_certificate(self):
        consultation = Consultation.objects.select_for_update().get(pk=self.get_object().pk)
        referral = consultation.referral
        latest_id = referral.consultations.order_by("-consulted_at", "-pk").values_list("pk", flat=True).first()
        if referral.status != Referral.Status.COMPLETED or consultation.pk != latest_id or not consultation.diagnosis.strip():
            raise serializers.ValidationError("A medical certificate requires the latest completed consultation.")
        return consultation

    @action(detail=True, methods=["post"], url_path="request-certificate", permission_classes=[IsAuthenticated])
    @transaction.atomic
    def request_certificate(self, request, pk=None):
        if request.user.role != User.Role.PATIENT:
            raise PermissionDenied("Only patients can request a certificate for their own consultation.")

        consultation = self.get_latest_completed_consultation_for_certificate()
        referral = consultation.referral

        serializer = CertificateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if consultation.certificate_issued_at or consultation.certificate_request_purpose:
            return Response(self.get_serializer(consultation).data)
        if not consultation.doctor.is_active or referral.assigned_doctor_id != consultation.doctor_id:
            raise serializers.ValidationError("Your consulting doctor is unavailable. Contact the facility for your certificate.")

        consultation.certificate_request_purpose = serializer.validated_data["purpose"]
        consultation.save(update_fields=["certificate_request_purpose"])
        create_notification(
            consultation.doctor, actor=request.user, notification_type="referral",
            title="Medical certificate requested",
            message=f"Review the certificate request for REF-{referral.pk:06d} under Completed consultations.",
            target_page="consultation", object_type="certificate_request", object_id=referral.pk,
            deduplication_key=f"certificate-requested:{consultation.pk}:{timezone.now().isoformat()}",
            send_sms=False,
        )
        return Response(self.get_serializer(consultation).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="prepare-certificate")
    @transaction.atomic
    def prepare_certificate(self, request, pk=None):
        consultation = self.get_latest_completed_consultation_for_certificate()
        if consultation.referral.assigned_doctor_id != request.user.id:
            raise PermissionDenied("Only the assigned consulting doctor can prepare this certificate.")
        if consultation.certificate_issued_at and consultation.certificate_purpose:
            return Response(self.get_serializer(consultation).data)
        if not consultation.certificate_request_purpose:
            raise serializers.ValidationError("There is no pending medical certificate request for this consultation.")

        serializer = CertificatePreparationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        consultation.certificate_purpose = consultation.certificate_request_purpose
        consultation.certificate_request_purpose = ""
        consultation.certificate_recommendations = serializer.validated_data["recommendations"]
        consultation.certificate_issued_at = timezone.now()
        consultation.save(update_fields=[
            "certificate_purpose", "certificate_request_purpose", "certificate_recommendations", "certificate_issued_at",
        ])
        self.record_activity("updated", consultation)
        notify_certificate_prepared(consultation)
        return Response(self.get_serializer(consultation).data)

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user

        if not user.is_authenticated:
            return queryset.none()

        if user.role == User.Role.DOCTOR:
            return queryset.filter(doctor=user)
        if user.role == User.Role.PATIENT:
            return queryset.filter(referral__patient__user=user)
        if user.role == User.Role.BHC:
            return queryset.filter(referral__patient__in=scope_bhc_patients(PatientProfile.objects.all(), user))
        return queryset if user.role in {User.Role.CHO, User.Role.OPD} else queryset.none()

    @transaction.atomic
    def perform_create(self, serializer):
        instance = serializer.save(doctor=self.request.user)
        self.record_activity("created", instance)
