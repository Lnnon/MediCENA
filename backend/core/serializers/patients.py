"""Patients serializers for the core app."""

from django.utils import timezone
from django.utils.crypto import get_random_string
from django.utils.text import slugify
from rest_framework import serializers
from core.services.notifications import get_facility_barangay, notify_patient_saved
from core.queries.clinical import RECENT_DISTRIBUTIONS_ATTR, ordered_distributions
from core.queries.gis import list_puroks_for_barangay
from core.models.facilities import Facility
from core.models.patients import PatientProfile
from core.models.accounts import StaffProfile, User
from core.serializers.accounts import UserSerializer


class DependentInformationSerializer(serializers.Serializer):
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    suffix = serializers.CharField(max_length=150, required=False, allow_blank=True)
    middle_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    phic_id = serializers.CharField(max_length=60, required=False, allow_blank=True)
    member_type = serializers.ChoiceField(choices=["None", "Member", "Dependent"], required=False)
    date_of_birth = serializers.DateField(required=False, allow_null=True)
    sex = serializers.ChoiceField(choices=["", "Male", "Female"], required=False)

    def validate_phic_id(self, value):
        if value and (len(value) > 12 or not value.isascii() or not value.isdigit()):
            raise serializers.ValidationError("PHIC ID must contain up to 12 digits only.")
        return value

    def validate_date_of_birth(self, value):
        if value and value > timezone.localdate():
            raise serializers.ValidationError("Birth date cannot be in the future.")
        return value.isoformat() if value else None


class PatientProfileSerializer(serializers.ModelSerializer):
    def validate_date_of_birth(self, value):
        if value and value > timezone.localdate():
            raise serializers.ValidationError("Birth date cannot be in the future.")
        return value

    def validate_philhealth_id(self, value):
        if value and (len(value) > 12 or not value.isascii() or not value.isdigit()):
            raise serializers.ValidationError("PhilHealth ID must contain up to 12 digits only.")
        return value

    def validate_contact_number(self, value):
        if value and (len(value) > 11 or not value.isascii() or not value.isdigit()):
            raise serializers.ValidationError("Contact number must contain up to 11 digits only.")
        return value

    dependent_information = serializers.JSONField(required=False)

    def validate_dependent_information(self, value):
        validator = DependentInformationSerializer(data=value)
        validator.is_valid(raise_exception=True)
        return dict(validator.validated_data)

    user = UserSerializer(read_only=True)
    first_name = serializers.CharField(write_only=True, required=False, allow_blank=True)
    middle_name = serializers.CharField(write_only=True, required=False, allow_blank=True)
    last_name = serializers.CharField(write_only=True, required=False, allow_blank=True)
    generated_password = serializers.SerializerMethodField()
    was_existing_record = serializers.SerializerMethodField()
    medicine_distributions = serializers.SerializerMethodField()

    class Meta:
        model = PatientProfile
        fields = "__all__"
        read_only_fields = ("user", "created_by", "purok_name")
        extra_kwargs = {
            "address": {"required": False, "allow_blank": True},
            "primary_facility": {"required": False},
        }

    def get_generated_password(self, obj):
        return getattr(obj, "_generated_password", None)

    def get_was_existing_record(self, obj):
        return getattr(obj, "_was_existing_record", False)

    def get_medicine_distributions(self, obj):
        from core.serializers.medicines import PatientMedicineDistributionSerializer

        distributions = getattr(obj, RECENT_DISTRIBUTIONS_ATTR, None)
        if distributions is None:
            distributions = ordered_distributions(obj.medicine_distributions.all())[:10]
        return PatientMedicineDistributionSerializer(distributions, many=True).data

    def _get_bhc_barangay(self):
        request = self.context.get("request")

        if not request or not request.user.is_authenticated or request.user.role != User.Role.BHC:
            return ""

        try:
            staff_profile = request.user.staff_profile
        except StaffProfile.DoesNotExist:
            return ""

        if staff_profile.barangay_designation:
            return staff_profile.barangay_designation

        return get_facility_barangay(staff_profile.facility)

    def validate(self, attrs):
        if "purok_fid" not in attrs:
            return attrs
        if self.instance:
            if attrs["purok_fid"] == self.instance.purok_fid:
                return attrs
            raise serializers.ValidationError({"purok_fid": "Purok can be selected during registration."})

        purok_fid = attrs["purok_fid"]
        if purok_fid is None:
            return attrs

        barangay = self._get_bhc_barangay()
        if not barangay:
            raise serializers.ValidationError({"purok_fid": "Sign in with a BHC account with an assigned barangay to select a purok."})

        purok = next((item for item in list_puroks_for_barangay(barangay) if item["fid"] == purok_fid), None)
        if not purok:
            raise serializers.ValidationError({"purok_fid": "Choose a purok in your assigned barangay."})
        attrs["purok_name"] = purok["purok_name"]
        return attrs

    def create(self, validated_data):
        first_name = validated_data.pop("first_name", "").strip()
        middle_name = validated_data.pop("middle_name", "").strip()
        last_name = validated_data.pop("last_name", "").strip()
        display_name = " ".join(part for part in [first_name, middle_name, last_name] if part)
        bhc_barangay = self._get_bhc_barangay()

        if bhc_barangay:
            validated_data["barangay"] = bhc_barangay
            validated_data["municipality"] = "Lucena City"
            validated_data["province"] = "Quezon"
            validated_data["region"] = "Region IV-A"

        duplicate_query = PatientProfile.objects.select_related("user")
        barangay = validated_data.get("barangay", "")
        philhealth_id = validated_data.get("philhealth_id", "").strip()
        date_of_birth = validated_data.get("date_of_birth")

        if barangay:
            duplicate_query = duplicate_query.filter(barangay=barangay)

        existing_profile = None
        if philhealth_id:
            existing_profile = duplicate_query.filter(philhealth_id=philhealth_id).first()
        elif first_name and last_name and date_of_birth:
            existing_profile = duplicate_query.filter(
                user__first_name=first_name,
                user__last_name=last_name,
                date_of_birth=date_of_birth,
            ).first()

        if existing_profile:
            request = self.context.get("request")
            if (
                request
                and request.user.is_authenticated
                and request.user.role == User.Role.BHC
                and not existing_profile.created_by_id
            ):
                existing_profile.created_by = request.user
                existing_profile.save(update_fields=["created_by"])
            existing_profile._generated_password = None
            existing_profile._was_existing_record = True
            notify_patient_saved(existing_profile, actor=request.user if request else None, created=False)
            return existing_profile

        username_base = slugify(display_name).lower() or "patient"
        username = username_base
        suffix = 1

        while User.objects.filter(username=username).exists():
            suffix += 1
            username = f"{username_base}-{suffix}"

        generated_password = get_random_string(10)

        user = User.objects.create_user(
            username=username,
            password=generated_password,
            first_name=first_name or display_name or "Patient",
            last_name=last_name,
            role=User.Role.PATIENT,
            must_change_password=True,
        )

        if "primary_facility" not in validated_data:
            barangay = validated_data.get("barangay", "")
            if barangay:
                facility, _ = Facility.objects.get_or_create(
                    name=f"{barangay} Barangay Health Center",
                    defaults={
                        "facility_type": Facility.FacilityType.BHC,
                        "address": f"{barangay}, Lucena City, Quezon",
                        "contact_number": "",
                    },
                )
            else:
                facility, _ = Facility.objects.get_or_create(
                    name="Lucena City Health Office",
                    defaults={
                        "facility_type": Facility.FacilityType.CHO,
                        "address": "Lucena City, Quezon",
                        "contact_number": "",
                    },
                )
            validated_data["primary_facility"] = facility

        if validated_data.get("purok_name") or not validated_data.get("address"):
            parts = [
                validated_data.get("purok_name"),
                validated_data.get("barangay"),
                validated_data.get("municipality"),
                validated_data.get("province"),
            ]
            address = ", ".join(part for part in parts if part) or "Lucena City, Quezon"
            validated_data["address"] = address[:255]

        patient_profile = PatientProfile.objects.create(user=user, **validated_data)
        request = self.context.get("request")
        if request and request.user.is_authenticated:
            patient_profile.created_by = request.user
            patient_profile.save(update_fields=["created_by"])
        patient_profile._generated_password = generated_password
        patient_profile._was_existing_record = False
        notify_patient_saved(patient_profile, actor=request.user if request else None, created=True)
        return patient_profile
