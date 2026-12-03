from types import SimpleNamespace
from unittest.mock import patch

from django.core import mail
from django.core.cache import cache
from django.core.exceptions import DisallowedHost
from django.test import RequestFactory, SimpleTestCase, override_settings
from rest_framework.test import APITestCase

from core.models.accounts import User
from core.serializers.medicines import PatientMedicineRequestSerializer
from core.views.password_reset import password_reset_frontend_url
from mediflow.network import local_development_hosts


class LocalNetworkTests(SimpleTestCase):
    @patch("mediflow.network.socket.getaddrinfo")
    @patch("mediflow.network.socket.getfqdn", return_value="clinic-pc.local")
    @patch("mediflow.network.socket.gethostname", return_value="CLINIC-PC")
    def test_local_hosts_follow_the_computers_current_address(self, _hostname, _fqdn, addresses):
        addresses.return_value = [(None, None, None, None, ("192.168.50.12", 0))]
        initial = local_development_hosts()
        self.assertIn("clinic-pc", initial)
        self.assertIn("clinic-pc.local", initial)
        self.assertIn("192.168.50.12", initial)
        self.assertNotIn("*", initial)
        addresses.return_value = [(None, None, None, None, ("192.168.80.25", 0))]
        updated = local_development_hosts()
        self.assertIn("192.168.80.25", updated)
        self.assertNotIn("192.168.50.12", updated)

    @patch("mediflow.network.socket.getaddrinfo", side_effect=OSError)
    def test_dns_failure_still_allows_localhost(self, _addresses):
        self.assertIn("127.0.0.1", local_development_hosts())

    @override_settings(DEBUG=True, PASSWORD_RESET_FRONTEND_URL="", ALLOWED_HOSTS=["192.168.50.12"])
    def test_untrusted_host_cannot_be_used_in_a_reset_link(self):
        request = RequestFactory().get("/api/", HTTP_HOST="attacker.example:5173")
        with self.assertRaises(DisallowedHost):
            password_reset_frontend_url(request)

    @override_settings(ALLOWED_HOSTS=["192.168.50.12"])
    def test_uploaded_prescription_uses_the_browser_host_and_port(self):
        request = RequestFactory().get("/api/", HTTP_HOST="192.168.50.12:5173")
        medicine_request = SimpleNamespace(prescription=SimpleNamespace(url="/media/prescriptions/example.pdf"))
        serializer = PatientMedicineRequestSerializer(context={"request": request})
        self.assertEqual(serializer.get_prescription_url(medicine_request),
                         "http://192.168.50.12:5173/media/prescriptions/example.pdf")


@override_settings(
    DEBUG=True, PASSWORD_RESET_FRONTEND_URL="", ALLOWED_HOSTS=["192.168.50.12"],
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", EMAIL_PROVIDER="smtp",
)
class PasswordResetNetworkTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="network-reset", email="network@example.test", password="Sample-password-987!",
        )

    def request_link(self):
        return self.client.post("/api/auth/password-reset/", {
            "username": self.user.username, "email": self.user.email,
        }, HTTP_HOST="192.168.50.12:5173", HTTP_ORIGIN="https://attacker.example",
            HTTP_X_FORWARDED_HOST="attacker.example")

    def test_lan_reset_email_follows_validated_host_ignoring_untrusted_headers(self):
        self.assertEqual(self.request_link().status_code, 200)
        self.assertIn("http://192.168.50.12:5173/#reset-password?", mail.outbox[0].body)
        self.assertNotIn("attacker.example", mail.outbox[0].body)

    @override_settings(DEBUG=False, PASSWORD_RESET_FRONTEND_URL="https://medicena.example")
    def test_configured_public_frontend_takes_priority(self):
        self.assertEqual(self.request_link().status_code, 200)
        self.assertIn("https://medicena.example/#reset-password?", mail.outbox[0].body)
        self.assertNotIn("192.168.50.12", mail.outbox[0].body)

    @override_settings(DEBUG=False)
    def test_production_does_not_derive_reset_urls_from_request_headers(self):
        self.assertEqual(self.request_link().status_code, 503)
        self.assertFalse(mail.outbox)
