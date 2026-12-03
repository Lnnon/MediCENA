from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0032_account_verification_unisms")]

    operations = [
        migrations.AddField(
            model_name="staffregistration",
            name="face_photo",
            field=models.BinaryField(editable=False, null=True),
        ),
        migrations.AddField(
            model_name="staffprofile",
            name="face_photo",
            field=models.BinaryField(editable=False, null=True),
        ),
    ]
