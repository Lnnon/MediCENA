from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0038_unavailable_medicine_referral_batches")]

    operations = [
        migrations.AddField(
            model_name="user",
            name="must_change_password",
            field=models.BooleanField(default=False),
        ),
    ]
