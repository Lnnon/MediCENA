from io import BytesIO

from django.contrib.auth.hashers import make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import BooleanField, Case, Value, When
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from PIL import Image, ImageOps
from rest_framework import serializers, status
from rest_framework.decorators import action, api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.viewsets import ReadOnlyModelViewSet

from core.data.addresses import LUCENA_CITY_ADDRESS
from core.models.accounts import StaffActivity, StaffProfile, StaffRegistration, User
from core.permissions import CHOOnly
from core.serializers.accounts import StaffProfileSerializer, staff_facility


STAFF_POSITIONS = {
    User.Role.BHC: "Barangay Health Worker",
    User.Role.OPD: "OPD Personnel",
    User.Role.PHARMACIST: "Pharmacist",
    User.Role.DOCTOR: "Doctor",
}


def staff_first_name(first_name, middle_initial):
    return f"{first_name} {middle_initial}." if middle_initial else first_name


class RegistrationThrottle(AnonRateThrottle):
    scope = "staff_registration"
    rate = "10/hour"


def read_id_photo(photo):
    if photo.size > 8 * 1024 * 1024:
        raise serializers.ValidationError("Choose an ID photo smaller than 8 MB.")
    try:
        with Image.open(photo) as image:
            if image.format not in {"JPEG", "PNG"}:
                raise ValueError("Unsupported photo format")
            if image.width < 200 or image.height < 100 or image.width * image.height > 24_000_000:
                raise ValueError("Unsupported photo dimensions")
            image = ImageOps.exif_transpose(image)
            image.thumbnail((2200, 2200))
            output = BytesIO()
            image.convert("RGB").save(output, format="JPEG", quality=90)
            return output.getvalue()
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        raise serializers.ValidationError("Upload a clear, readable JPG or PNG photo of your CHO ID.") from exc


def read_face_photo(photo):
    if photo.size > 8 * 1024 * 1024:
        raise serializers.ValidationError("Choose a face photo smaller than 8 MB.")
    try:
        with Image.open(photo) as image:
            if image.format not in {"JPEG", "PNG"}:
                raise ValueError("Unsupported photo format")
            if min(image.size) < 200 or image.width * image.height > 24_000_000:
                raise ValueError("Unsupported photo dimensions")
            image = ImageOps.exif_transpose(image)
            image.thumbnail((1024, 1024))
            # Re-encode pixels only; do not keep EXIF location or camera metadata.
            output = BytesIO()
            image.convert("RGB").save(output, format="JPEG", quality=90)
            return output.getvalue()
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        raise serializers.ValidationError("Upload a clear JPG or PNG face photo at least 200 × 200 pixels and no larger than 24 megapixels.") from exc


def face_photo_response(photo):
    if not photo:
        return Response(status=status.HTTP_404_NOT_FOUND)
    return HttpResponse(bytes(photo), content_type="image/jpeg", headers={
        "Content-Disposition": "inline; filename=staff-face.jpg",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    })


class StaffRegistrationSubmission(serializers.ModelSerializer):
    role = serializers.ChoiceField(choices=tuple(STAFF_POSITIONS))
    username = serializers.CharField(max_length=150, validators=User._meta.get_field("username").validators)
    staff_id_number = serializers.CharField(max_length=80)
    full_name = serializers.CharField(max_length=150, required=False, write_only=True)
    password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=128)
    confirm_password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=128)
    id_photo = serializers.FileField(write_only=True)
    face_photo = serializers.FileField(write_only=True)

    class Meta:
        model = StaffRegistration
        fields = (
            "first_name", "middle_initial", "last_name", "full_name",
            "staff_id_number", "role", "office", "barangay_designation", "specialty",
            "contact_number", "email", "username", "password", "confirm_password", "id_photo", "face_photo",
        )

    def validate_username(self, value):
        return value.lower()

    def validate_staff_id_number(self, value):
        return " ".join(value.upper().split())

    def validate_id_photo(self, value):
        return read_id_photo(value)

    def validate_face_photo(self, value):
        return read_face_photo(value)

    def validate_middle_initial(self, value):
        if value and not value.isalpha():
            raise serializers.ValidationError("Enter one letter for the middle initial.")
        return value.upper() if len(value.upper()) == 1 else value

    def validate(self, attrs):
        first_name = attrs.get("first_name", "")
        last_name = attrs.get("last_name", "")
        middle_initial = attrs.get("middle_initial", "")
        if first_name or last_name or middle_initial or not attrs.get("full_name"):
            if not first_name or not last_name:
                raise serializers.ValidationError({"first_name": "Enter both first name and last name."})
            if len(staff_first_name(first_name, middle_initial)) > 150:
                raise serializers.ValidationError({"first_name": "First name and middle initial must fit within 150 characters."})
            attrs["full_name"] = f"{staff_first_name(first_name, middle_initial)} {last_name}"
        else:
            # Older clients can still submit a single full name.
            first_name, _, last_name = attrs["full_name"].rpartition(" ")

        if attrs["role"] == User.Role.BHC:
            if attrs.get("barangay_designation") not in LUCENA_CITY_ADDRESS["barangays"]:
                raise serializers.ValidationError({"barangay_designation": "Select the barangay where you work."})
        else:
            attrs["barangay_designation"] = ""

        if attrs["role"] == User.Role.DOCTOR and not attrs.get("specialty"):
            raise serializers.ValidationError({"specialty": "Enter your specialty."})
        if attrs["role"] != User.Role.DOCTOR:
            attrs["specialty"] = ""

        if attrs["password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})
        candidate = User(username=attrs["username"], email=attrs["email"], first_name=first_name, last_name=last_name)
        try:
            validate_password(attrs["password"], candidate)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"password": exc.messages}) from exc
        if User.objects.filter(username__iexact=attrs["username"]).exists():
            raise serializers.ValidationError({"username": "This username is already in use."})
        return attrs

    def create(self, validated_data):
        validated_data.pop("confirm_password")
        validated_data["password_hash"] = make_password(validated_data.pop("password"))
        try:
            with transaction.atomic():
                return super().create(validated_data)
        except IntegrityError as exc:
            if StaffRegistration.objects.filter(staff_id_number=validated_data["staff_id_number"]).exists():
                raise serializers.ValidationError({"staff_id_number": "An application already exists for this staff ID. Contact CHO support for help."}) from exc
            if StaffRegistration.objects.filter(username=validated_data["username"]).exists():
                raise serializers.ValidationError({"username": "This username is already in use."}) from exc
            raise


class PendingStaffRegistrationSerializer(serializers.ModelSerializer):
    position = serializers.SerializerMethodField()
    facility = serializers.SerializerMethodField()
    has_face_photo = serializers.BooleanField(read_only=True)

    class Meta:
        model = StaffRegistration
        fields = (
            "id", "full_name", "staff_id_number", "role", "position", "office", "facility",
            "first_name", "middle_initial", "last_name",
            "barangay_designation", "specialty", "contact_number", "email", "username", "submitted_at", "has_face_photo",
        )

    def get_position(self, registration):
        return STAFF_POSITIONS[registration.role]

    def get_facility(self, registration):
        return (
            f"{registration.barangay_designation} Barangay Health Center"
            if registration.role == User.Role.BHC else "Lucena City Health Office"
        )


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([RegistrationThrottle])
def register_staff(request):
    serializer = StaffRegistrationSubmission(data=request.data)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response(
        {"detail": "Your application was submitted. Please wait for a City Health Office administrator to verify your account before signing in."},
        status=status.HTTP_201_CREATED,
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def own_face_photo(request):
    photo = StaffProfile.objects.filter(user=request.user).values_list("face_photo", flat=True).first()
    return face_photo_response(photo)


class StaffRegistrationViewSet(ReadOnlyModelViewSet):
    permission_classes = [CHOOnly]
    serializer_class = PendingStaffRegistrationSerializer
    queryset = StaffRegistration.objects.filter(approved_at__isnull=True).defer("id_photo", "face_photo", "password_hash").annotate(
        has_face_photo=Case(When(face_photo__isnull=False, then=Value(True)), default=Value(False), output_field=BooleanField()),
    )

    @action(detail=True, methods=["get"], url_path="face-photo")
    def face_photo(self, request, pk=None):
        return face_photo_response(self.get_object().face_photo)

    @action(detail=True, methods=["get"], url_path="id-photo")
    def id_photo(self, request, pk=None):
        photo = self.get_object().id_photo
        if not photo:
            return Response(status=status.HTTP_404_NOT_FOUND)
        return HttpResponse(bytes(photo), content_type="image/jpeg", headers={
            "Content-Disposition": "inline; filename=staff-id.jpg",
            "Cache-Control": "private, no-store",
        })

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approve(self, request, pk=None):
        registration = get_object_or_404(StaffRegistration.objects.select_for_update().defer("id_photo"), pk=pk)
        if registration.approved_at:
            return Response({"detail": "This application was already verified."}, status=status.HTTP_409_CONFLICT)
        if User.objects.filter(username__iexact=registration.username).exists():
            return Response({"detail": "This username is already in use. Contact the applicant to resolve the conflict."}, status=status.HTTP_409_CONFLICT)

        if registration.first_name and registration.last_name:
            first_name = staff_first_name(registration.first_name, registration.middle_initial)
            last_name = registration.last_name
        else:
            first_name, _, last_name = registration.full_name.rpartition(" ")
            if not first_name:
                first_name, last_name = last_name, ""
        try:
            with transaction.atomic():
                account = User.objects.create(
                    username=registration.username,
                    first_name=first_name,
                    last_name=last_name,
                    email=registration.email,
                    role=registration.role,
                    password=registration.password_hash,
                )
        except IntegrityError:
            return Response({"detail": "This username is already in use. Contact the applicant to resolve the conflict."}, status=status.HTTP_409_CONFLICT)

        profile = StaffProfile.objects.create(
            user=account,
            given_name=registration.first_name or first_name,
            middle_initial=registration.middle_initial if registration.first_name else "",
            facility=staff_facility(registration.role, registration.barangay_designation),
            position=STAFF_POSITIONS[registration.role],
            barangay_designation=registration.barangay_designation,
            specialty=registration.specialty,
            contact_number=registration.contact_number,
            face_photo=registration.face_photo,
        )
        registration.account = account
        registration.approved_by = request.user
        registration.approved_at = timezone.now()
        registration.id_photo = None
        registration.face_photo = None
        registration.password_hash = ""
        registration.save(update_fields=["account", "approved_by", "approved_at", "id_photo", "face_photo", "password_hash"])
        StaffActivity.objects.create(actor=request.user, action="verified", resource="Staff account", object_id=profile.pk)
        return Response(StaffProfileSerializer(profile).data)
