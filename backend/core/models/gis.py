"""Gis models for the core app."""

from django.db import models


class BarangayBoundary(models.Model):
    fid = models.IntegerField(primary_key=True)
    barangay = models.CharField(max_length=150)
    barangay_id = models.IntegerField(null=True, blank=True)
    population = models.IntegerField(null=True, blank=True)
    geom = models.TextField()

    class Meta:
        managed = False
        db_table = "barangays"

    def __str__(self):
        return self.barangay


class PurokBoundary(models.Model):
    fid = models.IntegerField(primary_key=True)
    purok_id = models.IntegerField(null=True, blank=True)
    barangay = models.CharField(max_length=150)
    purok_name = models.CharField(max_length=150)
    geom = models.TextField()

    class Meta:
        managed = False
        db_table = "puroks"

    def __str__(self):
        return f"{self.barangay} - {self.purok_name}"


class Disease(models.Model):
    id = models.IntegerField(primary_key=True)
    disease_name = models.CharField(max_length=150)
    category = models.CharField(max_length=120, blank=True)

    class Meta:
        managed = False
        db_table = "diseases"
        ordering = ("disease_name",)

    def __str__(self):
        return self.disease_name


class DiseaseCase(models.Model):
    id = models.IntegerField(primary_key=True)
    disease = models.ForeignKey(Disease, on_delete=models.DO_NOTHING, db_column="disease_id")
    purok = models.ForeignKey(PurokBoundary, on_delete=models.DO_NOTHING, db_column="purok_fid")
    case_date = models.DateField()
    total_cases = models.IntegerField()

    class Meta:
        managed = False
        db_table = "disease_cases"
