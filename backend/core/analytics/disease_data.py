"""Keep labelled synthetic conditions out of operational GIS and model inputs."""
from django.db.models import Q
from django.db.utils import ConnectionDoesNotExist, DatabaseError

from core.models.gis import Disease


def synthetic_condition(prefix=""):
    return Q(**{f"{prefix}disease_name__icontains": "[DEMO]"}) | Q(**{f"{prefix}category__icontains": "synthetic"})


def recorded_cases(queryset):
    return queryset.exclude(synthetic_condition("disease__"))


def recorded_diseases(queryset):
    return queryset.exclude(synthetic_condition())


def unique_diseases(diseases):
    """One stable catalog entry per name, retaining older IDs and case reports."""
    selected = {}
    for disease in sorted(diseases, key=lambda item: item.pk):
        selected.setdefault(disease.disease_name.strip().casefold(), disease)
    return sorted(selected.values(), key=lambda item: item.disease_name.casefold())


def canonical_disease_id(disease_id):
    if disease_id is None:
        return None
    try:
        diseases = list(recorded_diseases(Disease.objects.using("gis")).order_by("pk"))
    except (ConnectionDoesNotExist, DatabaseError):
        return disease_id
    original = next((item for item in diseases if item.pk == disease_id), None)
    if original is None:
        return disease_id
    key = original.disease_name.strip().casefold()
    return next(item.pk for item in diseases if item.disease_name.strip().casefold() == key)


REAL_DISEASE_SQL = "(LOWER(COALESCE(d.disease_name, '')) NOT LIKE %s AND LOWER(COALESCE(d.category, '')) NOT LIKE %s)"
REAL_DISEASE_PARAMS = ["%[demo]%", "%synthetic%"]
