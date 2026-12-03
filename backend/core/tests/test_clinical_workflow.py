from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.tests import test_workflows as role_tests
from core.models.analytics import MedicineStockMovement
from core.models.referrals import Consultation, Prescription, Referral, ReferralVitalSign
from core.models.medicines import Medicine, MedicineInventory, PatientMedicineDistribution
from core.models.notifications import SystemNotification
from core.models.accounts import User


@override_settings(ALLOWED_HOSTS=["testserver"])
class ClinicalHandoffTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        role_tests.RoleWorkflowTests.setUpTestData.__func__(cls)

    def client_for(self, role):
        client = APIClient()
        client.force_authenticate(self.users[role])
        return client

    def consultation_payload(self, **changes):
        self.referral.assigned_doctor = self.users["doctor"]
        self.referral.status = "accepted"
        self.referral.save()
        return {
            "referral": self.referral.pk, "subjective": "Patient reports dizziness",
            "objective": "Observed findings", "assessment": "Signs and symptoms assessed",
            "diagnosis": "Doctor diagnosis", "treatment_plan": "Follow up", "disposition": "For follow-up",
            "prescriptions": [{"medicine_name": self.medicine.name, "dosage": "tablet", "dose": "One tablet",
                               "frequency": "As prescribed", "duration": "Three days", "quantity": 6}],
            "certificate_purpose": "School", "certificate_recommendations": "Follow the recorded plan", **changes,
        }

    def create_consultation(self, **changes):
        response = self.client_for("doctor").post("/api/consultations/", self.consultation_payload(**changes), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return response.data

    def test_opd_walk_in_creates_one_active_visit_and_can_be_completed_by_the_doctor(self):
        intake_url = "/api/referrals/walk-in/"
        opd = self.client_for("opd")
        payload = {
            "patient": self.patient.pk, "reason": "Walk-in assessment", "specialty": "GP",
            "vital_signs": role_tests.opd_vital_signs_payload(),
        }
        for role in ("bhc", "cho", "doctor", "patient", "pharmacist"):
            self.assertEqual(self.client_for(role).post(intake_url, payload, format="json").status_code, 403)
        incomplete = {**payload, "vital_signs": {**payload["vital_signs"], "height": ""}}
        self.assertEqual(opd.post(intake_url, incomplete, format="json").status_code, 400)
        self.assertFalse(Referral.objects.filter(is_walk_in=True).exists())

        created = opd.post(intake_url, payload, format="json")
        self.assertEqual(created.status_code, 201, created.data)
        visit_id = created.data["id"]
        visit_url = f"/api/referrals/{visit_id}/"
        self.assertTrue(created.data["is_walk_in"])
        self.assertEqual(created.data["source_facility"], self.cho_facility.pk)
        self.assertEqual(created.data["status"], "pending")
        self.assertEqual(created.data["vital_signs"][0]["recorded_by"], self.users["opd"].pk)
        self.assertEqual(created.data["vital_signs"][0]["source"], "opd")

        duplicate = opd.post(intake_url, {**payload, "reason": "Another submission"}, format="json")
        self.assertEqual(duplicate.status_code, 200, duplicate.data)
        self.assertEqual(duplicate.data["id"], visit_id)
        self.assertEqual(duplicate.data["reason"], payload["reason"])
        self.assertEqual(len(duplicate.data["vital_signs"]), 1)
        bhc = self.client_for("bhc")
        self.assertEqual(bhc.patch(visit_url, {"status": "cancelled"}).status_code, 400)
        self.assertEqual(bhc.post(visit_url + "vital-signs/", payload["vital_signs"]).status_code, 403)

        doctor = self.client_for("doctor")
        self.assertEqual(doctor.get(visit_url).status_code, 404)
        self.assertEqual(opd.patch(visit_url, {"assigned_doctor": self.users["doctor"].pk}).status_code, 200)
        self.assertTrue(doctor.get(visit_url).data["is_walk_in"])
        self.assertTrue(SystemNotification.objects.filter(
            recipient=self.users["doctor"], object_type="referral", object_id=visit_id, title="Walk-in visit assigned to you",
        ).exists())
        self.assertEqual(doctor.patch(visit_url, {"status": "accepted"}).status_code, 200)
        notes = {
            "referral": visit_id, "subjective": "Recorded report", "objective": "Recorded findings",
            "assessment": "Reviewed", "diagnosis": "Recorded diagnosis", "treatment_plan": "Follow-up plan",
            "disposition": "For follow-up",
        }
        self.assertEqual(doctor.post("/api/consultations/", notes).status_code, 201)
        self.assertEqual(opd.get(visit_url).data["status"], "completed")
        self.assertEqual(opd.patch(visit_url, {"status": "pending"}).status_code, 400)
        next_visit = opd.post(intake_url, payload, format="json")
        self.assertEqual(next_visit.status_code, 201, next_visit.data)
        self.assertNotEqual(next_visit.data["id"], visit_id)
        self.referral.refresh_from_db()
        self.assertEqual(self.referral.status, "pending")
        self.assertFalse(self.referral.is_walk_in)

    def test_bhc_readings_and_medical_history_survive_opd_reassessment(self):
        bhc_time = timezone.now() - timedelta(hours=2)
        original = self.client_for("bhc").post("/api/referrals/", {
            "patient": self.patient.pk, "reason": "Dizziness; Weakness", "chief_complaints": ["Dizziness", "Weakness"],
            "medical_history": "Previous history from BHC",
            **role_tests.bhc_vital_signs_payload(blood_pressure="120/80", temperature="37", weight="60", bhc_recorded_at=bhc_time.isoformat()),
        }, format="json")
        self.assertEqual(original.status_code, 201, original.data)
        identifier = original.data["id"]
        url = f"/api/referrals/{identifier}/"
        opd_time = timezone.now() - timedelta(minutes=5)
        recorded = self.client_for("opd").post(url + "vital-signs/", {
            **role_tests.opd_vital_signs_payload(recorded_at=opd_time.isoformat()),
            "source": "bhc", "recorded_by": self.users["bhc"].pk,
        }, format="json")
        self.assertEqual(recorded.status_code, 201, recorded.data)
        self.assertEqual(recorded.data["source"], "opd")
        self.assertEqual(recorded.data["recorded_by"], self.users["opd"].pk)
        self.client_for("opd").patch(url, {"assigned_doctor": self.users["doctor"].pk})
        for role in ("opd", "bhc", "doctor", "patient"):
            referral = self.client_for(role).get(url).data
            self.assertEqual(referral["blood_pressure"], "120/80")
            self.assertEqual(referral["chief_complaints"], ["Dizziness", "Weakness"])
            self.assertEqual(referral["medical_history"], "Previous history from BHC")
            self.assertEqual([item["blood_pressure"] for item in referral["vital_signs"]], ["120/80", "110/70"])
            self.assertEqual([item["source"] for item in referral["vital_signs"]], ["bhc", "opd"])
            self.assertEqual(timezone.datetime.fromisoformat(referral["vital_signs"][0]["recorded_at"].replace("Z", "+00:00")), bhc_time)
        self.assertEqual(self.client_for("opd").patch(url, {"blood_pressure": "90/60"}).status_code, 400)

    def test_bhc_referral_uses_saved_patient_purok_for_gis(self):
        self.patient.purok_fid = 71
        self.patient.purok_name = "Purok 1"
        self.patient.save(update_fields=["purok_fid", "purok_name"])
        with patch("core.serializers.referrals.sync_referral_to_gis_disease_case") as sync_gis:
            created = self.client_for("bhc").post("/api/referrals/", {
                "patient": self.patient.pk,
                "reason": "Fever",
                "chief_complaints": ["Fever"],
                **role_tests.bhc_vital_signs_payload(),
            })
            self.assertEqual(created.status_code, 201, created.data)
            self.assertEqual(created.data["purok_fid"], 71)
            self.assertEqual(created.data["purok_name"], "Purok 1")
            sync_gis.assert_called_once()
            self.assertEqual(sync_gis.call_args.args[0].purok_fid, 71)

    def test_bhc_referral_with_no_saved_purok_uses_the_existing_address(self):
        payload = {
            "patient": self.patient.pk, "purok_fid": 71, "purok_name": "Unverified name",
            **role_tests.bhc_vital_signs_payload(),
        }
        with patch("core.serializers.referrals.sync_referral_to_gis_disease_case") as sync_gis:
            created = self.client_for("bhc").post("/api/referrals/", payload)
            self.assertEqual(created.status_code, 201, created.data)
            self.assertIsNone(created.data["purok_fid"])
            self.assertEqual(created.data["purok_name"], "")
            sync_gis.assert_called_once()
            self.assertIsNone(sync_gis.call_args.args[0].purok_fid)

    def test_vitals_are_append_only_scoped_and_validated(self):
        url = f"/api/referrals/{self.referral.pk}/vital-signs/"
        for role in ("patient", "doctor", "pharmacist", "cho"):
            self.assertEqual(self.client_for(role).post(url, {"temperature": "37"}).status_code, 403)
        self.assertEqual(self.client_for("bhc").post(f"/api/referrals/{self.other_referral.pk}/vital-signs/", {"temperature": "37"}).status_code, 404)
        opd = self.client_for("opd")
        for invalid in (
            {"oxygen_saturation": "101"},
            {"temperature": "NaN"},
            {"weight": "-1"},
            {"cardiac_rate": "1e2"},
            {"height": "170cm"},
            {"blood_pressure": "invalid"},
            {"recorded_at": (timezone.now() + timedelta(days=1)).isoformat()},
        ):
            self.assertEqual(opd.post(url, role_tests.opd_vital_signs_payload(**invalid)).status_code, 400)
        self.assertFalse(ReferralVitalSign.objects.exists())
        self.referral.status = "completed"
        self.referral.save()
        self.assertEqual(opd.post(url, {"temperature": "37"}).status_code, 400)

    def test_opd_requires_complete_vitals_before_first_doctor_assignment(self):
        url = f"/api/referrals/{self.referral.pk}/"
        assignment = {"assigned_doctor": self.users["doctor"].pk}
        opd = self.client_for("opd")
        bhc = self.client_for("bhc")
        self.assertEqual(bhc.post(url + "vital-signs/", {"temperature": "37"}).status_code, 201)
        self.assertEqual(opd.patch(url, assignment).status_code, 400)
        self.assertEqual(opd.patch(url, {"status": "accepted"}).status_code, 400)
        self.assertEqual(opd.patch(url, {"status": "completed"}).status_code, 400)

        complete = role_tests.opd_vital_signs_payload()
        for field in complete:
            with self.subTest(field=field):
                payload = {name: value for name, value in complete.items() if name != field}
                response = opd.post(url + "vital-signs/", payload)
                self.assertEqual(response.status_code, 400, response.data)
                self.assertIn(field, response.data)
        self.assertFalse(ReferralVitalSign.objects.filter(source="opd").exists())
        self.assertEqual(opd.patch(url, assignment).status_code, 400)

        response = opd.post(url + "vital-signs/", complete)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(opd.patch(url, assignment).status_code, 200)

    def test_invalid_initial_vitals_roll_back_the_entire_referral(self):
        count = Referral.objects.count()
        response = self.client_for("bhc").post("/api/referrals/", {
            "patient": self.patient.pk, "reason": "Review", **role_tests.bhc_vital_signs_payload(oxygen_saturation="200"),
        })
        self.assertEqual(response.status_code, 400)
        self.assertIn("oxygen_saturation", response.data)
        self.assertEqual(Referral.objects.count(), count)

    def test_bhc_referral_requires_all_initial_vital_signs_and_recorded_time(self):
        client = self.client_for("bhc")
        recorded_at = timezone.now() - timedelta(minutes=5)
        measurements = role_tests.bhc_vital_signs_payload(bhc_recorded_at=recorded_at.isoformat())
        payload = {"patient": self.patient.pk, "reason": "Review", **measurements}
        count = Referral.objects.count()

        for field in measurements:
            with self.subTest(field=field):
                partial = {key: value for key, value in payload.items() if key != field}
                response = client.post("/api/referrals/", partial)
                self.assertEqual(response.status_code, 400, response.data)
                self.assertIn(field, response.data)
        self.assertEqual(Referral.objects.count(), count)
        self.assertFalse(ReferralVitalSign.objects.exists())

        response = client.post("/api/referrals/", payload)
        self.assertEqual(response.status_code, 201, response.data)
        reading = ReferralVitalSign.objects.get(referral=response.data["id"], source="bhc")
        self.assertEqual(reading.recorded_at, recorded_at)
        self.assertEqual(reading.recorded_by, self.users["bhc"])
        for field, value in role_tests.VITAL_SIGN_VALUES.items():
            self.assertEqual(getattr(reading, field), value)

    def test_consultation_fields_certificate_and_prescription_reach_pharmacist(self):
        self.patient.philhealth_status = "Member"
        self.patient.philhealth_id = "123456789012"
        self.patient.save()
        self.users["doctor"].staff_profile.license_number = "LIC-TEST"
        self.users["doctor"].staff_profile.save()
        consultation = self.create_consultation()
        self.referral.refresh_from_db()
        self.assertEqual(self.referral.status, "completed")
        for field in ("subjective", "objective", "assessment", "diagnosis", "disposition", "certificate_purpose", "certificate_recommendations"):
            self.assertTrue(consultation[field])
        self.assertTrue(consultation["certificate_issued_at"])
        self.assertEqual(consultation["doctor_license"], "LIC-TEST")
        prescription = self.client_for("pharmacist").get("/api/prescriptions/").data[0]
        self.assertEqual(prescription["id"], consultation["prescriptions"][0]["id"])
        self.assertEqual(prescription["philhealth_status"], "Member")
        self.assertEqual(prescription["philhealth_id"], "123456789012")
        self.assertNotIn("medical_history", prescription)
        self.assertTrue(SystemNotification.objects.filter(recipient=self.users["pharmacist"], target_page="prescriptions", object_id=prescription["id"]).exists())
        self.assertEqual(self.client_for("pharmacist").get("/api/consultations/").status_code, 403)
        for field in ("subjective", "objective", "assessment"):
            self.assertEqual(self.client_for("doctor").get(f"/api/consultations/{consultation['id']}/").data[field], consultation[field])

    def test_patient_certificate_request_is_persisted_and_fulfilled_by_doctor(self):
        record = self.create_consultation(certificate_purpose="", certificate_recommendations="")
        url = f"/api/consultations/{record['id']}/"
        request_url = url + "request-certificate/"
        patient = self.client_for("patient")
        doctor = self.client_for("doctor")
        self.assertEqual(patient.post(request_url, {"purpose": "  "}).status_code, 400)
        requested = patient.post(request_url, {"purpose": " School attendance ", "certificate_issued_at": timezone.now().isoformat()})
        self.assertEqual(requested.status_code, 201, requested.data)
        self.assertEqual(requested.data["certificate_request_purpose"], "School attendance")
        self.assertIsNone(requested.data["certificate_issued_at"])
        self.assertEqual(patient.post(request_url, {"purpose": "Different purpose"}).data["certificate_request_purpose"], "School attendance")
        self.assertEqual(doctor.get(url).data["certificate_request_purpose"], "School attendance")
        self.assertEqual(SystemNotification.objects.filter(recipient=self.users["doctor"], object_type="certificate_request").count(), 1)
        self.assertEqual(patient.patch(url, {"certificate_purpose": "School attendance"}).status_code, 403)

        prepared = doctor.patch(url, {"certificate_purpose": "School attendance"})
        self.assertEqual(prepared.status_code, 200, prepared.data)
        self.assertTrue(prepared.data["certificate_issued_at"])
        self.assertEqual(prepared.data["certificate_request_purpose"], "")
        self.assertEqual(patient.get(url).data["certificate_purpose"], "School attendance")
        self.assertEqual(patient.post(request_url, {"purpose": "Another purpose"}).data["certificate_purpose"], "School attendance")
        self.assertTrue(SystemNotification.objects.filter(
            recipient=self.users["patient"], target_page="pastReferral", title="Medical certificate prepared",
        ).exists())
        self.assertEqual(prepared.data["prescriptions"], record["prescriptions"])

    def test_certificate_requests_require_own_latest_completed_consultation(self):
        record = self.create_consultation(certificate_purpose="")
        url = f"/api/consultations/{record['id']}/request-certificate/"
        other = APIClient()
        other.force_authenticate(self.other_user)
        self.assertEqual(other.post(url, {"purpose": "School"}).status_code, 404)
        self.assertEqual(self.client_for("bhc").post(url, {"purpose": "School"}).status_code, 403)
        newest = self.create_consultation(certificate_purpose="")
        self.assertEqual(self.client_for("patient").post(url, {"purpose": "School"}).status_code, 400)
        Referral.objects.filter(pk=self.referral.pk).update(status=Referral.Status.CANCELLED)
        latest_url = f"/api/consultations/{newest['id']}/request-certificate/"
        self.assertEqual(self.client_for("patient").post(latest_url, {"purpose": "School"}).status_code, 400)
        self.assertFalse(Consultation.objects.exclude(certificate_request_purpose="").exists())

    def test_doctor_prepares_requested_certificate_without_editing_clinical_record(self):
        record = self.create_consultation(certificate_purpose="", certificate_recommendations="")
        url = f"/api/consultations/{record['id']}/"
        doctor = self.client_for("doctor")
        patient = self.client_for("patient")
        prepare_url = url + "prepare-certificate/"
        self.assertEqual(doctor.post(prepare_url, {}).status_code, 400)
        self.assertEqual(patient.post(url + "request-certificate/", {"purpose": "School attendance"}).status_code, 201)
        self.assertEqual(patient.post(prepare_url, {}).status_code, 403)
        self.assertEqual(self.client_for("opd").post(prepare_url, {}).status_code, 403)
        other_doctor = APIClient()
        other_doctor.force_authenticate(User.objects.create_user(username="other-certificate-doctor", role="doctor"))
        self.assertEqual(other_doctor.post(prepare_url, {}).status_code, 404)

        Consultation.objects.filter(pk=record["id"]).update(subjective="")
        response = doctor.post(prepare_url, {"recommendations": " Follow-up advised. ", "diagnosis": "Ignored"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["certificate_purpose"], "School attendance")
        self.assertEqual(response.data["certificate_recommendations"], "Follow-up advised.")
        self.assertEqual(response.data["certificate_request_purpose"], "")
        self.assertEqual(response.data["diagnosis"], record["diagnosis"])
        self.assertEqual(response.data["subjective"], "")
        self.assertEqual(response.data["prescriptions"], record["prescriptions"])
        self.assertIsNotNone(response.data["certificate_issued_at"])

        retry = doctor.post(prepare_url, {"recommendations": "Different value"})
        self.assertEqual(retry.status_code, 200)
        self.assertEqual(retry.data["certificate_issued_at"], response.data["certificate_issued_at"])
        self.assertEqual(retry.data["certificate_recommendations"], "Follow-up advised.")
        self.assertEqual(SystemNotification.objects.filter(
            recipient=self.users["patient"], title="Medical certificate prepared", object_id=self.referral.pk,
        ).count(), 1)
        self.assertEqual(patient.get(url).data["certificate_issued_at"], response.data["certificate_issued_at"])

    def test_consultation_cannot_complete_with_a_blank_required_field(self):
        for field in ("subjective", "objective", "assessment", "diagnosis", "treatment_plan", "disposition"):
            with self.subTest(field=field):
                payload = self.consultation_payload(**{field: "   "})
                response = self.client_for("doctor").post("/api/consultations/", payload, format="json")
                self.assertEqual(response.status_code, 400, response.data)
                self.assertIn(field, response.data)
        self.assertFalse(Consultation.objects.exists())

    def test_uppercase_dosage_form_is_normalized_to_valid_choice(self):
        consultation = self.create_consultation(prescriptions=[{
            "medicine_name": self.medicine.name, "dosage": "TABLET", "dose": "One tablet",
            "frequency": "As prescribed", "duration": "Three days", "quantity": 6,
        }])
        self.assertEqual(consultation["prescriptions"][0]["dosage"], "tablet")

    def test_prescriptions_can_be_added_after_completing_consultation(self):
        consultation = self.create_consultation(prescriptions=[])
        payload = [{"medicine_name": self.medicine.name, "dosage": "TABLET", "dose": "500 MG",
                    "frequency": "EVERY 8 HOURS", "duration": "5 DAYS", "quantity": 15}]
        response = self.client_for("doctor").patch(
            f"/api/consultations/{consultation['id']}/", {"prescriptions": payload}, format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(len(response.data["prescriptions"]), 1)
        prescription = response.data["prescriptions"][0]
        self.assertTrue(prescription["code"].startswith("RX-"))
        self.assertEqual(prescription["dosage"], "tablet")
        self.assertEqual(prescription["quantity"], 15)
        self.assertEqual(response.data["diagnosis"], consultation["diagnosis"])
        self.assertEqual(self.client_for("pharmacist").get("/api/prescriptions/").data[0]["id"], prescription["id"])

    def test_invalid_prescription_does_not_create_partial_consultation(self):
        payload = self.consultation_payload()
        payload["prescriptions"][0]["dosage"] = "injection"
        response = self.client_for("doctor").post("/api/consultations/", payload, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertFalse(Consultation.objects.exists())
        self.assertFalse(Prescription.objects.exists())

    def test_dispensing_updates_stock_and_patient_history_once(self):
        consultation = self.create_consultation()
        prescription = consultation["prescriptions"][0]
        url = f"/api/prescriptions/{prescription['id']}/dispense/"
        pharmacy = self.client_for("pharmacist")
        with patch("core.views.prescriptions.refresh_stock_after_commit") as refresh_stock:
            response = pharmacy.post(url, {"medicine": self.medicine.pk})
            self.assertEqual(response.status_code, 200, response.data)
            refresh_stock.assert_called_once_with(self.cho_facility.pk)
            self.assertEqual(pharmacy.post(url, {"medicine": self.medicine.pk}).status_code, 200)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 94)
        self.assertEqual(PatientMedicineDistribution.objects.count(), 1)
        self.assertEqual(PatientMedicineDistribution.objects.get().quantity, 6)
        self.assertEqual(MedicineStockMovement.objects.get().quantity_change, -6)
        self.assertTrue(response.data["dispensed_at"])
        same = self.client_for("doctor").patch(f"/api/consultations/{consultation['id']}/", {
            "subjective": "Updated patient statement", "prescriptions": consultation["prescriptions"],
        }, format="json")
        self.assertEqual(same.status_code, 200, same.data)
        self.assertEqual(same.data["prescriptions"][0]["id"], prescription["id"])
        changed = dict(prescription, quantity=12)
        blocked = self.client_for("doctor").patch(f"/api/consultations/{consultation['id']}/", {"prescriptions": [changed]}, format="json")
        self.assertEqual(blocked.status_code, 400)

    def test_wrong_form_expired_stock_and_insufficient_stock_are_not_dispensed(self):
        consultation = self.create_consultation()
        url = f"/api/prescriptions/{consultation['prescriptions'][0]['id']}/dispense/"
        pharmacy = self.client_for("pharmacist")
        wrong = Medicine.objects.create(name=self.medicine.name, medicine_type="Capsule", dosage="500mg")
        MedicineInventory.objects.create(medicine=wrong, facility=self.cho_facility, quantity=50)
        self.assertEqual(pharmacy.post(url, {"medicine": wrong.pk}).status_code, 400)
        self.medicine.expiry_date = timezone.localdate() - timedelta(days=1)
        self.medicine.save()
        self.assertEqual(pharmacy.post(url, {"medicine": self.medicine.pk}).status_code, 400)
        self.medicine.expiry_date = None
        self.medicine.save()
        self.stock.quantity = 5
        self.stock.save()
        self.assertEqual(pharmacy.post(url, {"medicine": self.medicine.pk}).status_code, 400)
        self.assertFalse(PatientMedicineDistribution.objects.exists())
        self.assertFalse(MedicineStockMovement.objects.exists())

    def test_prescription_access_is_scoped_to_patient_doctor_and_pharmacy(self):
        consultation = self.create_consultation()
        identifier = consultation["prescriptions"][0]["id"]
        url = f"/api/prescriptions/{identifier}/"
        other_patient = APIClient()
        other_patient.force_authenticate(self.other_user)
        self.assertEqual(other_patient.get(url).status_code, 404)
        outsider = User.objects.create_user(username="outside-doctor", role="doctor")
        other_doctor = APIClient()
        other_doctor.force_authenticate(outsider)
        self.assertEqual(other_doctor.get(url).status_code, 404)
        for role in ("bhc", "doctor", "patient", "opd", "cho"):
            self.assertEqual(self.client_for(role).post(url + "dispense/", {"medicine": self.medicine.pk}).status_code, 403)

    def test_bhc_supply_request_defaults_to_one_thousand(self):
        response = self.client_for("bhc").post("/api/medicine-requests/", {"medicine": self.medicine.pk})
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["quantity"], 1000)
