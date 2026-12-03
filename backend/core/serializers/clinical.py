import re
from decimal import Decimal, InvalidOperation

from django.utils import timezone
from rest_framework import serializers

from core.models.referrals import Prescription, ReferralVitalSign


VITAL_FIELDS = ("blood_pressure", "temperature", "oxygen_saturation", "cardiac_rate", "respiration_rate", "weight", "height")


def missing_vital_measurements(attrs):
    return [key for key in VITAL_FIELDS if not attrs.get(key, "").strip()]


class ReferralVitalSignSerializer(serializers.ModelSerializer):
    recorded_by_name = serializers.SerializerMethodField()

    class Meta:
        model = ReferralVitalSign
        fields = "__all__"
        read_only_fields = ("referral", "source", "recorded_by", "created_at", "is_legacy")
        extra_kwargs = {"recorded_at": {"default": timezone.now}}

    def get_recorded_by_name(self, obj):
        return obj.recorded_by.get_full_name() or obj.recorded_by.username

    def validate(self, attrs):
        missing = missing_vital_measurements(attrs)
        is_opd = self.context.get("source") == ReferralVitalSign.Source.OPD
        if is_opd:
            errors = {key: "Enter this OPD measurement." for key in missing}
            if "recorded_at" not in self.initial_data:
                errors["recorded_at"] = "Enter the OPD recording date and time."
            if errors:
                raise serializers.ValidationError(errors)
        if len(missing) == len(VITAL_FIELDS):
            raise serializers.ValidationError("Enter at least one vital sign.")
        if attrs.get("recorded_at", timezone.now()) > timezone.now():
            raise serializers.ValidationError({"recorded_at": "Recorded time cannot be in the future."})
        for key in VITAL_FIELDS:
            value = attrs.get(key, "").strip()
            if not value:
                continue
            try:
                if key == "blood_pressure":
                    parts = value.split("/")
                    if len(parts) != 2 or not all(part.isdigit() and 2 <= len(part) <= 3 for part in parts):
                        raise ValueError
                else:
                    if is_opd and not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", value):
                        raise ValueError
                    number = Decimal(value)
                    if not number.is_finite() or number < 0 or (key == "oxygen_saturation" and number > 100):
                        raise ValueError
            except (InvalidOperation, ValueError):
                raise serializers.ValidationError({key: "Enter a valid measurement."})
        return attrs


class PrescriptionSerializer(serializers.ModelSerializer):
    code = serializers.SerializerMethodField()
    patient_name = serializers.SerializerMethodField()
    referral_code = serializers.SerializerMethodField()
    doctor_name = serializers.SerializerMethodField()
    facility_name = serializers.CharField(source="consultation.referral.destination_facility.name", read_only=True)
    philhealth_status = serializers.CharField(source="consultation.referral.patient.philhealth_status", read_only=True)
    philhealth_id = serializers.CharField(source="consultation.referral.patient.philhealth_id", read_only=True)

    class Meta:
        model = Prescription
        fields = "__all__"
        read_only_fields = ("consultation", "dispensed_at", "dispensed_by", "dispensed_medicine", "created_at")
        extra_kwargs = {"quantity": {"min_value": 1, "max_value": 1000}}

    def to_internal_value(self, data):
        dosage = data.get("dosage") if hasattr(data, "get") else None
        if isinstance(dosage, str):
            data = {**data, "dosage": dosage.casefold()}
        return super().to_internal_value(data)

    def get_code(self, obj):
        return f"RX-{obj.pk:06d}"

    def get_patient_name(self, obj):
        user = obj.consultation.referral.patient.user
        return user.get_full_name() or user.username

    def get_referral_code(self, obj):
        return f"REF-{obj.consultation.referral_id:06d}"

    def get_doctor_name(self, obj):
        return obj.consultation.doctor.get_full_name() or obj.consultation.doctor.username
