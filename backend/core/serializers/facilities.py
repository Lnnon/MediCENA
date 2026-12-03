"""Facilities serializers for the core app."""

from rest_framework import serializers
from core.models.facilities import Facility


class FacilitySerializer(serializers.ModelSerializer):
    class Meta:
        model = Facility
        fields = "__all__"
