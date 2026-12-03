"""Accounts models for the core app."""

from django.contrib.auth.models import AbstractUser
from django.db import models
import uuid
from core.models.facilities import Facility


class User(AbstractUser):
    class Role(models.TextChoices):
        BHC = "bhc", "Barangay Health Center"
        CHO = "cho", "City Health Office"
        OPD = "opd", "Outpatient Department"
        PHARMACIST = "pharmacist", "Pharmacist"
        DOCTOR = "doctor", "Doctor"
        PATIENT = "patient", "Patient"

    role = models.CharField(max_length=20, choices=Role.choices)
    must_change_password = models.BooleanField(default=False)
    email_verification_deferred = models.BooleanField(default=False)


class StaffActivity(models.Model):
    actor = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="activities")
    action = models.CharField(max_length=20)
    resource = models.CharField(max_length=80)
    object_id = models.PositiveIntegerField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-id")


class EmailVerificationCode(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="email_verification_codes")
    code = models.CharField(max_length=6)
    purpose = models.CharField(max_length=40, default="login")
    expires_at = models.DateTimeField()
    is_used = models.BooleanField(default=False)
    attempts = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.user.username} verification code"


class AccountVerificationChallenge(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="verification_challenges")
    purpose = models.CharField(max_length=20, choices=[("login", "Login"), ("password_reset", "Password reset")])
    channel = models.CharField(max_length=5, choices=[("email", "Email"), ("sms", "SMS")])
    code_hash = models.CharField(max_length=128)
    account_fingerprint = models.CharField(max_length=64)
    expires_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    is_used = models.BooleanField(default=True)
    provider = models.CharField(max_length=12, blank=True)
    provider_id = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["user", "purpose", "created_at"], name="account_code_user_purpose")]


class StaffProfile(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="staff_profile")
    given_name = models.CharField(max_length=150, blank=True)
    middle_initial = models.CharField(max_length=1, blank=True)
    facility = models.ForeignKey(Facility, on_delete=models.PROTECT, related_name="staff")
    contact_number = models.CharField(max_length=30, blank=True)
    license_number = models.CharField(max_length=80, blank=True)
    position = models.CharField(max_length=80)
    specialty = models.CharField(max_length=100, blank=True)
    barangay_designation = models.CharField(max_length=80, blank=True)
    face_photo = models.BinaryField(null=True, editable=False)

    def __str__(self):
        return f"{self.user.username} - {self.position}"


class StaffRegistration(models.Model):
    full_name = models.CharField(max_length=304)
    first_name = models.CharField(max_length=150, blank=True)
    middle_initial = models.CharField(max_length=1, blank=True)
    last_name = models.CharField(max_length=150, blank=True)
    staff_id_number = models.CharField(max_length=80, unique=True)
    role = models.CharField(max_length=20, choices=User.Role.choices)
    office = models.CharField(max_length=150)
    barangay_designation = models.CharField(max_length=80, blank=True)
    specialty = models.CharField(max_length=100, blank=True)
    contact_number = models.CharField(max_length=30)
    email = models.EmailField()
    username = models.CharField(max_length=150, unique=True)
    password_hash = models.CharField(max_length=128, blank=True, editable=False)
    id_photo = models.BinaryField(null=True, editable=False)
    face_photo = models.BinaryField(null=True, editable=False)
    submitted_at = models.DateTimeField(auto_now_add=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    approved_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name="+")
    account = models.OneToOneField(User, null=True, on_delete=models.SET_NULL, related_name="staff_registration")

    class Meta:
        ordering = ("-submitted_at", "-id")
