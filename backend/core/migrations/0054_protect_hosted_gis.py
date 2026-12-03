from django.db import migrations


def protect_hosted_gis(apps, schema_editor):
    connection = schema_editor.connection
    if connection.vendor != "postgresql":
        return
    with connection.cursor() as cursor:
        cursor.execute("SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated')")
        if cursor.fetchone()[0] != 2:
            return
        existing = set(connection.introspection.table_names(cursor))
        for table in ("barangays", "puroks", "diseases", "disease_cases", "django_migrations"):
            if table not in existing:
                continue
            qualified = schema_editor.quote_name(table)
            # GIS records are served through authenticated, scoped Django APIs.
            cursor.execute(f"ALTER TABLE {qualified} ENABLE ROW LEVEL SECURITY")
            cursor.execute(f"REVOKE ALL ON TABLE {qualified} FROM anon, authenticated")


class Migration(migrations.Migration):
    dependencies = [("core", "0053_persistent_uploads")]
    operations = [migrations.RunPython(protect_hosted_gis, migrations.RunPython.noop)]
