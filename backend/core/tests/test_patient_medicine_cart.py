import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from core.models.medicines import (
    Medicine, MedicineInventory, MedicineRequest, PatientMedicineReferralBatch,
    PatientMedicineRequest, PatientMedicineRequestBatch,
)
from core.models.accounts import StaffActivity, StaffProfile, User
from core.models.notifications import SystemNotification
from core.serializers.medicines import PatientMedicineRequestSerializer
from core.tests import test_workflows as role_tests


@override_settings(ALLOWED_HOSTS=["testserver"])
class PatientMedicineCartTests(TestCase):
    url = "/api/patient-medicine-requests/batch/"

    @classmethod
    def setUpTestData(cls):
        role_tests.RoleWorkflowTests.setUpTestData.__func__(cls)

    def setUp(self):
        self.media = TemporaryDirectory()
        self.addCleanup(self.media.cleanup)
        settings = override_settings(MEDIA_ROOT=self.media.name)
        settings.enable()
        self.addCleanup(settings.disable)

    def client_for(self, role):
        client = APIClient()
        client.force_authenticate(self.users[role])
        return client

    def submit(self, items=None, *, prescription=True, **extra):
        data = {
            "items": json.dumps(items if items is not None else [
                {"medicine_name": "Paracetamol", "dosage": "500 mg", "quantity": 12},
                {"medicine_name": "Paracetamol", "dosage": "250 mg", "quantity": 6},
            ]),
            "notes": "Please review the uploaded prescription.",
            **extra,
        }
        if prescription:
            data["prescription"] = SimpleUploadedFile("prescription.pdf", b"%PDF-1.4\nTest prescription", content_type="application/pdf")
        return self.client_for("patient").post(self.url, data, format="multipart")

    def uploaded_files(self):
        return [path for path in Path(self.media.name).rglob("*") if path.is_file()]

    def test_cart_saves_dosages_quantities_and_one_shared_prescription_for_the_signed_in_patient(self):
        response = self.submit(patient=self.other_patient.pk)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(len(response.data), 2)
        saved = list(PatientMedicineRequest.objects.filter(pk__in=[row["id"] for row in response.data]).order_by("pk"))
        self.assertEqual([(row.medicine_name, row.dosage, row.quantity) for row in saved], [("Paracetamol", "500 mg", 12), ("Paracetamol", "250 mg", 6)])
        self.assertTrue(all(row.patient_id == self.patient.pk and row.bhc_facility_id == self.bhc_facility.pk and row.status == "requested" for row in saved))
        self.assertEqual(saved[0].prescription.name, saved[1].prescription.name)
        self.assertIsNotNone(saved[0].batch_id)
        self.assertEqual({row["batch"] for row in response.data}, {saved[0].batch_id})
        self.assertEqual(saved[0].batch_id, saved[1].batch_id)
        self.assertEqual(SystemNotification.objects.filter(
            recipient=self.users["bhc"], title="New patient medicine request",
        ).count(), 1)
        self.assertEqual(len(self.uploaded_files()), 1)
        visible = self.client_for("bhc").get("/api/patient-medicine-requests/").data
        self.assertTrue(all(any(row["id"] == request.pk and row["dosage"] == request.dosage for row in visible) for request in saved))
        for request in saved:
            document = self.client_for("bhc").get(f"/api/patient-medicine-requests/{request.pk}/prescription/")
            self.assertEqual(document.status_code, 200)
            self.assertTrue(b"".join(document.streaming_content).startswith(b"%PDF"))
            document.close()
        other = APIClient()
        other.force_authenticate(self.other_user)
        self.assertEqual(other.get(f"/api/patient-medicine-requests/{saved[0].pk}/").status_code, 404)

    def test_scan_returns_the_group_for_batch_and_item_codes_in_the_assigned_bhc(self):
        response = self.submit()
        self.assertEqual(response.status_code, 201, response.data)
        another = self.submit()
        self.assertEqual(another.status_code, 201, another.data)
        self.assertNotEqual(response.data[0]["batch"], another.data[0]["batch"])
        first, second = response.data
        lookup = "/api/patient-medicine-requests/lookup/"
        codes = [f"PMB-{first['batch']}", f"PMR-{second['id']}"]
        bhc = self.client_for("bhc")
        outside = User.objects.create_user(username="other-bhc", role=User.Role.BHC)
        StaffProfile.objects.create(user=outside, facility=self.other_facility, position="BHC staff")
        outside_client = APIClient()
        outside_client.force_authenticate(outside)
        for code in codes:
            matched = bhc.get(lookup, {"code": code})
            self.assertEqual(matched.status_code, 200, matched.data)
            self.assertEqual([item["id"] for item in matched.data], [first["id"], second["id"]])
            self.assertEqual(outside_client.get(lookup, {"code": code}).status_code, 404)
            self.assertEqual(self.client_for("patient").get(lookup, {"code": code}).status_code, 403)
        legacy = bhc.get(lookup, {"code": f"PMR-{self.prescription.pk}"})
        self.assertEqual([item["id"] for item in legacy.data], [self.prescription.pk])
        self.assertEqual(bhc.get(lookup, {"code": "REF-12"}).status_code, 400)
        self.assertEqual(bhc.get(lookup, {"code": "PMB-10000"}).status_code, 404)

    def test_patient_edits_the_shared_prescription_until_review_starts(self):
        first, second = self.submit().data
        url = f"/api/patient-medicine-requests/{second['id']}/"
        replacement = SimpleUploadedFile("updated.pdf", b"%PDF-1.4\nUpdated prescription", content_type="application/pdf")
        response = self.client_for("patient").patch(url, {"prescription": replacement, "notes": "Updated"}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        items = PatientMedicineRequest.objects.filter(batch=first["batch"])
        self.assertEqual(len(set(items.values_list("prescription", flat=True))), 1)
        self.assertTrue(items.filter(prescription__endswith="updated.pdf", notes="Updated").count() == 2)
        status = self.client_for("bhc").patch(f"/api/patient-medicine-requests/{first['id']}/", {"status": "seen"})
        self.assertEqual(status.status_code, 200, status.data)
        response = self.client_for("patient").patch(url, {"notes": "Again"})
        self.assertEqual(response.status_code, 400, response.data)

    def test_marked_medicines_are_referred_together_and_can_be_scanned_as_one_batch(self):
        response = self.submit([
            {"medicine_name": name, "medicine_type": "Tablet", "dosage": "500mg", "quantity": 2}
            for name in ("Albendazole", "Amoxicillin", "Paracetamol", "Cetirizine")
        ])
        self.assertEqual(response.status_code, 201, response.data)
        marked = [row["id"] for row in response.data[:3]]
        untouched = response.data[-1]["id"]
        bhc = self.client_for("bhc")
        mark = {"status": "not_available_at_bhc"}
        for pk in marked:
            changed = bhc.patch(f"/api/patient-medicine-requests/{pk}/", mark)
            self.assertEqual(changed.status_code, 200, changed.data)
        self.assertEqual(self.client_for("patient").patch(f"/api/patient-medicine-requests/{untouched}/", mark).status_code, 400)
        endpoint = "/api/patient-medicine-requests/refer-unavailable/"
        payload = {"request_ids": marked}
        self.assertEqual(self.client_for("pharmacist").post(endpoint, payload, format="json").status_code, 403)
        self.assertEqual(bhc.post(endpoint, {"request_ids": [*marked, untouched]}, format="json").status_code, 400)

        other_order = self.submit().data[0]["id"]
        self.assertEqual(bhc.patch(f"/api/patient-medicine-requests/{other_order}/", mark).status_code, 200)
        self.assertEqual(bhc.post(endpoint, {"request_ids": [marked[0], other_order]}, format="json").status_code, 400)

        restocked = Medicine.objects.create(name="Paracetamol", medicine_type="Tablet", dosage="500 mg")
        stock = MedicineInventory.objects.create(medicine=restocked, facility=self.bhc_facility, quantity=2)
        blocked = bhc.post(endpoint, payload, format="json")
        self.assertEqual(blocked.status_code, 400, blocked.data)
        self.assertIn("Paracetamol", str(blocked.data))
        self.assertFalse(PatientMedicineReferralBatch.objects.exists())
        self.assertFalse(MedicineRequest.objects.filter(patient_request_id__in=marked).exists())
        self.assertEqual(PatientMedicineRequest.objects.filter(pk__in=marked, status=mark["status"]).count(), 3)
        stock.quantity = 0
        stock.save(update_fields=["quantity"])

        sent = bhc.post(endpoint, payload, format="json")
        self.assertEqual(sent.status_code, 201, sent.data)
        batch_id = sent.data[0]["pharmacy_request"]["referral_batch"]
        self.assertEqual({item["pharmacy_request"]["referral_batch"] for item in sent.data}, {batch_id})
        self.assertEqual({item["status"] for item in sent.data}, {"referred"})
        self.assertEqual(PatientMedicineRequest.objects.get(pk=untouched).status, "requested")
        self.assertEqual(bhc.post(endpoint, payload, format="json").status_code, 200)
        self.assertEqual(PatientMedicineReferralBatch.objects.count(), 1)
        self.assertEqual(SystemNotification.objects.filter(
            recipient=self.users["pharmacist"], title="New patient medicine referral",
        ).count(), 1)
        scanned = bhc.get("/api/patient-medicine-requests/lookup/", {"code": f"MRB-{batch_id}"})
        self.assertEqual(scanned.status_code, 200, scanned.data)
        self.assertEqual({item["id"] for item in scanned.data}, {*marked, untouched})
        queue = self.client_for("pharmacist").get("/api/medicine-requests/")
        self.assertEqual({item["patient_request"] for item in queue.data if item["referral_batch"] == batch_id}, set(marked))

    def test_invalid_item_rejects_entire_cart_before_uploading(self):
        initial = PatientMedicineRequest.objects.count()
        for invalid in (
            {"medicine_name": "Not a catalog medicine", "dosage": "500 mg", "quantity": 1},
            {"medicine_name": "Paracetamol", "medicine_type": "Unknown form", "dosage": "500 mg", "quantity": 1},
            {"medicine_name": "Paracetamol", "dosage": "", "quantity": 1},
            {"medicine_name": "Paracetamol", "dosage": "500 mg", "quantity": 0},
            {"medicine_name": "Paracetamol", "dosage": "500 mg", "quantity": 1.5},
            {"medicine_name": "Paracetamol", "dosage": "500 mg", "quantity": 1001},
        ):
            with self.subTest(invalid=invalid):
                response = self.submit([{"medicine_name": "Paracetamol", "dosage": "250 mg", "quantity": 1}, invalid])
                self.assertEqual(response.status_code, 400, response.data)
                self.assertEqual(PatientMedicineRequest.objects.count(), initial)
                self.assertEqual(self.uploaded_files(), [])

    def test_reviewed_batch_preserves_patient_entries_and_requires_verified_cho_stock(self):
        submitted = self.submit([
            {"medicine_name": "Paracetamol", "medicine_type": "Tablet", "dosage": "100 mg", "quantity": 1},
            {"medicine_name": "Amoxicillin", "medicine_type": "Tablet", "dosage": "200 mg", "quantity": 2},
            {"medicine_name": "Cetirizine", "medicine_type": "Tablet", "dosage": "10 mg", "quantity": 1},
        ]).data
        known = Medicine.objects.create(name="Amoxicillin", medicine_type="Capsule", dosage="250 mg")
        MedicineInventory.objects.create(facility=self.cho_facility, medicine=known, quantity=0)
        bhc = self.client_for("bhc")
        pharmacy = self.client_for("pharmacist")
        ids = [row["id"] for row in submitted[:2]]
        for pk in ids:
            changed = bhc.patch(f"/api/patient-medicine-requests/{pk}/", {"status": "not_available_at_bhc"})
            self.assertEqual(changed.status_code, 200, changed.data)
        payload = {
            "request_ids": ids,
            "reviewed_items": [
                {"request_id": ids[0], "name": "Unlisted fixture medicine", "type": "Syrup", "dosage": "20 mg/mL", "quantity": 4},
                {"request_id": ids[1], "name": known.name, "type": "Capsule", "dosage": "250mg", "quantity": 2},
            ],
        }
        endpoint = "/api/patient-medicine-requests/refer-unavailable/"
        response = bhc.post(endpoint, payload, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        first, second = response.data
        manual = first["pharmacy_request"]
        self.assertIsNone(manual["medicine"])
        self.assertEqual(manual["reviewed_medicine"]["name"], "Unlisted fixture medicine")
        self.assertEqual(manual["quantity"], 4)
        self.assertEqual((first["medicine_name"], first["medicine_type"], first["dosage"], first["quantity"]),
                         ("Paracetamol", "Tablet", "100 mg", 1))
        self.assertEqual(second["pharmacy_request"]["medicine"], known.pk)
        self.assertEqual(second["pharmacy_request"]["referral_batch"], manual["referral_batch"])
        self.assertEqual(PatientMedicineRequest.objects.get(pk=submitted[2]["id"]).status, "requested")
        self.assertFalse(Medicine.objects.filter(name="Unlisted fixture medicine").exists())
        self.assertEqual(bhc.post(endpoint, payload, format="json").status_code, 200)

        review_url = f"/api/medicine-requests/{manual['id']}/"
        self.assertEqual(pharmacy.get(review_url).data["patient_medicine"]["entered_by_role"], "patient")
        prescription = pharmacy.get(f"{review_url}patient-prescription/")
        self.assertEqual(prescription.status_code, 200)
        self.assertIn(b"Test prescription", b"".join(prescription.streaming_content))
        prescription.close()
        self.assertEqual(pharmacy.patch(review_url, {"status": "approved"}).status_code, 400)

        verified = Medicine.objects.create(name="Unlisted fixture medicine", medicine_type="Syrup", dosage="20 mg/mL")
        stock = MedicineInventory.objects.create(facility=self.cho_facility, medicine=verified, quantity=6)
        accept = {"status": "approved", "inventory_selection": stock.pk}
        self.assertEqual(pharmacy.patch(review_url, accept).status_code, 400)
        self.assertEqual(pharmacy.patch(review_url, {
            **accept, "inventory_selection": self.stock.pk, "prescription_verified": True,
        }).status_code, 400)
        accepted = pharmacy.patch(review_url, {**accept, "prescription_verified": True})
        self.assertEqual(accepted.status_code, 200, accepted.data)
        stock.refresh_from_db()
        self.assertEqual(stock.quantity, 6)
        dispatch_url = f"/api/medicine-requests/referral-batches/{manual['referral_batch']}/dispatch/"
        dispatch = {"items": [{"request_id": manual["id"], "medicine_id": verified.pk}]}
        self.assertEqual(pharmacy.post(dispatch_url, dispatch, format="json").status_code, 200)
        self.assertEqual(pharmacy.post(dispatch_url, dispatch, format="json").status_code, 200)
        stock.refresh_from_db()
        self.assertEqual(stock.quantity, 2)
        patient = self.client_for("patient").get(f"/api/patient-medicine-requests/{first['id']}/").data
        self.assertEqual(patient["status"], "received")
        self.assertEqual(patient["pharmacy_request"]["dispensed_medicine"]["id"], verified.pk)

    def test_walk_in_review_shares_one_uploaded_prescription_and_retries_safely(self):
        submission_id = str(uuid4())
        url = "/api/medicine-requests/refer-for-review/"
        items = [{"name": "Unlisted walk-in fixture", "quantity": 5}, {"name": "Second walk-in fixture", "quantity": 2}]

        def payload(patient_id, contents=b"%PDF-1.4\nWalk-in prescription"):
            return {
                "patient": patient_id, "submission_id": submission_id, "items": json.dumps(items),
                "prescription": SimpleUploadedFile("prescription.pdf", contents, content_type="application/pdf"),
            }

        bhc = self.client_for("bhc")
        self.assertEqual(bhc.post(url, payload(self.other_patient.pk), format="multipart").status_code, 400)
        self.assertEqual(bhc.post(url, payload(self.patient.pk, b"invalid"), format="multipart").status_code, 400)
        self.assertEqual(self.uploaded_files(), [])
        response = bhc.post(url, payload(self.patient.pk), format="multipart")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(len(self.uploaded_files()), 1)
        batches = {item["pharmacy_request"]["referral_batch"] for item in response.data}
        self.assertEqual(len(batches), 1)
        self.assertTrue(all(item["pharmacy_request"]["medicine"] is None for item in response.data))
        referral_id = response.data[0]["pharmacy_request"]["id"]
        details = self.client_for("pharmacist").get(f"/api/medicine-requests/{referral_id}/").data
        self.assertEqual(details["patient_medicine"]["entered_by_role"], "bhc")
        retry = bhc.post(url, payload(self.patient.pk), format="multipart")
        self.assertEqual(retry.status_code, 200, retry.data)
        self.assertEqual([item["id"] for item in response.data], [item["id"] for item in retry.data])
        self.assertEqual(len(self.uploaded_files()), 1)

    def test_bhc_referral_catalog_contains_only_pharmacy_medicines(self):
        local = Medicine.objects.create(name="BHC-only fixture", medicine_type="Tablet", dosage="25 mg")
        MedicineInventory.objects.create(facility=self.bhc_facility, medicine=local, quantity=10)
        Medicine.objects.create(name="Catalog-only fixture", medicine_type="Tablet", dosage="50 mg")
        unavailable = Medicine.objects.create(name="Out-of-stock fixture", medicine_type="Capsule", dosage="10 mg")
        MedicineInventory.objects.create(facility=self.cho_facility, medicine=unavailable, quantity=0)
        placeholder = Medicine.objects.create(name="Unspecified formulation fixture")
        MedicineInventory.objects.create(facility=self.cho_facility, medicine=placeholder, quantity=0)
        url = "/api/medicines/pharmacy-catalog/"
        response = self.client_for("bhc").get(url)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual({row["id"] for row in response.data}, {self.medicine.pk, unavailable.pk})
        self.assertTrue(all(set(row) == {"id", "name", "medicine_type", "dosage"} for row in response.data))
        self.assertEqual(self.client_for("patient").get(url).status_code, 403)

    def test_cart_saves_each_medicine_type_and_exposes_it_to_the_bhc(self):
        response = self.submit([
            {"medicine_name": "Paracetamol", "medicine_type": medicine_type, "dosage": "500 mg", "quantity": 1}
            for medicine_type in ("Tablet", "Capsule")
        ])
        self.assertEqual(response.status_code, 201, response.data)
        request_ids = {row["id"] for row in response.data}
        self.assertEqual(
            set(PatientMedicineRequest.objects.filter(pk__in=request_ids).values_list("medicine_type", flat=True)),
            {"Tablet", "Capsule"},
        )
        visible = self.client_for("bhc").get("/api/patient-medicine-requests/").data
        self.assertEqual({row["medicine_type"] for row in visible if row["id"] in request_ids}, {"Tablet", "Capsule"})

    def test_cart_requires_prescription_and_rejects_duplicate_dosages_or_malformed_items(self):
        self.assertEqual(self.submit(prescription=False).status_code, 400)
        duplicate = [{"medicine_name": "Paracetamol", "dosage": dose, "quantity": 1} for dose in ("500 mg", "500mg")]
        self.assertEqual(self.submit(duplicate).status_code, 400)
        self.assertEqual(self.submit([]).status_code, 400)
        self.assertEqual(self.submit(items="bad shape").status_code, 400)
        response = self.client_for("patient").post(self.url, {"items": "not-json"}, format="multipart")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.uploaded_files(), [])

    def test_nonpatients_cannot_submit_prescription_carts(self):
        for role in ("bhc", "cho", "doctor", "pharmacist", "opd"):
            self.assertEqual(self.client_for(role).post(self.url, {}, format="json").status_code, 403)
        self.assertIn(APIClient().post(self.url, {}, format="json").status_code, (401, 403))

    def test_save_failure_rolls_back_requests_notifications_activity_and_uploaded_file(self):
        models = (PatientMedicineRequest, PatientMedicineRequestBatch, SystemNotification, StaffActivity)
        counts = [model.objects.count() for model in models]
        original_create = PatientMedicineRequestSerializer.create
        calls = 0

        def fail_second(serializer, data):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("Simulated storage workflow failure")
            return original_create(serializer, data)

        with patch.object(PatientMedicineRequestSerializer, "create", fail_second), self.assertRaises(RuntimeError):
            self.submit()
        self.assertEqual([model.objects.count() for model in models], counts)
        self.assertEqual(self.uploaded_files(), [])
