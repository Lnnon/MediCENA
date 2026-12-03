from unittest.mock import MagicMock, patch

from django.db.utils import ConnectionDoesNotExist
from django.test import SimpleTestCase, TestCase
from rest_framework.test import APIClient

from core.analytics.disease_data import canonical_disease_id, unique_diseases
from core.models.accounts import User
from core.models.gis import Disease


class DiseaseCatalogTests(SimpleTestCase):
    def setUp(self):
        self.diseases = [
            Disease(id=8, disease_name=" Dengue ", category="Infectious Disease"),
            Disease(id=1, disease_name="Dengue", category="Infectious Disease"),
            Disease(id=5, disease_name="Diarrhea", category="Gastrointestinal Disease"),
        ]

    def test_duplicate_labels_have_one_stable_id_without_changing_the_catalog(self):
        choices = unique_diseases(self.diseases)
        self.assertEqual([(item.pk, item.disease_name) for item in choices], [(1, "Dengue"), (5, "Diarrhea")])
        self.assertEqual(len(self.diseases), 3)

    def test_old_filter_id_resolves_to_the_populated_canonical_condition(self):
        records = MagicMock()
        records.exclude.return_value.order_by.return_value = sorted(self.diseases, key=lambda item: item.pk)
        with patch("core.analytics.disease_data.Disease.objects.using", return_value=records):
            self.assertEqual(canonical_disease_id(8), 1)
            self.assertEqual(canonical_disease_id(5), 5)
            self.assertEqual(canonical_disease_id(999), 999)

    def test_all_diseases_filter_needs_no_extra_catalog_query(self):
        with patch("core.analytics.disease_data.Disease.objects.using", side_effect=AssertionError("Unneeded query")):
            self.assertIsNone(canonical_disease_id(None))

    def test_gis_outage_preserves_existing_error_handling(self):
        with patch("core.analytics.disease_data.Disease.objects.using", side_effect=ConnectionDoesNotExist):
            self.assertEqual(canonical_disease_id(8), 8)


class DiseaseCatalogApiTests(TestCase):
    def test_public_choices_do_not_repeat_the_same_condition(self):
        client = APIClient()
        user = User.objects.create_user(username="catalog-cho", role="cho")
        client.force_authenticate(user)
        records = MagicMock()
        records.exclude.return_value.order_by.return_value = [
            Disease(id=8, disease_name="Dengue", category="Infectious Disease"),
            Disease(id=1, disease_name="Dengue", category="Infectious Disease"),
            Disease(id=11, disease_name="Cough", category="Respiratory Symptom"),
        ]
        with patch("core.views.gis.Disease.objects.using", return_value=records):
            response = client.get("/api/diseases/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([(item["id"], item["disease_name"]) for item in response.data], [(11, "Cough"), (1, "Dengue")])
