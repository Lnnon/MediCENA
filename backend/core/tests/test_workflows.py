from datetime import date, datetime, timedelta
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.core.files.base import ContentFile
from django.db import OperationalError
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.models.accounts import User, StaffProfile, StaffActivity
from core.models.facilities import Facility
from core.models.patients import PatientProfile
from core.models.referrals import Referral, Consultation
from core.models.medicines import (
    Medicine,
    MedicineInventory,
    MedicineRequest,
    PatientMedicineReferralBatch,
    PatientMedicineRequest,
    PatientMedicineDistribution,
)
from core.models.notifications import SystemNotification
from core.tests.receipt_fixtures import confirm_receipt, signed_receipt, temporary_receipt_storage


VITAL_SIGN_VALUES = {
    "blood_pressure": "110/70", "temperature": "36.7", "oxygen_saturation": "98", "cardiac_rate": "72",
    "respiration_rate": "16", "weight": "65", "height": "170",
}


def opd_vital_signs_payload(**changes):
    return {**VITAL_SIGN_VALUES, "recorded_at": timezone.now().isoformat(), **changes}


def bhc_vital_signs_payload(**changes):
    return {**VITAL_SIGN_VALUES, "bhc_recorded_at": timezone.now().isoformat(), **changes}


@override_settings(ALLOWED_HOSTS=["testserver"])
class RoleWorkflowTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.cho_facility = Facility.objects.create(name="Lucena City Health Office", facility_type="cho", address="Lucena")
        cls.bhc_facility = Facility.objects.create(name="Barangay One BHC", facility_type="bhc", address="Lucena")
        cls.other_facility = Facility.objects.create(name="Barangay Two BHC", facility_type="bhc", address="Lucena")
        cls.users = {}
        for role in ("cho", "opd", "pharmacist", "doctor", "bhc", "patient"):
            user = User.objects.create_user(username=role, password="Workflow-test-934!", role=role, email=f"{role}@example.test")
            cls.users[role] = user
            if role != "patient":
                StaffProfile.objects.create(user=user, facility=cls.bhc_facility if role == "bhc" else cls.cho_facility,
                                            position={"cho": "CHO Administrator", "opd": "OPD Personnel", "pharmacist": "Pharmacist", "doctor": "Doctor", "bhc": "Barangay Health Worker"}[role],
                                            barangay_designation="One" if role == "bhc" else "")
        cls.patient = PatientProfile.objects.create(user=cls.users["patient"], primary_facility=cls.bhc_facility, barangay="One", address="One")
        cls.other_user = User.objects.create_user(username="other-patient", role="patient")
        cls.other_patient = PatientProfile.objects.create(user=cls.other_user, primary_facility=cls.other_facility, barangay="Two", address="Two")
        cls.referral = Referral.objects.create(patient=cls.patient, referred_by=cls.users["bhc"], source_facility=cls.bhc_facility, destination_facility=cls.cho_facility, reason="Review")
        cls.other_referral = Referral.objects.create(patient=cls.other_patient, referred_by=cls.users["bhc"], source_facility=cls.other_facility, destination_facility=cls.cho_facility, reason="Other")
        cls.medicine = Medicine.objects.create(name="Test medicine", medicine_type="Tablet", dosage="500mg")
        cls.stock = MedicineInventory.objects.create(facility=cls.cho_facility, medicine=cls.medicine, quantity=100)
        cls.supply = MedicineRequest.objects.create(requested_by=cls.users["bhc"], source_facility=cls.bhc_facility, medicine=cls.medicine, quantity=20)
        cls.prescription = PatientMedicineRequest.objects.create(patient=cls.patient, requested_by=cls.users["patient"], bhc_facility=cls.bhc_facility)

    def client_for(self, role):
        client = APIClient()
        client.force_authenticate(self.users[role])
        return client

    def test_prescription_file_is_available_to_the_request_owner_and_assigned_bhc(self):
        url = f"/api/patient-medicine-requests/{self.prescription.pk}/prescription/"
        bhc = self.client_for("bhc")
        self.assertEqual(bhc.get(url).status_code, 404)

        with TemporaryDirectory() as media_root, self.settings(MEDIA_ROOT=media_root, DEBUG=False):
            document = b"%PDF-1.4\nTest prescription"
            self.prescription.prescription.save("example.pdf", ContentFile(document))
            for client in (bhc, self.client_for("patient")):
                response = client.get(url)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response["Content-Type"], "application/pdf")
                self.assertEqual(b"".join(response.streaming_content), document)
                response.close()

            other_patient = APIClient()
            other_patient.force_authenticate(self.other_user)
            self.assertEqual(other_patient.get(url).status_code, 404)
            self.assertEqual(self.client_for("pharmacist").get(url).status_code, 403)

    @patch("core.serializers.medicines.timezone.localdate", return_value=date(2026, 11, 13))
    def test_bhc_pedia_referrals_require_patient_to_be_no_older_than_18(self, _):
        bhc = self.client_for("bhc")
        payload = {"patient": self.patient.pk, "specialty": "Pedia", "reason": "Assessment", **bhc_vital_signs_payload()}
        self.patient.date_of_birth = date(2007, 11, 13)
        self.patient.save(update_fields=["date_of_birth"])
        blocked = bhc.post("/api/referrals/", payload)
        self.assertEqual(blocked.status_code, 400)
        self.assertIn("specialty", blocked.data)
        self.assertEqual(bhc.post("/api/referrals/", {**payload, "specialty": "GP"}).status_code, 201)

        self.patient.date_of_birth = date(2007, 11, 14)
        self.patient.save(update_fields=["date_of_birth"])
        self.assertEqual(bhc.post("/api/referrals/", payload).status_code, 201)

    def test_patient_and_pharmacist_cannot_access_other_clinical_records(self):
        patient = self.client_for("patient")
        self.assertEqual([item["id"] for item in patient.get("/api/patient-profiles/").data], [self.patient.id])
        self.assertEqual(patient.get(f"/api/patient-profiles/{self.other_patient.id}/").status_code, 404)
        self.assertEqual(patient.get("/api/staff-profiles/").status_code, 403)
        self.assertEqual(patient.patch(f"/api/referrals/{self.referral.id}/", {"status": "completed"}).status_code, 403)
        pharmacy = self.client_for("pharmacist")
        self.assertEqual(pharmacy.get("/api/referrals/").status_code, 403)
        self.assertEqual(pharmacy.get("/api/patient-profiles/").status_code, 403)
        self.assertEqual(self.client_for("opd").get("/api/medicine-inventory/").status_code, 403)

    def test_cho_monitors_referrals_and_medicines_without_operational_access(self):
        admin = self.client_for("cho")
        for endpoint in ("referrals", "medicines", "medicine-inventory", "medicine-requests", "patient-medicine-distributions"):
            self.assertEqual(admin.get(f"/api/{endpoint}/").status_code, 200)
            self.assertEqual(admin.post(f"/api/{endpoint}/", {}).status_code, 403)
        for endpoint, record in (("referrals", self.referral), ("medicines", self.medicine), ("medicine-inventory", self.stock), ("medicine-requests", self.supply)):
            self.assertEqual(admin.patch(f"/api/{endpoint}/{record.pk}/", {}).status_code, 403)
            self.assertEqual(admin.delete(f"/api/{endpoint}/{record.pk}/").status_code, 403)
        self.assertEqual(admin.get("/api/medicine-inventory/?scope=citywide").status_code, 200)

    def test_cho_creates_new_roles_and_controls_staff_access(self):
        admin = self.client_for("cho")
        for position, role in (("OPD Personnel", "opd"), ("Pharmacist", "pharmacist")):
            response = admin.post("/api/staff-profiles/", {"username": f"new-{role}", "email": f"new-{role}@example.test", "password": "New-account-723!", "position": position})
            self.assertEqual(response.status_code, 201, response.data)
            self.assertEqual(response.data["user"]["role"], role)
            self.assertEqual(response.data["facility"], self.cho_facility.id)
        profile = self.users["opd"].staff_profile
        self.assertEqual(admin.patch(f"/api/staff-profiles/{profile.id}/", {"is_active": False}).status_code, 200)
        self.users["opd"].refresh_from_db()
        self.assertFalse(self.users["opd"].is_active)
        self.assertEqual(self.client_for("patient").post("/api/staff-profiles/", {}).status_code, 403)

    def test_opd_assigns_doctor_and_doctor_records_consultation(self):
        opd = self.client_for("opd")
        self.assertEqual(opd.post(f"/api/referrals/{self.referral.id}/vital-signs/", opd_vital_signs_payload()).status_code, 201)
        response = opd.patch(f"/api/referrals/{self.referral.id}/", {"assigned_doctor": self.users["doctor"].id})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(SystemNotification.objects.filter(recipient=self.users["doctor"], object_id=self.referral.id).exists())
        doctor = self.client_for("doctor")
        self.assertEqual(doctor.get(f"/api/referrals/{self.other_referral.id}/").status_code, 404)
        self.assertEqual(doctor.patch(f"/api/referrals/{self.referral.id}/", {"status": "accepted"}).status_code, 200)
        response = doctor.post("/api/consultations/", {
            "referral": self.referral.id, "subjective": "Patient statements", "objective": "Observed signs",
            "assessment": "Clinical assessment", "diagnosis": "Test diagnosis", "treatment_plan": "Test plan",
            "disposition": "Managed at CHO",
        })
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(doctor.patch(f"/api/referrals/{self.referral.id}/", {"status": "completed"}).status_code, 200)
        self.assertEqual(doctor.post("/api/consultations/", {"referral": self.other_referral.id, "diagnosis": "No", "treatment_plan": "No"}).status_code, 400)
        self.assertEqual(self.client_for("patient").get("/api/consultations/").data[0]["diagnosis"], "Test diagnosis")

    def test_dispatch_receipt_and_stock_cannot_be_repeated(self):
        pharmacy = self.client_for("pharmacist")
        bhc = self.client_for("bhc")
        url = f"/api/medicine-requests/{self.supply.id}/"
        self.assertEqual(bhc.patch(url, {"status": "approved"}).status_code, 400)
        self.assertEqual(pharmacy.patch(url, {"status": "approved"}).status_code, 200)
        self.assertEqual(bhc.get(url).data["status"], "approved")
        self.assertEqual(pharmacy.patch(url, {"status": "dispatched"}).status_code, 200)
        self.assertEqual(bhc.get(url).data["status"], "dispatched")
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 80)
        self.assertEqual(pharmacy.patch(url, {"status": "dispatched"}).status_code, 200)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 80)
        self.assertEqual(pharmacy.patch(url, {"status": "released"}).status_code, 400)
        self.assertEqual(bhc.patch(url, {"status": "released"}).status_code, 400)
        self.assertEqual(confirm_receipt(bhc, url, 20).status_code, 200)
        self.assertEqual(confirm_receipt(bhc, url, 20).status_code, 200)
        self.assertEqual(pharmacy.get(url).data["status"], "released")
        self.assertEqual(MedicineInventory.objects.get(facility=self.bhc_facility, medicine=self.medicine).quantity, 20)
        self.assertEqual(pharmacy.patch(url, {"status": "approved"}).status_code, 400)
        self.supply.refresh_from_db()
        self.assertIsNotNone(self.supply.dispatched_at)
        self.assertIsNotNone(self.supply.received_at)
        self.assertEqual(self.supply.dispatched_by, self.users["pharmacist"])
        self.assertEqual(self.supply.received_by, self.users["bhc"])

    def test_patient_medicine_referral_flows_from_bhc_to_pharmacy_and_back(self):
        bhc = self.client_for("bhc")
        pharmacy = self.client_for("pharmacist")
        referral_url = "/api/medicine-requests/refer-patient/"
        patient_request_url = f"/api/patient-medicine-requests/{self.prescription.pk}/"
        payload = {
            "patient": self.patient.pk, "medicine": self.medicine.pk,
            "quantity": 5, "patient_request": self.prescription.pk,
        }

        self.assertEqual(pharmacy.post(referral_url, payload).status_code, 403)
        self.assertEqual(bhc.post(referral_url, {**payload, "patient": self.other_patient.pk}).status_code, 400)
        self.assertEqual(bhc.patch(patient_request_url, {"status": "referred"}).status_code, 400)
        response = bhc.post(referral_url, payload)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["status"], "referred")
        referral_id = response.data["pharmacy_request"]["id"]
        self.assertEqual(bhc.post(referral_url, payload).data["pharmacy_request"]["id"], referral_id)
        self.assertEqual(MedicineRequest.objects.filter(patient_request=self.prescription).count(), 1)

        queue = pharmacy.get("/api/medicine-requests/").data
        referral = next(row for row in queue if row["id"] == referral_id)
        self.assertEqual(referral["patient_request"], self.prescription.pk)
        self.assertEqual(referral["patient_name"], self.users["patient"].username)
        self.assertNotIn("patient_detail", referral)
        self.assertTrue(SystemNotification.objects.filter(
            recipient=self.users["pharmacist"], target_page="patientMedicineRequests", object_id=referral_id,
        ).exists())

        supply_url = f"/api/medicine-requests/{referral_id}/"
        self.assertEqual(pharmacy.patch(supply_url, {"status": "released"}).status_code, 400)
        self.assertEqual(pharmacy.patch(supply_url, {"status": "approved"}).status_code, 200)
        self.assertEqual(bhc.get(patient_request_url).data["pharmacy_request"]["status"], "approved")
        self.assertTrue(SystemNotification.objects.filter(
            recipient=self.users["bhc"], target_page="medicineDistribution", object_type="medicine_request",
            object_id=referral_id, title="Medicine request status updated",
        ).exists())
        self.assertEqual(pharmacy.patch(supply_url, {"status": "dispatched"}).status_code, 400)

        bhc_stock = MedicineInventory.objects.create(facility=self.bhc_facility, medicine=self.medicine, quantity=5)
        distribution = {"patient": self.patient.pk, "medicine": self.medicine.pk, "quantity": 5, "request": self.prescription.pk}
        pending = bhc.post("/api/patient-medicine-distributions/", distribution)
        self.assertEqual(pending.status_code, 400, pending.data)
        self.assertIn("complete the referral", pending.data["request"])
        self.assertEqual(bhc.patch(supply_url, {"status": "released"}).status_code, 400)
        self.stock.quantity = 4
        self.stock.save(update_fields=["quantity"])
        self.assertEqual(pharmacy.patch(supply_url, {"status": "released"}).status_code, 400)
        self.assertEqual(bhc.get(patient_request_url).data["pharmacy_request"]["status"], "approved")
        self.stock.quantity = 100
        self.stock.save(update_fields=["quantity"])
        completed = pharmacy.patch(supply_url, {"status": "released"})
        self.assertEqual(completed.status_code, 200, completed.data)
        self.assertIsNone(completed.data["dispatched_at"])
        self.assertEqual(pharmacy.patch(supply_url, {"status": "released"}).status_code, 200)
        patient_request = bhc.get(patient_request_url).data
        self.assertEqual(patient_request["status"], "available")
        self.assertEqual(patient_request["pharmacy_request"]["received_at"], datetime.fromisoformat(completed.data["received_at"]))
        bhc_stock.refresh_from_db()
        self.assertEqual(bhc_stock.quantity, 10)
        self.assertEqual(bhc.post("/api/patient-medicine-distributions/", {**distribution, "quantity": 4}).status_code, 400)
        released = bhc.post("/api/patient-medicine-distributions/", distribution)
        self.assertEqual(released.status_code, 201, released.data)
        self.assertEqual(bhc.get(patient_request_url).data["status"], "received")
        self.stock.refresh_from_db()
        bhc_stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 95)
        self.assertEqual(bhc_stock.quantity, 5)

    def test_completing_previously_dispatched_patient_referral_does_not_deduct_stock_again(self):
        self.prescription.status = "referred"
        self.prescription.save(update_fields=["status"])
        referral = MedicineRequest.objects.create(
            requested_by=self.users["bhc"], source_facility=self.bhc_facility,
            patient=self.patient, patient_request=self.prescription, medicine=self.medicine,
            quantity=5, status="dispatched", dispatch_facility=self.cho_facility,
        )
        response = self.client_for("pharmacist").patch(f"/api/medicine-requests/{referral.pk}/", {"status": "released"})
        self.assertEqual(response.status_code, 200, response.data)
        self.stock.refresh_from_db()
        self.prescription.refresh_from_db()
        self.assertEqual(self.stock.quantity, 100)
        self.assertEqual(MedicineInventory.objects.get(facility=self.bhc_facility, medicine=self.medicine).quantity, 5)
        self.assertEqual(self.prescription.status, "available")

    def test_patient_referral_uses_matching_pharmacy_lot_and_transfers_that_lot_to_bhc(self):
        bhc = self.client_for("bhc")
        pharmacy = self.client_for("pharmacist")
        requested = Medicine.objects.create(name="Paracetamol", medicine_type="Capsule", dosage="250mg")
        referral_url = "/api/medicine-requests/refer-patient/"
        referral_data = {"patient": self.patient.pk, "patient_request": self.prescription.pk, "medicine": requested.pk, "quantity": 3}
        referral = bhc.post(referral_url, referral_data, format="json")
        self.assertEqual(referral.status_code, 201, referral.data)
        request_url = f"/api/medicine-requests/{referral.data['pharmacy_request']['id']}/"

        def stock(form, strength, expiry, quantity, facility=self.cho_facility):
            medicine = Medicine.objects.create(name="Paracetamol", medicine_type=form, dosage=strength, expiry_date=expiry)
            return MedicineInventory.objects.create(facility=facility, medicine=medicine, quantity=quantity)

        other_form = stock("Tablet", "250mg", date(2099, 1, 1), 20)
        other_strength = stock("Capsule", "500mg", date(2099, 1, 1), 20)
        expired = stock("Capsule", "250mg", date(2000, 1, 1), 20)
        outside_cho = stock("Capsule", "250mg", date(2099, 1, 1), 20, self.other_facility)
        self.assertEqual(pharmacy.get(request_url).data["available_stock"], 0)
        self.assertEqual(pharmacy.patch(request_url, {"status": "approved"}).status_code, 400)
        self.assertNotIn("available_stock", bhc.get(request_url).data)

        preferred = stock("CAPSULE", "250 mg", date(2098, 1, 1), 3)
        later = stock("Capsule", "250mg", date(2099, 1, 1), 8)
        self.assertEqual(pharmacy.get(request_url).data["available_stock"], 8)
        accepted = pharmacy.patch(request_url, {"status": "approved"})
        self.assertEqual(accepted.status_code, 200, accepted.data)
        self.assertEqual(accepted.data["medicine"], requested.pk)
        preferred.refresh_from_db()
        self.assertEqual(preferred.quantity, 3)

        completed = pharmacy.patch(request_url, {"status": "released"})
        self.assertEqual(completed.status_code, 200, completed.data)
        self.assertEqual(completed.data["medicine"], preferred.medicine_id)
        self.assertEqual(bhc.post(referral_url, referral_data, format="json").status_code, 200)
        for row, quantity in ((preferred, 0), (later, 8), (other_form, 20), (other_strength, 20), (expired, 20), (outside_cho, 20)):
            row.refresh_from_db()
            self.assertEqual(row.quantity, quantity)

        distribution = {"patient": self.patient.pk, "medicine": preferred.medicine_id, "quantity": 3, "request": self.prescription.pk}
        response = bhc.post("/api/patient-medicine-distributions/", distribution, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["medicine"], preferred.medicine_id)

    def test_pharmacy_reviews_same_name_stock_then_dispenses_the_selected_lot_once(self):
        bhc = self.client_for("bhc")
        pharmacy = self.client_for("pharmacist")
        requested = Medicine.objects.create(name=self.medicine.name, medicine_type="Capsule", dosage="250mg")
        self.prescription.medicine_name = requested.name
        self.prescription.medicine_type = requested.medicine_type
        self.prescription.dosage = requested.dosage
        self.prescription.quantity = 3
        self.prescription.save()
        referral = bhc.post("/api/medicine-requests/refer-patient-cart/", {
            "patient": self.patient.pk, "request": self.prescription.pk,
            "items": [{"medicine": requested.pk, "quantity": 3}],
        }, format="json")
        self.assertEqual(referral.status_code, 201, referral.data)
        referral_id = referral.data[0]["pharmacy_request"]["id"]
        url = f"/api/medicine-requests/{referral_id}/"
        self.assertEqual(pharmacy.get(url).data["available_stock"], 0)
        self.assertEqual(pharmacy.get(url).data["patient_medicine"]["type"], "Capsule")

        with TemporaryDirectory() as media_root, self.settings(MEDIA_ROOT=media_root):
            self.prescription.refresh_from_db()
            self.prescription.prescription.save("referral.pdf", ContentFile(b"%PDF-1.4\nTest prescription"))
            response = pharmacy.get(url + "patient-prescription/")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["Cache-Control"], "private, no-store")
            self.assertIn(b"Test prescription", b"".join(response.streaming_content))
            response.close()
            self.assertEqual(self.client_for("patient").get(url + "patient-prescription/").status_code, 403)
            self.assertEqual(pharmacy.get(f"/api/medicine-requests/{self.supply.pk}/patient-prescription/").status_code, 404)

        wrong_facility = MedicineInventory.objects.create(facility=self.other_facility, medicine=self.medicine, quantity=5)
        wrong_medicine = MedicineInventory.objects.create(
            facility=self.cho_facility, medicine=Medicine.objects.create(name="Different medicine", medicine_type="Tablet"), quantity=5,
        )
        expired = MedicineInventory.objects.create(
            facility=self.cho_facility, medicine=Medicine.objects.create(name=requested.name, expiry_date=date(2000, 1, 1)), quantity=5,
        )
        for lot in (wrong_facility, wrong_medicine, expired):
            result = pharmacy.patch(url, {"status": "approved", "inventory_selection": lot.pk})
            self.assertEqual(result.status_code, 400, result.data)

        accepted = pharmacy.patch(url, {"status": "approved", "inventory_selection": self.stock.pk})
        self.assertEqual(accepted.status_code, 200, accepted.data)
        self.assertEqual(accepted.data["selected_medicine"], self.medicine.pk)
        self.assertEqual(accepted.data["medicine"], requested.pk)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 100)
        self.assertFalse(PatientMedicineDistribution.objects.filter(request=self.prescription).exists())

        self.stock.quantity = 2
        self.stock.save(update_fields=["quantity"])
        self.assertEqual(pharmacy.patch(url, {"status": "released"}).status_code, 400)
        replacement = Medicine.objects.create(name=requested.name, medicine_type="Tablet", dosage="500mg", batch_number="B2")
        replacement_stock = MedicineInventory.objects.create(facility=self.cho_facility, medicine=replacement, quantity=8)
        self.assertEqual(pharmacy.patch(url, {"status": "approved", "inventory_selection": replacement_stock.pk}).status_code, 200)
        for _ in range(2):
            dispatched = pharmacy.patch(url, {"status": "released"})
            self.assertEqual(dispatched.status_code, 200, dispatched.data)
        replacement_stock.refresh_from_db()
        self.stock.refresh_from_db()
        self.prescription.refresh_from_db()
        self.assertEqual((replacement_stock.quantity, self.stock.quantity), (5, 2))
        self.assertEqual(self.prescription.status, "received")
        self.assertEqual((self.prescription.medicine_type, self.prescription.dosage), ("Capsule", "250mg"))
        distribution = PatientMedicineDistribution.objects.get(request=self.prescription)
        self.assertEqual((distribution.medicine, distribution.facility, distribution.quantity), (replacement, self.cho_facility, 3))
        self.assertFalse(MedicineInventory.objects.filter(facility=self.bhc_facility, medicine=replacement).exists())

    def test_pharmacy_dispatches_all_accepted_referral_items_once(self):
        pharmacy = self.client_for("pharmacist")
        batch = PatientMedicineReferralBatch.objects.create()
        url = f"/api/medicine-requests/referral-batches/{batch.pk}/dispatch/"
        referrals = []
        for status, patient_status in (
            ("approved", "referred"), ("approved", "referred"), ("requested", "referred"),
            ("declined", "not_available"), ("released", "received"),
        ):
            patient_request = PatientMedicineRequest.objects.create(
                patient=self.patient, requested_by=self.users["patient"], bhc_facility=self.bhc_facility,
                medicine_name=self.medicine.name, quantity=3, status=patient_status,
            )
            referrals.append(MedicineRequest.objects.create(
                patient=self.patient, patient_request=patient_request, requested_by=self.users["bhc"],
                source_facility=self.bhc_facility, referral_batch=batch, medicine=self.medicine, quantity=3,
                selected_medicine=self.medicine if status in {"approved", "released"} else None,
                dispatch_facility=self.cho_facility, status=status,
            ))

        first, second = referrals[:2]
        items = [{"request_id": item.pk, "medicine_id": self.medicine.pk} for item in (first, second)]
        self.assertEqual(self.client_for("bhc").post(url, {"items": items}, format="json").status_code, 403)
        self.assertEqual(pharmacy.patch(f"/api/medicine-requests/{first.pk}/", {"status": "released"}).status_code, 400)
        self.assertEqual(pharmacy.post(url, {"items": items[:1]}, format="json").status_code, 400)
        stale_items = [items[0], {**items[1], "medicine_id": self.medicine.pk + 1}]
        self.assertEqual(pharmacy.post(url, {"items": stale_items}, format="json").status_code, 400)

        self.stock.quantity = 5
        self.stock.save(update_fields=["quantity"])
        self.assertEqual(pharmacy.post(url, {"items": items}, format="json").status_code, 400)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 5)

        self.stock.quantity = 10
        self.stock.save(update_fields=["quantity"])
        PatientMedicineRequest.objects.filter(pk=second.patient_request_id).update(status="received")
        self.assertEqual(pharmacy.post(url, {"items": items}, format="json").status_code, 400)
        self.stock.refresh_from_db()
        first.refresh_from_db()
        self.assertEqual((self.stock.quantity, first.status), (10, "approved"))
        self.assertFalse(PatientMedicineDistribution.objects.exists())
        PatientMedicineRequest.objects.filter(pk=second.patient_request_id).update(status="referred")

        for _ in range(2):
            response = pharmacy.post(url, {"items": items}, format="json")
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual([line["id"] for line in response.data], [first.pk, second.pk])
        for item in referrals:
            item.refresh_from_db()
            item.patient_request.refresh_from_db()
        self.assertEqual([item.status for item in referrals], ["released", "released", "requested", "declined", "released"])
        self.assertEqual([item.patient_request.status for item in referrals], ["received", "received", "referred", "not_available", "received"])
        self.assertIsNotNone(first.dispatched_at)
        self.assertEqual(first.dispatched_at, second.dispatched_at)
        self.assertCountEqual(
            PatientMedicineDistribution.objects.values_list("request_id", "medicine_id", "quantity"),
            [(first.patient_request_id, self.medicine.pk, 3), (second.patient_request_id, self.medicine.pk, 3)],
        )
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 4)

    def test_bhc_accepts_same_name_stock_before_releasing_to_patient(self):
        self.prescription.medicine_name = self.medicine.name
        self.prescription.medicine_type = "Capsule"
        self.prescription.dosage = "250mg"
        self.prescription.quantity = 4
        self.prescription.save()
        bhc = self.client_for("bhc")
        accept_url = f"/api/patient-medicine-requests/{self.prescription.pk}/accept-stock/"
        release_url = "/api/patient-medicine-distributions/batch/"
        self.assertEqual(bhc.post(accept_url, {"inventory_selection": self.stock.pk, "quantity": 4}).status_code, 400)
        local_stock = MedicineInventory.objects.create(facility=self.bhc_facility, medicine=self.medicine, quantity=9)
        selection = {"inventory_selection": local_stock.pk, "quantity": 4}
        self.assertEqual(self.client_for("patient").post(accept_url, selection).status_code, 403)
        accepted = bhc.post(accept_url, selection)
        self.assertEqual(accepted.status_code, 200, accepted.data)
        self.assertEqual((accepted.data["status"], accepted.data["accepted_bhc_medicine"]), ("ready_to_get", self.medicine.pk))
        local_stock.refresh_from_db()
        self.assertEqual(local_stock.quantity, 9)
        payload = {"patient": self.patient.pk, "request": self.prescription.pk,
                   "items": [{"medicine": self.medicine.pk, "quantity": 3}]}
        self.assertEqual(bhc.post(release_url, payload, format="json").status_code, 400)
        payload["items"][0]["quantity"] = 4
        released = bhc.post(release_url, payload, format="json")
        self.assertEqual(released.status_code, 201, released.data)
        self.assertEqual(bhc.post(release_url, payload, format="json").status_code, 400)
        local_stock.refresh_from_db()
        self.prescription.refresh_from_db()
        self.assertEqual(local_stock.quantity, 5)
        self.assertEqual((self.prescription.status, self.prescription.medicine_type), ("received", "Capsule"))

    def test_patient_release_cart_deducts_all_stock_or_rolls_back(self):
        bhc = self.client_for("bhc")
        url = "/api/patient-medicine-distributions/batch/"
        second = Medicine.objects.create(name="Second medicine")
        first_stock = MedicineInventory.objects.create(facility=self.bhc_facility, medicine=self.medicine, quantity=8)
        second_stock = MedicineInventory.objects.create(facility=self.bhc_facility, medicine=second, quantity=7)
        payload = {"patient": self.patient.pk, "request": self.prescription.pk, "items": [
            {"medicine": self.medicine.pk, "quantity": 2}, {"medicine": second.pk, "quantity": 3},
        ]}
        self.assertEqual(bhc.post(url, {**payload, "items": [payload["items"][0]] * 2}, format="json").status_code, 400)
        self.assertEqual(self.client_for("pharmacist").post(url, payload, format="json").status_code, 403)

        from core.services.medicine_stock import decrement_stock

        with patch("core.serializers.medicines.decrement_stock", side_effect=lambda pk, quantity: pk != second_stock.pk and decrement_stock(pk, quantity)):
            failed = bhc.post(url, payload, format="json")
        self.assertEqual(failed.status_code, 400, failed.data)
        self.assertIn(second.name, str(failed.data))
        first_stock.refresh_from_db()
        self.prescription.refresh_from_db()
        self.assertEqual(first_stock.quantity, 8)
        self.assertEqual(self.prescription.status, "requested")
        self.assertFalse(PatientMedicineDistribution.objects.exists())

        response = bhc.post(url, payload, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual([(row["medicine"], row["quantity"]) for row in response.data], [(self.medicine.pk, 2), (second.pk, 3)])
        self.assertTrue(all(row["request"] == self.prescription.pk for row in response.data))
        first_stock.refresh_from_db()
        second_stock.refresh_from_db()
        self.prescription.refresh_from_db()
        self.assertEqual((first_stock.quantity, second_stock.quantity), (6, 4))
        self.assertEqual(self.prescription.status, "received")
        self.assertEqual(bhc.post(url, payload, format="json").status_code, 400)

    def test_expired_bhc_lot_requires_a_new_stock_selection_before_release(self):
        expiry = timezone.localdate()
        self.medicine.expiry_date = expiry
        self.medicine.save(update_fields=["expiry_date"])
        expired = MedicineInventory.objects.create(facility=self.bhc_facility, medicine=self.medicine, quantity=8)
        replacement = Medicine.objects.create(
            name=self.medicine.name, medicine_type=self.medicine.medicine_type, dosage=self.medicine.dosage,
            expiry_date=expiry + timedelta(days=90),
        )
        fresh = MedicineInventory.objects.create(facility=self.bhc_facility, medicine=replacement, quantity=10)
        self.prescription.medicine_name = self.medicine.name
        self.prescription.quantity = 4
        self.prescription.save(update_fields=["medicine_name", "quantity"])
        bhc = self.client_for("bhc")
        request_id = self.prescription.pk
        acceptance = f"/api/patient-medicine-requests/{request_id}/accept-stock/"
        release = "/api/patient-medicine-distributions/"
        patient = {"patient": self.patient.pk, "request": request_id}
        expired_line = {"medicine": self.medicine.pk, "quantity": 4}
        self.assertEqual(bhc.post(acceptance, {"inventory_selection": expired.pk, "quantity": 4}).status_code, 200)

        with patch("core.serializers.medicines.timezone.localdate", return_value=expiry + timedelta(days=1)):
            self.assertEqual(bhc.post(acceptance, {"inventory_selection": expired.pk, "quantity": 4}).status_code, 400)
            for path, data in ((release, {**patient, **expired_line}), (f"{release}batch/", {**patient, "items": [expired_line]})):
                failed = bhc.post(path, data, format="json")
                self.assertEqual(failed.status_code, 400, failed.data)
                self.assertIn("expired", str(failed.data).lower())
            self.assertFalse(PatientMedicineDistribution.objects.exists())
            self.assertEqual(bhc.post(acceptance, {"inventory_selection": fresh.pk, "quantity": 4}).status_code, 200)
            released = bhc.post(f"{release}batch/", {**patient, "items": [{"medicine": replacement.pk, "quantity": 4}]}, format="json")
            self.assertEqual(released.status_code, 201, released.data)
        expired.refresh_from_db()
        fresh.refresh_from_db()
        self.assertEqual((expired.quantity, fresh.quantity), (8, 6))

    def test_patient_referral_cart_tracks_each_catalog_item_through_pharmacy(self):
        bhc = self.client_for("bhc")
        pharmacist = self.client_for("pharmacist")
        url = "/api/medicine-requests/refer-patient-cart/"
        second = Medicine.objects.create(name="Catalog medicine without pharmacy stock")
        self.prescription.medicine_name = "Original prescription medicine"
        self.prescription.prescription = "patient_prescriptions/cart-demo.png"
        self.prescription.save(update_fields=["medicine_name", "prescription"])
        local_stock = MedicineInventory.objects.create(facility=self.bhc_facility, medicine=second, quantity=4)
        payload = {"patient": self.patient.pk, "request": self.prescription.pk, "items": [
            {"medicine": self.medicine.pk, "quantity": 2}, {"medicine": second.pk, "quantity": 4},
        ]}
        self.assertEqual(pharmacist.post(url, payload, format="json").status_code, 403)
        self.assertEqual(bhc.post(url, {**payload, "patient": self.other_patient.pk}, format="json").status_code, 400)
        blocked = bhc.post(url, payload, format="json")
        self.assertEqual(blocked.status_code, 400, blocked.data)
        self.assertIn(second.name, str(blocked.data))
        self.prescription.refresh_from_db()
        self.assertEqual(self.prescription.medicine_name, "Original prescription medicine")
        self.assertFalse(MedicineRequest.objects.filter(patient_request__isnull=False).exists())

        local_stock.quantity = 1
        local_stock.save(update_fields=["quantity"])
        response = bhc.post(url, payload, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        first_row, second_row = response.data
        self.assertEqual(first_row["id"], self.prescription.pk)
        self.assertNotEqual(second_row["id"], self.prescription.pk)
        self.assertEqual([row["medicine_name"] for row in response.data], [self.medicine.name, second.name])
        self.assertEqual(PatientMedicineRequest.objects.get(pk=second_row["id"]).prescription.name, self.prescription.prescription.name)
        self.assertEqual(bhc.post(url, payload, format="json").status_code, 400)
        self.assertEqual(MedicineRequest.objects.filter(patient_request__isnull=False).count(), 2)

        queue_ids = {row["id"] for row in pharmacist.get("/api/medicine-requests/").data}
        self.assertTrue(all(row["pharmacy_request"]["id"] in queue_ids for row in response.data))
        first_url = f"/api/medicine-requests/{first_row['pharmacy_request']['id']}/"
        second_url = f"/api/medicine-requests/{second_row['pharmacy_request']['id']}/"
        self.assertEqual(pharmacist.patch(second_url, {"status": "approved"}).status_code, 400)
        self.assertEqual(pharmacist.patch(second_url, {"status": "declined"}).status_code, 200)
        self.assertEqual(pharmacist.patch(first_url, {"status": "approved"}).status_code, 200)
        self.assertEqual(pharmacist.patch(first_url, {"status": "released"}).status_code, 200)

        release_url = "/api/patient-medicine-distributions/batch/"
        incorrect = {**payload, "items": [{"medicine": self.medicine.pk, "quantity": 1}, {"medicine": second.pk, "quantity": 1}]}
        self.assertEqual(bhc.post(release_url, incorrect, format="json").status_code, 400)
        exact = {**incorrect, "items": [{"medicine": second.pk, "quantity": 1}, payload["items"][0]]}
        released = bhc.post(release_url, exact, format="json")
        self.assertEqual(released.status_code, 201, released.data)
        self.assertEqual([row["request"] for row in released.data], [None, self.prescription.pk])
        self.prescription.refresh_from_db()
        self.assertEqual(self.prescription.status, "received")
        self.assertEqual(PatientMedicineRequest.objects.get(pk=second_row["id"]).status, "not_available")

    def test_walk_in_pharmacy_referral_requires_insufficient_bhc_stock_and_reports_decline(self):
        bhc = self.client_for("bhc")
        pharmacy = self.client_for("pharmacist")
        referral_url = "/api/medicine-requests/refer-patient/"
        payload = {"patient": self.patient.pk, "medicine": self.medicine.pk, "quantity": 5, "notes": "Walk-in"}
        other_batch = Medicine.objects.create(name=self.medicine.name, medicine_type=self.medicine.medicine_type, dosage=self.medicine.dosage)
        stock = MedicineInventory.objects.create(facility=self.bhc_facility, medicine=other_batch, quantity=5)
        blocked = bhc.post(referral_url, payload)
        self.assertEqual(blocked.status_code, 400, blocked.data)
        self.assertIn("enough stock", blocked.data["medicine"])

        stock.quantity = 4
        stock.save(update_fields=["quantity"])
        created = bhc.post(referral_url, payload)
        self.assertEqual(created.status_code, 201, created.data)
        retry = bhc.post(referral_url, payload)
        self.assertEqual(retry.status_code, 200, retry.data)
        self.assertEqual(retry.data["id"], created.data["id"])
        referral_id = created.data["pharmacy_request"]["id"]
        self.assertEqual(pharmacy.patch(f"/api/medicine-requests/{referral_id}/", {
            "status": "declined", "decline_notes": "Waiting for replenishment.",
        }).status_code, 200)
        patient_request_url = f'/api/patient-medicine-requests/{created.data["id"]}/'
        request = bhc.get(patient_request_url).data
        self.assertEqual(request["status"], "not_available")
        self.assertEqual(request["pharmacy_request"]["decline_reason"], "out_of_stock")
        self.assertEqual(request["pharmacy_request"]["decline_notes"], "Waiting for replenishment.")
        patient_referral = self.client_for("patient").get(patient_request_url).data["pharmacy_request"]
        self.assertEqual(patient_referral["decline_reason"], "out_of_stock")
        self.assertNotIn("decline_notes", patient_referral)
        stock.refresh_from_db()
        self.assertEqual(stock.quantity, 4)

    def test_pharmacist_can_cancel_a_patient_referral_without_reporting_stock_unavailable(self):
        bhc = self.client_for("bhc")
        pharmacy = self.client_for("pharmacist")
        created = bhc.post("/api/medicine-requests/refer-patient/", {
            "patient": self.patient.pk, "medicine": self.medicine.pk, "quantity": 5,
        })
        self.assertEqual(created.status_code, 201, created.data)
        referral_id = created.data["pharmacy_request"]["id"]
        url = f"/api/medicine-requests/{referral_id}/"
        payload = {"status": "declined", "decline_reason": "cancelled", "decline_notes": "Patient withdrew the request."}
        self.assertEqual(pharmacy.patch(url, {"status": "approved", "decline_reason": "cancelled"}).status_code, 400)
        self.assertEqual(pharmacy.patch(url, payload).status_code, 200)
        self.assertEqual(pharmacy.patch(url, payload).status_code, 200)
        self.assertEqual(pharmacy.patch(url, {"status": "declined", "decline_reason": "out_of_stock"}).status_code, 400)
        self.assertEqual(bhc.get(url).data["decline_reason"], "cancelled")

        patient_request_id = created.data["id"]
        tracked = self.client_for("patient").get(f"/api/patient-medicine-requests/{patient_request_id}/").data
        self.assertEqual(tracked["pharmacy_request"]["decline_reason"], "cancelled")
        self.assertNotIn("decline_notes", tracked["pharmacy_request"])
        self.assertTrue(SystemNotification.objects.filter(
            recipient=self.users["patient"], object_id=patient_request_id, object_type="patient_medicine_request",
            message="Your medicine request is now Cancelled.",
        ).exists())
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 100)

    def test_approval_checks_the_assigned_pharmacy_stock(self):
        pharmacy = self.client_for("pharmacist")
        url = f"/api/medicine-requests/{self.supply.id}/"
        MedicineInventory.objects.create(facility=self.other_facility, medicine=self.medicine, quantity=500)
        self.stock.quantity = self.supply.quantity - 1
        self.stock.save(update_fields=["quantity"])

        response = pharmacy.patch(url, {"status": "approved"})
        self.assertEqual(response.status_code, 400, response.data)
        self.supply.refresh_from_db()
        self.assertEqual(self.supply.status, "requested")

        self.stock.quantity = self.supply.quantity
        self.stock.save(update_fields=["quantity"])
        self.assertEqual(pharmacy.patch(url, {"status": "approved"}).status_code, 200)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, self.supply.quantity)

    def test_supply_request_reports_stock_from_a_matching_pharmacy_lot(self):
        self.stock.delete()
        matching_medicine = Medicine.objects.create(name=self.medicine.name.upper(), medicine_type="tablet", dosage="500 mg")
        lot = MedicineInventory.objects.create(facility=self.cho_facility, medicine=matching_medicine, quantity=50)
        other_form = Medicine.objects.create(name=self.medicine.name, medicine_type="Capsule", dosage="500 mg")
        MedicineInventory.objects.create(facility=self.cho_facility, medicine=other_form, quantity=500)
        MedicineInventory.objects.create(facility=self.other_facility, medicine=matching_medicine, quantity=600)

        pharmacy = self.client_for("pharmacist")
        url = f"/api/medicine-requests/{self.supply.id}/"
        requests = pharmacy.get("/api/medicine-requests/").data
        self.assertEqual(next(request for request in requests if request["id"] == self.supply.id)["available_stock"], 50)
        approved = pharmacy.patch(url, {"status": "approved"})
        self.assertEqual(approved.status_code, 200, approved.data)
        self.assertEqual(approved.data["available_stock"], 50)

        dispatched = pharmacy.patch(url, {"status": "dispatched"})
        self.assertEqual(dispatched.status_code, 200, dispatched.data)
        self.assertEqual(dispatched.data["medicine"], matching_medicine.pk)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 30)

    def test_pharmacist_dispatches_new_supply_from_the_reviewed_lot(self):
        expires_on = timezone.localdate() + timedelta(days=30)
        older_medicine = Medicine.objects.create(
            name=self.medicine.name, medicine_type="Tablet", dosage="500 mg", expiry_date=expires_on, batch_number="LOT-1",
        )
        older_lot = MedicineInventory.objects.create(facility=self.cho_facility, medicine=older_medicine, quantity=40)
        pharmacy = self.client_for("pharmacist")
        bhc = self.client_for("bhc")
        url = f"/api/medicine-requests/{self.supply.pk}/"
        reviewed = pharmacy.get(url).json()["dispatch_lot"]
        self.assertEqual(reviewed, {"inventory_id": older_lot.pk, "quantity": 40, "expiry_date": expires_on.isoformat(), "batch_number": "LOT-1"})

        payload = {"status": "dispatched", "inventory_selection": older_lot.pk}
        self.assertEqual(bhc.patch(url, payload).status_code, 400)
        older_lot.quantity = 10
        older_lot.save(update_fields=["quantity"])
        self.assertEqual(pharmacy.patch(url, payload).status_code, 400)
        self.assertEqual(pharmacy.get(url).data["status"], "requested")
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 100)

        reviewed_again = pharmacy.get(url).data["dispatch_lot"]
        self.assertEqual(reviewed_again["inventory_id"], self.stock.pk)
        payload["inventory_selection"] = reviewed_again["inventory_id"]
        dispatch = pharmacy.patch(url, payload)
        self.assertEqual(dispatch.status_code, 200, dispatch.data)
        self.assertEqual(dispatch.data["status"], "dispatched")
        self.assertEqual(pharmacy.patch(url, payload).status_code, 200)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 80)
        self.assertFalse(MedicineInventory.objects.filter(facility=self.bhc_facility, medicine=self.medicine).exists())

        receipt = confirm_receipt(bhc, url, 20)
        self.assertEqual(receipt.status_code, 200, receipt.data)
        self.assertEqual(receipt.data["status"], "released")
        self.assertEqual(MedicineInventory.objects.get(facility=self.bhc_facility, medicine=self.medicine).quantity, 20)

    def test_supply_discrepancy_blocks_receipt_until_the_shipping_pharmacy_reopens_it(self):
        pharmacy = self.client_for("pharmacist")
        bhc = self.client_for("bhc")
        url = f"/api/medicine-requests/{self.supply.pk}/"
        receipt_url = f"{url}receipt/"
        self.assertEqual(pharmacy.patch(url, {"status": "dispatched"}).status_code, 200)
        self.assertEqual(bhc.post(receipt_url, {"actual_quantity": 20}, format="multipart").status_code, 400)
        self.assertEqual(confirm_receipt(bhc, url, 19).status_code, 400)
        with temporary_receipt_storage():
            reported = bhc.post(receipt_url, {
                "actual_quantity": 19, "discrepancy_reason": "quantity", "notes": "One unit is missing.", "proof": signed_receipt(),
            }, format="multipart")
            self.assertEqual(reported.status_code, 200, reported.data)
            self.assertEqual(reported.data["status"], "dispatched")
            record = reported.data["receipt_records"][0]
            self.assertEqual(record["reason"], "Quantity mismatch")
            self.assertEqual(record["actual_quantity"], 19)
            self.assertTrue(record["has_proof"])
            review_url = f'{url}receipt-records/{record["id"]}/review/'
            proof_url = f'{url}receipt-records/{record["id"]}/proof/'
            self.assertEqual(bhc.post(receipt_url, {"actual_quantity": 20, "proof": signed_receipt()}, format="multipart").status_code, 400)
            self.assertFalse(MedicineInventory.objects.filter(facility=self.bhc_facility, medicine=self.medicine).exists())
            self.assertEqual(bhc.post(review_url, {"review_notes": "Corrected."}).status_code, 403)
            another_pharmacy = Facility.objects.create(name="Another pharmacy", facility_type="cho")
            outsider = User.objects.create_user(username="another-pharmacist", role=User.Role.PHARMACIST)
            StaffProfile.objects.create(user=outsider, facility=another_pharmacy)
            outside_client = APIClient()
            outside_client.force_authenticate(outsider)
            self.assertEqual(outside_client.get(proof_url).status_code, 404)
            self.assertFalse(outside_client.get(url).data["receipt_records"])
            self.assertEqual(outside_client.post(review_url, {"review_notes": "Corrected."}).status_code, 404)
            file = pharmacy.get(proof_url)
            self.assertEqual(file.status_code, 200)
            self.assertEqual(file["Cache-Control"], "private, no-store")
            self.assertTrue(b"".join(file.streaming_content).startswith(b"%PDF-"))
            file.close()

            reviewed = pharmacy.post(review_url, {"review_notes": "Missing unit delivered."})
            self.assertEqual(reviewed.status_code, 200, reviewed.data)
            self.assertEqual(reviewed.data["receipt_records"][0]["review_notes"], "Missing unit delivered.")
            self.assertFalse(MedicineInventory.objects.filter(facility=self.bhc_facility, medicine=self.medicine).exists())
            confirmed = bhc.post(receipt_url, {"actual_quantity": 20, "proof": signed_receipt()}, format="multipart")
            self.assertEqual(confirmed.status_code, 200, confirmed.data)
            self.assertEqual(confirmed.data["status"], "released")
            records = confirmed.data["receipt_records"]
            self.assertEqual(len(records), 2)
            self.assertEqual(records[0]["submitted_by"], self.users["bhc"].username)
            self.assertTrue(records[0]["has_proof"])
            self.assertTrue(records[0]["submitted_at"])
            self.assertEqual(MedicineInventory.objects.get(facility=self.bhc_facility, medicine=self.medicine).quantity, 20)

    def test_pharmacist_decline_reason_and_notes_are_visible_to_the_bhc(self):
        pharmacy = self.client_for("pharmacist")
        bhc = self.client_for("bhc")
        url = f"/api/medicine-requests/{self.supply.id}/"
        payload = {"status": "declined", "decline_notes": "Try again after the next delivery."}
        self.assertEqual(bhc.patch(url, payload).status_code, 400)
        self.assertEqual(pharmacy.patch(url, {"decline_notes": "An unrelated edit"}).status_code, 400)
        self.assertEqual(pharmacy.patch(url, payload).status_code, 200)
        self.assertEqual(pharmacy.patch(url, payload).status_code, 200)

        received = bhc.get(url).data
        self.assertEqual(received["status"], "declined")
        self.assertEqual(received["decline_reason"], "out_of_stock")
        self.assertEqual(received["decline_notes"], payload["decline_notes"])
        self.assertTrue(SystemNotification.objects.filter(
            recipient=self.users["bhc"], object_id=self.supply.id, object_type="medicine_request",
        ).exists())
        self.assertEqual(pharmacy.patch(url, {"status": "declined", "decline_notes": "Overwrite"}).status_code, 400)

    def test_bhc_cancellation_does_not_add_a_pharmacy_decline_reason(self):
        url = f"/api/medicine-requests/{self.supply.id}/"
        response = self.client_for("bhc").patch(url, {"status": "declined"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["decline_reason"], "")
        self.assertEqual(response.data["decline_notes"], "")

    def test_insufficient_stock_rolls_back_dispatch(self):
        self.supply.status = "approved"
        self.supply.quantity = 200
        self.supply.save()
        response = self.client_for("pharmacist").patch(f"/api/medicine-requests/{self.supply.id}/", {"status": "dispatched"})
        self.assertEqual(response.status_code, 400)
        self.stock.refresh_from_db(); self.supply.refresh_from_db()
        self.assertEqual(self.stock.quantity, 100)
        self.assertEqual(self.supply.status, "approved")

    def test_bhc_receives_patient_requests_and_patient_cannot_change_status(self):
        bhc = self.client_for("bhc")
        response = bhc.get("/api/patient-medicine-requests/")
        self.assertIn(self.prescription.id, [item["id"] for item in response.data])
        self.assertEqual(bhc.patch(f"/api/patient-medicine-requests/{self.prescription.id}/", {"status": "seen"}).status_code, 200)
        self.assertEqual(self.client_for("patient").patch(f"/api/patient-medicine-requests/{self.prescription.id}/", {"status": "ready_to_get"}).status_code, 400)
        self.assertEqual(bhc.get(f"/api/patient-profiles/{self.other_patient.id}/").status_code, 404)

    def test_linked_patient_distribution_completes_request(self):
        MedicineInventory.objects.create(facility=self.bhc_facility, medicine=self.medicine, quantity=10)
        response = self.client_for("bhc").post("/api/patient-medicine-distributions/", {"patient": self.patient.id, "medicine": self.medicine.id, "quantity": 2, "request": self.prescription.id})
        self.assertEqual(response.status_code, 201, response.data)
        self.prescription.refresh_from_db()
        self.assertEqual(self.prescription.status, "received")
        self.assertEqual(self.client_for("patient").get("/api/patient-medicine-distributions/").data[0]["request"], self.prescription.id)
        repeated = self.client_for("bhc").post("/api/patient-medicine-distributions/", {"patient": self.patient.id, "medicine": self.medicine.id, "quantity": 2, "request": self.prescription.id})
        self.assertEqual(repeated.status_code, 400)
        self.assertEqual(MedicineInventory.objects.get(facility=self.bhc_facility, medicine=self.medicine).quantity, 8)

    @override_settings(LOGIN_VERIFICATION_REQUIRED=False)
    def test_direct_login_is_available_only_when_verification_is_explicitly_disabled(self):
        from core.models.accounts import EmailVerificationCode
        for role, user in self.users.items():
            with self.subTest(role=role):
                user.email = ""
                user.save(update_fields=["email"])
                response = APIClient().post("/api/auth/login/", {"username": user.username, "password": "Workflow-test-934!"})
                self.assertEqual(response.status_code, 200, response.data)
                self.assertIn("access", response.data)
                self.assertIn("refresh", response.data)
                self.assertEqual(response.data["user"]["role"], role)
                self.assertNotIn("verification_required", response.data)
        self.assertFalse(EmailVerificationCode.objects.exists())

    def test_login_rejects_wrong_password_and_inactive_accounts(self):
        public = APIClient()
        self.assertEqual(public.post("/api/auth/login/", {"username": "opd", "password": "wrong"}).status_code, 400)
        self.users["opd"].is_active = False
        self.users["opd"].save(update_fields=["is_active"])
        self.assertEqual(public.post("/api/auth/login/", {"username": "opd", "password": "Workflow-test-934!"}).status_code, 400)

    def test_verification_routes_require_a_valid_challenge(self):
        self.assertEqual(APIClient().post("/api/auth/resend-code/", {}).status_code, 400)
        self.assertEqual(APIClient().post("/api/auth/verify-code/", {}).status_code, 400)
        self.assertEqual(APIClient().post("/api/auth/verify-email/", {}).status_code, 404)

    def test_distribution_is_atomic_and_rejects_overdraw(self):
        inventory = MedicineInventory.objects.create(facility=self.bhc_facility, medicine=self.medicine, quantity=10)
        bhc = self.client_for("bhc")
        payload = {"patient": self.patient.id, "medicine": self.medicine.id, "quantity": 7}
        self.assertEqual(bhc.post("/api/patient-medicine-distributions/", payload).status_code, 201)
        self.assertEqual(bhc.post("/api/patient-medicine-distributions/", payload).status_code, 400)
        inventory.refresh_from_db()
        self.assertEqual(inventory.quantity, 3)
        self.assertEqual(PatientMedicineDistribution.objects.count(), 1)
        with patch("core.serializers.medicines.PatientMedicineDistribution.objects.create", side_effect=RuntimeError("Simulated failure")):
            with self.assertRaises(RuntimeError):
                bhc.post("/api/patient-medicine-distributions/", {**payload, "quantity": 2})
        inventory.refresh_from_db()
        self.assertEqual(inventory.quantity, 3)

    def test_activity_feed_is_admin_only_and_has_no_clinical_payload(self):
        self.client_for("opd").patch(f"/api/referrals/{self.referral.id}/", {"status": "seen"})
        self.assertTrue(StaffActivity.objects.filter(actor=self.users["opd"], resource="referral").exists())
        self.assertEqual(self.client_for("opd").get("/api/staff-activities/").status_code, 403)
        self.assertEqual(self.client_for("cho").get("/api/staff-activities/").status_code, 200)

    def test_doctor_can_update_own_consultation_only(self):
        self.referral.assigned_doctor = self.users["doctor"]
        self.referral.status = "completed"
        self.referral.save()
        record = Consultation.objects.create(
            referral=self.referral, doctor=self.users["doctor"], subjective="Patient statements",
            objective="Observed signs", assessment="Clinical assessment", diagnosis="Initial",
            treatment_plan="Initial plan", disposition="Managed at CHO",
        )
        response = self.client_for("doctor").patch(f"/api/consultations/{record.pk}/", {"diagnosis": "Revised", "treatment_plan": "Revised plan"})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.client_for("opd").patch(f"/api/consultations/{record.pk}/", {"diagnosis": "Wrong"}).status_code, 403)
        details = self.client_for("opd").get(f"/api/referrals/{self.referral.pk}/").data["consultation_details"]
        self.assertEqual(details[0]["diagnosis"], "Revised")

    def test_bhc_and_opd_can_create_patient_and_referral(self):
        bhc = self.client_for("bhc")
        response = bhc.post("/api/patient-profiles/", {"first_name": "Test", "last_name": "Patient", "barangay": "Two"})
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["barangay"], "One")
        referral = bhc.post("/api/referrals/", {
            "patient": response.data["id"], "reason": "Assessment", "destination_facility": self.cho_facility.pk,
            **bhc_vital_signs_payload(),
        })
        self.assertEqual(referral.status_code, 201, referral.data)
        self.assertTrue(SystemNotification.objects.filter(recipient=self.users["opd"], object_id=referral.data["id"], object_type="referral").exists())
        rejected = bhc.post("/api/referrals/", {"patient": self.other_patient.pk, "reason": "Not allowed", **bhc_vital_signs_payload()})
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("patient", rejected.data)

    def test_bhc_registration_persists_purok_from_assigned_barangay(self):
        bhc = self.client_for("bhc")
        url = "/api/patient-profiles/"
        payload = {
            "first_name": "Address", "last_name": "Fixture",
            "barangay": "Two", "purok_fid": 13, "purok_name": "Unverified name",
        }
        with patch("core.queries.gis.PurokBoundary.objects.using") as gis:
            gis.return_value.filter.return_value.order_by.return_value.values.return_value = [
                {"fid": 12, "barangay": "One", "purok_name": "Purok 3"},
            ]
            rejected = bhc.post(url, payload)
            self.assertEqual(rejected.status_code, 400, rejected.data)
            self.assertIn("purok_fid", rejected.data)
            created = bhc.post(url, {**payload, "purok_fid": 12})
            self.assertEqual(created.status_code, 201, created.data)
            gis.assert_called_with("gis")
            gis.return_value.filter.assert_called_with(barangay__iexact="One")

        patient = bhc.get(f"{url}{created.data['id']}/").data
        self.assertEqual(patient["barangay"], "One")
        self.assertEqual(patient["province"], "Quezon")
        self.assertEqual(patient["municipality"], "Lucena City")
        self.assertEqual(patient["purok_fid"], 12)
        self.assertEqual(patient["purok_name"], "Purok 3")
        self.assertEqual(patient["address"], "Purok 3, One, Lucena City, Quezon")

    def test_purok_directory_uses_assigned_barangay_when_live_gis_is_unavailable(self):
        profile = self.users["bhc"].staff_profile
        profile.barangay_designation = "Ibabang Iyam"
        profile.save(update_fields=["barangay_designation"])

        with patch("core.queries.gis.PurokBoundary.objects.using", side_effect=OperationalError):
            response = self.client_for("bhc").get("/api/gis/puroks/", {"barangay": "Cotta"})
            self.assertEqual(response.status_code, 200, response.data)
            self.assertTrue(response.data)
            self.assertEqual({row["barangay"].casefold() for row in response.data}, {"ibabang iyam"})
            selected = response.data[0]
            saved = self.client_for("bhc").post("/api/patient-profiles/", {"purok_fid": selected["fid"]})
            self.assertEqual(saved.status_code, 201, saved.data)
            self.assertEqual(saved.data["purok_name"], selected["purok_name"])

    def test_patient_registration_rejects_future_birth_dates(self):
        tomorrow = timezone.localdate() + timedelta(days=1)
        response = self.client_for("bhc").post("/api/patient-profiles/", {"date_of_birth": tomorrow.isoformat()})
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn("date_of_birth", response.data)

    def test_clinical_lists_prefetch_recent_distributions_per_patient(self):
        histories = {}
        for patient in (self.patient, self.other_patient):
            records = [PatientMedicineDistribution.objects.create(
                patient=patient, medicine=self.medicine, facility=patient.primary_facility,
                distributed_by=self.users["bhc"], quantity=quantity,
            ) for quantity in range(1, 13)]
            histories[patient.pk] = [record.pk for record in reversed(records[-10:])]

        client = self.client_for("cho")
        with self.assertNumQueries(2):
            profiles = client.get("/api/patient-profiles/").data
        # Vital-sign history adds one bounded prefetch, independent of patient count.
        with self.assertNumQueries(4):
            referrals = client.get("/api/referrals/").data
        for profile in [*profiles, *(referral["patient_detail"] for referral in referrals)]:
            self.assertEqual([row["id"] for row in profile["medicine_distributions"]], histories[profile["id"]])

    def test_unassigned_bhc_account_cannot_request_unscoped_geography(self):
        client = APIClient()
        client.force_authenticate(User.objects.create_user(username="unassigned-bhc", role=User.Role.BHC))
        self.assertEqual(client.get("/api/gis/purok-disease-map/").status_code, 403)
        self.assertEqual(client.get("/api/gis/puroks/?barangay=Other").status_code, 403)
