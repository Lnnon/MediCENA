from importlib import import_module
from types import SimpleNamespace

from django.apps import apps
from django.db import connection
from django.test import override_settings
from rest_framework.test import APITestCase

from core.models.accounts import StaffProfile, StaffRegistration, User
from core.models.facilities import Facility


@override_settings(ALLOWED_HOSTS=["testserver"])
class ProfileRegistrationTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.bhc = Facility.objects.create(name="Cotta BHC", facility_type="bhc", address="Cotta")
        cls.cho = Facility.objects.create(name="Lucena City Health Office", facility_type="cho", address="Lucena City")
        cls.user = User.objects.create_user(
            username="registered-bhc", first_name="Juan Miguel D.", last_name="Dela Cruz",
            email="bhc@example.test", role="bhc",
        )
        cls.profile = StaffProfile.objects.create(
            user=cls.user, facility=cls.bhc, given_name="Juan Miguel", middle_initial="D",
            position="Barangay Health Worker", barangay_designation="Cotta", contact_number="09171234567",
        )
        cls.registration = StaffRegistration.objects.create(
            account=cls.user, first_name="Juan Miguel", middle_initial="D", last_name="Dela Cruz",
            full_name="Juan Miguel D. Dela Cruz", staff_id_number="COTTA-123",
            role="bhc", office="Cotta Health Services", barangay_designation="Cotta",
            contact_number="09171234567", email=cls.user.email, username=cls.user.username,
        )
        cls.other = User.objects.create_user(
            username="legacy-doctor", first_name="Alexandria Maria", last_name="Santos",
            email="doctor@example.test", role="doctor",
        )
        cls.other_profile = StaffProfile.objects.create(user=cls.other, facility=cls.cho, position="Doctor")
        cls.admin = User.objects.create_user(username="profile-admin", role="cho")
        cls.patient = User.objects.create_user(username="profile-patient", role="patient")

    def setUp(self):
        self.client.force_authenticate(self.user)
        self.url = f"/api/staff-profiles/{self.profile.pk}/"

    def test_profile_returns_separate_names_and_registration_identity(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["given_name"], "Juan Miguel")
        self.assertEqual(response.data["middle_initial"], "D")
        self.assertEqual(response.data["user"]["first_name"], "Juan Miguel D.")
        self.assertEqual(response.data["staff_id_number"], "COTTA-123")
        self.assertEqual(response.data["office"], "Cotta Health Services")
        for key in ("id_photo", "face_photo", "password_hash", "password"):
            self.assertNotIn(key, response.data)
            self.assertNotIn(key, response.data["user"])

    def test_compound_first_name_and_initial_survive_save_and_reload(self):
        response = self.client.patch(self.url, {
            "first_name": "Mary Jane", "middle_initial": "q", "last_name": "Del Rosario",
        }, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["given_name"], "Mary Jane")
        self.assertEqual(response.data["middle_initial"], "Q")
        self.assertEqual(response.data["user"]["first_name"], "Mary Jane Q.")
        response = self.client.patch(self.url, {"contact_number": "09981234567"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        reloaded = self.client.get(self.url).data
        self.assertEqual(reloaded["given_name"], "Mary Jane")
        self.assertEqual(reloaded["middle_initial"], "Q")
        self.assertEqual(reloaded["user"]["first_name"], "Mary Jane Q.")
        self.registration.refresh_from_db()
        self.assertEqual(self.registration.first_name, "Juan Miguel")
        self.assertEqual(self.registration.middle_initial, "D")

    def test_clearing_middle_initial_keeps_the_entire_first_name(self):
        response = self.client.patch(self.url, {"middle_initial": ""}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["given_name"], "Juan Miguel")
        self.assertEqual(response.data["middle_initial"], "")
        self.assertEqual(response.data["user"]["first_name"], "Juan Miguel")

    def test_first_name_only_patch_preserves_existing_initial(self):
        response = self.client.patch(self.url, {"first_name": "Juan Paulo"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["user"]["first_name"], "Juan Paulo D.")
        self.assertEqual(response.data["middle_initial"], "D")

    def test_invalid_name_parts_do_not_partially_update_account(self):
        for changes in (
            {"middle_initial": "12"}, {"middle_initial": "1"}, {"middle_initial": "."},
            {"middle_initial": "AB"}, {"middle_initial": "Q."}, {"first_name": ""},
            {"last_name": ""}, {"first_name": "A" * 150, "middle_initial": "Q"},
            {"middle_initial": "Q", "middle_name": "Maria"},
        ):
            response = self.client.patch(self.url, {"email": "changed@example.test", **changes}, format="json")
            self.assertEqual(response.status_code, 400, response.data)
            self.user.refresh_from_db()
            self.assertEqual(self.user.email, "bhc@example.test")
            self.assertEqual(self.user.first_name, "Juan Miguel D.")

    def test_middle_initial_accepts_a_unicode_letter(self):
        response = self.client.patch(self.url, {"middle_initial": "ñ"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["middle_initial"], "Ñ")
        self.assertEqual(response.data["user"]["first_name"], "Juan Miguel Ñ.")

    def test_registration_identity_cannot_be_changed_through_profile(self):
        response = self.client.patch(self.url, {
            "staff_id_number": "OTHER-ID", "office": "Other Office", "given_name": "Wrong name",
        }, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["staff_id_number"], "COTTA-123")
        self.assertEqual(response.data["office"], "Cotta Health Services")
        self.assertEqual(response.data["given_name"], "Juan Miguel")
        self.registration.refresh_from_db()
        self.assertEqual(self.registration.staff_id_number, "COTTA-123")
        self.assertEqual(self.registration.office, "Cotta Health Services")

    def test_other_staff_and_patient_cannot_read_registration_identity(self):
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(self.url).status_code, 404)
        self.assertEqual(self.client.patch(self.url, {"middle_initial": "X"}).status_code, 404)
        self.client.force_authenticate(self.patient)
        self.assertEqual(self.client.get(self.url).status_code, 403)

    def test_legacy_account_keeps_compound_given_name_without_guessing(self):
        self.client.force_authenticate(self.other)
        url = f"/api/staff-profiles/{self.other_profile.pk}/"
        response = self.client.get(url)
        self.assertEqual(response.data["given_name"], "Alexandria Maria")
        self.assertEqual(response.data["middle_initial"], "")
        self.assertEqual(response.data["staff_id_number"], "")
        self.assertEqual(response.data["office"], "")
        response = self.client.patch(url, {
            "first_name": "Alexandria Maria", "middle_initial": "", "email": "legacy@example.test",
        }, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["user"]["first_name"], "Alexandria Maria")

    def test_legacy_middle_name_api_preserves_full_name(self):
        response = self.client.patch(self.url, {
            "first_name": "Alexandria", "middle_name": "Maria",
        }, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["user"]["first_name"], "Alexandria Maria")
        self.assertEqual(response.data["given_name"], "Alexandria Maria")
        self.assertEqual(response.data["middle_initial"], "")

    def test_admin_create_supports_middle_initial(self):
        self.client.force_authenticate(self.admin)
        response = self.client.post("/api/staff-profiles/", {
            "first_name": "Anna Maria", "middle_initial": "m", "last_name": "Santos",
            "username": "new-pharmacist", "email": "pharmacist@example.test",
            "password": "Profile-test-934!", "position": "Pharmacist",
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["given_name"], "Anna Maria")
        self.assertEqual(response.data["middle_initial"], "M")
        self.assertEqual(response.data["user"]["first_name"], "Anna Maria M.")
        response = self.client.post("/api/staff-profiles/", {
            "middle_initial": "Q", "last_name": "Santos", "username": "initial-only",
            "email": "initial-only@example.test", "password": "Profile-test-934!", "position": "Pharmacist",
        }, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(User.objects.filter(username="initial-only").exists())

    def test_migration_restores_registration_names_without_changing_account_names(self):
        StaffProfile.objects.filter(pk=self.profile.pk).update(given_name="", middle_initial="")
        import_module("core.migrations.0046_staff_profile_names").backfill_names(apps, SimpleNamespace(connection=connection))
        self.profile.refresh_from_db()
        self.other_profile.refresh_from_db()
        self.user.refresh_from_db()
        self.assertEqual(self.profile.given_name, "Juan Miguel")
        self.assertEqual(self.profile.middle_initial, "D")
        self.assertEqual(self.other_profile.given_name, "Alexandria Maria")
        self.assertEqual(self.other_profile.middle_initial, "")
        self.assertEqual(self.user.first_name, "Juan Miguel D.")

    def test_migration_preserves_changed_names_and_names_ending_in_initial(self):
        self.user.first_name = "Juan Q."
        self.user.save(update_fields=["first_name"])
        self.registration.first_name = "Juan Q."
        self.registration.middle_initial = ""
        self.registration.save(update_fields=["first_name", "middle_initial"])
        import_module("core.migrations.0046_staff_profile_names").backfill_names(apps, SimpleNamespace(connection=connection))
        self.profile.refresh_from_db()
        self.assertEqual(self.profile.given_name, "Juan Q.")
        self.assertEqual(self.profile.middle_initial, "")
        self.user.first_name = "Current Changed Name"
        self.user.save(update_fields=["first_name"])
        import_module("core.migrations.0046_staff_profile_names").backfill_names(apps, SimpleNamespace(connection=connection))
        self.profile.refresh_from_db()
        self.assertEqual(self.profile.given_name, "Current Changed Name")
        self.assertEqual(self.profile.middle_initial, "")
