"""Staff views for the core app."""

from rest_framework import viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from core.permissions import RoleAccess, CHOOnly, STAFF
from core.models.accounts import StaffProfile, StaffActivity, User
from core.serializers.accounts import StaffProfileSerializer, StaffActivitySerializer, UserSerializer
from core.views.mixins import ActivityMixin


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def doctors_view(request):
    doctors = []

    for profile in StaffProfile.objects.select_related("user", "facility").filter(user__role=User.Role.DOCTOR, user__is_active=True):
            doctors.append(
                {
                    "id": profile.id,
                    "user_id": profile.user.id,
                    "name": profile.user.get_full_name() or profile.user.username,
                    "display_name": profile.user.get_full_name() or profile.user.username,
                    "username": profile.user.username,
                    "specialty": profile.specialty,
                    "facility": profile.facility.name,
                    "status": "Active" if profile.user.is_active else "Inactive",
                }
            )

    return Response(doctors)


class StaffActivityViewSet(viewsets.ReadOnlyModelViewSet):
    permission_classes = [CHOOnly]
    queryset = StaffActivity.objects.select_related("actor").all()
    serializer_class = StaffActivitySerializer

    def get_queryset(self):
        # Bound the feed without returning clinical payloads or credentials.
        return super().get_queryset() if self.action == "retrieve" else super().get_queryset()[:500]


class UserViewSet(viewsets.ReadOnlyModelViewSet):
    permission_classes = [CHOOnly]
    queryset = User.objects.order_by("username")
    serializer_class = UserSerializer


class StaffProfileViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    update_roles = STAFF
    queryset = StaffProfile.objects.select_related("user", "facility", "user__staff_registration").defer(
        "face_photo", "user__staff_registration__id_photo", "user__staff_registration__face_photo",
        "user__staff_registration__password_hash",
    ).order_by("user__username")
    serializer_class = StaffProfileSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset if self.request.user.role == User.Role.CHO else queryset.filter(user=self.request.user)
