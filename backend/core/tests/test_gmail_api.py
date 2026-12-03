import base64
from email import policy
from email.parser import BytesParser
from io import BytesIO, StringIO
import json
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs

from django.core.cache import cache
from django.core.management import call_command
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from core.exceptions import VerificationDeliveryError
from core.models.accounts import AccountVerificationChallenge, User
from core.services import email, gmail


GMAIL_SETTINGS = dict(
    EMAIL_PROVIDER="gmail_api", EMAIL_BACKEND="django.core.mail.backends.smtp.EmailBackend",
    GMAIL_CLIENT_ID="sample-client", GMAIL_CLIENT_SECRET="sample-secret",
    GMAIL_REFRESH_TOKEN="sample-refresh", GMAIL_SENDER_EMAIL="sender@example.test",
)


def response(payload):
    result = MagicMock()
    result.__enter__.return_value.read.return_value = json.dumps(payload).encode()
    return result


def token(value="sample-access"):
    return response({"access_token": value, "token_type": "Bearer", "expires_in": 3600})


@override_settings(**GMAIL_SETTINGS)
class GmailApiTransportTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    @patch("core.services.gmail.urlopen")
    def test_every_sender_setting_is_required_before_contacting_google(self, opened):
        for field in ("GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN", "GMAIL_SENDER_EMAIL"):
            with override_settings(**{field: ""}):
                self.assertFalse(email.configured())
                with self.assertRaises(VerificationDeliveryError):
                    email.send_transactional_email("registered@example.test", "Sample", "Sample")
        opened.assert_not_called()

    @patch("core.services.email.send_mail")
    @patch("core.services.gmail.urlopen")
    def test_refresh_and_send_use_https_with_registered_recipient_and_multipart_content(self, opened, smtp):
        opened.side_effect = [token(), response({"id": "sample-message"})]
        email.send_transactional_email("registered@example.test", "Sign-in code", "Code 123456", "<strong>123456</strong>")
        auth_request, send_request = [item.args[0] for item in opened.call_args_list]
        self.assertEqual(auth_request.full_url, gmail.TOKEN_URL)
        self.assertEqual(parse_qs(auth_request.data.decode()), {
            "grant_type": ["refresh_token"], "client_id": ["sample-client"],
            "client_secret": ["sample-secret"], "refresh_token": ["sample-refresh"],
        })
        self.assertEqual(send_request.full_url, gmail.SEND_URL)
        self.assertEqual(send_request.get_header("Authorization"), "Bearer sample-access")
        payload = json.loads(send_request.data)
        message = BytesParser(policy=policy.default).parsebytes(base64.urlsafe_b64decode(payload["raw"]))
        self.assertEqual(str(message["To"]), "registered@example.test")
        self.assertEqual(str(message["From"]), "MediCENA <sender@example.test>")
        self.assertIn("123456", message.get_body(preferencelist=("plain",)).get_content())
        self.assertIn("<strong>123456</strong>", message.get_body(preferencelist=("html",)).get_content())
        self.assertTrue(all(call.kwargs["timeout"] == 15 for call in opened.call_args_list))
        smtp.assert_not_called()

    @patch("core.services.gmail.urlopen")
    def test_token_is_reused_and_new_credentials_do_not_reuse_an_old_token(self, opened):
        opened.side_effect = [token(), response({"id": "one"}), response({"id": "two"}), token("new-access"), response({"id": "three"})]
        for _ in range(2):
            email.send_transactional_email("registered@example.test", "Sample", "Sample")
        self.assertEqual(opened.call_count, 3)
        with override_settings(GMAIL_REFRESH_TOKEN="changed-refresh"):
            email.send_transactional_email("registered@example.test", "Sample", "Sample")
        self.assertEqual(opened.call_count, 5)
        self.assertEqual(opened.call_args.args[0].get_header("Authorization"), "Bearer new-access")

    @patch("core.services.gmail.urlopen")
    def test_revoked_authorization_never_sends_or_exposes_provider_body(self, opened):
        opened.side_effect = HTTPError(gmail.TOKEN_URL, 400, "Bad Request", {}, BytesIO(b'private-token-details'))
        with self.assertLogs("core.services.gmail", level="WARNING") as logs:
            with self.assertRaisesMessage(VerificationDeliveryError, "reconnect the sender") as failure:
                email.send_transactional_email("registered@example.test", "Sample", "Sample")
        self.assertEqual(opened.call_count, 1)
        for value in (str(failure.exception), str(logs.output)):
            self.assertNotIn("private-token-details", value)
            self.assertNotIn("sample-secret", value)
            self.assertNotIn("sample-refresh", value)

    @patch("core.services.gmail.urlopen")
    def test_missing_acceptance_and_network_failure_never_claim_delivery(self, opened):
        for reply in (response({}), response({"id": None}), URLError("timeout")):
            cache.clear()
            opened.side_effect = [token(), reply]
            with self.assertRaises(VerificationDeliveryError):
                email.send_transactional_email("registered@example.test", "Sample", "Sample")

    @patch("core.services.gmail.urlopen")
    def test_malformed_authorization_response_is_not_accepted(self, opened):
        for payload in (["unexpected"], {"access_token": "value", "token_type": None}, {"token_type": "Bearer"}):
            cache.clear()
            opened.side_effect = [response(payload)]
            with self.assertRaises(VerificationDeliveryError):
                gmail.access_token()

    @patch("core.services.gmail.urlopen")
    def test_unauthorized_send_clears_cached_token_for_the_next_attempt(self, opened):
        opened.side_effect = [token(), HTTPError(gmail.SEND_URL, 401, "Unauthorized", {}, None), token("new-access"), response({"id": "accepted"})]
        with self.assertLogs("core.services.gmail", level="WARNING"):
            with self.assertRaises(VerificationDeliveryError):
                email.send_transactional_email("registered@example.test", "Sample", "Sample")
        email.send_transactional_email("registered@example.test", "Sample", "Sample")
        self.assertEqual(opened.call_count, 4)
        self.assertEqual(opened.call_args.args[0].get_header("Authorization"), "Bearer new-access")

    @override_settings(SMS_PROVIDER="unisms")
    @patch("core.services.sms.unisms_account", return_value={"status": "active"})
    @patch("core.services.gmail.urlopen")
    def test_connection_check_refreshes_oauth_without_sending_or_printing_secrets(self, opened, sms):
        opened.side_effect = [token()]
        output = StringIO()
        call_command("check_delivery", connect=True, stdout=output)
        self.assertEqual(opened.call_count, 1)
        self.assertEqual(opened.call_args.args[0].full_url, gmail.TOKEN_URL)
        self.assertIn("No email sent", output.getvalue())
        for value in ("sample-secret", "sample-refresh", "sample-access"):
            self.assertNotIn(value, output.getvalue())


@override_settings(**GMAIL_SETTINGS, ALLOWED_HOSTS=["testserver"], LOGIN_VERIFICATION_REQUIRED=True)
class GmailLoginTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(username="sample-gmail", email="registered@example.test", password="Sample-password-123!", role="bhc")
        self.client = APIClient()

    def login(self):
        return self.client.post("/api/auth/login/", {"username": self.user.username, "password": "Sample-password-123!", "channel": "email"})

    @patch("core.views.verification.secrets.randbelow", return_value=123456)
    @patch("core.services.gmail.urlopen")
    def test_gmail_delivery_still_requires_the_correct_code_before_issuing_tokens(self, opened, random):
        opened.side_effect = [token(), response({"id": "accepted"})]
        result = self.login()
        self.assertEqual(result.status_code, 200, result.data)
        self.assertNotIn("access", result.data)
        self.assertTrue(result.data["verification_required"])
        challenge = AccountVerificationChallenge.objects.get()
        self.assertFalse(challenge.is_used)
        verified = self.client.post("/api/auth/verify-code/", {"challenge": str(challenge.pk), "code": "123456"})
        self.assertEqual(verified.status_code, 200, verified.data)
        self.assertIn("access", verified.data)

    @patch("core.services.gmail.urlopen", side_effect=URLError("timeout"))
    def test_gmail_failure_keeps_the_code_unusable_and_returns_an_actionable_error(self, opened):
        result = self.login()
        self.assertEqual(result.status_code, 503)
        self.assertEqual(result.data["code"], "verification_delivery_failed")
        self.assertNotIn("access", result.data)
        self.assertTrue(AccountVerificationChallenge.objects.get().is_used)

    @override_settings(PASSWORD_RESET_FRONTEND_URL="https://medicena.example")
    @patch("core.services.gmail.urlopen")
    def test_password_reset_uses_gmail_and_sends_the_public_link_to_the_registered_email(self, opened):
        opened.side_effect = [token(), response({"id": "reset-message"})]
        result = self.client.post("/api/auth/password-reset/", {
            "username": self.user.username, "email": self.user.email, "channel": "email",
        })
        self.assertEqual(result.status_code, 200, result.data)
        raw = json.loads(opened.call_args.args[0].data)["raw"]
        message = BytesParser(policy=policy.default).parsebytes(base64.urlsafe_b64decode(raw))
        self.assertEqual(str(message["To"]), self.user.email)
        self.assertIn("https://medicena.example/#reset-password?", message.get_body(preferencelist=("plain",)).get_content())
