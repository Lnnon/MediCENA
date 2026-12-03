"""Gis serializers for the core app."""

from rest_framework import serializers
from core.models.gis import Disease


class DiseaseSerializer(serializers.ModelSerializer):
    class Meta:
        model = Disease
        fields = ("id", "disease_name", "category")
