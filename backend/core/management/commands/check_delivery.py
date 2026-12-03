from django.conf import settings
from django.core.mail import get_connection
from django.core.management.base import BaseCommand, CommandError

from core.services import email as email_service, gmail, sms as sms_service
from core.views.verification import registered_phone
from core.exceptions import VerificationDeliveryError
from core.models.accounts import User


class Command(BaseCommand):
    help = "Check delivery configuration. --send email|sms|both sends a test only to the named user's registered contacts."

    def add_arguments(self, parser):
        parser.add_argument("--username")
        parser.add_argument("--send", choices=["email", "sms", "both"])
        parser.add_argument("--connect", action="store_true", help="Check the selected Gmail SMTP/API and UniSMS connections without sending messages.")
        parser.add_argument("--sms-reference", help="Check a UniSMS/Twilio message reference without sending another message.")

    def handle(self, *args, **options):
        self.stdout.write(f"Email provider: {settings.EMAIL_PROVIDER}; configured: {email_service.configured()}")
        self.stdout.write(f"SMS provider: {settings.SMS_PROVIDER}; configured: {sms_service.configured()}")
        self.stdout.write(f"Login verification required: {settings.LOGIN_VERIFICATION_REQUIRED}")
        reset_frontend = "configured URL" if settings.PASSWORD_RESET_FRONTEND_URL else (
            "automatic from the validated local request host" if settings.DEBUG else "not configured"
        )
        self.stdout.write(f"Email password reset frontend: {reset_frontend}")
        if options["connect"]:
            failures = []
            try:
                if settings.EMAIL_PROVIDER == "gmail_api":
                    gmail.access_token()
                    self.stdout.write("Google OAuth token refresh succeeded. No email sent; send permission and delivery still require a normal login check.")
                else:
                    if settings.EMAIL_PROVIDER != "smtp" or not email_service.configured():
                        raise ValueError("smtp_not_configured")
                    connection = get_connection()
                    try:
                        connection.open()
                    finally:
                        connection.close()
                    self.stdout.write("SMTP connection and sender authentication succeeded. No email sent.")
            except (OSError, ValueError, VerificationDeliveryError) as exc:
                failures.append("email")
                if settings.EMAIL_PROVIDER == "gmail_api":
                    self.stderr.write(f"Gmail API authorization failed ({type(exc).__name__}). Check the sender OAuth credentials or authorize the sender again.")
                else:
                    self.stderr.write(f"SMTP authentication/connection failed ({type(exc).__name__}). Check the Gmail address and Google app password.")
            try:
                if settings.SMS_PROVIDER != "unisms":
                    raise ValueError("unisms_not_selected")
                account = sms_service.unisms_account()
                if account.get("status") != "active":
                    raise ValueError("unisms_account_not_active")
                self.stdout.write(f"UniSMS authentication succeeded; status: active; credits: {account.get('sms_credits', 'not returned')}. No SMS sent.")
            except (OSError, ValueError) as exc:
                failures.append("sms")
                self.stderr.write(f"UniSMS connection check failed ({type(exc).__name__}). Check the API key and account status.")
            if failures:
                raise CommandError(f"Connection checks failed for: {', '.join(failures)}. No messages sent.")
        if options["sms_reference"]:
            try:
                result = sms_service.provider_request(provider_id=options["sms_reference"])
                self.stdout.write(f"SMS status: {result.get('status') or 'unknown'}")
            except (OSError, ValueError) as exc:
                raise CommandError("Unable to check SMS status. Verify the provider configuration and message reference.") from exc
        if not options["send"]:
            self.stdout.write("No messages sent. Credentials are never displayed.")
            return
        if not options["username"]:
            raise CommandError("--username is required; tests use only that account's registered email/mobile.")
        user = User.objects.filter(username__iexact=options["username"], is_active=True).first()
        if not user:
            raise CommandError("Choose an existing active account.")
        channels = ["email", "sms"] if options["send"] == "both" else [options["send"]]
        failures = []
        for channel in channels:
            try:
                content = "MediCENA delivery test: this message confirms the connection to your registered account contact. No action is required."
                if channel == "email":
                    if not user.email:
                        raise ValueError("missing_contact")
                    email_service.send_transactional_email(user.email, "MediCENA email delivery test", content)
                    self.stdout.write("Email accepted by the configured mail server. Check the registered inbox and spam folder.")
                else:
                    phone = registered_phone(user)
                    if not phone:
                        raise ValueError("missing_contact")
                    result = sms_service.provider_request(phone=phone, body=content)
                    if not sms_service.valid_provider_id(result.get("sid")) or result.get("status") not in {"accepted", "queued", "sending", "sent", "delivered"}:
                        raise ValueError("not_accepted")
                    self.stdout.write(f"SMS accepted: {result['status']}; reference: {result['sid']}. Check the registered phone to confirm receipt.")
            except (VerificationDeliveryError, OSError, ValueError) as exc:
                failures.append(channel)
                self.stderr.write(f"{channel.upper()} test failed ({type(exc).__name__}). Check its credentials, registered contact, sender approval, and provider balance.")
        if failures:
            raise CommandError(f"Delivery tests failed for: {', '.join(failures)}. No passwords or API keys were printed.")
