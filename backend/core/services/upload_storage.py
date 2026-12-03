import mimetypes
from pathlib import PurePosixPath
from urllib.parse import urlencode

from django.core import signing
from django.core.exceptions import SuspiciousFileOperation
from django.core.files.base import ContentFile
from django.core.files.storage import Storage
from django.urls import reverse
from django.utils.deconstruct import deconstructible


UPLOAD_SALT = "medicena-upload-v1"
UPLOAD_URL_AGE = 15 * 60


@deconstructible
class DatabaseUploadStorage(Storage):
    def __init__(self, prefix="media"):
        if prefix not in {"media", "private_media"}:
            raise ValueError("Unsupported upload storage prefix.")
        self.prefix = prefix

    def key(self, name):
        path = PurePosixPath(str(name).replace("\\", "/"))
        if path.is_absolute() or ".." in path.parts or not path.parts or "\x00" in str(path):
            raise SuspiciousFileOperation("Invalid upload path.")
        return f"{self.prefix}/{path}"

    def _open(self, name, mode="rb"):
        if mode not in {"r", "rb"}:
            raise ValueError("Use save() to write an upload.")
        from core.models.uploads import StoredUpload
        try:
            upload = StoredUpload.objects.get(pk=self.key(name))
        except StoredUpload.DoesNotExist as exc:
            raise FileNotFoundError(name) from exc
        return ContentFile(bytes(upload.data), name=name)

    def _save(self, name, content):
        from core.models.uploads import StoredUpload
        chunks, size = [], 0
        for chunk in content.chunks():
            size += len(chunk)
            if size > 32 * 1024 * 1024:
                raise ValueError("Upload exceeds the storage limit.")
            chunks.append(chunk)
        StoredUpload.objects.create(name=self.key(name), data=b"".join(chunks), size=size,
                                    content_type=mimetypes.guess_type(name)[0] or "application/octet-stream")
        return name

    def exists(self, name):
        from core.models.uploads import StoredUpload
        return StoredUpload.objects.filter(pk=self.key(name)).exists()

    def size(self, name):
        from core.models.uploads import StoredUpload
        try:
            return StoredUpload.objects.only("size").get(pk=self.key(name)).size
        except StoredUpload.DoesNotExist as exc:
            raise FileNotFoundError(name) from exc

    def delete(self, name):
        from core.models.uploads import StoredUpload
        StoredUpload.objects.filter(pk=self.key(name)).delete()

    def url(self, name):
        if self.prefix == "private_media":
            raise ValueError("Private proofs require their authenticated download endpoint.")
        token = signing.dumps({"key": self.key(name)}, salt=UPLOAD_SALT, compress=True)
        return reverse("stored-upload") + "?" + urlencode({"token": token})
