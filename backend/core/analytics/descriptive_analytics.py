"""Recorded case summaries shared by the live and isolated analytics reports."""
from collections import defaultdict

from core.analytics.forecast_math import shift_month


def summarize_case_reports(records, start, end, available=True):
    months = {}
    cursor = start.replace(day=1)
    while cursor <= end:
        months[cursor] = None
        cursor = shift_month(cursor, 1)
    totals, areas, groups = defaultdict(int), defaultdict(int), {}
    purok_totals, purok_groups = defaultdict(int), {}
    last_month = end.replace(day=1)
    for row in records if available else ():
        if len(row) >= 7:
            month, disease_id, disease, barangay, purok_fid, purok_name, cases = row[:7]
        else:
            month, disease_id, disease, barangay, cases = row
            purok_fid, purok_name = None, None
        month = month.replace(day=1)
        if month not in months:
            continue
        months[month] = (months[month] or 0) + cases
        totals[(disease_id, disease)] += cases
        areas[barangay] += cases
        if purok_fid is not None:
            purok_totals[(purok_fid, purok_name, barangay)] += cases
            purok_group = purok_groups.setdefault((disease_id, purok_fid), {
                "disease_id": disease_id, "disease": disease, "purok_fid": purok_fid,
                "purok_name": purok_name, "barangay": barangay, "cases": 0, "latest_cases": None,
            })
            purok_group["cases"] += cases
            if month == last_month:
                purok_group["latest_cases"] = (purok_group["latest_cases"] or 0) + cases
        group = groups.setdefault((disease_id, barangay), {
            "disease_id": disease_id, "disease": disease, "barangay": barangay,
            "cases": 0, "latest_cases": None,
        })
        group["cases"] += cases
        if month == last_month:
            group["latest_cases"] = (group["latest_cases"] or 0) + cases
    breakdown = sorted(groups.values(), key=lambda row: (-row["cases"], row["disease"], row["barangay"]))
    purok_breakdown = [
        {"purok_fid": fid, "purok_name": name, "barangay": barangay, "cases": cases}
        for (fid, name, barangay), cases in sorted(purok_totals.items(), key=lambda pair: (-pair[1], pair[0][1] or ""))
    ]
    disease_purok_breakdown = sorted(
        purok_groups.values(), key=lambda row: (-row["cases"], row["disease"], row["purok_name"] or "")
    )
    return {
        "reported_cases": sum(totals.values()) if totals else None,
        "start": start, "end": end, "gis_available": available,
        "monthly_history": [{"month": month, "cases": cases} for month, cases in months.items()],
        "top_diseases": [{"disease_id": key[0], "disease": key[1], "cases": cases}
                         for key, cases in sorted(totals.items(), key=lambda pair: (-pair[1], pair[0][1]))],
        "barangay_breakdown": [{"barangay": area, "cases": cases}
                               for area, cases in sorted(areas.items(), key=lambda pair: (-pair[1], pair[0]))],
        "disease_barangay_breakdown": breakdown,
        "purok_breakdown": purok_breakdown,
        "disease_purok_breakdown": disease_purok_breakdown,
    }
