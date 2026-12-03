"""Notifications views for the core app."""

from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from core.models.notifications import SystemNotification
from core.serializers.notifications import SystemNotificationSerializer
from core.services.medicine_expiry import check_inventory_expiry_on_poll


class SystemNotificationViewSet(viewsets.ModelViewSet):
    serializer_class = SystemNotificationSerializer
    http_method_names = ["get", "patch", "head", "options"]

    def list(self, request, *args, **kwargs):
        check_inventory_expiry_on_poll(request.user)
        return super().list(request, *args, **kwargs)

    def get_queryset(self):
        queryset = SystemNotification.objects.select_related("recipient", "actor", "sms_delivery").filter(
            recipient=self.request.user,
        ).order_by("-created_at")
        return queryset[:200] if self.action == "list" else queryset

    def perform_update(self, serializer):
        serializer.save(recipient=self.request.user)

    @action(detail=False, methods=["patch"], url_path="mark-read")
    def mark_read(self, request):
        submitted_ids = request.data.get("ids") if isinstance(request.data, dict) else None
        ids = serializers.ListField(
            child=serializers.IntegerField(min_value=1, max_value=2**63 - 1),
            allow_empty=False,
            max_length=200,
        ).run_validation(submitted_ids)
        SystemNotification.objects.filter(
            recipient=request.user, pk__in=ids, is_read=False,
        ).update(is_read=True)
        return Response(status=status.HTTP_204_NO_CONTENT)
