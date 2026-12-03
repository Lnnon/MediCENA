from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0040_require_password_change_for_existing_patients"),
    ]

    operations = [
        migrations.AddField(
            model_name="analyticsimportbatch",
            name="review_state",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
