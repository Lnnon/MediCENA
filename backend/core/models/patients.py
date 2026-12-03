"""Patients models for the core app."""

from django.db import models
from core.models.facilities import Facility
from core.models.accounts import User


class PatientProfile(models.Model):
    class Sex(models.TextChoices):
        MALE = "Male", "Male"
        FEMALE = "Female", "Female"

    class CivilStatus(models.TextChoices):
        SINGLE = "Single", "Single"
        MARRIED = "Married", "Married"
        WIDOWED = "Widowed", "Widowed"

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="patient_profile")
    created_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="created_patient_profiles",
        null=True,
        blank=True,
    )
    primary_facility = models.ForeignKey(Facility, on_delete=models.PROTECT, related_name="patients")
    philhealth_status = models.CharField(max_length=30, default="None")
    philhealth_id = models.CharField(max_length=60, blank=True)
    dependent_information = models.JSONField(default=dict, blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    sex = models.CharField(max_length=10, choices=Sex.choices, blank=True)
    civil_status = models.CharField(max_length=20, choices=CivilStatus.choices, default=CivilStatus.SINGLE)
    region = models.CharField(max_length=80, default="Region IV-A")
    province = models.CharField(max_length=80, default="Quezon")
    municipality = models.CharField(max_length=80, default="Lucena City")
    barangay = models.CharField(max_length=80, blank=True)
    purok_fid = models.IntegerField(null=True, blank=True)
    purok_name = models.CharField(max_length=150, blank=True)
    address = models.CharField(max_length=255)
    contact_number = models.CharField(max_length=30, blank=True)

    def __str__(self):
        return self.user.get_full_name() or self.user.username
