"""Public serializers imports, organized by domain."""

from core.serializers.accounts import (
    UserSerializer,
    StaffActivitySerializer,
    LoginSerializer,
    staff_facility,
    StaffProfileSerializer,
)
from core.serializers.notifications import SystemNotificationSerializer
from core.serializers.facilities import FacilitySerializer
from core.serializers.patients import DependentInformationSerializer, PatientProfileSerializer
from core.serializers.referrals import ReferralSerializer, ConsultationSerializer
from core.serializers.gis import DiseaseSerializer
from core.serializers.medicines import (
    MedicineSerializer,
    MEDICINE_DOSAGE_CHOICES,
    MedicineInventorySerializer,
    MedicineRequestSerializer,
    PatientMedicineReferralSerializer,
    PatientMedicineDistributionSerializer,
    PatientMedicineRequestSerializer,
)
from core.serializers.clinical import PrescriptionSerializer, ReferralVitalSignSerializer, VITAL_FIELDS

__all__ = [
    "UserSerializer",
    "StaffActivitySerializer",
    "LoginSerializer",
    "staff_facility",
    "StaffProfileSerializer",
    "SystemNotificationSerializer",
    "FacilitySerializer",
    "DependentInformationSerializer",
    "PatientProfileSerializer",
    "ReferralSerializer",
    "ConsultationSerializer",
    "DiseaseSerializer",
    "MedicineSerializer",
    "MEDICINE_DOSAGE_CHOICES",
    "MedicineInventorySerializer",
    "MedicineRequestSerializer",
    "PatientMedicineReferralSerializer",
    "PatientMedicineDistributionSerializer",
    "PatientMedicineRequestSerializer",
    "PrescriptionSerializer",
    "ReferralVitalSignSerializer",
    "VITAL_FIELDS",
]
