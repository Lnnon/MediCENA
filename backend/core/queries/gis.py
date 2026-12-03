import csv
from functools import lru_cache
from pathlib import Path

from django.db import connections
from django.db.utils import ConnectionDoesNotExist, DatabaseError

from core.analytics.disease_data import REAL_DISEASE_PARAMS, REAL_DISEASE_SQL, canonical_disease_id
from core.models.gis import PurokBoundary


@lru_cache(maxsize=1)
def _archived_puroks():
    # Address reference from the Lucena GIS backup dated 2026-11-11,
    # including reviewed purok name corrections maintained in the CSV.
    path = Path(__file__).resolve().parents[1] / "data" / "puroks.csv"
    with path.open(encoding="utf-8", newline="") as source:
        return tuple({**row, "fid": int(row["fid"])} for row in csv.DictReader(source))


def list_puroks_for_barangay(barangay):
    try:
        return list(
            PurokBoundary.objects.using("gis").filter(barangay__iexact=barangay)
            .order_by("purok_name").values("fid", "barangay", "purok_name")
        )
    except (ConnectionDoesNotExist, DatabaseError):
        key = barangay.casefold()
        return [row for row in _archived_puroks() if row["barangay"].casefold() == key]


def fetch_purok_map_rows(disease_id, barangay, purok_fid, start_date=None, end_date=None):
    disease_id = canonical_disease_id(disease_id)
    location_filters = []
    params = []
    if barangay:
        location_filters.append("barangay = %s")
        params.append(barangay)
    if purok_fid is not None:
        location_filters.append("fid = %s")
        params.append(purok_fid)
    location_sql = f"WHERE {' AND '.join(location_filters)}" if location_filters else ""
    case_scope_sql = "JOIN selected_puroks p ON dc.purok_fid = p.fid" if location_filters else ""
    case_filters = [REAL_DISEASE_SQL]
    case_params = list(REAL_DISEASE_PARAMS)
    if disease_id is not None:
        case_filters.append("dc.disease_id = %s")
        case_params.append(disease_id)
    if start_date is not None:
        case_filters.append("dc.case_date >= %s")
        case_params.append(start_date)
    if end_date is not None:
        case_filters.append("dc.case_date <= %s")
        case_params.append(end_date)
    disease_sql = f"WHERE {' AND '.join(case_filters)}"
    params.extend(case_params)

    # Aggregate case counts by ID before rendering geometry. This keeps polygon
    # values out of the aggregate and preserves puroks with no recorded cases.
    with connections["gis"].cursor() as cursor:
        cursor.execute(
            f"""
            WITH selected_puroks AS NOT MATERIALIZED (
                SELECT fid, barangay, purok_name, geom
                FROM puroks
                {location_sql}
            ), case_totals AS (
                SELECT dc.purok_fid, SUM(dc.total_cases)::integer AS cases
                FROM disease_cases dc
                JOIN diseases d ON d.id = dc.disease_id
                {case_scope_sql}
                {disease_sql}
                GROUP BY dc.purok_fid
            )
            SELECT
                p.fid,
                p.barangay,
                p.purok_name,
                COALESCE(totals.cases, 0) AS cases,
                ST_Y(ST_Centroid(p.geom)) AS center_lat,
                ST_X(ST_Centroid(p.geom)) AS center_lng,
                ST_AsGeoJSON(p.geom) AS geometry
            FROM selected_puroks p
            LEFT JOIN case_totals totals ON totals.purok_fid = p.fid
            ORDER BY p.barangay, p.purok_name
            """,
            params,
        )
        return cursor.fetchall()
