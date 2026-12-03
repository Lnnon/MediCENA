import base64
import json
import smtplib
from io import StringIO
from datetime import timedelta
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError, URLError

from django.contrib.auth.hashers import check_password
from django.core import mail
from django.core.cache import cache
from django.core.management import call_command, CommandError
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.views.verification import registered_phone
from core.services.email import send_transactional_email
from core.exceptions import VerificationDeliveryError
from core.models.accounts import AccountVerificationChallenge, StaffProfile, User
from core.models.facilities import Facility
from core.models.notifications import NotificationPreference, SMSDelivery
from core.models.patients import PatientProfile
from core.services.notifications import create_notification
from core.services.sms import SMS_BODY, process_delivery, provider_request, refresh_delivery


@override_settings(SMS_PROVIDER="unisms", UNISMS_SECRET_KEY="test-secret", UNISMS_SENDER_ID="TestSender")
class UniSMSTransportTests(SimpleTestCase):
    def response(self, status="pending"):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps({"message": {"reference_id": "msg_test-12345678", "status": status, "fail_reason": None}}).encode()
        return response

    @patch("core.services.sms.urlopen")
    def test_unisms_request_matches_documented_auth_recipient_content_and_sender(self, opened):
        opened.return_value = self.response()
        result = provider_request(phone="09171234567", body="Sample verification message")
        request = opened.call_args.args[0]
        self.assertEqual(request.full_url, "https://unismsapi.com/api/sms")
        self.assertEqual(request.get_header("Authorization"), "Basic " + base64.b64encode(b"test-secret:").decode())
        self.assertEqual(request.get_header("User-agent"), "MediCENA/1.0")
        self.assertEqual(json.loads(request.data), {"recipient": "+639171234567", "content": "Sample verification message", "sender_id": "TestSender"})
        self.assertEqual(result, {"sid": "msg_test-12345678", "status": "queued", "error_code": ""})
        self.assertEqual(opened.call_args.kwargs["timeout"], 15)

    @patch("core.services.sms.urlopen")
    def test_status_poll_does_not_resend_and_sent_is_not_invented_as_delivered(self, opened):
        opened.return_value = self.response("sent")
        result = provider_request(provider_id="msg_test-12345678")
        request = opened.call_args.args[0]
        self.assertEqual(request.get_method(), "GET")
        self.assertTrue(request.full_url.endswith("/sms/msg_test-12345678"))
        self.assertEqual(result["status"], "sent")
        with self.assertRaises(ValueError):
            provider_request(provider_id="../../invalid")

    @patch("core.services.sms.urlopen")
    def test_account_check_uses_identified_client_and_does_not_post_sms(self, opened):
        from core.services.sms import unisms_account
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b'{"status":"active","sms_credits":10}'
        opened.return_value = response
        self.assertEqual(unisms_account()["sms_credits"], 10)
        request = opened.call_args.args[0]
        self.assertEqual(request.full_url, "https://unismsapi.com/api/account")
        self.assertEqual(request.get_method(), "GET")
        self.assertEqual(request.get_header("User-agent"), "MediCENA/1.0")


@override_settings(ALLOWED_HOSTS=["testserver"], LOGIN_VERIFICATION_REQUIRED=True,
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", EMAIL_PROVIDER="smtp",
    SMS_PROVIDER="unisms", UNISMS_SECRET_KEY="test-secret", UNISMS_SENDER_ID="TestSender",
    PASSWORD_RESET_FRONTEND_URL="https://medicena.example")
class AccountCodeWorkflowTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.password = "Original-password-123!"
        self.new_password = "Changed-password-987!"
        self.user = User.objects.create_user(username="sample-user", email="sample@example.test", password=self.password, role="bhc")
        facility = Facility.objects.create(name="Sample BHC", facility_type="bhc", address="Sample")
        StaffProfile.objects.create(user=self.user, facility=facility, position="BHC", contact_number="09171234567")

    def login(self, channel="email"):
        return self.client.post("/api/auth/login/", {"username": self.user.username, "password": self.password, "channel": channel})

    def sms_request(self, **changes):
        return self.client.post("/api/auth/password-reset/", {"username": self.user.username, "channel": "sms", "phone": "09171234567", **changes})

    @override_settings(LOGIN_VERIFICATION_REQUIRED=False)
    @patch("core.views.verification.issue_challenge")
    def test_temporary_direct_login_hides_code_options_and_never_contacts_providers(self, issue):
        options = self.client.get("/api/auth/login-options/")
        self.assertEqual(options.data, {"login_verification_required": False})
        response = self.login()
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIn("access", response.data)
        self.assertNotIn("verification_required", response.data)
        issue.assert_not_called()

    def test_email_code_is_required_hashed_single_use_and_only_then_returns_tokens(self):
        with patch("core.views.verification.secrets.randbelow", return_value=123456):
            response = self.login()
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["verification_required"])
        self.assertNotIn("access", response.data)
        self.assertEqual(mail.outbox[0].to, [self.user.email])
        self.assertIn("123456", mail.outbox[0].body)
        challenge = AccountVerificationChallenge.objects.get()
        self.assertNotEqual(challenge.code_hash, "123456")
        self.assertTrue(check_password("123456", challenge.code_hash))
        self.user.refresh_from_db()
        self.assertIsNone(self.user.last_login)
        payload = {"challenge": str(challenge.pk), "code": "123456"}
        verified = self.client.post("/api/auth/verify-code/", payload)
        self.assertEqual(verified.status_code, 200, verified.data)
        self.assertIn("access", verified.data)
        self.assertEqual(self.client.post("/api/auth/verify-code/", payload).status_code, 400)

    @patch("core.views.verification.sms_service.provider_request", return_value={"sid": "msg_test-12345678", "status": "queued"})
    def test_sms_login_sends_only_to_registered_phone_without_notification_opt_in(self, send):
        with patch("core.views.verification.secrets.randbelow", return_value=123456):
            response = self.login("sms")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertFalse(NotificationPreference.objects.exists())
        self.assertEqual(send.call_args.kwargs["phone"], "+639171234567")
        self.assertIn("123456", send.call_args.kwargs["body"])
        self.assertNotIn("123456", str(response.data))
        self.assertNotIn("access", response.data)

    def test_wrong_attempts_commit_lockout_and_expired_codes_cannot_sign_in(self):
        with patch("core.views.verification.secrets.randbelow", return_value=123456):
            self.login()
        challenge = AccountVerificationChallenge.objects.get()
        for _ in range(5):
            self.assertEqual(self.client.post("/api/auth/verify-code/", {"challenge": str(challenge.pk), "code": "000000"}).status_code, 400)
        challenge.refresh_from_db()
        self.assertEqual(challenge.attempts, 5)
        self.assertTrue(challenge.is_used)
        self.assertEqual(self.client.post("/api/auth/verify-code/", {"challenge": str(challenge.pk), "code": "123456"}).status_code, 400)
        challenge.is_used = False
        challenge.attempts = 0
        challenge.expires_at = timezone.now() - timedelta(seconds=1)
        challenge.save()
        self.assertEqual(self.client.post("/api/auth/verify-code/", {"challenge": str(challenge.pk), "code": "123456"}).status_code, 400)

    def test_resend_cooldown_and_old_code_invalidation(self):
        with patch("core.views.verification.secrets.randbelow", return_value=123456):
            initial = self.login().data
        self.assertEqual(self.client.post("/api/auth/resend-code/", {"challenge": initial["challenge"]}).data["challenge"], initial["challenge"])
        self.assertEqual(len(mail.outbox), 1)
        AccountVerificationChallenge.objects.update(created_at=timezone.now() - timedelta(seconds=61))
        with patch("core.views.verification.secrets.randbelow", return_value=654321):
            resent = self.client.post("/api/auth/resend-code/", {"challenge": initial["challenge"]})
        self.assertEqual(resent.status_code, 200, resent.data)
        self.assertEqual(len(mail.outbox), 2)
        self.assertNotEqual(initial["challenge"], resent.data["challenge"])
        self.assertEqual(self.client.post("/api/auth/verify-code/", {"challenge": initial["challenge"], "code": "123456"}).status_code, 400)
        self.assertEqual(self.client.post("/api/auth/verify-code/", {"challenge": resent.data["challenge"], "code": "654321"}).status_code, 200)

    @patch("core.views.verification.sms_service.provider_request", return_value={"sid": "msg_test-12345678", "status": "queued"})
    def test_sms_password_reset_uses_registered_phone_and_is_single_use(self, send):
        no_match = self.sms_request(phone="09170000000")
        self.assertEqual(no_match.status_code, 200)
        send.assert_not_called()
        with patch("core.views.verification.secrets.randbelow", return_value=123456):
            response = self.sms_request()
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(no_match.data["detail"], response.data["detail"])
        self.assertEqual(set(no_match.data), set(response.data))
        self.assertEqual(send.call_args.kwargs["phone"], registered_phone(self.user))
        payload = {"challenge": response.data["challenge"], "code": "123456", "password": self.new_password, "confirm_password": self.new_password}
        self.assertEqual(self.client.post("/api/auth/verify-code/", payload).status_code, 400)
        result = self.client.post("/api/auth/password-reset/confirm-sms/", payload)
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(self.client.post("/api/auth/password-reset/confirm-sms/", payload).status_code, 400)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password(self.new_password))
        self.assertFalse(self.user.check_password(self.password))

    def test_account_contact_or_password_changes_invalidate_existing_codes(self):
        with patch("core.views.verification.secrets.randbelow", return_value=123456):
            response = self.login()
        self.user.email = "changed@example.test"
        self.user.save()
        self.assertEqual(self.client.post("/api/auth/verify-code/", {"challenge": response.data["challenge"], "code": "123456"}).status_code, 400)

    @patch("core.views.verification.sms_service.provider_request", return_value={"sid": "msg_test-12345678", "status": "queued"})
    def test_patient_codes_use_patient_profile_contact_and_ignore_notification_override(self, send):
        patient = User.objects.create_user(username="sample-patient", email="patient@example.test", password=self.password, role="patient")
        PatientProfile.objects.create(user=patient, primary_facility=self.user.staff_profile.facility, contact_number="09180000000", address="Sample")
        NotificationPreference.objects.create(user=patient, sms_enabled=True, phone_number="+639190000000", consent_at=timezone.now())
        response = self.client.post("/api/auth/login/", {"username": patient.username, "password": self.password, "channel": "sms", "phone": "09190000000"})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(send.call_args.kwargs["phone"], "+639180000000")

    @patch("core.views.verification.sms_service.provider_request", return_value={"sid": "msg_test-12345678", "status": "queued"})
    def test_weak_reset_password_does_not_consume_valid_sms_code(self, send):
        with patch("core.views.verification.secrets.randbelow", return_value=123456):
            response = self.sms_request()
        payload = {"challenge": response.data["challenge"], "code": "123456", "password": "12345678", "confirm_password": "12345678"}
        self.assertEqual(self.client.post("/api/auth/password-reset/confirm-sms/", payload).status_code, 400)
        self.assertFalse(AccountVerificationChallenge.objects.get().is_used)
        payload.update(password=self.new_password, confirm_password=self.new_password)
        self.assertEqual(self.client.post("/api/auth/password-reset/confirm-sms/", payload).status_code, 200)

    @patch("core.views.verification.email_service.send_transactional_email", side_effect=VerificationDeliveryError("Delivery rejected"))
    def test_email_delivery_failure_never_activates_code_or_issues_tokens(self, send):
        response = self.login()
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.data["code"], "verification_delivery_failed")
        self.assertEqual(response.data["detail"], "Delivery rejected")
        self.assertNotIn("access", response.data)
        self.assertTrue(AccountVerificationChallenge.objects.get().is_used)

    @override_settings(SMS_PROVIDER="disabled")
    def test_unconfigured_sms_never_claims_success_or_issues_tokens(self):
        response = self.login("sms")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.data["code"], "verification_delivery_failed")
        self.assertIn("SMS delivery is not configured", response.data["detail"])
        self.assertNotIn("access", response.data)
        self.assertEqual(self.sms_request().status_code, 503)

    @patch("core.views.verification.sms_service.provider_request", side_effect=URLError("timeout"))
    def test_uncertain_sms_submission_keeps_challenge_unusable(self, send):
        self.assertEqual(self.login("sms").status_code, 503)
        self.assertTrue(AccountVerificationChallenge.objects.get().is_used)
        self.assertEqual(send.call_count, 1)

    @patch("core.services.sms.provider_request", return_value={"sid": "msg_test-12345678", "status": "queued"})
    def test_notification_outbox_supports_unisms_and_does_not_send_twice(self, send):
        NotificationPreference.objects.create(user=self.user, sms_enabled=True, consent_at=timezone.now(), phone_number="+639171234567")
        notification = create_notification(self.user, notification_type="system", title="Sample update", message="Sample clinical detail", target_page="notifications")
        delivery = notification.sms_delivery
        process_delivery(delivery.pk)
        process_delivery(delivery.pk)
        self.assertEqual(send.call_count, 1)
        self.assertNotIn("Sample clinical detail", send.call_args.kwargs.get("body", SMS_BODY))
        delivery.refresh_from_db()
        self.assertEqual(delivery.provider, "unisms")
        self.assertEqual(delivery.status, "queued")
        send.return_value = {"sid": "msg_test-12345678", "status": "sent"}
        refresh_delivery(delivery.pk)
        self.assertEqual(SMSDelivery.objects.get().status, "sent")


@override_settings(EMAIL_PROVIDER="smtp", EMAIL_BACKEND="django.core.mail.backends.smtp.EmailBackend",
    EMAIL_HOST="smtp.gmail.com", EMAIL_HOST_USER="sender@example.test", EMAIL_HOST_PASSWORD="test-app-password",
    DEFAULT_FROM_EMAIL="sender@example.test", EMAIL_USE_TLS=True, EMAIL_USE_SSL=False,
    RESEND_API_KEY="stale-resend-key", RESEND_FROM_EMAIL="old@example.test")
class EmailTransportTests(SimpleTestCase):
    @patch("core.services.email.urlopen")
    @patch("core.services.email.send_mail", return_value=1)
    def test_gmail_smtp_is_used_even_if_old_resend_settings_exist(self, send, opened):
        send_transactional_email("registered@example.test", "Sample verification", "Sample body")
        send.assert_called_once()
        self.assertEqual(send.call_args.args[2:4], ("sender@example.test", ["registered@example.test"]))
        opened.assert_not_called()

    @patch("core.services.email.send_mail", side_effect=smtplib.SMTPAuthenticationError(535, b"bad credential"))
    def test_smtp_authentication_error_is_actionable_and_not_success(self, send):
        with self.assertRaisesMessage(VerificationDeliveryError, "Gmail app password"):
            send_transactional_email("registered@example.test", "Sample", "Sample")

    @patch("core.services.email.send_mail", return_value=0)
    def test_mail_backend_must_confirm_acceptance(self, send):
        with self.assertRaises(VerificationDeliveryError):
            send_transactional_email("registered@example.test", "Sample", "Sample")

    @override_settings(SMS_PROVIDER="unisms", UNISMS_SECRET_KEY="test-secret", UNISMS_SENDER_ID="TestSender")
    @patch("core.management.commands.check_delivery.get_connection")
    @patch("core.services.sms.unisms_account", return_value={"status": "active", "sms_credits": 10})
    @patch("core.services.sms.provider_request")
    @patch("core.services.email.send_mail")
    def test_connection_check_authenticates_both_without_sending_or_printing_secrets(self, send_email, send_sms, account, connection):
        output = StringIO()
        call_command("check_delivery", connect=True, stdout=output)
        connection.return_value.open.assert_called_once()
        account.assert_called_once()
        send_email.assert_not_called()
        send_sms.assert_not_called()
        for secret in ("test-secret", "test-app-password", "stale-resend-key"):
            self.assertNotIn(secret, output.getvalue())

    @override_settings(SMS_PROVIDER="unisms", UNISMS_SECRET_KEY="test-secret", UNISMS_SENDER_ID="TestSender")
    @patch("core.management.commands.check_delivery.get_connection")
    @patch("core.services.sms.unisms_account", return_value={"status": "active", "sms_credits": 10})
    def test_connection_check_reports_smtp_failure_and_still_checks_unisms(self, account, connection):
        connection.return_value.open.side_effect = smtplib.SMTPServerDisconnected("closed")
        with self.assertRaisesMessage(CommandError, "email"):
            call_command("check_delivery", connect=True, stdout=StringIO(), stderr=StringIO())
        account.assert_called_once()
