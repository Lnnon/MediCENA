"""Notifications serializers for the core app."""

from rest_framework import serializers
from core.models.notifications import SystemNotification
from core.serializers.accounts import UserSerializer


class SystemNotificationSerializer(serializers.ModelSerializer):
    sms_status = serializers.SerializerMethodField()
    actor_detail = UserSerializer(source="actor", read_only=True)

    def get_sms_status(self, obj):
        from core.models.notifications import SMSDelivery
        try:
            return obj.sms_delivery.status
        except SMSDelivery.DoesNotExist:
            return "not_requested"

    class Meta:
        model = SystemNotification
        fields = "__all__"
        read_only_fields = ("recipient", "actor", "created_at", "notification_type", "title", "message", "target_page", "object_type", "object_id", "event_key")
