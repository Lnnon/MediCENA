from contextlib import contextmanager
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.core.files.storage import FileSystemStorage
from django.core.files.uploadedfile import SimpleUploadedFile

from core.models.medicines import MedicineSupplyReceipt


def signed_receipt():
    return SimpleUploadedFile("receipt.pdf", b"%PDF-1.4\nTest delivery receipt", content_type="application/pdf")


@contextmanager
def temporary_receipt_storage():
    with TemporaryDirectory() as path, patch.object(MedicineSupplyReceipt._meta.get_field("proof"), "storage", FileSystemStorage(location=path)):
        yield


def confirm_receipt(client, request_url, quantity):
    with temporary_receipt_storage():
        return client.post(f"{request_url}receipt/", {"actual_quantity": quantity, "proof": signed_receipt()}, format="multipart")
