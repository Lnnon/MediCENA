from django.test import override_settings
from rest_framework.test import APITestCase

from core.models.facilities import Facility
from core.models.patients import PatientProfile
from core.models.accounts import User


@override_settings(ALLOWED_HOSTS=["testserver"])
class PatientAccountTests(APITestCase):
    endpoint = "/api/auth/patient-profile/"

    @classmethod
    def setUpTestData(cls):
        facility = Facility.objects.create(name="Cotta BHC", facility_type="bhc", address="Cotta")
        cls.patient = User.objects.create_user(
            username="patient-profile", first_name="Kyle James", last_name="Ramos", role="patient", email="old@example.test",
        )
        cls.profile = PatientProfile.objects.create(
            user=cls.patient, primary_facility=facility, barangay="Cotta", address="Private address", contact_number="09171234567",
            date_of_birth="2000-12-02", sex="Male", civil_status="Married", philhealth_status="Member", philhealth_id="012345678901",
        )
        cls.other = User.objects.create_user(username="other-patient-profile", role="patient", first_name="Other", last_name="Patient")
        cls.other_profile = PatientProfile.objects.create(user=cls.other, primary_facility=facility, address="Other address")
        cls.doctor = User.objects.create_user(username="patient-profile-doctor", role="doctor")

    def test_requires_patient_login_and_an_existing_patient_profile(self):
        self.assertEqual(self.client.get(self.endpoint).status_code, 401)
        self.assertEqual(self.client.patch(self.endpoint, {"first_name": "Test"}).status_code, 401)
        self.client.force_authenticate(self.doctor)
        self.assertEqual(self.client.get(self.endpoint).status_code, 403)
        self.assertEqual(self.client.patch(self.endpoint, {"first_name": "Test"}).status_code, 403)
        missing_profile = User.objects.create_user(username="patient-without-profile", role="patient")
        self.client.force_authenticate(missing_profile)
        self.assertEqual(self.client.get(self.endpoint).status_code, 404)

    def test_only_returns_the_current_patient_account_fields(self):
        self.client.force_authenticate(self.patient)
        response = self.client.get(f"{self.endpoint}?user_id={self.other.pk}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(set(response.data), {
            "id", "user", "contact_number", "date_of_birth", "sex", "civil_status", "barangay", "municipality",
            "philhealth_status", "philhealth_id",
        })
        self.assertEqual(response.data["id"], self.profile.pk)
        self.assertEqual(response.data["user"]["id"], self.patient.pk)
        self.assertEqual(response.data["barangay"], "Cotta")
        self.assertEqual(response.data["municipality"], "Lucena City")
        self.assertEqual(response.data["date_of_birth"], "2000-12-02")
        self.assertEqual(response.data["sex"], "Male")
        self.assertEqual(response.data["civil_status"], "Married")
        self.assertEqual(response.data["philhealth_status"], "Member")
        self.assertEqual(response.data["philhealth_id"], "012345678901")
        self.assertIn("no-store", response["Cache-Control"])
        self.assertNotIn("password", response.data["user"])
        self.client.force_authenticate(self.other)
        own_profile = self.client.get(f"{self.endpoint}?user_id={self.patient.pk}")
        self.assertEqual(own_profile.data["id"], self.other_profile.pk)
        self.assertEqual(own_profile.data["philhealth_id"], "")

    def test_saves_account_and_contact_details_and_preserves_other_records(self):
        self.client.force_authenticate(self.patient)
        response = self.client.patch(self.endpoint, {
            "first_name": " Kyle James ", "last_name": " Reyes ", "email": "new@example.test", "contact_number": "09981234567",
        }, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["user"]["first_name"], "Kyle James")
        self.assertEqual(response.data["user"]["last_name"], "Reyes")
        self.assertEqual(response.data["philhealth_id"], "012345678901")
        self.patient.refresh_from_db()
        self.profile.refresh_from_db()
        self.other.refresh_from_db()
        self.assertEqual(self.patient.email, "new@example.test")
        self.assertEqual(self.patient.username, "patient-profile")
        self.assertEqual(self.patient.role, "patient")
        self.assertEqual(self.profile.contact_number, "09981234567")
        self.assertEqual(self.profile.address, "Private address")
        self.assertEqual(self.profile.barangay, "Cotta")
        self.assertEqual(self.other.last_name, "Patient")
        self.assertEqual(self.client.get(self.endpoint).data["contact_number"], "09981234567")
        self.assertEqual(self.client.get("/api/auth/me/").data["last_name"], "Reyes")
        self.assertEqual(self.client.patch(self.endpoint, {"email": "", "contact_number": ""}, format="json").status_code, 200)

    def test_rejects_invalid_details_and_protected_fields_without_partial_saves(self):
        self.client.force_authenticate(self.patient)
        for changes in (
            {"email": "invalid email"}, {"first_name": ""}, {"last_name": "x" * 151},
            {"contact_number": "09abc"}, {"contact_number": "123456789012"},
            {"role": "cho"}, {"username": "new-username"}, {"is_active": False},
            {"id": self.other_profile.pk}, {"user": {"id": self.other.pk}},
            {"primary_facility": 999}, {"date_of_birth": "2000-01-01"},
            {"sex": "Female"}, {"civil_status": "Single"}, {"philhealth_status": "None"}, {"philhealth_id": "987654321012"},
            {"barangay": "Other barangay"}, {"municipality": "Other municipality"},
        ):
            response = self.client.patch(self.endpoint, {"first_name": "Changed", **changes}, format="json")
            self.assertEqual(response.status_code, 400, response.data)
            self.patient.refresh_from_db()
            self.assertEqual(self.patient.first_name, "Kyle James")
        self.assertEqual(self.client.patch(f"/api/patient-profiles/{self.other_profile.pk}/", {"contact_number": "09981234567"}).status_code, 403)
