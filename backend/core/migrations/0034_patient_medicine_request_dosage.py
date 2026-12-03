from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0033_staff_face_photos")]

    operations = [
        migrations.AddField(
            model_name="patientmedicinerequest",
            name="dosage",
            field=models.CharField(blank=True, max_length=100),
        ),
    ]
