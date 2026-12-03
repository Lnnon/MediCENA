"""Send account email through Google's HTTPS Gmail API using sender OAuth."""
import base64
from email.message import EmailMessage
from email.policy import SMTP
from email.utils import formataddr
import hashlib
import json
import logging
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from django.conf import settings
from django.core.cache import cache

from core.exceptions import VerificationDeliveryError


logger = logging.getLogger(__name__)
TOKEN_URL = "https://oauth2.googleapis.com/token"
SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"


def configured():
    return all((settings.GMAIL_CLIENT_ID, settings.GMAIL_CLIENT_SECRET,
                settings.GMAIL_REFRESH_TOKEN, settings.GMAIL_SENDER_EMAIL))


def _token_cache_key():
    credentials = json.dumps([settings.GMAIL_CLIENT_ID, settings.GMAIL_CLIENT_SECRET,
                              settings.GMAIL_REFRESH_TOKEN])
    return "gmail-sender-token:" + hashlib.sha256(credentials.encode()).hexdigest()


def _request_json(request, *, authorizing=False):
    try:
        with urlopen(request, timeout=settings.EMAIL_TIMEOUT) as response:
            payload = json.loads(response.read())
        if not isinstance(payload, dict):
            raise ValueError("invalid_provider_response")
        return payload
    except HTTPError as exc:
        logger.warning("Gmail API %s failed (HTTP %s).", "authorization" if authorizing else "delivery", exc.code)
        if authorizing and exc.code in {400, 401, 403}:
            raise VerificationDeliveryError("Google email authorization is unavailable. Contact CHO support to reconnect the sender account.") from exc
        if not authorizing and exc.code == 401:
            cache.delete(_token_cache_key())
        raise VerificationDeliveryError("Gmail could not accept the email. Contact CHO support to check the sender authorization and sending limits.") from exc
    except (TimeoutError, URLError, OSError, ValueError) as exc:
        raise VerificationDeliveryError("Email delivery is temporarily unavailable. Please retry or choose SMS.") from exc


def access_token():
    """Refresh a short-lived token without sending an email or exposing secrets."""
    if not configured():
        raise VerificationDeliveryError("Gmail API delivery is not configured. Contact CHO support.")
    cache_key = _token_cache_key()
    token = cache.get(cache_key)
    if isinstance(token, str) and token:
        return token
    request = Request(TOKEN_URL, data=urlencode({
        "grant_type": "refresh_token", "client_id": settings.GMAIL_CLIENT_ID,
        "client_secret": settings.GMAIL_CLIENT_SECRET, "refresh_token": settings.GMAIL_REFRESH_TOKEN,
    }).encode(), headers={"Content-Type": "application/x-www-form-urlencoded"}, method="POST")
    payload = _request_json(request, authorizing=True)
    token = payload.get("access_token")
    if not isinstance(token, str) or not token or str(payload.get("token_type", "")).casefold() != "bearer":
        raise VerificationDeliveryError("Google did not confirm sender authorization. Contact CHO support.")
    try:
        lifetime = int(payload.get("expires_in", 0))
    except (ValueError, TypeError):
        lifetime = 0
    if lifetime > 60:
        cache.set(cache_key, token, timeout=lifetime - 60)
    return token


def send(to_email, subject, text_message, html_message=None):
    token = access_token()
    message = EmailMessage(policy=SMTP)
    try:
        message["From"] = formataddr(("MediCENA", settings.GMAIL_SENDER_EMAIL))
        message["To"] = to_email
        message["Subject"] = subject
        message.set_content(text_message)
        if html_message:
            message.add_alternative(str(html_message), subtype="html")
    except (ValueError, TypeError) as exc:
        raise VerificationDeliveryError("The email could not be prepared. Contact CHO support.") from exc
    raw = base64.urlsafe_b64encode(message.as_bytes()).decode("ascii")
    request = Request(SEND_URL, data=json.dumps({"raw": raw}).encode(), headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json",
    }, method="POST")
    payload = _request_json(request)
    if not isinstance(payload.get("id"), str) or not payload["id"]:
        raise VerificationDeliveryError("Gmail did not confirm email acceptance. Please retry.")
