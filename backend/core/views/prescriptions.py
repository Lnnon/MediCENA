from datetime import date

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from core.models.analytics import MedicineStockMovement
from core.serializers.clinical import PrescriptionSerializer
from core.services.medicine_stock import decrement_stock, lock_matching_pharmacy_lots, pharmacy_facility
from core.models.referrals import Consultation, Prescription
from core.models.medicines import Medicine, PatientMedicineDistribution
from core.models.patients import PatientProfile
from core.models.accounts import StaffProfile, User
from core.permissions import CLINICAL, RoleAccess
from core.services.stock_ledger import record_stock
from core.analytics.surveillance_service import refresh_stock_after_commit
from core.views.mixins import ActivityMixin
from core.views.patients import scope_bhc_patients


class PrescriptionDispenseSerializer(serializers.Serializer):
    medicine = serializers.PrimaryKeyRelatedField(queryset=Medicine.objects.all())


class PrescriptionViewSet(ActivityMixin, viewsets.ReadOnlyModelViewSet):
    permission_classes = [RoleAccess]
    read_roles = CLINICAL | {User.Role.PHARMACIST}
    create_roles = {User.Role.PHARMACIST}
    serializer_class = PrescriptionSerializer
    queryset = Prescription.objects.select_related(
        "consultation__doctor", "consultation__referral__patient__user", "consultation__referral__destination_facility",
    ).order_by("-created_at", "-pk")

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.role == User.Role.DOCTOR:
            return queryset.filter(consultation__doctor=user)
        if user.role == User.Role.PATIENT:
            return queryset.filter(consultation__referral__patient__user=user)
        if user.role == User.Role.BHC:
            return queryset.filter(consultation__referral__patient__in=scope_bhc_patients(PatientProfile.objects.all(), user))
        if user.role == User.Role.PHARMACIST:
            try:
                return queryset.filter(consultation__referral__destination_facility=user.staff_profile.facility)
            except StaffProfile.DoesNotExist:
                return queryset.none()
        return queryset if user.role in {User.Role.CHO, User.Role.OPD} else queryset.none()

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def dispense(self, request, pk=None):
        prescription = self.get_object()
        # Consultation edits and dispensing use the same lock order.
        Consultation.objects.select_for_update().get(pk=prescription.consultation_id)
        prescription = self.get_queryset().select_for_update(of=("self",)).get(pk=prescription.pk)
        if prescription.dispensed_at:
            return Response(self.get_serializer(prescription).data)
        form = PrescriptionDispenseSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        medicine = form.validated_data["medicine"]
        form_name = medicine.medicine_type.strip().casefold()
        dosage_form = "drops" if form_name.endswith(" drops") else form_name
        if medicine.name.strip().casefold() != prescription.medicine_name.strip().casefold() or dosage_form != prescription.dosage:
            raise serializers.ValidationError({"medicine": "Select the prescribed medicine and dosage form."})
        facility = pharmacy_facility(request.user)
        if not facility:
            raise serializers.ValidationError("An assigned CHO pharmacy is required.")
        lots = lock_matching_pharmacy_lots(facility, medicine)
        lots.sort(key=lambda lot: (lot.medicine.expiry_date or date.max, lot.pk))
        if sum(lot.quantity for lot in lots) < prescription.quantity:
            raise serializers.ValidationError({"medicine": "Insufficient unexpired stock for this prescription."})
        remaining = prescription.quantity
        referral = prescription.consultation.referral
        instructions = f"{prescription.dose}; {prescription.frequency}; {prescription.duration} ({prescription.dosage})"
        for lot in lots:
            quantity = min(remaining, lot.quantity)
            if not quantity:
                continue
            if not decrement_stock(lot.pk, quantity):
                raise serializers.ValidationError("Stock changed. Refresh the inventory and try again.")
            distribution = PatientMedicineDistribution.objects.create(
                patient=referral.patient, medicine=lot.medicine, facility=facility, distributed_by=request.user,
                quantity=quantity, instructions=instructions, notes=f"Doctor prescription RX-{prescription.pk:06d}",
            )
            record_stock(lot, -quantity, MedicineStockMovement.Kind.DISPENSE, request.user, distribution.pk)
            self.record_activity("created", distribution)
            remaining -= quantity
        prescription.dispensed_at = timezone.now()
        prescription.dispensed_by = request.user
        prescription.dispensed_medicine = medicine
        prescription.save(update_fields=["dispensed_at", "dispensed_by", "dispensed_medicine"])
        self.record_activity("updated", prescription)
        refresh_stock_after_commit(facility.pk)
        return Response(self.get_serializer(prescription).data)
