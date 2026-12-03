from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from django.core import signing
from django.core.exceptions import SuspiciousFileOperation
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from core.models.medicines import SupplyReceiptStorage
from core.models.uploads import StoredUpload
from core.services.upload_storage import DatabaseUploadStorage, UPLOAD_SALT


@override_settings(ALLOWED_HOSTS=['testserver'], DATABASE_UPLOADS_ENABLED=True)
class PersistentUploadTests(TestCase):
    def setUp(self):
        self.storage = DatabaseUploadStorage()
        self.client = APIClient()

    def test_save_reopen_size_and_collision_preserve_each_upload(self):
        first = self.storage.save('patient_prescriptions/sample.png', ContentFile(b'first image'))
        second = self.storage.save('patient_prescriptions/sample.png', ContentFile(b'second image'))
        self.assertNotEqual(first, second)
        self.assertEqual(self.storage.open(first).read(), b'first image')
        self.assertEqual(self.storage.open(second).read(), b'second image')
        self.assertEqual(self.storage.size(first), 11)
        self.assertEqual(StoredUpload.objects.count(), 2)
        self.storage.delete(second)
        self.assertFalse(self.storage.exists(second))
        with self.assertRaises(FileNotFoundError):
            self.storage.open(second)

    def test_signed_image_link_works_without_exposing_anonymous_record_access(self):
        name = self.storage.save('patient_prescriptions/sample.png', ContentFile(b'private image'))
        result = self.client.get(self.storage.url(name))
        self.assertEqual(result.status_code, 200)
        self.assertEqual(b''.join(result.streaming_content), b'private image')
        self.assertEqual(result['Content-Type'], 'image/png')
        self.assertEqual(result['Cache-Control'], 'private, no-store')
        self.assertEqual(result['X-Content-Type-Options'], 'nosniff')
        self.assertNotIn('X-Frame-Options', result)

    def test_missing_tampered_and_expired_tokens_never_return_bytes(self):
        name = self.storage.save('patient_prescriptions/sample.png', ContentFile(b'private image'))
        link = self.storage.url(name)
        self.assertEqual(self.client.get('/api/uploads/file/').status_code, 403)
        token = parse_qs(urlsplit(link).query)['token'][0]
        self.assertEqual(self.client.get('/api/uploads/file/', {'token': token + 'changed'}).status_code, 403)
        with patch('django.core.signing.time.time', return_value=1):
            expired = self.storage.url(name)
        self.assertEqual(self.client.get(expired).status_code, 403)

    def test_supported_webp_prescriptions_can_be_previewed(self):
        name = self.storage.save('patient_prescriptions/sample.webp', ContentFile(b'webp image'))
        result = self.client.get(self.storage.url(name))
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result['Content-Type'], 'image/webp')
        self.assertTrue(result['Content-Disposition'].startswith('inline;'))
        result.close()

    def test_receipt_proofs_stay_behind_the_authenticated_receipt_endpoint(self):
        storage = SupplyReceiptStorage()
        name = storage.save('supply_receipts/1/sample.pdf', ContentFile(b'private receipt'))
        self.assertEqual(storage.open(name).read(), b'private receipt')
        self.assertTrue(StoredUpload.objects.filter(name='private_media/' + name).exists())
        with self.assertRaises(ValueError):
            storage.url(name)
        forged_scope = signing.dumps({'key': 'private_media/' + name}, salt=UPLOAD_SALT)
        self.assertEqual(self.client.get('/api/uploads/file/', {'token': forged_scope}).status_code, 404)

    def test_paths_cannot_escape_the_upload_prefix(self):
        for name in ('../secret', '/absolute/file', 'nested/../../secret', '..\\secret'):
            with self.assertRaises(SuspiciousFileOperation):
                self.storage.key(name)

    def test_unknown_content_types_are_downloaded_not_rendered_as_active_html(self):
        name = self.storage.save('sample.html', ContentFile(b'<script>example</script>'))
        result = self.client.get(self.storage.url(name))
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result['Content-Type'], 'application/octet-stream')
        self.assertTrue(result['Content-Disposition'].startswith('attachment;'))
        result.close()
