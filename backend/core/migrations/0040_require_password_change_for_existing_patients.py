from django.db import migrations


def require_first_login_password(apps, schema_editor):
    User = apps.get_model("core", "User")
    User.objects.using(schema_editor.connection.alias).filter(role="patient").update(must_change_password=True)


class Migration(migrations.Migration):
    dependencies = [("core", "0039_patient_first_login_password")]

    operations = [migrations.RunPython(require_first_login_password, migrations.RunPython.noop)]
