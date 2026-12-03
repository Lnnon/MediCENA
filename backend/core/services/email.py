import json
import logging
import smtplib
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from django.core.mail import send_mail
from django.conf import settings
from core.exceptions import VerificationDeliveryError
from core.services import gmail


logger = logging.getLogger(__name__)


def configured():
    if settings.EMAIL_BACKEND == "django.core.mail.backends.locmem.EmailBackend":
        return True
    if settings.EMAIL_PROVIDER == "gmail_api":
        return gmail.configured()
    if settings.EMAIL_PROVIDER == "resend":
        return bool(settings.RESEND_API_KEY and settings.RESEND_FROM_EMAIL)
    return settings.EMAIL_PROVIDER == "smtp" and bool(
        settings.EMAIL_HOST and settings.EMAIL_HOST_USER and settings.EMAIL_HOST_PASSWORD
        and settings.DEFAULT_FROM_EMAIL and not (settings.EMAIL_USE_TLS and settings.EMAIL_USE_SSL)
    )


def send_transactional_email(to_email, subject, text_message, html_message=None):
    if not configured():
        raise VerificationDeliveryError("Email delivery is not configured. Contact CHO support.")
    if settings.EMAIL_PROVIDER == "gmail_api":
        return gmail.send(to_email, subject, text_message, html_message)
    if settings.EMAIL_PROVIDER == "resend":
        request = Request("https://api.resend.com/emails", data=json.dumps({
            "from": settings.RESEND_FROM_EMAIL, "to": [to_email], "subject": subject,
            "text": text_message, "html": str(html_message) if html_message else text_message,
        }).encode(), headers={"Authorization": f"Bearer {settings.RESEND_API_KEY}", "Content-Type": "application/json"}, method="POST")
        try:
            with urlopen(request, timeout=settings.EMAIL_TIMEOUT) as response:
                result = json.loads(response.read())
            if not result.get("id"):
                raise VerificationDeliveryError("The email provider did not confirm acceptance. Please retry.")
        except HTTPError as exc:
            logger.warning("Email provider rejected the request (HTTP %s).", exc.code)
            raise VerificationDeliveryError("Email delivery was rejected. Contact CHO support.") from exc
        except (TimeoutError, URLError, OSError, ValueError) as exc:
            raise VerificationDeliveryError("Email delivery is temporarily unavailable. Please retry.") from exc
        return
    try:
        accepted = send_mail(subject, text_message, settings.DEFAULT_FROM_EMAIL, [to_email], html_message=html_message, fail_silently=False)
        if not accepted:
            raise VerificationDeliveryError("The email server did not accept the message. Please retry.")
    except VerificationDeliveryError:
        raise
    except smtplib.SMTPAuthenticationError as exc:
        logger.warning("SMTP authentication rejected (status %s).", exc.smtp_code)
        raise VerificationDeliveryError("Email sender authentication failed. Contact CHO support to update the Gmail app password.") from exc
    except (smtplib.SMTPException, OSError) as exc:
        logger.warning("SMTP delivery failed (%s).", type(exc).__name__)
        raise VerificationDeliveryError("Email delivery is temporarily unavailable. Please retry or choose SMS.") from exc
