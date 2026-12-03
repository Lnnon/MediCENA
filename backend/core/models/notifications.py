"""Notifications models for the core app."""

from django.db import models
from core.models.accounts import User


class SystemNotification(models.Model):
    class NotificationType(models.TextChoices):
        REFERRAL = "referral", "Referral"
        MEDICINE = "medicine", "Medicine"
        PATIENT = "patient", "Patient"
        SYSTEM = "system", "System"

    recipient = models.ForeignKey(User, on_delete=models.CASCADE, related_name="notifications")
    actor = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="sent_notifications",
        null=True,
        blank=True,
    )
    notification_type = models.CharField(max_length=30, choices=NotificationType.choices)
    title = models.CharField(max_length=160)
    message = models.TextField()
    target_page = models.CharField(max_length=80, blank=True)
    object_type = models.CharField(max_length=80, blank=True)
    object_id = models.PositiveIntegerField(null=True, blank=True)
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    event_key = models.CharField(max_length=64, unique=True, null=True, blank=True)

    class Meta:
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.title} for {self.recipient.username}"


def notification_categories():
    return ["referral", "medicine", "patient", "system"]


class NotificationPreference(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="notification_preference")
    sms_enabled = models.BooleanField(default=False)
    phone_number = models.CharField(max_length=16, blank=True)
    categories = models.JSONField(default=notification_categories, blank=True)
    consent_at = models.DateTimeField(null=True, blank=True)


class SMSDelivery(models.Model):
    notification = models.OneToOneField(SystemNotification, on_delete=models.SET_NULL, null=True, related_name="sms_delivery")
    recipient = models.ForeignKey(User, on_delete=models.CASCADE, related_name="sms_deliveries")
    status = models.CharField(max_length=24, default="pending")
    provider_id = models.CharField(max_length=64, null=True, blank=True, unique=True)
    provider = models.CharField(max_length=12, blank=True, default="")
    attempts = models.PositiveIntegerField(default=0)
    error_code = models.CharField(max_length=80, blank=True)
    next_attempt_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-id")


class SMSAttempt(models.Model):
    delivery = models.ForeignKey(SMSDelivery, on_delete=models.CASCADE, related_name="logs")
    status = models.CharField(max_length=24)
    error_code = models.CharField(max_length=80, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
