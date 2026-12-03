from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0034_patient_medicine_request_dosage")]

    operations = [
        migrations.AddField(
            model_name="patientmedicinerequest",
            name="medicine_type",
            field=models.CharField(blank=True, max_length=100),
        ),
    ]
