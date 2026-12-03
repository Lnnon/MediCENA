from django.db import models


class StoredUpload(models.Model):
    """Persistent private upload bytes for hosts with ephemeral filesystems."""
    name = models.CharField(max_length=512, primary_key=True)
    data = models.BinaryField(editable=False)
    size = models.PositiveIntegerField()
    content_type = models.CharField(max_length=100, default="application/octet-stream")
    created_at = models.DateTimeField(auto_now_add=True)
