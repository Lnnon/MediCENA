"""Referrals serializers for the core app."""

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from core.services.notifications import notify_certificate_prepared, notify_referral_created, notify_referral_updated
from core.serializers.clinical import PrescriptionSerializer, ReferralVitalSignSerializer, VITAL_FIELDS, missing_vital_measurements
from core.services.referral_gis import sync_referral_to_gis_disease_case
from core.models.patients import PatientProfile
from core.models.referrals import ACTIVE_REFERRAL_STATUSES, Consultation, Referral, Prescription, ReferralVitalSign
from core.models.facilities import Facility
from core.models.accounts import StaffProfile, User
from core.serializers.facilities import FacilitySerializer
from core.serializers.patients import PatientProfileSerializer
from core.serializers.accounts import UserSerializer, staff_facility


class WalkInIntakeSerializer(serializers.Serializer):
    patient = serializers.PrimaryKeyRelatedField(queryset=PatientProfile.objects.all())
    reason = serializers.CharField(max_length=1000)
    specialty = serializers.CharField(max_length=100)
    vital_signs = serializers.DictField()

    def validate_vital_signs(self, data):
        readings = ReferralVitalSignSerializer(data=data, context={"source": ReferralVitalSign.Source.OPD})
        readings.is_valid(raise_exception=True)
        return readings.validated_data

    def create(self, validated_data):
        readings = validated_data.pop("vital_signs")
        patient = PatientProfile.objects.select_for_update().get(pk=validated_data.pop("patient").pk)
        actor = self.context["request"].user
        facility = staff_facility(User.Role.OPD, "")
        visit, self.created = Referral.objects.filter(status__in=ACTIVE_REFERRAL_STATUSES).get_or_create(
            patient=patient,
            is_walk_in=True,
            defaults={
                **validated_data,
                "source_facility": facility,
                "destination_facility": facility,
                "referred_by": actor,
            },
        )
        if self.created:
            ReferralVitalSign.objects.create(referral=visit, source=ReferralVitalSign.Source.OPD, recorded_by=actor, **readings)
            notify_referral_created(visit, actor=actor)
        return visit


class ReferralSerializer(serializers.ModelSerializer):
    vital_signs = ReferralVitalSignSerializer(many=True, read_only=True)
    bhc_recorded_at = serializers.DateTimeField(write_only=True, required=False)
    chief_complaints = serializers.ListField(child=serializers.CharField(max_length=150), max_length=100, required=False)
    consultation_details = serializers.SerializerMethodField()
    patient_detail = PatientProfileSerializer(source="patient", read_only=True)
    referred_by_detail = UserSerializer(source="referred_by", read_only=True)
    source_facility_detail = FacilitySerializer(source="source_facility", read_only=True)
    destination_facility_detail = FacilitySerializer(source="destination_facility", read_only=True)
    assigned_doctor_detail = UserSerializer(source="assigned_doctor", read_only=True)

    def get_consultation_details(self, obj):
        consultations = getattr(obj, "ordered_consultations", None)
        if consultations is None:
            consultations = obj.consultations.select_related("doctor").order_by("-consulted_at", "-pk")
        return [
            {
                "id": item.pk,
                "diagnosis": item.diagnosis,
                "subjective": item.subjective,
                "objective": item.objective,
                "assessment": item.assessment,
                "treatment_plan": item.treatment_plan,
                "consulted_at": item.consulted_at,
                "doctor": item.doctor.get_full_name() or item.doctor.username,
            }
            for item in consultations
        ]

    class Meta:
        model = Referral
        fields = "__all__"
        read_only_fields = ("created_at", "updated_at", "is_walk_in")
        extra_kwargs = {
            "referred_by": {"required": False},
            "source_facility": {"required": False},
            "destination_facility": {"required": False},
            "reason": {"required": False, "allow_blank": True},
        }

    def validate(self, attrs):
        user = self.context["request"].user
        if self.instance and self.instance.is_walk_in:
            if attrs.get("patient", self.instance.patient) != self.instance.patient:
                raise serializers.ValidationError({"patient": "The patient on a walk-in visit cannot be changed."})
            if self.instance.status not in ACTIVE_REFERRAL_STATUSES:
                if attrs.get("status") in ACTIVE_REFERRAL_STATUSES:
                    raise serializers.ValidationError({"status": "Start a new walk-in for a new visit."})
                if attrs.get("assigned_doctor", self.instance.assigned_doctor) != self.instance.assigned_doctor:
                    raise serializers.ValidationError({"assigned_doctor": "Only active walk-in visits can be assigned."})
        if self.instance and any(field in attrs for field in (*VITAL_FIELDS, "bhc_recorded_at")):
            raise serializers.ValidationError("Original referral vitals are preserved. Record a new set of vital signs instead.")
        if attrs.get("bhc_recorded_at", timezone.now()) > timezone.now():
            raise serializers.ValidationError({"bhc_recorded_at": "Recorded time cannot be in the future."})
        if "chief_complaints" in attrs:
            attrs["chief_complaints"] = list(dict.fromkeys(value.strip() for value in attrs["chief_complaints"] if value.strip()))
        if user.role == User.Role.DOCTOR:
            if set(attrs) - {"status"}:
                raise serializers.ValidationError("Doctors can update consultation progress only.")
            if attrs.get("status") not in {Referral.Status.ACCEPTED, Referral.Status.COMPLETED}:
                raise serializers.ValidationError({"status": "Choose accepted or completed."})
            if self.instance and (self.instance.status in {Referral.Status.CANCELLED, Referral.Status.REJECTED} or (attrs.get("status") == Referral.Status.COMPLETED and self.instance.status not in {Referral.Status.ACCEPTED, Referral.Status.COMPLETED})):
                raise serializers.ValidationError({"status": "This referral cannot move to the selected clinical status."})
        if user.role == User.Role.BHC:
            if self.instance and self.instance.is_walk_in:
                raise serializers.ValidationError("OPD staff manage walk-in visits.")
            if "assigned_doctor" in attrs:
                raise serializers.ValidationError({"assigned_doctor": "Doctor assignment is managed by OPD."})
            patient = attrs.get("patient", self.instance.patient if self.instance else None)
            try:
                profile = user.staff_profile
            except StaffProfile.DoesNotExist as exc:
                raise serializers.ValidationError("Your account needs a BHC facility.") from exc
            if patient and patient.primary_facility_id != profile.facility_id and (not profile.barangay_designation or patient.barangay != profile.barangay_designation):
                raise serializers.ValidationError({"patient": "This patient belongs to another BHC."})
            if patient and patient.date_of_birth and attrs.get("specialty", "").strip().casefold() == "pedia":
                today = timezone.localdate()
                birth_date = patient.date_of_birth
                age = today.year - birth_date.year - ((today.month, today.day) < (birth_date.month, birth_date.day))
                if age > 18:
                    raise serializers.ValidationError({"specialty": "Pedia is unavailable for patients older than 18."})
            if self.instance and self.instance.status not in {Referral.Status.PENDING, Referral.Status.SEEN}:
                raise serializers.ValidationError("This referral is already being processed by OPD or a doctor.")
            if attrs.get("status", Referral.Status.PENDING) not in {Referral.Status.PENDING, Referral.Status.CANCELLED}:
                raise serializers.ValidationError({"status": "BHC can submit or cancel referrals."})
            if "referred_by" in attrs and attrs["referred_by"] != user:
                raise serializers.ValidationError({"referred_by": "You cannot submit as another user."})
            if "source_facility" in attrs and attrs["source_facility"] != profile.facility:
                raise serializers.ValidationError({"source_facility": "Use your assigned BHC facility."})
            if self.instance is None:
                errors = {field: "Enter this BHC measurement." for field in missing_vital_measurements(attrs)}
                if "bhc_recorded_at" not in attrs:
                    errors["bhc_recorded_at"] = "Enter the BHC recording date and time."
                if errors:
                    raise serializers.ValidationError(errors)
                if patient:
                    attrs.update(purok_fid=patient.purok_fid, purok_name=patient.purok_name)
        doctor = attrs.get("assigned_doctor")
        if doctor and (doctor.role != User.Role.DOCTOR or not doctor.is_active):
            raise serializers.ValidationError({"assigned_doctor": "Choose an active doctor."})
        next_status = attrs.get("status")
        advancing = next_status in {Referral.Status.ACCEPTED, Referral.Status.COMPLETED} and next_status != getattr(self.instance, "status", None)
        if user.role == User.Role.OPD and not getattr(self.instance, "assigned_doctor_id", None) and (doctor or advancing):
            opd_readings = () if self.instance is None else self.instance.vital_signs.filter(
                source=ReferralVitalSign.Source.OPD,
            ).values_list(*VITAL_FIELDS)
            if not any(all(value.strip() for value in reading) for reading in opd_readings):
                field = "assigned_doctor" if doctor else "status"
                raise serializers.ValidationError({field: "Record all OPD vital signs before continuing."})
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        request = self.context.get("request")
        recorded_at = validated_data.pop("bhc_recorded_at", timezone.now())

        if "referred_by" not in validated_data and request and request.user.is_authenticated:
            validated_data["referred_by"] = request.user

        if "source_facility" not in validated_data:
            patient = validated_data.get("patient")
            if patient and patient.barangay:
                facility, _ = Facility.objects.get_or_create(
                    name=f"{patient.barangay} Barangay Health Center",
                    defaults={
                        "facility_type": Facility.FacilityType.BHC,
                        "address": f"{patient.barangay}, Lucena City, Quezon",
                        "contact_number": "",
                    },
                )
                validated_data["source_facility"] = facility
            elif patient:
                validated_data["source_facility"] = patient.primary_facility
            else:
                facility, _ = Facility.objects.get_or_create(
                    name="Lucena City Health Office",
                    defaults={
                        "facility_type": Facility.FacilityType.CHO,
                        "address": "Lucena City, Quezon",
                        "contact_number": "",
                    },
                )
                validated_data["source_facility"] = facility

        if "destination_facility" not in validated_data:
            facility, _ = Facility.objects.get_or_create(
                name="Lucena City Health Office",
                defaults={
                    "facility_type": Facility.FacilityType.CHO,
                    "address": "Lucena City, Quezon",
                    "contact_number": "",
                },
            )
            validated_data["destination_facility"] = facility

        if not validated_data.get("reason"):
            validated_data["reason"] = validated_data.get("specialty") or "For assessment"

        referral = Referral.objects.create(**validated_data)
        if any(getattr(referral, key) for key in VITAL_FIELDS):
            vital_data = {key: getattr(referral, key) for key in VITAL_FIELDS}
            vital = ReferralVitalSignSerializer(data={**vital_data, "recorded_at": recorded_at})
            vital.is_valid(raise_exception=True)
            vital.save(referral=referral, source=request.user.role, recorded_by=request.user)
        sync_referral_to_gis_disease_case(referral)
        notify_referral_created(referral, actor=request.user if request else None)
        return referral

    def update(self, instance, validated_data):
        request = self.context.get("request")
        previous_status = instance.status
        previous_doctor_id = instance.assigned_doctor_id
        referral = super().update(instance, validated_data)
        notify_referral_updated(
            referral,
            actor=request.user if request else None,
            previous_status=previous_status,
            previous_doctor_id=previous_doctor_id,
        )
        return referral


class CertificateRequestSerializer(serializers.Serializer):
    purpose = serializers.CharField(max_length=255)


class CertificatePreparationSerializer(serializers.Serializer):
    recommendations = serializers.CharField(allow_blank=True, default="")


class ConsultationSerializer(serializers.ModelSerializer):
    prescriptions = PrescriptionSerializer(many=True, required=False, max_length=30)
    doctor_name = serializers.SerializerMethodField()
    doctor_license = serializers.SerializerMethodField()

    def get_doctor_name(self, obj):
        return obj.doctor.get_full_name() or obj.doctor.username

    def get_doctor_license(self, obj):
        try:
            return obj.doctor.staff_profile.license_number
        except StaffProfile.DoesNotExist:
            return ""

    class Meta:
        model = Consultation
        fields = "__all__"
        read_only_fields = ("doctor", "consulted_at", "certificate_issued_at", "certificate_request_purpose")

    def validate(self, attrs):
        referral = attrs.get("referral", self.instance.referral if self.instance else None)
        user = self.context["request"].user
        if not referral or referral.assigned_doctor_id != user.id:
            raise serializers.ValidationError({"referral": "You can consult only your assigned patients."})
        if referral.status not in {Referral.Status.ACCEPTED, Referral.Status.COMPLETED}:
            raise serializers.ValidationError({"referral": "Accept the referral before recording a consultation."})
        if self.instance and referral.pk != self.instance.referral_id:
            raise serializers.ValidationError({"referral": "A consultation cannot be moved to another referral."})
        if self.instance and "prescriptions" in attrs and self.instance.prescriptions.filter(dispensed_at__isnull=False).exists():
            existing = list(self.instance.prescriptions.order_by("pk").values("medicine_name", "dosage", "dose", "frequency", "duration", "quantity"))
            if [dict(item) for item in attrs["prescriptions"]] != existing:
                raise serializers.ValidationError({"prescriptions": "Dispensed prescriptions cannot be changed. Record a new consultation for new medication."})
        required_fields = {
            "subjective": "Subjective",
            "objective": "Objective",
            "assessment": "Assessment",
            "diagnosis": "Doctor's diagnosis",
            "treatment_plan": "Plan / Orders",
            "disposition": "Outcome",
        }
        missing_fields = {
            field: f"{label} is required before completing the consultation."
            for field, label in required_fields.items()
            if not str(attrs.get(field, getattr(self.instance, field, "") if self.instance else "") or "").strip()
        }
        if missing_fields:
            raise serializers.ValidationError(missing_fields)
        if attrs.get("certificate_purpose") and not (attrs.get("diagnosis") or (self.instance and self.instance.diagnosis)):
            raise serializers.ValidationError({"diagnosis": "Enter the doctor's diagnosis for the medical certificate."})
        return attrs

    def _save_prescriptions(self, instance, items):
        from core.services.notifications import notify_users
        instance.prescriptions.all().delete()
        for values in items:
            prescription = Prescription.objects.create(consultation=instance, **values)
            notify_users(
                User.objects.filter(role=User.Role.PHARMACIST, is_active=True, staff_profile__facility_id=instance.referral.destination_facility_id),
                actor=instance.doctor, notification_type="medicine", title="New doctor prescription",
                message=f"Prescription RX-{prescription.pk:06d} is ready for pharmacy review.",
                target_page="prescriptions", object_type="prescription", object_id=prescription.pk,
            )

    @transaction.atomic
    def create(self, validated_data):
        items = validated_data.pop("prescriptions", [])
        if validated_data.get("certificate_purpose"):
            validated_data["certificate_issued_at"] = timezone.now()
        instance = super().create(validated_data)
        self._save_prescriptions(instance, items)
        referral = instance.referral
        previous_status = referral.status
        referral.status = Referral.Status.COMPLETED
        referral.save(update_fields=["status", "updated_at"])
        notify_referral_updated(referral, actor=instance.doctor, previous_status=previous_status, previous_doctor_id=referral.assigned_doctor_id)
        return instance

    @transaction.atomic
    def update(self, instance, validated_data):
        instance = Consultation.objects.select_for_update().get(pk=instance.pk)
        items = validated_data.pop("prescriptions", None)
        fulfills_request = bool(validated_data.get("certificate_purpose") and instance.certificate_request_purpose)
        if validated_data.get("certificate_purpose") and not instance.certificate_issued_at:
            validated_data["certificate_issued_at"] = timezone.now()
        if fulfills_request:
            validated_data["certificate_request_purpose"] = ""
        if "certificate_purpose" in validated_data and not validated_data["certificate_purpose"]:
            validated_data["certificate_issued_at"] = None
        instance = super().update(instance, validated_data)
        if items is not None:
            existing = list(instance.prescriptions.order_by("pk").values("medicine_name", "dosage", "dose", "frequency", "duration", "quantity"))
            if [dict(item) for item in items] != existing:
                if instance.prescriptions.filter(dispensed_at__isnull=False).exists():
                    raise serializers.ValidationError({"prescriptions": "Dispensed prescriptions cannot be changed."})
                self._save_prescriptions(instance, items)
        if fulfills_request:
            notify_certificate_prepared(instance)
        return instance
