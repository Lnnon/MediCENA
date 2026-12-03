import logging
import uuid
from urllib.parse import urlencode

from django.conf import settings
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils.encoding import force_bytes
from django.utils.html import format_html
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from rest_framework import serializers, status
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from core.exceptions import VerificationDeliveryError
from core.models.accounts import User
from core.services import email as email_service, sms as sms_service
from core.views.verification import CodeSerializer, consume_challenge, issue_challenge, registered_phone
from rest_framework.exceptions import Throttled


logger = logging.getLogger(__name__)
RESET_REQUEST_MESSAGE = "If the username and email match an active account, you’ll receive a password reset link."
SMS_RESET_MESSAGE = "If the username and mobile number match an active account, you’ll receive a password reset code."
INVALID_LINK = "This reset link is invalid or expired. Request a new link from the sign-in page."


def password_reset_frontend_url(request):
    if settings.PASSWORD_RESET_FRONTEND_URL:
        return settings.PASSWORD_RESET_FRONTEND_URL.rstrip("/")
    if settings.DEBUG:
        # Vite preserves the original Host; Django validates it against ALLOWED_HOSTS.
        # Do not derive emailed links from an untrusted Origin/forwarded header.
        return request.build_absolute_uri("/").rstrip("/")
    return ""


class ResetRequestThrottle(AnonRateThrottle):
    scope = "password_reset_request"
    rate = "10/hour"


class ResetConfirmThrottle(AnonRateThrottle):
    scope = "password_reset_confirm"
    rate = "30/hour"


class ResetRequestSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    channel = serializers.ChoiceField(choices=["email", "sms"], default="email")
    email = serializers.EmailField(max_length=254, required=False)
    phone = serializers.CharField(max_length=30, required=False)

    def validate(self, attrs):
        field = "email" if attrs["channel"] == "email" else "phone"
        if not attrs.get(field):
            raise serializers.ValidationError({field: "Enter the contact information registered on your account."})
        if field == "phone":
            try:
                attrs["phone"] = sms_service.normalize_phone(attrs["phone"])
            except ValueError as exc:
                raise serializers.ValidationError({"phone": str(exc)}) from exc
        return attrs


class ResetConfirmSerializer(serializers.Serializer):
    uid = serializers.CharField(max_length=32)
    token = serializers.CharField(max_length=128)
    password = serializers.CharField(trim_whitespace=False, max_length=128)
    confirm_password = serializers.CharField(trim_whitespace=False, max_length=128)

    def validate(self, attrs):
        if attrs["password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})
        return attrs


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([ResetRequestThrottle])
def request_password_reset(request):
    serializer = ResetRequestSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    channel = data["channel"]
    if channel == "sms":
        if not sms_service.configured():
            return Response({"detail": "SMS password reset is not configured. Choose email or contact CHO support."}, status=503)
        identifier = uuid.uuid4()
        user = User.objects.filter(username__iexact=data["username"], is_active=True).first()
        if user and user.has_usable_password() and registered_phone(user) and registered_phone(user) == data["phone"]:
            try:
                identifier = issue_challenge(user, "password_reset", "sms").pk
            except (VerificationDeliveryError, Throttled):
                logger.warning("SMS password reset request could not send a new code.")
        return Response({"detail": SMS_RESET_MESSAGE, "channel": "sms", "challenge": str(identifier), "expires_in": settings.ACCOUNT_CODE_TTL_SECONDS, "resend_after": settings.ACCOUNT_CODE_RESEND_SECONDS})
    frontend_url = password_reset_frontend_url(request)
    if not frontend_url or not email_service.configured():
        return Response({"detail": "Password reset is unavailable. Contact CHO support."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

    user = User.objects.filter(
        username__iexact=data["username"],
        email__iexact=data["email"],
        is_active=True,
    ).first()
    if user and user.has_usable_password():
        cooldown_key = f"password-reset-email:{user.pk}"
        if cache.add(cooldown_key, True, timeout=60):
            params = urlencode({
                "uid": urlsafe_base64_encode(force_bytes(user.pk)),
                "token": default_token_generator.make_token(user),
            })
            link = f"{frontend_url}/#reset-password?{params}"
            message = f"Use this link to reset your MediCena password within 30 minutes:\n{link}\n\nIf you didn’t request a reset, you can ignore this email."
            try:
                email_service.send_transactional_email(
                    user.email, "Reset your MediCena password", message,
                    format_html('<p><a href="{}">Reset your MediCena password</a> within 30 minutes.</p><p>If you didn’t request a reset, you can ignore this email.</p>', link),
                )
            except VerificationDeliveryError:
                cache.delete(cooldown_key)
                logger.warning("Password reset email could not be delivered.")
    return Response({"detail": RESET_REQUEST_MESSAGE})


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([ResetConfirmThrottle])
@transaction.atomic
def confirm_password_reset(request):
    serializer = ResetConfirmSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    try:
        user_id = int(urlsafe_base64_decode(data["uid"]))
        user = User.objects.select_for_update().get(pk=user_id, is_active=True)
    except (OverflowError, ValueError, User.DoesNotExist):
        return Response({"detail": INVALID_LINK}, status=status.HTTP_400_BAD_REQUEST)

    if not user.has_usable_password() or not default_token_generator.check_token(user, data["token"]):
        return Response({"detail": INVALID_LINK}, status=status.HTTP_400_BAD_REQUEST)
    try:
        validate_password(data["password"], user)
    except DjangoValidationError as exc:
        raise serializers.ValidationError({"password": exc.messages}) from exc

    user.set_password(data["password"])
    user.save(update_fields=["password"])
    return Response({"detail": "Your password has been reset. You can sign in with your new password."})


class SMSResetConfirmSerializer(CodeSerializer):
    password = serializers.CharField(trim_whitespace=False, max_length=128)
    confirm_password = serializers.CharField(trim_whitespace=False, max_length=128)

    def validate(self, attrs):
        if attrs["password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})
        return attrs


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([ResetConfirmThrottle])
def confirm_sms_password_reset(request):
    form = SMSResetConfirmSerializer(data=request.data)
    form.is_valid(raise_exception=True)
    data = form.validated_data
    user, error = consume_challenge(data["challenge"], data["code"], "password_reset", new_password=data["password"])
    if error:
        return Response(error, status=400)
    return Response({"detail": "Your password has been reset. You can sign in with your new password."})
