from django.urls import include, path
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenRefreshView

from core.views.referrals import ConsultationViewSet, ReferralViewSet
from core.views.facilities import FacilityViewSet, lucena_city_address_view
from core.views.patients import PatientProfileViewSet
from core.views.staff import StaffProfileViewSet, StaffActivityViewSet, UserViewSet, doctors_view
from core.views.notifications import SystemNotificationViewSet
from core.views import analytics as analytics_views
from core.views import analytics_imports
from core.views.prescriptions import PrescriptionViewSet
from core.views.auth import (
    login_view,
    login_options_view,
    change_password_view,
    account_status_view,
    me_view,
    heartbeat_view,
    online_users_view,
)
from core.views.gis import disease_list_view, outbreak_analytics_view, purok_list_view, purok_disease_map_view
from core.views.medicines import (
    MedicineInventoryViewSet,
    PatientMedicineDistributionViewSet,
    PatientMedicineRequestViewSet,
    MedicineRequestViewSet,
    MedicineViewSet,
)
from core.views.reporting import (
    doctor_statistics,
    notification_preferences,
    notification_delivery_logs,
    system_announcement,
)
from core.views.password_reset import (
    confirm_password_reset,
    confirm_sms_password_reset,
    request_password_reset,
)
from core.views.verification import verify_login_code, resend_login_code
from core.views.registration import StaffRegistrationViewSet, own_face_photo, register_staff
from core.views.patient_account import patient_account
from core.views.uploads import stored_upload


router = DefaultRouter()
router.register("users", UserViewSet)
router.register("facilities", FacilityViewSet)
router.register("staff-profiles", StaffProfileViewSet)
router.register("staff-registrations", StaffRegistrationViewSet)
router.register("staff-activities", StaffActivityViewSet)
router.register("patient-profiles", PatientProfileViewSet)
router.register("referrals", ReferralViewSet)
router.register("consultations", ConsultationViewSet)
router.register("prescriptions", PrescriptionViewSet)
router.register("medicines", MedicineViewSet)
router.register("medicine-inventory", MedicineInventoryViewSet)
router.register("medicine-requests", MedicineRequestViewSet)
router.register("patient-medicine-distributions", PatientMedicineDistributionViewSet)
router.register("patient-medicine-requests", PatientMedicineRequestViewSet)
router.register("notifications", SystemNotificationViewSet, basename="notifications")

urlpatterns = [
    path("uploads/file/", stored_upload, name="stored-upload"),
    path("users/doctor-statistics/", doctor_statistics, name="doctor_statistics"),
    path("notifications/preferences/", notification_preferences, name="notification_preferences"),
    path("notifications/delivery-logs/", notification_delivery_logs, name="notification_delivery_logs"),
    path("notifications/announcements/", system_announcement, name="system_announcement"),
    path("auth/login/", login_view, name="login"),
    path("auth/login-options/", login_options_view, name="login_options"),
    path("auth/verify-code/", verify_login_code, name="verify_login_code"),
    path("auth/resend-code/", resend_login_code, name="resend_login_code"),
    path("auth/register-staff/", register_staff, name="register_staff"),
    path("auth/password-reset/", request_password_reset, name="password_reset"),
    path("auth/password-reset/confirm/", confirm_password_reset, name="password_reset_confirm"),
    path("auth/password-reset/confirm-sms/", confirm_sms_password_reset, name="password_reset_confirm_sms"),
    path("auth/refresh/", TokenRefreshView.as_view(), name="token_refresh"),
    path("auth/me/", me_view, name="me"),
    path("auth/patient-profile/", patient_account, name="patient_account"),
    path("auth/face-photo/", own_face_photo, name="own_face_photo"),
    path("auth/change-password/", change_password_view, name="change_password"),
    path("auth/account-status/", account_status_view, name="account_status"),
    path("auth/heartbeat/", heartbeat_view, name="heartbeat"),
    path("address/lucena-city/", lucena_city_address_view, name="lucena_city_address"),
    path("users/online/", online_users_view, name="online_users"),
    path("doctors/", doctors_view, name="doctors"),
    path("diseases/", disease_list_view, name="diseases"),
    path("gis/puroks/", purok_list_view, name="puroks"),
    path("gis/purok-disease-map/", purok_disease_map_view, name="purok_disease_map"),
    path("analytics/outbreaks/", outbreak_analytics_view, name="outbreak_analytics"),
    path("analytics/imports/", analytics_imports.imports, name="analytics_imports"),
    path("analytics/imports/<int:batch_id>/signals/recipients/", analytics_imports.test_signal_recipients, name="test_surveillance_recipients"),
    path("analytics/imports/<int:batch_id>/signals/advisory/", analytics_imports.test_advisory_detail, name="test_surveillance_advisory_detail"),
    path("analytics/imports/<int:batch_id>/signals/review/", analytics_imports.review_test_signal, name="review_test_surveillance_signal"),
    path("analytics/medicine/", analytics_views.medicine_forecast, name="medicine_forecast"),
    path("analytics/refresh/", analytics_views.refresh_analytics, name="refresh_analytics"),
    path("analytics/signals/<int:pk>/recipients/", analytics_views.surveillance_recipients, name="surveillance_recipients"),
    path("analytics/signals/<int:pk>/advisory/", analytics_views.surveillance_advisory_detail, name="surveillance_advisory_detail"),
    path("analytics/signals/<int:pk>/review/", analytics_views.review_signal, name="review_surveillance_signal"),
    path("analytics/restock/<int:pk>/review/", analytics_views.review_restock, name="review_restock"),
    path("analytics/restock/<int:pk>/request/", analytics_views.request_restock, name="request_restock"),
    path("analytics/planning-policy/", analytics_views.planning_policy, name="planning_policy"),
    path("analytics/source-approval/", analytics_views.approve_source, name="approve_disease_source"),
    path("analytics/associations/", analytics_views.associations, name="disease_medicine_associations"),
    path("gis/monitoring-layers/", analytics_views.monitoring_layers, name="gis_monitoring_layers"),
    path("", include(router.urls)),
]
