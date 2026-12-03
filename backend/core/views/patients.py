"""Patients views for the core app."""

from django.db.models import Q
from rest_framework import viewsets
from core.queries.clinical import prefetch_recent_distributions
from core.permissions import RoleAccess, CLINICAL
from core.models.patients import PatientProfile
from core.models.accounts import StaffProfile, User
from core.serializers.patients import PatientProfileSerializer
from core.views.mixins import ActivityMixin


def scope_bhc_patients(queryset, user):
    try:
        profile = user.staff_profile
    except StaffProfile.DoesNotExist:
        return queryset.none()
    scope = Q(primary_facility=profile.facility)
    if profile.barangay_designation:
        scope |= Q(barangay=profile.barangay_designation)
    return queryset.filter(scope)


class PatientProfileViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    read_roles = CLINICAL
    create_roles = update_roles = {User.Role.CHO, User.Role.OPD, User.Role.BHC}
    queryset = PatientProfile.objects.select_related("user", "primary_facility").prefetch_related(
        prefetch_recent_distributions(),
    ).order_by("user__username")
    serializer_class = PatientProfileSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user

        if user.role in {User.Role.CHO, User.Role.OPD}:
            return queryset
        if user.role == User.Role.PATIENT:
            return queryset.filter(user=user)
        if user.role == User.Role.DOCTOR:
            return queryset.filter(referrals__assigned_doctor=user).distinct()
        if user.role == User.Role.BHC:
            return scope_bhc_patients(queryset, user)
        return queryset.none()
