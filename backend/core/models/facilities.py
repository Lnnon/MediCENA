"""Facilities models for the core app."""

from django.db import models


class Facility(models.Model):
    class FacilityType(models.TextChoices):
        BHC = "bhc", "Barangay Health Center"
        CHO = "cho", "City Health Office"
        CLINIC = "clinic", "Clinic"

    name = models.CharField(max_length=150)
    facility_type = models.CharField(max_length=20, choices=FacilityType.choices)
    address = models.CharField(max_length=255)
    contact_number = models.CharField(max_length=30, blank=True)

    def __str__(self):
        return self.name
