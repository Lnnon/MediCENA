"""Facilities views for the core app."""

from rest_framework import viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from core.data.addresses import LUCENA_CITY_ADDRESS
from core.permissions import RoleAccess
from core.models.facilities import Facility
from core.serializers.facilities import FacilitySerializer
from core.views.mixins import ActivityMixin


@api_view(["GET"])
@permission_classes([AllowAny])
def lucena_city_address_view(request):
    return Response(LUCENA_CITY_ADDRESS)


class FacilityViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    queryset = Facility.objects.order_by("name")
    serializer_class = FacilitySerializer
