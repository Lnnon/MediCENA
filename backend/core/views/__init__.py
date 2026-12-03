"""Public views imports, organized by domain."""

from core.views.staff import doctors_view, StaffActivityViewSet, UserViewSet, StaffProfileViewSet
from core.views.facilities import lucena_city_address_view, FacilityViewSet
from core.views.notifications import SystemNotificationViewSet
from core.views.patients import scope_bhc_patients, PatientProfileViewSet
from core.views.referrals import ReferralViewSet, ConsultationViewSet

__all__ = [
    "doctors_view",
    "StaffActivityViewSet",
    "UserViewSet",
    "StaffProfileViewSet",
    "lucena_city_address_view",
    "FacilityViewSet",
    "SystemNotificationViewSet",
    "scope_bhc_patients",
    "PatientProfileViewSet",
    "ReferralViewSet",
    "ConsultationViewSet",
]
