from django.db import migrations, models


def backfill_names(apps, schema_editor):
    StaffProfile = apps.get_model("core", "StaffProfile")
    StaffRegistration = apps.get_model("core", "StaffRegistration")
    alias = schema_editor.connection.alias
    registrations = {
        record["account_id"]: record
        for record in StaffRegistration.objects.using(alias).filter(account_id__isnull=False).values(
            "account_id", "first_name", "middle_initial",
        )
    }
    pending = []
    for profile in StaffProfile.objects.using(alias).select_related("user").iterator(chunk_size=500):
        current_name = profile.user.first_name
        registration = registrations.get(profile.user_id)
        profile.given_name = current_name
        profile.middle_initial = ""
        if registration and registration["first_name"]:
            initial = registration["middle_initial"]
            combined = " ".join(part for part in (
                registration["first_name"], initial + "." if initial else "",
            ) if part)
            if current_name.strip().casefold() == combined.strip().casefold():
                profile.given_name = registration["first_name"]
                profile.middle_initial = initial
        pending.append(profile)
        if len(pending) >= 500:
            StaffProfile.objects.using(alias).bulk_update(pending, ["given_name", "middle_initial"])
            pending = []
    if pending:
        StaffProfile.objects.using(alias).bulk_update(pending, ["given_name", "middle_initial"])


class Migration(migrations.Migration):
    dependencies = [("core", "0045_medicine_lot_checks")]
    operations = [
        migrations.AddField(model_name="staffprofile", name="given_name", field=models.CharField(blank=True, max_length=150)),
        migrations.AddField(model_name="staffprofile", name="middle_initial", field=models.CharField(blank=True, max_length=1)),
        migrations.RunPython(backfill_names, migrations.RunPython.noop),
    ]
