from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.models.facilities import Facility
from core.models.analytics import MedicineStockMovement
from core.models.medicines import Medicine, MedicineInventory, MedicineLotCheck
from core.models.accounts import StaffProfile, User
from core.models.notifications import SMSDelivery, SystemNotification


@override_settings(ALLOWED_HOSTS=["testserver"])
class InventoryCatalogTests(TestCase):
    def setUp(self):
        self.facility = Facility.objects.create(name="Catalog CHO", facility_type="cho", address="Lucena")
        self.user = User.objects.create_user(username="catalog-pharmacist", role="pharmacist")
        StaffProfile.objects.create(user=self.user, facility=self.facility, position="Pharmacist")
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.payload = {"formulation_verified": True, "medicine_name": "Metformin", "category": "Anti-diabetics", "medicine_type": "Tablet", "dosage": "500mg", "quantity": 12, "issued_date": "2026-11-01", "expiry_date": "2028-11-01"}

    def test_save_list_duplicate_and_edit(self):
        saved = self.client.post("/api/medicine-inventory/", self.payload, format="json")
        self.assertEqual(saved.status_code, 201, saved.data)
        self.assertEqual(saved.data["medicine_detail"]["name"], "Metformin")
        self.assertEqual(saved.data["medicine_detail"]["category"], "Anti-diabetics")
        self.assertEqual(saved.data["quantity"], 12)
        listed = self.client.get("/api/medicine-inventory/")
        self.assertIn(saved.data["id"], [row["id"] for row in listed.data])
        repeated = self.client.post("/api/medicine-inventory/", self.payload, format="json")
        self.assertEqual(repeated.status_code, 400, repeated.data)
        self.assertEqual(MedicineInventory.objects.count(), 1)
        self.assertEqual(Medicine.objects.count(), 1)
        updated = self.client.patch(f'/api/medicine-inventory/{saved.data["id"]}/', {**self.payload, "quantity": 20}, format="json")
        self.assertEqual(updated.status_code, 200, updated.data)
        self.assertEqual(updated.data["quantity"], 20)

    def test_invalid_name_category_stock_and_dosage(self):
        for changes in [{"medicine_name": "Unlisted"}, {"category": "Anti-infectious"}, {"quantity": -1}, {"dosage": "invalid"}]:
            response = self.client.post("/api/medicine-inventory/", {**self.payload, **changes}, format="json")
            self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(MedicineInventory.objects.count(), 0)

    def test_old_category_alias_is_accepted(self):
        response = self.client.post("/api/medicine-inventory/", {**self.payload, "medicine_name": "Paracetamol", "category": "Analgesic"}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["medicine_detail"]["category"], "Supportive/Other Therapy")

    def test_unchanged_legacy_medicine_can_be_edited(self):
        medicine = Medicine.objects.create(name="Legacy Medicine", category="Old Category", medicine_type="Tablet", dosage="500mg")
        inventory = MedicineInventory.objects.create(facility=self.facility, medicine=medicine, quantity=1)
        response = self.client.patch(f"/api/medicine-inventory/{inventory.pk}/", {**self.payload, "medicine_name": "Legacy Medicine", "category": "Old Category"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)


    def test_complete_catalog_seed_is_idempotent_and_preserves_stock(self):
        from django.core.management import call_command
        from core.data.medicine_catalog import MEDICINE_CATALOG
        from core.models.medicines import MedicineCatalogEntry
        from collections import Counter
        self.assertEqual(len(MEDICINE_CATALOG), 75)
        self.assertEqual(len({item["name"].lower() for item in MEDICINE_CATALOG}), 75)
        self.assertEqual(list(Counter(item["category"] for item in MEDICINE_CATALOG).values()), [21, 2, 8, 18, 3, 4, 18, 1])
        for item in MEDICINE_CATALOG:
            self.assertTrue(all(p["verified"] is False for p in item["reference_presentations"]))
        saved = self.client.post("/api/medicine-inventory/", self.payload, format="json")
        before = list(MedicineInventory.objects.values())
        call_command("seed_medicine_catalog", verbosity=0)
        call_command("seed_medicine_catalog", verbosity=0)
        self.assertEqual(MedicineCatalogEntry.objects.count(), 75)
        self.assertEqual(before, list(MedicineInventory.objects.values()))
        self.assertEqual(saved.status_code, 201)

    def test_distinct_formulations_and_verification(self):
        first = self.client.post("/api/medicine-inventory/", self.payload, format="json")
        self.assertEqual(first.status_code, 201, first.data)
        other = self.client.post("/api/medicine-inventory/", {**self.payload, "dosage": "850 mg"}, format="json")
        self.assertEqual(other.status_code, 201, other.data)
        self.assertNotEqual(first.data["medicine"], other.data["medicine"])
        rejected = self.client.post("/api/medicine-inventory/", {**self.payload, "formulation_verified": False}, format="json")
        self.assertEqual(rejected.status_code, 400)
        invalid_date = self.client.post("/api/medicine-inventory/", {**self.payload, "expiry_date": "2026-01-01"}, format="json")
        self.assertEqual(invalid_date.status_code, 400)

    def test_edit_date_preserves_other_facility_stock(self):
        first = self.client.post("/api/medicine-inventory/", self.payload, format="json")
        other = Facility.objects.create(name="Other facility", facility_type="bhc", address="Lucena")
        stock = MedicineInventory.objects.create(facility=other, medicine_id=first.data["medicine"], quantity=25)
        updated = self.client.patch(f'/api/medicine-inventory/{first.data["id"]}/', {**self.payload, "expiry_date": "2029-11-01"}, format="json")
        self.assertEqual(updated.status_code, 200, updated.data)
        stock.refresh_from_db()
        self.assertEqual(stock.quantity, 25)
        self.assertEqual(str(stock.medicine.expiry_date), "2028-11-01")


@override_settings(ALLOWED_HOSTS=["testserver"])
class BhcInventoryFormTests(TestCase):
    def setUp(self):
        facility = Facility.objects.create(name="Form BHC", facility_type="bhc")
        self.user = User.objects.create_user(username="form-bhc", role="bhc")
        StaffProfile.objects.create(user=self.user, facility=facility)
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.today = timezone.localdate()
        self.payload = {
            "formulation_verified": True,
            "medicine_name": "Paracetamol",
            "category": "Supportive/Other Therapy",
            "medicine_type": "Tablet",
            "dosage": "500 mg",
            "quantity": 1000,
            "issued_date": self.today.isoformat(),
            "expiry_date": (self.today + timedelta(days=90)).isoformat(),
        }

    def test_saves_maximum_quantity_without_a_batch(self):
        response = self.client.post("/api/medicine-inventory/", self.payload, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["quantity"], 1000)
        self.assertEqual(response.data["medicine_detail"]["batch_number"], "")

    def test_rejects_invalid_add_quantities(self):
        for quantity in (0, -1, 1001, 1.5):
            response = self.client.post("/api/medicine-inventory/", {**self.payload, "quantity": quantity}, format="json")
            self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(MedicineInventory.objects.count(), 0)

    def test_edit_quantity_must_be_a_whole_number_between_zero_and_1000(self):
        saved = self.client.post("/api/medicine-inventory/", self.payload, format="json")
        self.assertEqual(saved.status_code, 201, saved.data)
        url = f'/api/medicine-inventory/{saved.data["id"]}/'
        for quantity in (0, 1000):
            response = self.client.patch(url, {**self.payload, "quantity": quantity}, format="json")
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(MedicineInventory.objects.get(pk=saved.data["id"]).quantity, quantity)
        for quantity in (-1, 1.5, 1001):
            response = self.client.patch(url, {**self.payload, "quantity": quantity}, format="json")
            self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(MedicineInventory.objects.get(pk=saved.data["id"]).quantity, 1000)

    def test_lot_checks_audit_exact_batch_and_prevent_repeat_deductions(self):
        saved = self.client.post("/api/medicine-inventory/", self.payload, format="json")
        self.assertEqual(saved.status_code, 201, saved.data)
        older = MedicineInventory.objects.get(pk=saved.data["id"])
        newer_medicine = Medicine.objects.create(name="Paracetamol", medicine_type="Tablet", dosage="500MG",
                                                 expiry_date=self.today + timedelta(days=120))
        newer = MedicineInventory.objects.create(medicine=newer_medicine, facility=older.facility, quantity=2000)
        endpoint = f"/api/medicine-inventory/{newer.pk}/lot-checks/"

        def payload(action, expected, **values):
            return {"action": action, "expected_medicine": newer.medicine_id, "expected_quantity": expected,
                    "submission_id": str(uuid4()), **values}

        reviewed = self.client.post(endpoint, payload("review", 2000), format="json")
        self.assertEqual(reviewed.status_code, 201, reviewed.data)
        self.assertEqual(reviewed.data["inventory"]["quantity"], 2000)
        adjusted = self.client.post(endpoint, payload("adjust", 2000, quantity=1999, reason="Count discrepancy"), format="json")
        self.assertEqual(adjusted.status_code, 201, adjusted.data)
        stale = self.client.post(endpoint, payload("remove", 2000, quantity=10, reason="Damaged"), format="json")
        self.assertEqual(stale.status_code, 400, stale.data)
        excessive = self.client.post(endpoint, payload("remove", 1999, quantity=2000, reason="Damaged"), format="json")
        self.assertEqual(excessive.status_code, 400, excessive.data)

        removal = payload("remove", 1999, quantity=10, reason="Damaged packaging")
        removed = self.client.post(endpoint, removal, format="json")
        self.assertEqual(removed.status_code, 201, removed.data)
        self.assertEqual(self.client.post(endpoint, removal, format="json").status_code, 200)
        older.refresh_from_db()
        newer.refresh_from_db()
        self.assertEqual((older.quantity, newer.quantity), (1000, 1989))
        self.assertEqual(list(MedicineStockMovement.objects.filter(medicine=newer_medicine).order_by("pk").values_list("quantity_change", flat=True)), [-1, -10])
        records = self.client.get(endpoint).data
        self.assertEqual([record["action"] for record in records], ["remove", "adjust", "review"])
        self.assertEqual(records[0]["reason"], "Damaged packaging")
        self.assertEqual(records[0]["staff"], self.user.username)
        self.assertEqual(records[0]["lot"]["expires"], newer_medicine.expiry_date.isoformat())
        self.assertEqual(MedicineLotCheck.objects.filter(inventory=newer).count(), 3)

        other_site = Facility.objects.create(name="Different BHC", facility_type="bhc")
        other_user = User.objects.create_user(username="other-bhc", role="bhc")
        StaffProfile.objects.create(user=other_user, facility=other_site)
        other_client = APIClient()
        other_client.force_authenticate(other_user)
        self.assertEqual(other_client.get(endpoint).status_code, 404)
        self.assertEqual(other_client.post(endpoint, payload("review", 1989), format="json").status_code, 404)

    def test_expiry_notifications_are_per_lot_and_sent_once_at_each_threshold(self):
        own_site = self.user.staff_profile.facility
        pharmacy = Facility.objects.create(name="Other Pharmacy", facility_type="cho")
        pharmacist = User.objects.create_user(username="expiry-pharmacist", role="pharmacist")
        StaffProfile.objects.create(user=pharmacist, facility=pharmacy)
        pharmacy_client = APIClient()
        pharmacy_client.force_authenticate(pharmacist)
        medicine = Medicine.objects.create(name="Paracetamol", medicine_type="Tablet", dosage="500 mg",
                                           expiry_date=self.today + timedelta(days=31))
        lot = MedicineInventory.objects.create(medicine=medicine, facility=own_site, quantity=18)
        remote = MedicineInventory.objects.create(medicine=medicine, facility=pharmacy, quantity=50)
        empty = Medicine.objects.create(name="Other medicine", expiry_date=self.today + timedelta(days=23))
        MedicineInventory.objects.create(medicine=empty, facility=own_site, quantity=0)
        expired = Medicine.objects.create(name="Expired medicine", expiry_date=self.today - timedelta(days=1))
        MedicineInventory.objects.create(medicine=expired, facility=own_site, quantity=7)
        url = "/api/notifications/"
        with patch("core.services.medicine_expiry.timezone.localdate", return_value=self.today):
            self.assertFalse(self.client.get(url).data)
        with patch("core.services.medicine_expiry.timezone.localdate", return_value=self.today + timedelta(days=1)):
            notices = self.client.get(url).data
            self.assertEqual(len(notices), 1)
            self.assertEqual(notices[0]["object_id"], lot.pk)
            self.assertEqual(notices[0]["target_page"], "inventory")
            self.assertIn("Expires in 30 days", notices[0]["message"])
            self.assertEqual(len(self.client.get(url).data), 1)
            self.assertEqual([notice["object_id"] for notice in pharmacy_client.get(url).data], [remote.pk])
        with patch("core.services.medicine_expiry.timezone.localdate", return_value=self.today + timedelta(days=24)):
            notices = self.client.get(url).data
            self.assertEqual(len(notices), 2)
            self.assertIn("Expires in 7 days", notices[0]["message"])
            self.assertEqual(len(self.client.get(url).data), 2)
        self.assertEqual(SystemNotification.objects.filter(recipient=self.user, object_type="inventory_expiry").count(), 2)
        self.assertFalse(SMSDelivery.objects.exists())

    def test_rejects_past_expiry_and_expiry_on_the_issue_date(self):
        for expiry in (self.today - timedelta(days=31), self.today - timedelta(days=1), self.today):
            response = self.client.post("/api/medicine-inventory/", {
                **self.payload,
                "issued_date": (self.today - timedelta(days=60)).isoformat(),
                "expiry_date": expiry.isoformat(),
            }, format="json")
            self.assertEqual(response.status_code, 400, response.data)
        future = (self.today + timedelta(days=30)).isoformat()
        response = self.client.post("/api/medicine-inventory/", {
            **self.payload, "issued_date": future, "expiry_date": future,
        }, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(MedicineInventory.objects.count(), 0)
