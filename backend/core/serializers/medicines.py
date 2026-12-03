"""Medicines serializers for the core app."""

from collections import Counter

from django.db import transaction
from django.db.models import F
from django.utils import timezone
from django.utils.functional import cached_property
from core.data.medicine_catalog import MEDICINE_CATALOG
from rest_framework import serializers
from core.services.notifications import (
    notify_medicine_request_created,
    notify_medicine_request_updated,
    notify_patient_medicine_distributed,
    notify_patient_medicine_request_created,
    notify_patient_medicine_request_updated,
)
from core.models.analytics import MedicineStockMovement
from core.services.stock_ledger import record_stock
from core.analytics.surveillance_service import refresh_stock_after_commit
from core.services.medicine_stock import (
    available_medicine_lots,
    decrement_stock,
    formulation_key,
    lock_matching_pharmacy_lots,
    pharmacy_facility,
    preferred_pharmacy_lot,
    supply_receipt_pharmacy_id,
)
from core.models.facilities import Facility
from core.models.medicines import (
    Medicine,
    MedicineInventory,
    MedicineRequest,
    PatientMedicineDistribution,
    PatientMedicineRequest,
)
from core.models.patients import PatientProfile
from core.models.accounts import StaffProfile, User
from core.serializers.facilities import FacilitySerializer
from core.serializers.patients import PatientProfileSerializer
from core.serializers.accounts import UserSerializer


class MedicineSerializer(serializers.ModelSerializer):
    class Meta:
        model = Medicine
        fields = "__all__"


MEDICINE_DOSAGE_CHOICES = {
    presentation["form"]: ()
    for item in MEDICINE_CATALOG
    for presentation in item["reference_presentations"]
}


class MedicineInventorySerializer(serializers.ModelSerializer):
    batch_number = serializers.CharField(write_only=True, required=False, allow_blank=True, max_length=80)
    formulation_verified = serializers.BooleanField(write_only=True, required=True)
    facility = serializers.PrimaryKeyRelatedField(queryset=Facility.objects.all(), required=False)
    medicine = serializers.PrimaryKeyRelatedField(queryset=Medicine.objects.all(), required=False)
    facility_detail = FacilitySerializer(source="facility", read_only=True)
    medicine_detail = MedicineSerializer(source="medicine", read_only=True)
    medicine_name = serializers.CharField(write_only=True, required=False, allow_blank=True)
    category = serializers.CharField(write_only=True, required=False, allow_blank=True)
    medicine_type = serializers.CharField(write_only=True, required=False, allow_blank=True)
    dosage = serializers.CharField(write_only=True, required=False, allow_blank=True)
    issued_date = serializers.DateField(write_only=True, required=False, allow_null=True)
    expiry_date = serializers.DateField(write_only=True, required=False, allow_null=True)

    class Meta:
        model = MedicineInventory
        fields = "__all__"
        read_only_fields = ("updated_at", "created_by")
        validators = []
        extra_kwargs = {
            "facility": {"required": False},
            "medicine": {"required": False},
        }

    def _get_request_facility(self):
        request = self.context.get("request")

        if not request or not request.user.is_authenticated:
            return None

        try:
            return request.user.staff_profile.facility
        except StaffProfile.DoesNotExist:
            return None

    def _get_inventory_facility(self, validated_data):
        request_facility = self._get_request_facility()
        if request_facility:
            if "facility" in validated_data and validated_data["facility"] != request_facility:
                raise serializers.ValidationError({"facility": "Use your assigned inventory facility."})
            return request_facility

        facility = validated_data.get("facility")
        if facility:
            return facility

        facility, _ = Facility.objects.get_or_create(
            name="Lucena City Health Office",
            defaults={
                "facility_type": Facility.FacilityType.CHO,
                "address": "Lucena City, Quezon",
                "contact_number": "",
            },
        )
        return facility

    def _pop_medicine_fields(self, validated_data):
        return {
            "category": validated_data.pop("category", ""),
            "medicine_type": validated_data.pop("medicine_type", ""),
            "dosage": validated_data.pop("dosage", ""),
            "issued_date": validated_data.pop("issued_date", None),
            "expiry_date": validated_data.pop("expiry_date", None),
            "batch_number": validated_data.pop("batch_number", self.instance.medicine.batch_number if self.instance else ""),
        }

    def validate(self, attrs):
        request = self.context.get("request")
        if request and request.user.role == User.Role.BHC:
            minimum = 0 if self.instance else 1
            quantity = attrs.get("quantity", self.instance.quantity if self.instance else 0)
            if not minimum <= quantity <= 1000:
                raise serializers.ValidationError({"quantity": f"Quantity must be between {minimum} and 1000 units."})
        if not attrs.pop("formulation_verified", False):
            raise serializers.ValidationError({"formulation_verified": "Confirm the actual product label and authorized formulation before saving stock."})
        issued = attrs.get("issued_date")
        expiry = attrs.get("expiry_date")
        if not issued or not expiry:
            raise serializers.ValidationError({"expiry_date": "Actual issue and expiry dates are required."})
        if expiry <= issued:
            raise serializers.ValidationError({"expiry_date": "Expiry must be after the issue date."})
        # Allow historical records to be edited without making expired stock newly available.
        if (not self.instance or expiry != self.instance.medicine.expiry_date) and expiry <= timezone.localdate():
            raise serializers.ValidationError({"expiry_date": "New stock must not be expired."})
        return attrs

    def _validate_medicine_fields(self, medicine_fields):
        if medicine_fields.get("medicine_type") not in MEDICINE_DOSAGE_CHOICES:
            raise serializers.ValidationError({"medicine_type": "Select an available dosage form."})
        strength = medicine_fields.get("dosage", "").strip()
        if not strength or strength.lower() in {"invalid", "to be verified", "not set"}:
            raise serializers.ValidationError({"dosage": "Enter the verified strength from the product label."})

    def _apply_medicine_fields(self, medicine, medicine_fields):
        update_fields = []
        for field, value in medicine_fields.items():
            if value not in ("", None) and getattr(medicine, field) != value:
                setattr(medicine, field, value)
                update_fields.append(field)
        if update_fields:
            medicine.save(update_fields=update_fields)

    def _get_or_create_medicine(self, validated_data):
        medicine = validated_data.get("medicine")
        medicine_name = validated_data.pop("medicine_name", "").strip()
        medicine_fields = self._pop_medicine_fields(validated_data)
        self._validate_medicine_fields(medicine_fields)

        if medicine:
            medicine_name = medicine_name or medicine.name

        if not medicine_name:
            raise serializers.ValidationError({"medicine_name": "Medicine name is required."})

        from core.data.medicine_catalog import MEDICINE_CATALOG
        catalog_entry = next((item for item in MEDICINE_CATALOG if item["name"] == medicine_name), None)
        legacy_unchanged = self.instance and medicine_name == self.instance.medicine.name and medicine_fields["category"] == self.instance.medicine.category
        if not catalog_entry and not legacy_unchanged:
            raise serializers.ValidationError({"medicine_name": "Select a medicine from the predefined list."})
        if catalog_entry:
            aliases = {"Analgesic": "Supportive/Other Therapy", "Oral Rehydration": "Supportive/Other Therapy", "Vitamins": "Supportive/Other Therapy", "Antibiotic": "Anti-infectious", "Antihypertensive": "Anti-hypertensive and Cardiology"}
            selected_category = aliases.get(medicine_fields["category"], medicine_fields["category"])
            if selected_category != catalog_entry["category"] and not legacy_unchanged:
                raise serializers.ValidationError({"category": "Selected medicine does not belong to this category."})
            if not legacy_unchanged:
                medicine_fields["category"] = catalog_entry["category"]

        medicine = Medicine.objects.filter(
            name__iexact=medicine_name,
            medicine_type__iexact=medicine_fields["medicine_type"],
            dosage__iexact=medicine_fields["dosage"],
            issued_date=medicine_fields["issued_date"],
            expiry_date=medicine_fields["expiry_date"],
            batch_number__iexact=medicine_fields["batch_number"],
        ).first()

        if not medicine:
            medicine = Medicine.objects.create(name=medicine_name)

        self._apply_medicine_fields(medicine, medicine_fields)
        return medicine

    @transaction.atomic
    def create(self, validated_data):
        medicine = self._get_or_create_medicine(validated_data)
        facility = self._get_inventory_facility(validated_data)

        inventory, created = MedicineInventory.objects.get_or_create(
            facility=facility, medicine=medicine,
            defaults={"quantity": validated_data.get("quantity", 0),
                      "created_by": self.context["request"].user if self.context.get("request") else None},
        )
        if not created:
            raise serializers.ValidationError({"medicine": "This stock record already exists. Use Edit to change its quantity."})
        record_stock(inventory, inventory.quantity, MedicineStockMovement.Kind.ADJUSTMENT, inventory.created_by)
        if facility.facility_type == Facility.FacilityType.BHC:
            refresh_stock_after_commit(facility.pk)
        return inventory

    @transaction.atomic
    def update(self, instance, validated_data):
        instance = MedicineInventory.objects.select_for_update().get(pk=instance.pk)
        previous_quantity = instance.quantity
        previous_medicine = instance.medicine_id
        medicine = self._get_or_create_medicine(validated_data)
        matching_inventory = MedicineInventory.objects.filter(
            facility=instance.facility,
            medicine=medicine,
        ).exclude(pk=instance.pk).first()

        if matching_inventory:
            raise serializers.ValidationError({"medicine": "Another stock record already uses this formulation and dates."})

        actor = getattr(self.context.get("request"), "user", None)
        if previous_medicine != medicine.pk:
            record_stock(instance, -previous_quantity, MedicineStockMovement.Kind.ADJUSTMENT, actor)
            previous_quantity = 0
        validated_data["medicine"] = medicine
        inventory = super().update(instance, validated_data)
        record_stock(inventory, inventory.quantity - previous_quantity, MedicineStockMovement.Kind.ADJUSTMENT, actor)
        if inventory.facility.facility_type == Facility.FacilityType.BHC:
            refresh_stock_after_commit(inventory.facility_id)
        return inventory


class MedicineRequestSerializer(serializers.ModelSerializer):
    quantity = serializers.IntegerField(min_value=1, max_value=1000, default=1000)
    dispatched_by_detail = UserSerializer(source="dispatched_by", read_only=True)
    received_by_detail = UserSerializer(source="received_by", read_only=True)
    requested_by_detail = UserSerializer(source="requested_by", read_only=True)
    patient_detail = PatientProfileSerializer(source="patient", read_only=True)
    medicine_detail = MedicineSerializer(source="medicine", read_only=True)
    selected_medicine_detail = MedicineSerializer(source="selected_medicine", read_only=True)
    decline_reason = serializers.ChoiceField(choices=MedicineRequest.DeclineReason.choices, required=False)
    inventory_selection = serializers.IntegerField(min_value=1, write_only=True, required=False)
    prescription_verified = serializers.BooleanField(write_only=True, required=False)
    source_facility_detail = FacilitySerializer(source="source_facility", read_only=True)
    medicine_name = serializers.CharField(write_only=True, required=False, allow_blank=True)
    patient_name = serializers.SerializerMethodField()
    receipt_records = serializers.SerializerMethodField()

    def get_patient_name(self, obj):
        if obj.patient_request_id and obj.patient_id:
            return obj.patient.user.get_full_name() or obj.patient.user.username
        return ""

    def get_receipt_records(self, obj):
        request = self.context.get("request")
        if not request or obj.patient_request_id or obj.status not in {MedicineRequest.Status.DISPATCHED, MedicineRequest.Status.RELEASED}:
            return []
        records = obj.receipt_records.all()
        if not records:
            return []
        if request.user.role == User.Role.PHARMACIST:
            facility = pharmacy_facility(request.user)
            if not facility or facility.pk != supply_receipt_pharmacy_id(obj):
                return []
        elif request.user.role != User.Role.BHC:
            return []
        return [{
            "id": record.pk, "actual_quantity": record.actual_quantity, "has_proof": bool(record.proof),
            "reason": record.get_discrepancy_reason_display(), "notes": record.notes,
            "submitted_by": record.submitted_by.get_full_name() or record.submitted_by.username,
            "submitted_at": record.submitted_at, "review_notes": record.review_notes, "reviewed_at": record.reviewed_at,
            "reviewed_by": (record.reviewed_by.get_full_name() or record.reviewed_by.username) if record.reviewed_by else "",
        } for record in records]

    @cached_property
    def pharmacy_lots_by_formulation(self):
        facility = pharmacy_facility(self.context["request"].user)
        available = {}
        if facility:
            for lot in available_medicine_lots(facility):
                key = formulation_key(lot.medicine)
                available.setdefault(key, []).append(lot)
        return available

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get("request")
        if request and request.user.role == User.Role.PHARMACIST:
            data.pop("patient_detail", None)
            if instance.patient_request_id:
                patient_request = instance.patient_request
                data["patient_medicine"] = {
                    "name": patient_request.medicine_name, "type": patient_request.medicine_type,
                    "dosage": patient_request.dosage, "quantity": patient_request.quantity,
                    "entered_by_role": patient_request.requested_by.role,
                }
                data["has_prescription"] = bool(patient_request.prescription)
            if instance.medicine_id and instance.status in {MedicineRequest.Status.REQUESTED, MedicineRequest.Status.APPROVED}:
                lots = self.pharmacy_lots_by_formulation.get(formulation_key(instance.medicine), [])
                data["available_stock"] = max((lot.quantity for lot in lots), default=0)
                if not instance.patient_request_id:
                    lot = preferred_pharmacy_lot(lots, instance.quantity)
                    data["dispatch_lot"] = {
                        "inventory_id": lot.pk,
                        "quantity": lot.quantity,
                        "expiry_date": lot.medicine.expiry_date,
                        "batch_number": lot.medicine.batch_number,
                    } if lot else None
        return data

    class Meta:
        model = MedicineRequest
        fields = "__all__"
        read_only_fields = ("created_at", "requested_by", "source_facility", "dispatched_at", "received_at", "dispatch_facility", "dispatched_by", "received_by", "patient_request", "selected_medicine", "referral_batch", "reviewed_medicine")
        extra_kwargs = {
            "requested_by": {"required": False},
            "patient": {"required": False, "allow_null": True},
            "medicine": {"required": False, "allow_null": False},
            "source_facility": {"required": False},
        }

    def _get_request_facility(self):
        request = self.context.get("request")

        if request and request.user.is_authenticated:
            try:
                return request.user.staff_profile.facility
            except StaffProfile.DoesNotExist:
                pass

        facility, _ = Facility.objects.get_or_create(
            name="Lucena City Health Office",
            defaults={
                "facility_type": Facility.FacilityType.CHO,
                "address": "Lucena City, Quezon",
                "contact_number": "",
            },
        )
        return facility

    def validate_quantity(self, value):
        if value < 1:
            raise serializers.ValidationError("Quantity must be at least 1.")
        if value > 1000:
            raise serializers.ValidationError("Quantity cannot exceed 1000.")
        return value

    def validate(self, attrs):
        user = self.context["request"].user
        if attrs.get("prescription_verified") and (
            not self.instance or self.instance.medicine_id or "inventory_selection" not in attrs
        ):
            raise serializers.ValidationError({"prescription_verified": "Verification applies to manual referrals with selected stock."})
        if not attrs.get("prescription_verified"):
            attrs.pop("prescription_verified", None)
        if "inventory_selection" in attrs and (
            not self.instance or user.role != User.Role.PHARMACIST
            or attrs.get("status") != (
                MedicineRequest.Status.APPROVED if self.instance.patient_request_id else MedicineRequest.Status.DISPATCHED
            )
        ):
            raise serializers.ValidationError({"inventory_selection": "Stock selection requires a pharmacist to accept a patient referral or dispatch a supply request."})
        if "decline_notes" in attrs and (
            not self.instance or user.role != User.Role.PHARMACIST or attrs.get("status") != MedicineRequest.Status.DECLINED
        ):
            raise serializers.ValidationError({"decline_notes": "Only a pharmacist can add notes when closing a medicine request."})
        if "decline_reason" in attrs and (
            not self.instance or not self.instance.patient_request_id or user.role != User.Role.PHARMACIST
            or attrs.get("status") != MedicineRequest.Status.DECLINED
        ):
            raise serializers.ValidationError({"decline_reason": "Only a pharmacist closing a patient referral can select a reason."})
        if not self.instance:
            if attrs.get("status", MedicineRequest.Status.REQUESTED) != MedicineRequest.Status.REQUESTED:
                raise serializers.ValidationError({"status": "New requests must start as requested."})
            try:
                if user.staff_profile.facility.facility_type != Facility.FacilityType.BHC:
                    raise serializers.ValidationError("Medicine supply requests require a BHC facility.")
            except StaffProfile.DoesNotExist as exc:
                raise serializers.ValidationError("Your account needs a BHC facility.") from exc
            patient = attrs.get("patient")
            profile = user.staff_profile
            if patient and patient.primary_facility_id != profile.facility_id and (not profile.barangay_designation or patient.barangay != profile.barangay_designation):
                raise serializers.ValidationError({"patient": "This patient belongs to another BHC."})
        elif set(attrs) - {"status", "decline_notes", "decline_reason", "inventory_selection", "prescription_verified"}:
            raise serializers.ValidationError("Submitted requests cannot change medicine, quantity, or ownership.")
        return attrs

    def create(self, validated_data):
        request = self.context.get("request")
        medicine_name = validated_data.pop("medicine_name", "").strip()

        if "requested_by" not in validated_data and request and request.user.is_authenticated:
            validated_data["requested_by"] = request.user

        if "source_facility" not in validated_data:
            validated_data["source_facility"] = self._get_request_facility()

        if "medicine" not in validated_data:
            if not medicine_name:
                raise serializers.ValidationError({"medicine_name": "Medicine name is required."})
            medicine = Medicine.objects.filter(name__iexact=medicine_name).first()
            if not medicine:
                medicine = Medicine.objects.create(name=medicine_name)
            validated_data["medicine"] = medicine

        medicine_request = MedicineRequest.objects.create(**validated_data)
        if not medicine_request.referral_batch_id:
            notify_medicine_request_created(medicine_request, actor=request.user if request else None)
        return medicine_request

    def _matching_pharmacy_stock(self, instance, user, action, inventory_id=None):
        if not instance.medicine_id:
            raise serializers.ValidationError({"status": "Review the prescription and select a CHO stock lot before accepting."})
        facility = pharmacy_facility(user)
        if not facility:
            raise serializers.ValidationError({"status": "An assigned CHO pharmacy facility is required."})

        lots = lock_matching_pharmacy_lots(facility, instance.medicine)
        if inventory_id is not None:
            lots = [lot for lot in lots if lot.pk == inventory_id]
        stock = preferred_pharmacy_lot(lots, instance.quantity)
        if not stock:
            if inventory_id is not None:
                raise serializers.ValidationError({"status": "The reviewed stock lot can no longer fill this request. Review the current stock and confirm again."})
            available = max((lot.quantity for lot in lots), default=0)
            medicine = instance.medicine
            formulation = " · ".join(filter(None, (medicine.name, medicine.medicine_type, medicine.dosage)))
            raise serializers.ValidationError({
                "status": f"Cannot {action}: {available} units available in one CHO pharmacy lot for {formulation}, and {instance.quantity} requested."
            })
        return stock

    def _credit_bhc_stock(self, instance, user):
        inventory, _ = MedicineInventory.objects.get_or_create(
            facility=instance.source_facility,
            medicine=instance.medicine,
            defaults={"quantity": 0, "created_by": user},
        )
        MedicineInventory.objects.filter(pk=inventory.pk).update(quantity=F("quantity") + instance.quantity)
        record_stock(inventory, instance.quantity, MedicineStockMovement.Kind.RECEIPT, user, instance.pk)

    def confirm_supply_receipt(self, instance, user):
        self._credit_bhc_stock(instance, user)
        instance.status = MedicineRequest.Status.RELEASED
        instance.received_at = timezone.now()
        instance.received_by = user
        instance.save(update_fields=["status", "received_at", "received_by"])
        notify_medicine_request_updated(instance, actor=user, previous_status=MedicineRequest.Status.DISPATCHED)
        refresh_stock_after_commit(instance.source_facility_id)

    def _select_pharmacy_stock(self, instance, inventory_id, user):
        facility = pharmacy_facility(user)
        stock = available_medicine_lots(facility).select_for_update(of=("self",)).filter(
            pk=inventory_id, quantity__gte=instance.quantity,
        ).first()
        if not stock or stock.medicine.name.strip().casefold() != instance.requested_medicine_name.strip().casefold():
            raise serializers.ValidationError({"inventory_selection": "Select a CHO pharmacy lot with the same medicine name and enough usable stock."})
        return super().update(instance, {
            "status": MedicineRequest.Status.APPROVED, "selected_medicine": stock.medicine, "dispatch_facility": facility,
        })

    def _dispatch_to_patient(self, instance, patient_request, stock, user, dispatched_at):
        if patient_request.status != PatientMedicineRequest.Status.REFERRED:
            raise serializers.ValidationError({"status": "This patient request is no longer awaiting pharmacy fulfillment."})
        if not stock or not decrement_stock(stock.pk, instance.quantity):
            raise serializers.ValidationError({"status": "The selected lot no longer has enough usable stock. Review and select stock again."})
        distribution = PatientMedicineDistribution.objects.create(
            request=patient_request, patient_id=patient_request.patient_id, medicine=stock.medicine,
            facility=stock.facility, distributed_by=user, quantity=instance.quantity,
        )
        record_stock(stock, -instance.quantity, MedicineStockMovement.Kind.DISPENSE, user, distribution.pk)
        notify_patient_medicine_distributed(distribution, actor=user)
        patient_request.status = PatientMedicineRequest.Status.RECEIVED
        patient_request.save(update_fields=["status", "updated_at"])
        notify_patient_medicine_request_updated(patient_request, actor=user, previous_status=PatientMedicineRequest.Status.REFERRED)
        return super().update(instance, {
            "status": MedicineRequest.Status.RELEASED,
            "dispatched_at": dispatched_at, "dispatched_by": user, "received_at": dispatched_at,
        })

    def dispatch_accepted_batch(self, items, facility, user):
        required = Counter()
        for item in items:
            if not item.selected_medicine_id or item.dispatch_facility_id != facility.pk:
                raise serializers.ValidationError({"status": "Select stock at your CHO pharmacy for every accepted medicine."})
            required[item.selected_medicine_id] += item.quantity

        patient_requests = {
            item.pk: item for item in PatientMedicineRequest.objects.select_for_update()
            .filter(pk__in=[item.patient_request_id for item in items]).order_by("pk")
        }
        lots = {
            lot.medicine_id: lot for lot in available_medicine_lots(facility).filter(medicine_id__in=required)
            .order_by("pk").select_for_update(of=("self",))
        }
        for item in items:
            lot = lots.get(item.selected_medicine_id)
            if not lot or lot.quantity < required[item.selected_medicine_id]:
                raise serializers.ValidationError({
                    "status": f"The selected lot for {item.requested_medicine_name} no longer has enough usable stock for the batch.",
                })

        dispatched_at = timezone.now()
        dispatched = []
        for item in items:
            updated = self._dispatch_to_patient(
                item, patient_requests[item.patient_request_id], lots[item.selected_medicine_id], user, dispatched_at,
            )
            notify_medicine_request_updated(updated, actor=user, previous_status=MedicineRequest.Status.APPROVED)
            dispatched.append(updated)
        refresh_stock_after_commit(facility.pk)
        return dispatched

    def _update_patient_referral(self, instance, validated_data, user, next_status):
        stages = MedicineRequest.Status
        previous_status = instance.status
        transitions = {
            stages.REQUESTED: {stages.APPROVED, stages.DECLINED},
            stages.APPROVED: {stages.RELEASED, stages.DECLINED},
            stages.DISPATCHED: {stages.RELEASED},  # Old referrals with stock already deducted.
        }
        if user.role == User.Role.BHC:
            if previous_status != stages.REQUESTED or next_status != stages.DECLINED:
                raise serializers.ValidationError({"status": "BHC can only cancel a pending patient medicine referral."})
        elif user.role != User.Role.PHARMACIST or (
            next_status not in transitions.get(previous_status, set())
            and not (previous_status == next_status == stages.APPROVED
                     and (instance.selected_medicine_id or instance.referral_batch_id)
                     and "inventory_selection" in validated_data)
        ):
            raise serializers.ValidationError({"status": "This patient referral cannot move to the selected status."})

        if instance.selected_medicine_id and user.role == User.Role.PHARMACIST:
            facility = pharmacy_facility(user)
            if not facility or facility.pk != instance.dispatch_facility_id:
                raise serializers.ValidationError({"status": "This referral was accepted at another pharmacy."})
        if next_status == stages.APPROVED:
            if "inventory_selection" in validated_data:
                if not instance.medicine_id and not validated_data.get("prescription_verified"):
                    raise serializers.ValidationError({"prescription_verified": "Verify the prescription against the selected stock."})
                return self._select_pharmacy_stock(instance, validated_data["inventory_selection"], user)
            self._matching_pharmacy_stock(instance, user, "accept")
            return super().update(instance, validated_data)

        patient_request = PatientMedicineRequest.objects.select_for_update().get(pk=instance.patient_request_id)
        patient_status = PatientMedicineRequest.Status.NOT_AVAILABLE
        if next_status == stages.RELEASED:
            if instance.selected_medicine_id:
                stock = available_medicine_lots(instance.dispatch_facility).select_for_update(of=("self",)).filter(
                    medicine_id=instance.selected_medicine_id,
                ).first()
                updated = self._dispatch_to_patient(instance, patient_request, stock, user, timezone.now())
                refresh_stock_after_commit(stock.facility_id)
                return updated
            if previous_status != stages.DISPATCHED:
                stock = self._matching_pharmacy_stock(instance, user, "complete")
                if not decrement_stock(stock.pk, instance.quantity):
                    raise serializers.ValidationError({"status": "Stock changed; refresh and retry."})
                record_stock(stock, -instance.quantity, MedicineStockMovement.Kind.DISPATCH, user, instance.pk)
                instance.medicine = stock.medicine
            self._credit_bhc_stock(instance, user)
            validated_data["received_at"] = timezone.now()
            patient_status = PatientMedicineRequest.Status.AVAILABLE
        elif user.role == User.Role.PHARMACIST:
            validated_data.setdefault("decline_reason", MedicineRequest.DeclineReason.OUT_OF_STOCK)

        if patient_request.status == PatientMedicineRequest.Status.REFERRED:
            previous_patient_status = patient_request.status
            patient_request.status = patient_status
            patient_request.save(update_fields=["status", "updated_at"])
            cancelled = next_status == stages.DECLINED and validated_data.get("decline_reason") != MedicineRequest.DeclineReason.OUT_OF_STOCK
            notify_patient_medicine_request_updated(
                patient_request, actor=user, previous_status=previous_patient_status,
                status_label="Cancelled" if cancelled else None,
            )
        return super().update(instance, validated_data)

    @transaction.atomic
    def update(self, instance, validated_data):
        user = self.context["request"].user
        instance = MedicineRequest.objects.select_for_update().get(pk=instance.pk)
        previous_status = instance.status
        next_status = validated_data.get("status", previous_status)
        if next_status == previous_status and (not instance.patient_request_id or "inventory_selection" not in validated_data):
            if "decline_reason" in validated_data and validated_data["decline_reason"] != instance.decline_reason:
                raise serializers.ValidationError({"decline_reason": "The reason cannot be changed after the request is closed."})
            if "decline_notes" in validated_data and validated_data["decline_notes"] != instance.decline_notes:
                raise serializers.ValidationError({"decline_notes": "Decline notes cannot be changed after the request is closed."})
            return instance

        if instance.patient_request_id:
            if (instance.referral_batch_id and previous_status == MedicineRequest.Status.APPROVED
                    and next_status == MedicineRequest.Status.RELEASED):
                raise serializers.ValidationError({"status": "Dispatch the accepted medicines together from the referral batch."})
            updated = self._update_patient_referral(instance, validated_data, user, next_status)
            notify_medicine_request_updated(updated, actor=user, previous_status=previous_status)
            refresh_stock_after_commit(updated.source_facility_id)
            return updated

        transitions = {
            MedicineRequest.Status.REQUESTED: {MedicineRequest.Status.APPROVED, MedicineRequest.Status.DECLINED, MedicineRequest.Status.DISPATCHED},
            MedicineRequest.Status.APPROVED: {MedicineRequest.Status.DISPATCHED, MedicineRequest.Status.DECLINED},
            MedicineRequest.Status.DISPATCHED: {MedicineRequest.Status.RELEASED},
        }
        if next_status not in transitions.get(previous_status, set()):
            raise serializers.ValidationError({"status": "This status transition is not allowed."})
        if next_status == MedicineRequest.Status.RELEASED:
            raise serializers.ValidationError({"status": "The receiving BHC must enter the actual count and upload proof in Confirm Receipt."})
        if user.role == User.Role.BHC:
            if previous_status != MedicineRequest.Status.REQUESTED or next_status != MedicineRequest.Status.DECLINED:
                raise serializers.ValidationError({"status": "BHC can cancel pending requests or confirm receipt of dispatched supplies."})
        if next_status in {MedicineRequest.Status.APPROVED, MedicineRequest.Status.DISPATCHED}:
            action = "approve" if next_status == MedicineRequest.Status.APPROVED else "dispatch"
            stock = self._matching_pharmacy_stock(instance, user, action, validated_data.pop("inventory_selection", None))
            if next_status == MedicineRequest.Status.DISPATCHED:
                if not decrement_stock(stock.pk, instance.quantity):
                    raise serializers.ValidationError({"status": "Stock changed; refresh and retry."})
                record_stock(stock, -instance.quantity, MedicineStockMovement.Kind.DISPATCH, user, instance.pk)
                validated_data.update(medicine=stock.medicine, dispatched_at=timezone.now(), dispatch_facility=stock.facility, dispatched_by=user)
        elif next_status == MedicineRequest.Status.DECLINED and user.role == User.Role.PHARMACIST:
            validated_data["decline_reason"] = MedicineRequest.DeclineReason.OUT_OF_STOCK
        medicine_request = super().update(instance, validated_data)
        notify_medicine_request_updated(medicine_request, actor=user, previous_status=previous_status)
        refresh_stock_after_commit(medicine_request.source_facility_id)
        return medicine_request


class PatientMedicineReferralSerializer(MedicineRequestSerializer):
    created = False
    patient = serializers.PrimaryKeyRelatedField(queryset=PatientProfile.objects.all())
    medicine = serializers.PrimaryKeyRelatedField(queryset=Medicine.objects.all())
    patient_request = serializers.IntegerField(required=False, min_value=1)
    notes = serializers.CharField(write_only=True, required=False, allow_blank=True, max_length=1000)

    class Meta:
        model = MedicineRequest
        fields = ("patient", "medicine", "quantity", "patient_request", "notes")

    @transaction.atomic
    def create(self, validated_data):
        return self.create_referral(validated_data)

    def create_referral(self, validated_data, *, catalog_selection=False, prescription_source=None):
        user = self.context["request"].user
        facility = user.staff_profile.facility
        patient = validated_data["patient"]
        medicine = validated_data["medicine"]
        reviewed = validated_data.get("reviewed_medicine")
        name = reviewed["name"] if reviewed else medicine.name
        quantity = validated_data["quantity"]
        request_id = validated_data.pop("patient_request", None)
        notes = validated_data.pop("notes", "")
        patient_request = None

        if request_id:
            patient_request = PatientMedicineRequest.objects.select_for_update().filter(
                pk=request_id, patient=patient, bhc_facility=facility,
            ).first()
            if patient_request is None:
                raise serializers.ValidationError({"patient_request": "Select a request belonging to this patient and BHC."})
            existing = MedicineRequest.objects.filter(patient_request=patient_request).first()
            if existing:
                if existing.quantity == quantity and (
                    (medicine and existing.medicine_id == medicine.pk) or (
                        medicine and existing.medicine_id and existing.status == MedicineRequest.Status.RELEASED
                        and formulation_key(existing.medicine) == formulation_key(medicine)
                    )
                ):
                    return existing
                raise serializers.ValidationError({"patient_request": "This patient request has already been referred."})
            if patient_request.status == PatientMedicineRequest.Status.RECEIVED:
                raise serializers.ValidationError({"patient_request": "This patient request has already been fulfilled."})
            if not catalog_selection and patient_request.medicine_name not in {"", "Prescription request", "Walk-in medicine request"}:
                if patient_request.medicine_name.strip().casefold() != name.strip().casefold():
                    raise serializers.ValidationError({"medicine": "Select the medicine named in the patient request."})
        elif prescription_source is None and medicine:
            # Serialize walk-in submissions for this patient so a retry cannot open another active referral.
            PatientProfile.objects.select_for_update().get(pk=patient.pk)
            existing = MedicineRequest.objects.filter(
                patient=patient, source_facility=facility, quantity=quantity,
                patient_request__isnull=False,
            ).exclude(status=MedicineRequest.Status.DECLINED).exclude(
                patient_request__status=PatientMedicineRequest.Status.RECEIVED,
            )
            if catalog_selection:
                existing = existing.filter(patient_request__prescription="")
            exact = existing.filter(medicine=medicine).first()
            if exact:
                return exact
            for completed in existing.filter(status=MedicineRequest.Status.RELEASED, medicine__isnull=False).select_related("medicine"):
                if formulation_key(completed.medicine) == formulation_key(medicine):
                    return completed
        if medicine and available_medicine_lots(facility).filter(
            quantity__gte=quantity,
            medicine__name__iexact=medicine.name,
            medicine__medicine_type__iexact=medicine.medicine_type,
            medicine__dosage__iexact=medicine.dosage,
        ).exists():
            raise serializers.ValidationError({"medicine": f"Your BHC has enough stock to release {medicine.name}."})

        if patient_request is None:
            patient_request = PatientMedicineRequest.objects.create(
                patient=patient, requested_by=user, bhc_facility=facility,
                batch_id=prescription_source.batch_id if prescription_source else None,
                notes=prescription_source.notes if prescription_source else notes,
                prescription=prescription_source.prescription.name if prescription_source else "",
                medicine_name=name, quantity=quantity, status=PatientMedicineRequest.Status.WALK_IN,
            )
        previous_status = patient_request.status
        patient_request.status = PatientMedicineRequest.Status.REFERRED
        if not reviewed and patient_request.medicine_name.strip().casefold() != name.strip().casefold():
            patient_request.medicine_name = name
            patient_request.quantity = quantity
        patient_request.accepted_bhc_medicine = None
        patient_request.accepted_bhc_quantity = None
        patient_request.save(update_fields=["status", "medicine_name", "quantity", "accepted_bhc_medicine", "accepted_bhc_quantity", "updated_at"])
        referral = super().create({**validated_data, "patient_request": patient_request, "source_facility": facility})
        notify_patient_medicine_request_updated(patient_request, actor=user, previous_status=previous_status)
        self.created = True
        return referral


class PatientMedicineDistributionSerializer(serializers.ModelSerializer):
    medicine_detail = MedicineSerializer(source="medicine", read_only=True)
    facility_detail = FacilitySerializer(source="facility", read_only=True)
    distributed_by_detail = UserSerializer(source="distributed_by", read_only=True)
    patient_name = serializers.SerializerMethodField()
    patient_barangay = serializers.SerializerMethodField()

    class Meta:
        model = PatientMedicineDistribution
        fields = "__all__"
        read_only_fields = ("distributed_at", "facility", "distributed_by")
        extra_kwargs = {
            "patient": {"required": True},
            "medicine": {"required": True},
        }

    def get_patient_name(self, obj):
        return obj.patient.user.get_full_name() or obj.patient.user.username

    def get_patient_barangay(self, obj):
        return obj.patient.barangay

    def _get_request_facility(self):
        request = self.context.get("request")

        if request and request.user.is_authenticated:
            try:
                return request.user.staff_profile.facility
            except StaffProfile.DoesNotExist:
                pass

        return None

    def validate(self, attrs):
        request = self.context.get("request")
        patient = attrs.get("patient")
        medicine = attrs.get("medicine")
        quantity = attrs.get("quantity") or 0
        facility = self._get_request_facility()

        if not request or not request.user.is_authenticated or request.user.role != User.Role.BHC:
            raise serializers.ValidationError("Only BHC staff can distribute medicine to patients.")

        if not facility:
            raise serializers.ValidationError("Your account has no assigned BHC facility.")

        if patient and patient.primary_facility_id != facility.id:
            try:
                staff_profile = request.user.staff_profile
            except StaffProfile.DoesNotExist:
                staff_profile = None
            if not staff_profile or patient.barangay != staff_profile.barangay_designation:
                raise serializers.ValidationError({"patient": "This patient is not assigned to your BHC."})

        inventory = MedicineInventory.objects.filter(facility=facility, medicine=medicine).first()
        if not inventory:
            raise serializers.ValidationError({"medicine": f"{medicine.name} is not in your BHC inventory."})
        if medicine.expiry_date and medicine.expiry_date < timezone.localdate():
            raise serializers.ValidationError({"medicine": f"The selected lot of {medicine.name} has expired. Select an unexpired lot."})
        if quantity < 1:
            raise serializers.ValidationError({"quantity": "Quantity must be at least 1."})
        if inventory.quantity < quantity:
            raise serializers.ValidationError({"quantity": f"Only {inventory.quantity} unit(s) of {medicine.name} are available at your BHC."})

        attrs["_inventory"] = inventory
        attrs["_facility"] = facility
        patient_request = attrs.get("request")
        if patient_request and (patient_request.patient_id != patient.pk or patient_request.bhc_facility_id != facility.pk):
            raise serializers.ValidationError({"request": "Select a medicine request belonging to this patient and BHC."})
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        return self.create_distributions([validated_data])[0]

    def create_distributions(self, items):
        request = self.context.get("request")
        patient_request = items[0].get("request")
        linked_medicine_id = None
        if patient_request:
            patient_request = PatientMedicineRequest.objects.select_for_update().get(pk=patient_request.pk)
            if patient_request.status == PatientMedicineRequest.Status.RECEIVED:
                raise serializers.ValidationError({"request": "This request has already been fulfilled. Record any additional medicine as a separate distribution."})
            if patient_request.status == PatientMedicineRequest.Status.REFERRED:
                raise serializers.ValidationError({"request": "CHO Pharmacy must complete the referral before this medicine can be released."})
            pharmacy_request = getattr(patient_request, "pharmacy_request", None)
            if pharmacy_request and pharmacy_request.status == MedicineRequest.Status.RELEASED:
                linked_medicine_id = pharmacy_request.medicine_id
                if not any(item["medicine"].pk == linked_medicine_id and item["quantity"] == pharmacy_request.quantity for item in items):
                    raise serializers.ValidationError({"request": "Release the medicine and quantity received for this patient request."})
            elif patient_request.accepted_bhc_medicine_id:
                if len(items) != 1 or items[0]["medicine"].pk != patient_request.accepted_bhc_medicine_id or items[0]["quantity"] != patient_request.accepted_bhc_quantity:
                    raise serializers.ValidationError({"request": "Release the accepted BHC medicine and quantity for this request."})

        distributions = {}
        # Take inventory locks in the same order even if two carts list their medicines differently.
        for item in sorted(items, key=lambda item: item["medicine"].pk):
            medicine_id = item["medicine"].pk
            data = dict(item)
            inventory = data.pop("_inventory")
            facility = data.pop("_facility")
            stock = available_medicine_lots(facility).select_for_update(of=("self",)).filter(pk=inventory.pk, medicine_id=medicine_id).first()
            if not stock or not decrement_stock(stock.pk, item["quantity"]):
                raise serializers.ValidationError({"quantity": f"Usable stock changed for {item['medicine'].name}; refresh and retry."})
            if linked_medicine_id and medicine_id != linked_medicine_id:
                data["request"] = None
            distributions[medicine_id] = PatientMedicineDistribution.objects.create(
                **data, facility=facility, distributed_by=request.user,
            )
            record_stock(stock, -item["quantity"], MedicineStockMovement.Kind.DISPENSE, request.user, distributions[medicine_id].pk)

        if patient_request:
            previous_status = patient_request.status
            patient_request.status = PatientMedicineRequest.Status.RECEIVED
            patient_request.save(update_fields=["status", "updated_at"])
            notify_patient_medicine_request_updated(patient_request, actor=request.user, previous_status=previous_status)
        result = [distributions[item["medicine"].pk] for item in items]
        for distribution in result:
            notify_patient_medicine_distributed(distribution, actor=request.user)
        refresh_stock_after_commit(result[0].facility_id)
        return result


class PatientMedicineRequestSerializer(serializers.ModelSerializer):
    medicine_type = serializers.ChoiceField(choices=tuple(MEDICINE_DOSAGE_CHOICES), required=False, allow_blank=True)
    patient = serializers.PrimaryKeyRelatedField(queryset=PatientProfile.objects.all(), required=False)
    patient_detail = PatientProfileSerializer(source="patient", read_only=True)
    requested_by_detail = UserSerializer(source="requested_by", read_only=True)
    bhc_facility_detail = FacilitySerializer(source="bhc_facility", read_only=True)
    prescription_url = serializers.SerializerMethodField()
    patient_name = serializers.SerializerMethodField()
    patient_barangay = serializers.SerializerMethodField()
    pharmacy_request = serializers.SerializerMethodField()
    accepted_bhc_medicine_detail = MedicineSerializer(source="accepted_bhc_medicine", read_only=True)
    batch_created_at = serializers.DateTimeField(source="batch.created_at", read_only=True, default=None)

    class Meta:
        model = PatientMedicineRequest
        fields = "__all__"
        read_only_fields = ("requested_by", "bhc_facility", "created_at", "updated_at", "accepted_bhc_medicine", "accepted_bhc_quantity", "batch")

    def get_prescription_url(self, obj):
        if not obj.prescription:
            return ""
        request = self.context.get("request")
        url = obj.prescription.url
        return request.build_absolute_uri(url) if request else url

    def get_patient_name(self, obj):
        return obj.patient.user.get_full_name() or obj.patient.user.username

    def get_patient_barangay(self, obj):
        return obj.patient.barangay

    def get_pharmacy_request(self, obj):
        referral = getattr(obj, "pharmacy_request", None)
        if referral is None:
            return None
        data = {
            "id": referral.pk, "status": referral.status, "medicine": referral.medicine_id, "quantity": referral.quantity,
            "created_at": referral.created_at, "received_at": referral.received_at, "referral_batch": referral.referral_batch_id,
            "reviewed_medicine": referral.reviewed_medicine, "decline_reason": referral.decline_reason,
        }
        if referral.selected_medicine_id and referral.status == MedicineRequest.Status.RELEASED:
            data["dispensed_medicine"] = MedicineSerializer(referral.selected_medicine).data
        request = self.context.get("request")
        if request and request.user.role in {User.Role.BHC, User.Role.CHO}:
            data["decline_notes"] = referral.decline_notes
        return data

    def _get_patient(self):
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            raise serializers.ValidationError("Authentication is required.")

        if request.user.role == User.Role.BHC:
            patient = self.initial_data.get("patient")
            if not patient:
                raise serializers.ValidationError({"patient": "Patient is required for walk-in medicine requests."})
            try:
                selected = PatientProfile.objects.get(pk=patient)
                profile = request.user.staff_profile
                if selected.primary_facility_id != profile.facility_id and (not profile.barangay_designation or selected.barangay != profile.barangay_designation):
                    raise serializers.ValidationError({"patient": "This patient belongs to another BHC."})
                return selected
            except PatientProfile.DoesNotExist as exc:
                raise serializers.ValidationError({"patient": "Selected patient was not found."}) from exc

        if request.user.role != User.Role.PATIENT:
            raise serializers.ValidationError("Only patient accounts can create medicine requests.")
        try:
            return request.user.patient_profile
        except PatientProfile.DoesNotExist as exc:
            raise serializers.ValidationError("This account has no patient profile.") from exc

    def validate(self, attrs):
        request = self.context.get("request")

        # Restrict new selections, preserving legacy prescription-only requests
        # and leaving inventory and existing request status updates unchanged.
        if request and request.method == "POST":
            from core.data.medicine_catalog import MEDICINE_NAMES
            selected = attrs.get("medicine_name", "")
            if (selected and selected not in MEDICINE_NAMES) or (request.user.role == User.Role.PATIENT and not selected):
                raise serializers.ValidationError({"medicine_name": "Select a medicine from the predefined list."})

        if request and request.method == "POST":
            is_walk_in = request.user.is_authenticated and request.user.role == User.Role.BHC
            if attrs.get("status") == PatientMedicineRequest.Status.REFERRED:
                raise serializers.ValidationError({"status": "Use Refer to CHO Pharmacist to send a pharmacy referral."})
            if not is_walk_in and not attrs.get("prescription"):
                raise serializers.ValidationError({"prescription": "Upload the doctor's prescription before requesting medicine."})

            if not is_walk_in and attrs.get("status", PatientMedicineRequest.Status.REQUESTED) != PatientMedicineRequest.Status.REQUESTED:
                raise serializers.ValidationError({"status": "Patient requests must start as requested."})
        elif self.instance:
            if request.user.role == User.Role.PATIENT:
                if set(attrs) - {"notes", "prescription"}:
                    raise serializers.ValidationError("Patients may edit notes and prescriptions only.")
            elif set(attrs) - {"status", "notes"}:
                raise serializers.ValidationError("BHC may update request status and notes only.")

        return attrs

    def create(self, validated_data):
        patient = self._get_patient()
        request = self.context["request"]
        validated_data.pop("patient", None)
        facility = patient.primary_facility
        validated_data["medicine_name"] = validated_data.get("medicine_name") or (
            "Walk-in medicine request" if request.user.role == User.Role.BHC else "Prescription request"
        )
        validated_data["quantity"] = validated_data.get("quantity") or 1
        if request.user.role == User.Role.BHC:
            validated_data["status"] = PatientMedicineRequest.Status.WALK_IN
            try:
                facility = request.user.staff_profile.facility
            except StaffProfile.DoesNotExist:
                pass

        if not facility or facility.facility_type != Facility.FacilityType.BHC:
            facility, _ = Facility.objects.get_or_create(
                name=f"{patient.barangay} Barangay Health Center" if patient.barangay else "Lucena City Health Office",
                defaults={
                    "facility_type": Facility.FacilityType.BHC if patient.barangay else Facility.FacilityType.CHO,
                    "address": f"{patient.barangay}, Lucena City, Quezon" if patient.barangay else "Lucena City, Quezon",
                    "contact_number": "",
                },
            )

        patient_request = PatientMedicineRequest.objects.create(
            **validated_data,
            patient=patient,
            requested_by=request.user,
            bhc_facility=facility,
        )
        if not patient_request.batch_id:
            notify_patient_medicine_request_created(patient_request, actor=request.user)
        return patient_request

    @transaction.atomic
    def accept_bhc_stock(self, instance, inventory_id, quantity):
        user = self.context["request"].user
        instance = PatientMedicineRequest.objects.select_for_update().get(pk=instance.pk)
        previous_status = instance.status
        stages = PatientMedicineRequest.Status
        if previous_status not in {stages.REQUESTED, stages.SEEN, stages.WALK_IN, stages.AVAILABLE, stages.NOT_AVAILABLE, stages.NOT_AVAILABLE_AT_BHC, stages.READY_TO_GET}:
            raise serializers.ValidationError({"status": "This request is closed or awaiting CHO Pharmacy."})
        referral = getattr(instance, "pharmacy_request", None)
        if referral and referral.status != MedicineRequest.Status.DECLINED:
            raise serializers.ValidationError({"status": "Use the pharmacy referral workflow for this request."})
        stock = available_medicine_lots(instance.bhc_facility).select_for_update(of=("self",)).filter(
            pk=inventory_id, quantity__gte=quantity,
        ).first()
        if not stock or stock.medicine.name.strip().casefold() != instance.medicine_name.strip().casefold():
            raise serializers.ValidationError({"inventory_selection": "Select a BHC lot with the same medicine name and enough usable stock."})
        instance = super().update(instance, {
            "status": stages.READY_TO_GET, "accepted_bhc_medicine": stock.medicine, "accepted_bhc_quantity": quantity,
        })
        notify_patient_medicine_request_updated(instance, actor=user, previous_status=previous_status)
        return instance

    @transaction.atomic
    def update(self, instance, validated_data):
        request = self.context.get("request")
        patient_edit = request.user.role == User.Role.PATIENT
        locked = PatientMedicineRequest.objects.select_for_update()
        batch_items = []
        if patient_edit and instance.batch_id:
            batch_items = list(locked.filter(batch_id=instance.batch_id, patient_id=instance.patient_id).order_by("pk"))
            instance = next(item for item in batch_items if item.pk == instance.pk)
        else:
            instance = locked.get(pk=instance.pk)
        previous_status = instance.status
        next_status = validated_data.get("status", previous_status)
        if patient_edit and any(item.status != PatientMedicineRequest.Status.REQUESTED for item in batch_items or [instance]):
            raise serializers.ValidationError("Your BHC has already started reviewing this request.")
        if next_status != previous_status:
            if previous_status == PatientMedicineRequest.Status.RECEIVED:
                raise serializers.ValidationError({"status": "Received requests cannot be moved back to an earlier status."})
            if PatientMedicineRequest.Status.REFERRED in {previous_status, next_status}:
                raise serializers.ValidationError({"status": "Use the pharmacy referral workflow to update this status."})
            if next_status == PatientMedicineRequest.Status.NOT_AVAILABLE_AT_BHC:
                if getattr(instance, "pharmacy_request", None) or instance.medicine_name.strip().casefold() in {
                    "", "prescription request", "walk-in medicine request",
                }:
                    raise serializers.ValidationError({"status": "Mark an unreferred, named medicine as not available."})
                validated_data.update(accepted_bhc_medicine=None, accepted_bhc_quantity=None)
        if next_status == PatientMedicineRequest.Status.RECEIVED and not instance.distributions.exists():
            raise serializers.ValidationError({"status": "Record the medicine distribution before marking the request received."})
        patient_request = super().update(instance, validated_data)
        if batch_items and validated_data:
            shared_fields = {"updated_at": patient_request.updated_at}
            if "notes" in validated_data:
                shared_fields["notes"] = patient_request.notes
            if "prescription" in validated_data:
                shared_fields["prescription"] = patient_request.prescription.name
            PatientMedicineRequest.objects.filter(pk__in=[item.pk for item in batch_items if item.pk != instance.pk]).update(**shared_fields)
        notify_patient_medicine_request_updated(
            patient_request,
            actor=request.user if request else None,
            previous_status=previous_status,
        )
        return patient_request
