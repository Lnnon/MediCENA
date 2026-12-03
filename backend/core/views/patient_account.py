from django.db import transaction
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from core.models.patients import PatientProfile
from core.models.accounts import User
from core.serializers.accounts import UserSerializer


class PatientAccountSerializer(serializers.ModelSerializer):
    user = UserSerializer(read_only=True)
    first_name = serializers.CharField(write_only=True, max_length=150, required=False)
    last_name = serializers.CharField(write_only=True, max_length=150, required=False)
    email = serializers.EmailField(write_only=True, allow_blank=True, required=False)

    class Meta:
        model = PatientProfile
        fields = (
            "id", "user", "first_name", "last_name", "email", "contact_number",
            "date_of_birth", "sex", "civil_status", "barangay", "municipality", "philhealth_status", "philhealth_id",
        )
        read_only_fields = (
            "id", "user", "date_of_birth", "sex", "civil_status", "barangay", "municipality",
            "philhealth_status", "philhealth_id",
        )

    def validate(self, attrs):
        editable = {"first_name", "last_name", "email", "contact_number"}
        unsupported = set(self.initial_data) - editable
        if unsupported:
            raise serializers.ValidationError({field: "This field cannot be changed in Edit Profile." for field in sorted(unsupported)})
        return attrs

    def validate_contact_number(self, value):
        if value and (len(value) > 11 or not value.isascii() or not value.isdigit()):
            raise serializers.ValidationError("Contact number must contain up to 11 digits only.")
        return value

    @transaction.atomic
    def update(self, instance, validated_data):
        user = User.objects.select_for_update().get(pk=instance.user_id)
        account_fields = [field for field in ("first_name", "last_name", "email") if field in validated_data]
        for field in account_fields:
            setattr(user, field, validated_data.pop(field))
        if account_fields:
            user.save(update_fields=account_fields)
        if "contact_number" in validated_data:
            instance.contact_number = validated_data["contact_number"]
            instance.save(update_fields=["contact_number"])
        instance.user = user
        return instance


@never_cache
@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated])
def patient_account(request):
    if request.user.role != User.Role.PATIENT:
        return Response({"detail": "This profile is available to patient accounts only."}, status=403)
    profile = get_object_or_404(PatientProfile.objects.select_related("user"), user=request.user)
    if request.method == "PATCH":
        serializer = PatientAccountSerializer(profile, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
    else:
        serializer = PatientAccountSerializer(profile)
    return Response(serializer.data)
