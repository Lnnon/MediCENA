from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [("core", "0029_analytics_planning_and_replenishment")]
    operations = [migrations.CreateModel(
        name="AnalyticsImportBatch",
        fields=[
            ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
            ("name", models.CharField(max_length=150)),
            ("is_test", models.BooleanField(default=True, db_index=True)),
            ("source_reference", models.CharField(max_length=255)),
            ("records", models.JSONField()),
            ("status", models.CharField(max_length=12, default="ready")),
            ("created_at", models.DateTimeField(auto_now_add=True)),
            ("uploaded_by", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, to=settings.AUTH_USER_MODEL)),
        ],
    )]
