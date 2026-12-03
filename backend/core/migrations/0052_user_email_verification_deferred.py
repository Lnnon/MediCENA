from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0051_source_observation_coverage")]

    operations = [migrations.AddField(
        model_name="user", name="email_verification_deferred",
        field=models.BooleanField(default=False),
    )]
