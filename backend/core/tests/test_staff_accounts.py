from datetime import timedelta
from io import BytesIO
from urllib.parse import parse_qs, urlsplit
from unittest.mock import patch

from django.contrib.auth.hashers import check_password
from django.contrib.auth.tokens import default_token_generator
from django.core import mail
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image
from rest_framework.test import APITestCase

from core.models.accounts import StaffActivity, StaffProfile, StaffRegistration, User


class StaffRegistrationTests(APITestCase):
    password = "G8E5!l0B-test#r"

    def setUp(self):
        cache.clear()
        self.cho = User.objects.create_user(username="cho-review", password=self.password, role=User.Role.CHO)
        self.doctor = User.objects.create_user(username="doctor-review", password=self.password, role=User.Role.DOCTOR)

    def apply(self, **overrides):
        image = BytesIO()
        Image.new("RGB", (320, 200), "white").save(image, "PNG")
        face = BytesIO()
        Image.new("RGB", (400, 500), "tan").save(face, "PNG")
        payload = {
            "first_name": "Sample Jane",
            "middle_initial": "q",
            "last_name": "Dela Cruz",
            "staff_id_number": "CHO-TEST-1234",
            "role": "bhc",
            "office": "City Health Office",
            "barangay_designation": "Cotta",
            "contact_number": "09171234567",
            "email": "applicant@example.com",
            "username": "Staff.Test",
            "password": self.password,
            "confirm_password": self.password,
            "id_photo": SimpleUploadedFile("test.png", image.getvalue(), content_type="image/png"),
            "face_photo": SimpleUploadedFile("face.png", face.getvalue(), content_type="image/png"),
        }
        return self.client.post("/api/auth/register-staff/", {**payload, **overrides}, format="multipart")

    @override_settings(LOGIN_VERIFICATION_REQUIRED=True)
    def test_cho_verifies_private_application_and_enables_login(self):
        self.assertEqual(self.apply().status_code, 201)
        self.assertEqual(self.apply(staff_id_number=" cho-test-1234 ").status_code, 400)
        application = StaffRegistration.objects.get()
        self.assertNotEqual(application.password_hash, self.password)
        self.assertTrue(check_password(self.password, application.password_hash))
        self.assertFalse(User.objects.filter(username="staff.test").exists())
        login = {"username": "staff.test", "password": self.password}
        self.assertEqual(self.client.post("/api/auth/login/", login).status_code, 400)
        queue = "/api/staff-registrations/"
        photo = f"{queue}{application.pk}/id-photo/"
        face_photo = f"{queue}{application.pk}/face-photo/"
        approve = f"{queue}{application.pk}/approve/"

        self.assertEqual(self.client.get(photo).status_code, 401)
        self.assertEqual(self.client.get(face_photo).status_code, 401)
        self.assertEqual(self.client.get("/api/auth/face-photo/").status_code, 401)
        self.client.force_authenticate(self.doctor)
        self.assertEqual(self.client.get(queue).status_code, 403)
        self.assertEqual(self.client.get(photo).status_code, 403)
        self.assertEqual(self.client.get(face_photo).status_code, 403)
        self.assertEqual(self.client.get("/api/auth/face-photo/").status_code, 404)
        self.assertEqual(self.client.post(approve).status_code, 403)

        self.client.force_authenticate(self.cho)
        pending = self.client.get(queue).data
        self.assertEqual([row["username"] for row in pending], ["staff.test"])
        self.assertEqual(pending[0]["full_name"], "Sample Jane Q. Dela Cruz")
        self.assertEqual(pending[0]["middle_initial"], "Q")
        self.assertNotIn("password_hash", pending[0])
        self.assertNotIn("id_photo", pending[0])
        self.assertNotIn("face_photo", pending[0])
        self.assertTrue(pending[0]["has_face_photo"])
        response = self.client.get(photo)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "image/jpeg")
        self.assertIn("no-store", response["Cache-Control"])
        self.assertTrue(response.content.startswith(b"\xff\xd8"))
        response = self.client.get(face_photo)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "image/jpeg")
        self.assertIn("no-store", response["Cache-Control"])
        saved_face = response.content
        self.assertTrue(saved_face.startswith(b"\xff\xd8"))

        response = self.client.post(approve)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertNotIn("face_photo", response.data)
        self.assertEqual(self.client.post(approve).status_code, 409)
        self.assertEqual(self.client.get(queue).data, [])
        self.assertEqual(self.client.get(photo).status_code, 404)
        self.assertEqual(self.client.get(face_photo).status_code, 404)
        self.assertTrue(any(row["user"]["username"] == "staff.test" for row in self.client.get("/api/staff-profiles/").data))
        application.refresh_from_db()
        self.assertIsNone(application.id_photo)
        self.assertIsNone(application.face_photo)
        self.assertEqual(application.password_hash, "")
        profile = StaffProfile.objects.get(user=application.account)
        self.assertEqual(profile.user.first_name, "Sample Jane Q.")
        self.assertEqual(profile.user.last_name, "Dela Cruz")
        self.assertEqual(profile.barangay_designation, "Cotta")
        self.assertEqual(profile.facility.facility_type, "bhc")
        profile_response = self.client.get(f"/api/staff-profiles/{profile.pk}/")
        self.assertEqual(profile_response.data["facility_detail"]["id"], profile.facility_id)
        self.assertEqual(profile_response.data["facility_detail"]["name"], profile.facility.name)
        self.assertEqual(profile_response.data["given_name"], "Sample Jane")
        self.assertEqual(profile_response.data["middle_initial"], "Q")
        self.assertEqual(profile_response.data["staff_id_number"], "CHO-TEST-1234")
        self.assertEqual(profile_response.data["office"], "City Health Office")
        self.assertEqual(bytes(profile.face_photo), saved_face)
        self.client.force_authenticate(application.account)
        own_photo = self.client.get("/api/auth/face-photo/")
        self.assertEqual(own_photo.status_code, 200)
        self.assertEqual(own_photo.content, saved_face)
        self.assertIn("no-store", own_photo["Cache-Control"])
        self.client.force_authenticate(self.doctor)
        self.assertEqual(self.client.get("/api/auth/face-photo/").status_code, 404)
        self.assertEqual(application.approved_by, self.cho)
        self.assertTrue(StaffActivity.objects.filter(actor=self.cho, action="verified", object_id=profile.pk).exists())
        self.client.force_authenticate(None)
        response = self.client.post("/api/auth/login/", login)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["verification_required"])
        self.assertIn("challenge", response.data)
        self.assertNotIn("access", response.data)

    def test_face_photo_is_required_and_invalid_files_are_rejected(self):
        response = self.apply(face_photo="")
        self.assertEqual(response.status_code, 400)
        self.assertIn("face_photo", response.data)
        for content in (b"not an image", b"x" * (8 * 1024 * 1024 + 1)):
            response = self.apply(face_photo=SimpleUploadedFile("face.jpg", content, content_type="image/jpeg"))
            self.assertEqual(response.status_code, 400)
            self.assertIn("face_photo", response.data)
        image = BytesIO()
        Image.new("RGB", (150, 300), "tan").save(image, "PNG")
        response = self.apply(face_photo=SimpleUploadedFile("small.png", image.getvalue(), content_type="image/png"))
        self.assertEqual(response.status_code, 400)
        self.assertIn("face_photo", response.data)
        self.assertFalse(StaffRegistration.objects.exists())

    def test_face_photo_reencoding_limits_dimensions_and_removes_metadata(self):
        image = BytesIO()
        exif = Image.Exif()
        exif[270] = "private camera metadata"
        Image.new("RGB", (1800, 2400), "tan").save(image, "JPEG", exif=exif)
        response = self.apply(face_photo=SimpleUploadedFile("face.jpg", image.getvalue(), content_type="image/jpeg"))
        self.assertEqual(response.status_code, 201)
        with Image.open(BytesIO(bytes(StaffRegistration.objects.get().face_photo))) as stored:
            self.assertEqual(stored.format, "JPEG")
            self.assertLessEqual(max(stored.size), 1024)
            self.assertFalse(stored.getexif())

    def test_legacy_application_without_face_photo_can_still_be_reviewed(self):
        self.assertEqual(self.apply().status_code, 201)
        application = StaffRegistration.objects.get()
        application.face_photo = None
        application.save(update_fields=["face_photo"])
        self.client.force_authenticate(self.cho)
        self.assertFalse(self.client.get("/api/staff-registrations/").data[0]["has_face_photo"])
        self.assertEqual(self.client.get(f"/api/staff-registrations/{application.pk}/face-photo/").status_code, 404)
        self.assertEqual(self.client.post(f"/api/staff-registrations/{application.pk}/approve/").status_code, 200)
        application.refresh_from_db()
        self.assertIsNone(StaffProfile.objects.get(user=application.account_id).face_photo)

    def test_rejects_elevated_role_wrong_password_confirmation_and_invalid_photo(self):
        for overrides in [
            {"role": "cho"},
            {"confirm_password": "different"},
            {"barangay_designation": "Invalid Barangay"},
            {"last_name": ""},
            {"middle_initial": "2"},
            {"id_photo": SimpleUploadedFile("fake.png", b"not a photo", content_type="image/png")},
        ]:
            self.assertEqual(self.apply(**overrides).status_code, 400)
        self.assertFalse(StaffRegistration.objects.exists())

    def test_approves_registration_from_client_using_full_name(self):
        response = self.apply(first_name="", middle_initial="", last_name="", full_name="Sample Applicant")
        self.assertEqual(response.status_code, 201)
        self.client.force_authenticate(self.cho)
        application = StaffRegistration.objects.get()
        response = self.client.post(f"/api/staff-registrations/{application.pk}/approve/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["user"]["first_name"], "Sample")
        self.assertEqual(response.data["user"]["last_name"], "Applicant")
        self.assertEqual(response.data["given_name"], "Sample")
        self.assertEqual(response.data["middle_initial"], "")


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    RESEND_API_KEY="",
    RESEND_FROM_EMAIL="",
    PASSWORD_RESET_FRONTEND_URL="https://medicena.example",
)
class PasswordResetTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.password = "Do!not-use-me-91"
        self.new_password = "Br!ght-57-TEST@"
        self.user = User.objects.create_user(
            username="reset-me", email="registered@example.com", password=self.password, role=User.Role.DOCTOR,
        )

    def request_link(self):
        response = self.client.post("/api/auth/password-reset/", {
            "username": self.user.username, "email": self.user.email,
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, [self.user.email])
        link = mail.outbox[0].body.splitlines()[1]
        self.assertTrue(link.startswith("https://medicena.example/#reset-password?"))
        params = parse_qs(urlsplit(link).fragment.split("?", 1)[1])
        return response.data, {key: values[0] for key, values in params.items()}

    def test_reset_only_uses_registered_email_and_link_is_single_use(self):
        request = {"username": self.user.username, "email": "different@example.com"}
        no_match = self.client.post("/api/auth/password-reset/", request)
        self.assertEqual(no_match.status_code, 200)
        self.assertFalse(mail.outbox)
        message, link = self.request_link()
        self.assertEqual(message, no_match.data)
        confirm = "/api/auth/password-reset/confirm/"
        payload = {**link, "password": self.new_password, "confirm_password": self.new_password}
        self.assertEqual(self.client.post(confirm, {**payload, "token": "invalid"}).status_code, 400)
        self.assertEqual(self.client.post(confirm, payload).status_code, 200)
        self.assertEqual(self.client.post(confirm, payload).status_code, 400)
        self.user.refresh_from_db()
        self.assertFalse(self.user.check_password(self.password))
        self.assertTrue(self.user.check_password(self.new_password))
        self.assertEqual(self.client.post("/api/auth/login/", {"username": self.user.username, "password": self.new_password}).status_code, 200)

    def test_expired_reset_link_is_rejected(self):
        then = default_token_generator._now() - timedelta(minutes=31)
        with patch.object(default_token_generator, "_now", return_value=then):
            _, link = self.request_link()
        response = self.client.post("/api/auth/password-reset/confirm/", {
            **link, "password": self.new_password, "confirm_password": self.new_password,
        })
        self.assertEqual(response.status_code, 400)
