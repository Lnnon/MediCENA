"""Accounts serializers for the core app."""

from django.contrib.auth import authenticate
from django.db import transaction
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from core.models.facilities import Facility
from core.models.accounts import StaffProfile, StaffActivity, StaffRegistration, User
from core.serializers.facilities import FacilitySerializer
from core.services.email_setup import email_setup_pending


class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = (
            "id",
            "username",
            "first_name",
            "last_name",
            "email",
            "role",
            "is_active",
            "last_login",
            "date_joined",
            "must_change_password",
            "email_verification_deferred",
        )
        read_only_fields = fields


class StaffActivitySerializer(serializers.ModelSerializer):
    actor_detail = UserSerializer(source="actor", read_only=True)

    class Meta:
        model = StaffActivity
        fields = "__all__"


class LoginSerializer(serializers.Serializer):
    username = serializers.CharField()
    password = serializers.CharField(write_only=True, trim_whitespace=False)

    def validate(self, attrs):
        user = authenticate(
            request=self.context.get("request"),
            username=attrs["username"],
            password=attrs["password"],
        )
        if user is None:
            raise serializers.ValidationError("Invalid username or password.")
        if not user.is_active:
            raise serializers.ValidationError("This account is inactive.")

        attrs["user"] = user
        return attrs


def staff_facility(role, barangay, contact_number=""):
    is_bhc = role == User.Role.BHC and barangay
    name = f"{barangay} Barangay Health Center" if is_bhc else "Lucena City Health Office"
    facility_type = Facility.FacilityType.BHC if is_bhc else Facility.FacilityType.CHO
    facility, _ = Facility.objects.get_or_create(
        name=name,
        facility_type=facility_type,
        defaults={
            "address": f"{barangay}, Lucena City, Quezon" if is_bhc else "Lucena City, Quezon",
            "contact_number": contact_number,
        },
    )
    return facility


class StaffProfileSerializer(serializers.ModelSerializer):
    user = UserSerializer(read_only=True)
    facility_detail = FacilitySerializer(source="facility", read_only=True)
    given_name = serializers.SerializerMethodField()
    staff_id_number = serializers.SerializerMethodField()
    office = serializers.SerializerMethodField()
    first_name = serializers.CharField(write_only=True, required=False, max_length=150)
    middle_initial = serializers.CharField(required=False, allow_blank=True, max_length=1)
    middle_name = serializers.CharField(write_only=True, required=False, allow_blank=True)
    last_name = serializers.CharField(write_only=True, required=False, max_length=150)
    email = serializers.EmailField(write_only=True, required=False, allow_blank=True)
    username = serializers.CharField(write_only=True, required=False)
    password = serializers.CharField(write_only=True, required=False, trim_whitespace=False)
    is_active = serializers.BooleanField(write_only=True, required=False)

    class Meta:
        model = StaffProfile
        exclude = ("face_photo",)
        read_only_fields = ("user",)
        extra_kwargs = {
            "facility": {"required": False},
            "position": {"required": False},
        }

    def get_given_name(self, obj):
        return obj.given_name or obj.user.first_name

    def get_staff_id_number(self, obj):
        try:
            return obj.user.staff_registration.staff_id_number
        except StaffRegistration.DoesNotExist:
            return ""

    def get_office(self, obj):
        try:
            return obj.user.staff_registration.office
        except StaffRegistration.DoesNotExist:
            return ""

    def validate_middle_initial(self, value):
        if value and not value.isalpha():
            raise serializers.ValidationError("Enter one letter for the middle initial.")
        return value.upper() if len(value.upper()) == 1 else value

    def validate(self, attrs):
        if "middle_initial" in attrs and "middle_name" in attrs:
            raise serializers.ValidationError({"middle_initial": "Use middle initial without middle name."})
        first_name = attrs.get("first_name", (self.instance.given_name or self.instance.user.first_name) if self.instance else "")
        initial = attrs.get("middle_initial", self.instance.middle_initial if self.instance else "")
        if initial and not first_name:
            raise serializers.ValidationError({"first_name": "Enter a first name with the middle initial."})
        # Legacy clients may still send a full middle name. Preserve the entire
        # supplied name instead of guessing which word is a given name.
        middle = attrs.get("middle_name", initial + "." if initial else "")
        if len(" ".join(part for part in (first_name, middle) if part)) > 150:
            raise serializers.ValidationError({"first_name": "First name and middle initial must fit within 150 characters."})
        position = attrs.get("position", self.instance.position if self.instance else "")
        barangay_designation = attrs.get("barangay_designation", self.instance.barangay_designation if self.instance else "")
        email = attrs.get("email", self.instance.user.email if self.instance else "").strip()
        request = self.context.get("request")
        if self.instance and request and request.user.role != User.Role.CHO:
            protected = {"position", "facility", "barangay_designation", "is_active"}
            for field in protected & attrs.keys():
                if attrs[field] != getattr(self.instance, field, None):
                    raise serializers.ValidationError({field: "Only CHO administrators can change account assignments."})
        allowed_positions = {"Doctor", "Barangay Health Worker", "OPD Personnel", "Pharmacist", "CHO Administrator"}
        if position not in allowed_positions and not self.instance:
            raise serializers.ValidationError({"position": "Choose a supported staff role."})
        if not self.instance:
            username = attrs.get("username", "").strip()
            if username and User.objects.filter(username=username).exists():
                raise serializers.ValidationError({"username": "This username is already in use."})
            try:
                validate_password(attrs.get("password", ""))
            except DjangoValidationError as exc:
                raise serializers.ValidationError({"password": list(exc.messages)}) from exc

        if not email and not (self.instance and email_setup_pending(self.instance.user)):
            raise serializers.ValidationError({"email": "A valid email address is required for login verification."})

        if position == "Barangay Health Worker" and not barangay_designation:
            raise serializers.ValidationError(
                {"barangay_designation": "Barangay designation is required for health workers."}
            )

        facility = attrs.get("facility", self.instance.facility if self.instance else None)
        if facility:
            expected_type = Facility.FacilityType.BHC if position == "Barangay Health Worker" else Facility.FacilityType.CHO
            if facility.facility_type != expected_type:
                raise serializers.ValidationError({"facility": "The facility type must match the selected staff role."})

        return attrs

    @transaction.atomic
    def create(self, validated_data):
        first_name = validated_data.pop("first_name", "").strip()
        middle_name = validated_data.pop("middle_name", "").strip()
        middle_initial = validated_data.pop("middle_initial", "")
        given_name = " ".join(part for part in (first_name, middle_name) if part)
        account_first_name = " ".join(part for part in (given_name, middle_initial + "." if middle_initial else "") if part)
        last_name = validated_data.pop("last_name", "").strip()
        email = validated_data.pop("email", "").strip()
        username = validated_data.pop("username", "").strip()
        password = validated_data.pop("password", "")
        position = validated_data.get("position") or "Doctor"
        barangay_designation = validated_data.get("barangay_designation", "")

        if not username:
            username_base = "-".join(part.lower() for part in [first_name, last_name] if part) or "staff"
            username = username_base
            suffix = 1
            while User.objects.filter(username=username).exists():
                suffix += 1
                username = f"{username_base}-{suffix}"

        role = {"Doctor": User.Role.DOCTOR, "Barangay Health Worker": User.Role.BHC, "OPD Personnel": User.Role.OPD, "Pharmacist": User.Role.PHARMACIST, "CHO Administrator": User.Role.CHO}[position]
        is_active = validated_data.pop("is_active", True)
        user = User.objects.create_user(
            username=username,
            password=password,
            first_name=account_first_name,
            last_name=last_name,
            email=email,
            role=role,
        )
        user.is_active = is_active
        user.save(update_fields=["is_active"])

        if "facility" not in validated_data:
            validated_data["facility"] = staff_facility(role, barangay_designation, validated_data.get("contact_number", ""))

        return StaffProfile.objects.create(user=user, given_name=given_name, middle_initial=middle_initial, **validated_data)

    @transaction.atomic
    def update(self, instance, validated_data):
        first_name = validated_data.pop("first_name", None)
        middle_name = validated_data.pop("middle_name", None)
        middle_initial = validated_data.pop("middle_initial", None)
        last_name = validated_data.pop("last_name", None)
        email = validated_data.pop("email", None)
        validated_data.pop("username", None)
        validated_data.pop("password", None)

        is_active = validated_data.pop("is_active", None)
        if is_active is not None:
            if instance.user_id == self.context["request"].user.id and not is_active:
                raise serializers.ValidationError({"is_active": "Use account settings to deactivate your own account."})
            instance.user.is_active = is_active
            instance.user.save(update_fields=["is_active"])
        # Role changes require a deliberate new account to preserve clinical ownership.
        if "position" in validated_data and validated_data["position"] != instance.position:
            raise serializers.ValidationError({"position": "Create an account for the new role; existing roles cannot be reassigned."})

        user_update_fields = []
        if first_name is not None or middle_initial is not None:
            given_name = first_name.strip() if first_name is not None else instance.given_name or instance.user.first_name
            if middle_name is not None:
                given_name = " ".join(part for part in (given_name, middle_name.strip()) if part)
                middle_initial = ""
            elif middle_initial is None:
                middle_initial = instance.middle_initial
            instance.given_name = given_name
            instance.middle_initial = middle_initial
            instance.user.first_name = " ".join(part for part in (given_name, middle_initial + "." if middle_initial else "") if part)
            user_update_fields.append("first_name")
        if last_name is not None:
            instance.user.last_name = last_name.strip()
            user_update_fields.append("last_name")
        if email is not None:
            instance.user.email = email.strip()
            user_update_fields.append("email")
            if instance.user.email and instance.user.email_verification_deferred:
                instance.user.email_verification_deferred = False
                user_update_fields.append("email_verification_deferred")
        if user_update_fields:
            instance.user.save(update_fields=user_update_fields)

        return super().update(instance, validated_data)
