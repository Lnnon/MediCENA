from datetime import timedelta
import secrets

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.models import update_last_login
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac
from django.utils.html import format_html
from rest_framework import serializers
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.exceptions import Throttled
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework_simplejwt.tokens import RefreshToken

from core.services import email as email_service, sms as sms_service
from core.exceptions import VerificationDeliveryError
from core.models.accounts import AccountVerificationChallenge, StaffProfile, User
from core.models.patients import PatientProfile
from core.serializers.accounts import UserSerializer


INVALID_CODE = "This code is invalid, expired, or already used. Request a new code."


def registered_phone(user):
    try:
        value = user.patient_profile.contact_number if user.role == User.Role.PATIENT else user.staff_profile.contact_number
        return sms_service.normalize_phone(value)
    except (PatientProfile.DoesNotExist, StaffProfile.DoesNotExist, ValueError):
        return ""


def destination_for(user, channel):
    return user.email.strip() if channel == "email" else registered_phone(user)


def channel_configured(channel):
    return email_service.configured() if channel == "email" else sms_service.configured()


def account_fingerprint(user, channel):
    return salted_hmac("medicena-account-code", f"{user.pk}|{user.password}|{channel}|{destination_for(user, channel).casefold()}", algorithm="sha256").hexdigest()


def challenge_payload(challenge):
    destination = destination_for(challenge.user, challenge.channel)
    if challenge.channel == "email":
        local, _, domain = destination.partition("@")
        masked = f"{local[:1]}***@{domain}"
    else:
        masked = f"{destination[:3]}*******{destination[-4:]}"
    return {
        "verification_required": True, "challenge": str(challenge.pk), "channel": challenge.channel,
        "destination": masked, "expires_in": max(0, int((challenge.expires_at - timezone.now()).total_seconds())),
        "resend_after": max(0, settings.ACCOUNT_CODE_RESEND_SECONDS - int((timezone.now() - challenge.created_at).total_seconds())),
        "available_channels": [channel for channel in ("email", "sms") if destination_for(challenge.user, channel) and channel_configured(channel)],
    }


def issue_challenge(user, purpose, channel):
    if not channel_configured(channel):
        raise VerificationDeliveryError(f"{'Email' if channel == 'email' else 'SMS'} delivery is not configured. Contact CHO support.")
    destination = destination_for(user, channel)
    if not destination:
        raise serializers.ValidationError(f"There is no registered {'email address' if channel == 'email' else 'mobile number'} on your account. Contact CHO support.")
    with transaction.atomic():
        user = User.objects.select_for_update().get(pk=user.pk, is_active=True)
        destination = destination_for(user, channel)
        latest = user.verification_challenges.filter(purpose=purpose).order_by("-created_at").first()
        if latest and latest.created_at > timezone.now() - timedelta(seconds=settings.ACCOUNT_CODE_RESEND_SECONDS):
            if latest.channel == channel and not latest.is_used and latest.expires_at > timezone.now() and constant_time_compare(latest.account_fingerprint, account_fingerprint(user, channel)):
                return latest
            raise Throttled(wait=settings.ACCOUNT_CODE_RESEND_SECONDS, detail="Please wait before requesting another verification code.")
        code = f"{secrets.randbelow(1000000):06d}"
        challenge = AccountVerificationChallenge.objects.create(
            user=user, purpose=purpose, channel=channel, code_hash=make_password(code),
            account_fingerprint=account_fingerprint(user, channel),
            expires_at=timezone.now() + timedelta(seconds=settings.ACCOUNT_CODE_TTL_SECONDS),
        )
    provider, provider_id = settings.EMAIL_PROVIDER if channel == "email" else settings.SMS_PROVIDER, ""
    action = "sign-in" if purpose == "login" else "password reset"
    content = f"MediCENA: Your {action} code is {code}. It expires in 10 minutes. Do not share this code. If you did not request it, ignore this message."
    if channel == "email":
        email_service.send_transactional_email(destination, f"MediCENA {action} verification code", content,
            format_html('<h2>MediCENA {}</h2><p>Your verification code is:</p><p style="font-size:28px;letter-spacing:5px"><strong>{}</strong></p><p>Expires in 10 minutes. Do not share this code.</p><p>If you did not request it, ignore this message.</p>', action, code))
    else:
        try:
            result = sms_service.provider_request(phone=destination, body=content)
            if not sms_service.valid_provider_id(result.get("sid")) or result.get("status") not in {"accepted", "queued", "sending", "sent", "delivered"}:
                raise ValueError("sms_not_accepted")
            provider_id = result["sid"]
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
            raise VerificationDeliveryError("SMS delivery could not be confirmed. Please retry later or choose email.") from exc
    with transaction.atomic():
        user = User.objects.select_for_update().get(pk=user.pk)
        if not user.is_active or not constant_time_compare(challenge.account_fingerprint, account_fingerprint(user, channel)):
            raise serializers.ValidationError("Your account details changed. Start again.")
        user.verification_challenges.filter(purpose=purpose, is_used=False).update(is_used=True)
        challenge.is_used = False
        challenge.provider, challenge.provider_id = provider, provider_id
        challenge.save(update_fields=["is_used", "provider", "provider_id"])
    return challenge


def consume_challenge(identifier, code, purpose, new_password=None):
    # Return errors after committing attempt counters; raising inside atomic would undo them.
    with transaction.atomic():
        snapshot = AccountVerificationChallenge.objects.filter(pk=identifier, purpose=purpose).first()
        if not snapshot:
            return None, {"detail": INVALID_CODE}
        user = User.objects.select_for_update().get(pk=snapshot.user_id)
        challenge = AccountVerificationChallenge.objects.select_for_update().get(pk=identifier)
        if challenge.is_used or not user.is_active or not user.has_usable_password() or challenge.expires_at <= timezone.now() or challenge.attempts >= settings.ACCOUNT_CODE_MAX_ATTEMPTS or not constant_time_compare(challenge.account_fingerprint, account_fingerprint(user, challenge.channel)):
            return None, {"detail": INVALID_CODE}
        if not check_password(code, challenge.code_hash):
            challenge.attempts += 1
            challenge.is_used = challenge.attempts >= settings.ACCOUNT_CODE_MAX_ATTEMPTS
            challenge.save(update_fields=["attempts", "is_used"])
            return None, {"detail": INVALID_CODE}
        if new_password is not None:
            try:
                validate_password(new_password, user)
            except DjangoValidationError as exc:
                return None, {"password": exc.messages}
            user.set_password(new_password)
            user.save(update_fields=["password"])
            user.verification_challenges.filter(is_used=False).update(is_used=True)
        else:
            challenge.is_used = True
            challenge.save(update_fields=["is_used"])
        return user, None


def start_login_verification(user, channel=None):
    if channel is not None and channel not in ("email", "sms"):
        raise serializers.ValidationError({"channel": "Choose email or sms."})
    if channel is None:
        channel = next((value for value in ("email", "sms") if destination_for(user, value) and channel_configured(value)), "email")
    try:
        challenge = issue_challenge(user, "login", channel)
    except VerificationDeliveryError as exc:
        return Response({"detail": str(exc), "code": exc.default_code}, status=503)
    return Response({**challenge_payload(challenge), "detail": "Enter the verification code sent to your registered contact."})


class CodeThrottle(AnonRateThrottle):
    scope = "account_code"
    rate = "30/hour"


class CodeSerializer(serializers.Serializer):
    challenge = serializers.UUIDField()
    code = serializers.RegexField(r"^[0-9]{6}$")


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([CodeThrottle])
def verify_login_code(request):
    form = CodeSerializer(data=request.data)
    form.is_valid(raise_exception=True)
    user, error = consume_challenge(form.validated_data["challenge"], form.validated_data["code"], "login")
    if error:
        return Response(error, status=400)
    update_last_login(None, user)
    refresh = RefreshToken.for_user(user)
    return Response({"access": str(refresh.access_token), "refresh": str(refresh), "user": UserSerializer(user).data})


class ResendCodeSerializer(serializers.Serializer):
    challenge = serializers.UUIDField()
    channel = serializers.ChoiceField(choices=["email", "sms"], required=False)


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([CodeThrottle])
def resend_login_code(request):
    form = ResendCodeSerializer(data=request.data)
    form.is_valid(raise_exception=True)
    challenge = AccountVerificationChallenge.objects.select_related("user").filter(pk=form.validated_data["challenge"], purpose="login", is_used=False, user__is_active=True, expires_at__gt=timezone.now()).first()
    if not challenge or not constant_time_compare(challenge.account_fingerprint, account_fingerprint(challenge.user, challenge.channel)):
        return Response({"detail": "Verification expired. Sign in again."}, status=400)
    return start_login_verification(challenge.user, form.validated_data.get("channel", challenge.channel))
