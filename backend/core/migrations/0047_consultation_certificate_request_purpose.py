from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0046_staff_profile_names")]

    operations = [
        migrations.AddField(
            model_name="consultation",
            name="certificate_request_purpose",
            field=models.CharField(blank=True, max_length=255),
        ),
    ]
