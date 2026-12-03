from unittest.mock import patch

from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.response import Response
from rest_framework.test import APIClient

from core.models.accounts import AccountVerificationChallenge, StaffProfile, User
from core.models.facilities import Facility


@override_settings(ALLOWED_HOSTS=["testserver"], LOGIN_VERIFICATION_REQUIRED=True,
                   EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", EMAIL_PROVIDER="smtp")
class StaffEmailSetupTests(TestCase):
    password = "Staff-setup-password-471!"
    setup_roles = ("cho", "pharmacist", "opd", "bhc")

    @classmethod
    def setUpTestData(cls):
        cls.facility = Facility.objects.create(name="Sample CHO", facility_type="cho", address="Sample")
        cls.bhc = Facility.objects.create(name="Sample BHC", facility_type="bhc", address="Sample")
        positions = {"cho": "CHO Administrator", "pharmacist": "Pharmacist", "opd": "OPD Personnel", "bhc": "Barangay Health Worker", "doctor": "Doctor"}
        for role in (*cls.setup_roles, "doctor", "patient"):
            user = User.objects.create_user(username=f"setup-{role}", role=role, password=cls.password, email="",
                                            email_verification_deferred=role in cls.setup_roles)
            if role != "patient":
                StaffProfile.objects.create(user=user, facility=cls.bhc if role == "bhc" else cls.facility,
                                            position=positions[role], barangay_designation="Sample" if role == "bhc" else "")

    def setUp(self):
        cache.clear()
        self.client = APIClient()

    def login(self, role, **changes):
        return self.client.post("/api/auth/login/", {"username": f"setup-{role}", "password": self.password, **changes}, format="json")

    @patch("core.views.verification.issue_challenge")
    def test_listed_roles_with_no_email_can_log_in_without_contacting_delivery(self, issue):
        for role in self.setup_roles:
            for changes in ({}, {"channel": "email"}):
                result = self.login(role, **changes)
                self.assertEqual(result.status_code, 200, result.data)
                self.assertIn("access", result.data)
                self.assertEqual(result.data["user"]["email"], "")
                self.assertNotIn("verification_required", result.data)
        issue.assert_not_called()
        self.assertFalse(AccountVerificationChallenge.objects.exists())

    @patch("core.views.verification.start_login_verification", return_value=Response({"verification_required": True}))
    def test_staff_with_an_email_and_explicit_sms_requests_still_require_codes(self, verify):
        for role in self.setup_roles:
            result = self.login(role, channel="sms")
            self.assertTrue(result.data["verification_required"])
            self.assertNotIn("access", result.data)
            User.objects.filter(username=f"setup-{role}").update(email=f"{role}@example.test")
            result = self.login(role, channel="email")
            self.assertTrue(result.data["verification_required"])
            self.assertNotIn("access", result.data)
        self.assertEqual(verify.call_count, 8)

    @patch("core.views.verification.start_login_verification", return_value=Response({"verification_required": True}))
    def test_doctors_and_patients_do_not_gain_the_staff_email_exception(self, verify):
        for role in ("doctor", "patient"):
            result = self.login(role, channel="email")
            self.assertTrue(result.data["verification_required"])
            self.assertNotIn("access", result.data)
        self.assertEqual(verify.call_count, 2)

    @patch("core.views.verification.issue_challenge")
    def test_password_inactive_account_and_invalid_channels_cannot_bypass_checks(self, issue):
        self.assertEqual(self.login("bhc", password="wrong").status_code, 400)
        User.objects.filter(username="setup-bhc").update(is_active=False)
        self.assertEqual(self.login("bhc").status_code, 400)
        for channel in ("unknown", [], {}, True):
            result = self.login("cho", channel=channel)
            self.assertEqual(result.status_code, 400, result.data)
            self.assertNotIn("access", result.data)
        issue.assert_not_called()

    def test_profile_can_be_updated_while_email_is_missing_and_save_reenables_verification(self):
        login = self.login("bhc")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {login.data['access']}")
        profile = StaffProfile.objects.get(user__username="setup-bhc")
        url = f"/api/staff-profiles/{profile.pk}/"
        for changes in ({"first_name": "Sample"}, {"email": "", "contact_number": "09171234567"}):
            result = self.client.patch(url, changes, format="json")
            self.assertEqual(result.status_code, 200, result.data)
        result = self.client.patch(url, {"email": "saved@example.test"}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["user"]["email"], "saved@example.test")
        self.assertFalse(result.data["user"]["email_verification_deferred"])
        self.client.credentials()
        with patch("core.views.verification.start_login_verification", return_value=Response({"verification_required": True})) as verify:
            result = self.login("bhc", channel="email")
        verify.assert_called_once()
        self.assertNotIn("access", result.data)
        self.assertTrue(result.data["verification_required"])

    def test_profile_does_not_silently_remove_an_email_after_setup(self):
        user = User.objects.get(username="setup-bhc")
        user.email = "saved@example.test"
        user.save(update_fields=["email"])
        self.client.force_authenticate(user)
        result = self.client.patch(f"/api/staff-profiles/{user.staff_profile.pk}/", {"email": ""}, format="json")
        self.assertEqual(result.status_code, 400, result.data)
        user.refresh_from_db()
        self.assertEqual(user.email, "saved@example.test")

    @patch("core.views.verification.start_login_verification", return_value=Response({"verification_required": True}))
    def test_new_accounts_do_not_inherit_the_existing_account_exception(self, verify):
        for role in self.setup_roles:
            created = User.objects.create_user(username=f"new-{role}", role=role, password=self.password, email="")
            self.assertFalse(created.email_verification_deferred)
            result = self.client.post("/api/auth/login/", {"username": created.username, "password": self.password, "channel": "email"}, format="json")
            self.assertNotIn("access", result.data)
            self.assertTrue(result.data["verification_required"])
        self.assertEqual(verify.call_count, 4)

    def test_live_deploy_can_report_that_the_email_setup_policy_is_available(self):
        result = self.client.get("/api/auth/login-options/")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result["X-MediCENA-Staff-Email-Setup"], "1")
