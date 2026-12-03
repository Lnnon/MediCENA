import json
import re

from django.db import transaction
from django.db.models import Q
from django.db.models.functions import Trim
from django.core.validators import FileExtensionValidator
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from core.queries.clinical import prefetch_recent_distributions
from core.permissions import STAFF, RoleAccess
from core.models.facilities import Facility
from core.models.analytics import MedicineStockMovement
from core.analytics.surveillance_service import refresh_stock_after_commit
from core.models.medicines import (
    Medicine,
    MedicineInventory,
    MedicineLotCheck,
    MedicineRequest,
    MedicineSupplyReceipt,
    PatientMedicineDistribution,
    PatientMedicineReferralBatch,
    PatientMedicineRequest,
    PatientMedicineRequestBatch,
)
from core.models.patients import PatientProfile
from core.models.accounts import StaffProfile, User
from core.models.notifications import SystemNotification
from core.serializers.medicines import (
    MEDICINE_DOSAGE_CHOICES,
    MedicineInventorySerializer,
    PatientMedicineDistributionSerializer,
    PatientMedicineReferralSerializer,
    PatientMedicineRequestSerializer,
    MedicineRequestSerializer,
    MedicineSerializer,
)
from core.views.mixins import ActivityMixin
from core.services.medicine_stock import available_medicine_lots, formulation_key, pharmacy_facility, supply_receipt_pharmacy_id
from core.services.notifications import notify_medicine_request_created, notify_patient_medicine_request_created, notify_users
from core.services.stock_ledger import lot_snapshot, record_stock


def prescription_download(prescription):
    if not prescription:
        raise Http404("No prescription was uploaded.")
    try:
        file = prescription.storage.open(prescription.name, "rb")
    except FileNotFoundError as exc:
        raise Http404("The uploaded prescription could not be found.") from exc
    response = FileResponse(file, as_attachment=True, filename=prescription.name.rsplit("/", 1)[-1])
    response["Cache-Control"] = "private, no-store"
    return response


class BHCStockSelectionSerializer(serializers.Serializer):
    inventory_selection = serializers.IntegerField(min_value=1)
    quantity = serializers.IntegerField(min_value=1, max_value=1000)


class SupplyReceiptInputSerializer(serializers.Serializer):
    actual_quantity = serializers.IntegerField(min_value=0, max_value=2147483647)
    proof = serializers.FileField(required=False, validators=[FileExtensionValidator(["pdf", "jpg", "jpeg", "png", "webp"])])
    discrepancy_reason = serializers.ChoiceField(choices=MedicineSupplyReceipt.Discrepancy.choices, required=False)
    notes = serializers.CharField(max_length=1000, required=False)

    def validate_proof(self, file):
        if file.size > 10 * 1024 * 1024:
            raise serializers.ValidationError("Upload proof of 10 MB or less.")
        header = file.read(12)
        file.seek(0)
        extension = file.name.rsplit(".", 1)[-1].lower()
        signatures = {"pdf": b"%PDF-", "jpg": b"\xff\xd8\xff", "jpeg": b"\xff\xd8\xff", "png": b"\x89PNG\r\n\x1a\n", "webp": b"RIFF"}
        if not header.startswith(signatures[extension]) or (extension == "webp" and header[8:12] != b"WEBP"):
            raise serializers.ValidationError("Upload a PDF, JPEG, PNG, or WebP file.")
        return file

    def validate(self, attrs):
        if attrs.get("discrepancy_reason"):
            if not attrs.get("notes"):
                raise serializers.ValidationError({"notes": "Describe the delivery discrepancy."})
        elif "proof" not in attrs:
            raise serializers.ValidationError({"proof": "Attach the signed delivery receipt."})
        return attrs


class SupplyReceiptReviewSerializer(serializers.Serializer):
    review_notes = serializers.CharField(max_length=1000)


class ReviewedMedicineSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150)
    type = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")
    dosage = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")
    quantity = serializers.IntegerField(min_value=1, max_value=1000)


class ReviewedRequestMedicineSerializer(ReviewedMedicineSerializer):
    request_id = serializers.IntegerField(min_value=1)


class UnavailableMedicineReferralSerializer(serializers.Serializer):
    request_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), min_length=1, max_length=100)
    reviewed_items = ReviewedRequestMedicineSerializer(many=True, required=False, max_length=100)

    def validate_request_ids(self, ids):
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError("Select each requested medicine once.")
        return ids

    def validate(self, attrs):
        if "reviewed_items" in attrs:
            ids = [item["request_id"] for item in attrs["reviewed_items"]]
            if sorted(ids) != sorted(attrs["request_ids"]):
                raise serializers.ValidationError({"reviewed_items": "Review each selected medicine once."})
        return attrs


class WalkInReferralReviewSerializer(serializers.Serializer):
    patient = serializers.PrimaryKeyRelatedField(queryset=PatientProfile.objects.all())
    submission_id = serializers.UUIDField()
    items = ReviewedMedicineSerializer(many=True, min_length=1, max_length=100)
    prescription = serializers.FileField(validators=[FileExtensionValidator(["pdf", "jpg", "jpeg", "png", "webp"])])

    def validate_prescription(self, file):
        if file.size > 10 * 1024 * 1024:
            raise serializers.ValidationError("Upload a prescription of 10 MB or less.")
        header = file.read(12)
        file.seek(0)
        if not (header.startswith((b"%PDF-", b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n"))
                or (header.startswith(b"RIFF") and header[8:12] == b"WEBP")):
            raise serializers.ValidationError("Upload a PDF, JPEG, PNG, or WebP prescription.")
        return file


def reviewed_formulation(item):
    return formulation_key(Medicine(name=item["name"], medicine_type=item["type"], dosage=item["dosage"]))


def pharmacy_catalog():
    return Medicine.objects.filter(inventory_records__facility__facility_type=Facility.FacilityType.CHO).distinct()


def find_reviewed_medicine(item, key):
    if len(key) != 3:
        return None
    candidates = pharmacy_catalog().alias(clean_name=Trim("name"), clean_type=Trim("medicine_type")).filter(
        clean_name__iexact=item["name"], clean_type__iexact=item["type"],
    ).order_by("pk")
    return next((medicine for medicine in candidates if formulation_key(medicine) == key), None)


def create_reviewed_referral(serializer, item, reviewed, batch, local_stock):
    key = reviewed_formulation(reviewed)
    if local_stock.get(key, 0) >= reviewed["quantity"]:
        raise serializers.ValidationError({"medicine": f"Your BHC has enough matching stock for {reviewed['name']}."})
    medicine = find_reviewed_medicine(reviewed, key)
    if not medicine and not item.prescription:
        raise serializers.ValidationError({"prescription": "Attach the prescription before sending an unlisted medicine for review."})
    return serializer.create_referral({
        "patient_request": item.pk, "patient": item.patient, "medicine": medicine,
        "quantity": reviewed["quantity"], "referral_batch": batch, "reviewed_medicine": reviewed,
    }, catalog_selection=True)


def stock_by_formulation(facility):
    stock = {}
    for lot in available_medicine_lots(facility):
        key = formulation_key(lot.medicine)
        stock[key] = max(stock.get(key, 0), lot.quantity)
    return stock


class ReferralDispatchItemSerializer(serializers.Serializer):
    request_id = serializers.IntegerField(min_value=1)
    medicine_id = serializers.IntegerField(min_value=1)


class ReferralBatchDispatchSerializer(serializers.Serializer):
    items = ReferralDispatchItemSerializer(many=True, min_length=1, max_length=100)

    def validate_items(self, items):
        if len(items) != len({item["request_id"] for item in items}):
            raise serializers.ValidationError("Include each accepted medicine once.")
        return items


class PatientMedicineCartItemSerializer(serializers.Serializer):
    medicine = serializers.IntegerField(min_value=1)
    quantity = serializers.IntegerField(min_value=1)


class PatientPrescriptionCartItemSerializer(serializers.Serializer):
    medicine_name = serializers.CharField(max_length=150)
    medicine_type = serializers.ChoiceField(choices=tuple(MEDICINE_DOSAGE_CHOICES), required=False, allow_blank=True)
    dosage = serializers.CharField(max_length=100)
    quantity = serializers.IntegerField(min_value=1, max_value=1000)

    def validate_medicine_name(self, value):
        from core.data.medicine_catalog import MEDICINE_NAMES
        if value not in MEDICINE_NAMES:
            raise serializers.ValidationError("Select a medicine from the predefined list.")
        return value


class PatientPrescriptionCartSerializer(serializers.Serializer):
    items = PatientPrescriptionCartItemSerializer(many=True, min_length=1, max_length=100)
    prescription = serializers.FileField()
    notes = serializers.CharField(required=False, allow_blank=True)

    def validate_items(self, items):
        selections = {
            (item["medicine_name"].casefold(), item.get("medicine_type", ""), "".join(item["dosage"].casefold().split()))
            for item in items
        }
        if len(selections) != len(items):
            raise serializers.ValidationError("Add each medicine, type, and dosage only once, then edit its quantity.")
        return items


class PatientMedicineCartSerializer(serializers.Serializer):
    patient = serializers.IntegerField(min_value=1)
    request = serializers.IntegerField(min_value=1, required=False)
    items = PatientMedicineCartItemSerializer(many=True, min_length=1, max_length=100)
    notes = serializers.CharField(required=False, allow_blank=True, max_length=1000)
    instructions = serializers.CharField(required=False, allow_blank=True)

    def validate_items(self, items):
        if len({item["medicine"] for item in items}) != len(items):
            raise serializers.ValidationError("Add each medicine only once and edit its quantity in the cart.")
        return items


class MedicineViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    read_roles = STAFF
    create_roles = update_roles = {User.Role.PHARMACIST}
    delete_roles = set()
    queryset = Medicine.objects.order_by("name")
    serializer_class = MedicineSerializer

    @action(detail=False, methods=["get"], url_path="pharmacy-catalog",
            read_roles={User.Role.BHC, User.Role.PHARMACIST, User.Role.CHO})
    def list_pharmacy_catalog(self, request):
        formulations = pharmacy_catalog().exclude(medicine_type="", dosage="")
        return Response(list(formulations.order_by("name", "medicine_type", "dosage", "pk").values(
            "id", "name", "medicine_type", "dosage",
        )))


class MedicineLotCheckSerializer(serializers.ModelSerializer):
    label = serializers.CharField(source="get_action_display")
    staff = serializers.SerializerMethodField()

    def get_staff(self, check):
        return check.actor.get_full_name() or check.actor.username

    class Meta:
        model = MedicineLotCheck
        fields = ("id", "action", "label", "staff", "quantity_before", "quantity_after", "reason", "lot", "recorded_at")


class MedicineLotCheckInputSerializer(serializers.Serializer):
    submission_id = serializers.UUIDField()
    action = serializers.ChoiceField(choices=MedicineLotCheck.Action.choices)
    expected_medicine = serializers.IntegerField(min_value=1)
    expected_quantity = serializers.IntegerField(min_value=0, max_value=2147483647)
    quantity = serializers.IntegerField(min_value=0, max_value=2147483647, required=False)
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True)

    def validate(self, attrs):
        action = attrs["action"]
        if action != MedicineLotCheck.Action.REVIEW:
            if "quantity" not in attrs:
                raise serializers.ValidationError({"quantity": "Enter the quantity to record."})
            if not attrs.get("reason"):
                raise serializers.ValidationError({"reason": "Enter the reason for changing stock."})
        return attrs


class MedicineInventoryViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    read_roles = {User.Role.CHO, User.Role.PHARMACIST, User.Role.BHC}
    create_roles = update_roles = {User.Role.PHARMACIST, User.Role.BHC}
    delete_roles = set()
    queryset = MedicineInventory.objects.select_related("facility", "medicine").order_by("facility__name")
    serializer_class = MedicineInventorySerializer

    @action(detail=True, methods=["get", "post"], url_path="lot-checks",
            read_roles={User.Role.BHC, User.Role.PHARMACIST}, create_roles={User.Role.BHC, User.Role.PHARMACIST})
    def lot_checks(self, request, pk=None):
        inventory = self.get_object()
        if request.method == "GET":
            history = inventory.lot_checks.select_related("actor")[:20]
            return Response(MedicineLotCheckSerializer(history, many=True).data)

        payload = MedicineLotCheckInputSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        with transaction.atomic():
            inventory = MedicineInventory.objects.select_for_update().get(pk=inventory.pk)
            existing = inventory.lot_checks.filter(submission_id=data["submission_id"], actor=request.user).first()
            if existing:
                return Response({"inventory": self.get_serializer(inventory).data, "check": MedicineLotCheckSerializer(existing).data})
            before = inventory.quantity
            if before != data["expected_quantity"] or inventory.medicine_id != data["expected_medicine"]:
                raise serializers.ValidationError({"quantity": "This lot changed. Reopen it and check the current quantity before saving."})

            action = data["action"]
            if action == MedicineLotCheck.Action.REVIEW:
                expires = inventory.medicine.expiry_date
                if not before or (expires and expires < timezone.localdate()):
                    raise serializers.ValidationError({"action": "Review is for lots with usable stock. Record a removal for remaining expired units."})
                after = before
            elif action == MedicineLotCheck.Action.REMOVE:
                if not 1 <= data["quantity"] <= before:
                    raise serializers.ValidationError({"quantity": "Enter at least one unit and no more than the lot quantity."})
                after = before - data["quantity"]
            else:
                after = data["quantity"]
                if after == before:
                    raise serializers.ValidationError({"quantity": "Enter the actual count if it differs from the inventory quantity."})

            check = inventory.lot_checks.create(
                actor=request.user, submission_id=data["submission_id"], action=action,
                quantity_before=before, quantity_after=after, reason=data.get("reason", ""), lot=lot_snapshot(inventory.medicine),
            )
            if after != before:
                inventory.quantity = after
                inventory.save(update_fields=["quantity", "updated_at"])
                record_stock(inventory, after - before, MedicineStockMovement.Kind.ADJUSTMENT, request.user, check.pk)
                if inventory.facility.facility_type == Facility.FacilityType.BHC:
                    refresh_stock_after_commit(inventory.facility_id)
            self.record_activity("updated", inventory)
        return Response({"inventory": self.get_serializer(inventory).data, "check": MedicineLotCheckSerializer(check).data}, status=status.HTTP_201_CREATED)

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user

        if not user.is_authenticated:
            return queryset.none()

        if user.role == User.Role.CHO:
            return queryset if self.request.query_params.get("scope") == "citywide" else queryset.filter(facility__facility_type=Facility.FacilityType.CHO)

        try:
            staff_profile = user.staff_profile
        except StaffProfile.DoesNotExist:
            return queryset.none()
        return queryset.filter(facility_id=staff_profile.facility_id)


class MedicineRequestViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    read_roles = {User.Role.CHO, User.Role.PHARMACIST, User.Role.BHC}
    update_roles = {User.Role.PHARMACIST, User.Role.BHC}
    create_roles = {User.Role.BHC}
    delete_roles = set()
    queryset = MedicineRequest.objects.select_related(
        "requested_by",
        "patient",
        "patient__user",
        "patient_request",
        "patient_request__requested_by",
        "medicine",
        "selected_medicine",
        "source_facility",
        "dispatched_by",
        "received_by",
    ).prefetch_related(prefetch_recent_distributions("patient__medicine_distributions"), "receipt_records__submitted_by", "receipt_records__reviewed_by").order_by("-created_at")
    serializer_class = MedicineRequestSerializer

    @action(detail=True, methods=["get"], url_path="patient-prescription", read_roles={User.Role.PHARMACIST})
    def patient_prescription(self, request, pk=None):
        referral = self.get_object()
        if not pharmacy_facility(request.user) or not referral.patient_request_id:
            raise Http404("No prescription was uploaded for this referral.")
        return prescription_download(referral.patient_request.prescription)

    def _supply_request(self):
        supply = self.get_object()
        if supply.patient_request_id:
            raise Http404("No supply request matches this reference.")
        if self.request.user.role == User.Role.PHARMACIST:
            facility = pharmacy_facility(self.request.user)
            if not facility or facility.pk != supply_receipt_pharmacy_id(supply):
                raise Http404("No supply request matches this reference.")
        return supply

    @action(detail=True, methods=["post"], url_path="receipt", create_roles={User.Role.BHC}, parser_classes=[MultiPartParser])
    def record_receipt(self, request, pk=None):
        supply = self._supply_request()
        payload = SupplyReceiptInputSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        values = payload.validated_data
        is_report = bool(values.get("discrepancy_reason"))
        receipt = MedicineSupplyReceipt(request=supply, submitted_by=request.user, **values)
        try:
            with transaction.atomic():
                supply = MedicineRequest.objects.select_for_update().get(pk=supply.pk)
                if supply.status == MedicineRequest.Status.RELEASED and not is_report:
                    return Response(self.get_serializer(supply).data)
                if supply.status != MedicineRequest.Status.DISPATCHED:
                    raise serializers.ValidationError({"status": "Only dispatched supplies can be received or reported."})
                if supply.receipt_records.exclude(discrepancy_reason="").filter(reviewed_at__isnull=True).exists():
                    raise serializers.ValidationError({"status": "Pharmacy must review the reported issue before you can confirm receipt."})
                if not is_report and values["actual_quantity"] != supply.quantity:
                    raise serializers.ValidationError({"actual_quantity": "Report a discrepancy when the count differs from the dispatched quantity."})

                if is_report:
                    pharmacy_id = supply_receipt_pharmacy_id(supply)
                    if not pharmacy_id:
                        raise serializers.ValidationError({"status": "The dispatch pharmacy could not be identified. Contact Pharmacy to check this delivery."})
                receipt.save()
                if is_report:
                    notify_users(User.objects.filter(role=User.Role.PHARMACIST, is_active=True, staff_profile__facility_id=pharmacy_id),
                        actor=request.user, notification_type=SystemNotification.NotificationType.MEDICINE, title="Supply delivery needs review",
                        message=f"{supply.source_facility.name} reported a discrepancy for REQ-{supply.pk}.", target_page="medicineRequests",
                        object_type="medicine_request", object_id=supply.pk, deduplication_key=f"supply-receipt-report:{receipt.pk}")
                else:
                    self.get_serializer().confirm_supply_receipt(supply, request.user)
                self.record_activity("updated", supply)
        except Exception:
            if receipt.proof and receipt.proof._committed:
                receipt.proof.delete(save=False)
            raise
        return Response(self.get_serializer(supply).data)

    @action(detail=True, methods=["post"], url_path=r"receipt-records/(?P<receipt_id>[1-9][0-9]{0,18})/review", create_roles={User.Role.PHARMACIST})
    @transaction.atomic
    def review_receipt(self, request, pk=None, receipt_id=None):
        supply = self._supply_request()
        payload = SupplyReceiptReviewSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        supply = MedicineRequest.objects.select_for_update().get(pk=supply.pk)
        receipt = get_object_or_404(supply.receipt_records.exclude(discrepancy_reason=""), pk=receipt_id)
        if not receipt.reviewed_at:
            if supply.status != MedicineRequest.Status.DISPATCHED:
                raise serializers.ValidationError({"status": "Only dispatched requests can be reopened for receipt."})
            receipt.reviewed_by = request.user
            receipt.reviewed_at = timezone.now()
            receipt.review_notes = payload.validated_data["review_notes"]
            receipt.save(update_fields=["reviewed_by", "reviewed_at", "review_notes"])
            self.record_activity("updated", supply)
            notify_users([receipt.submitted_by, supply.requested_by], actor=request.user, notification_type=SystemNotification.NotificationType.MEDICINE,
                title="Supply receipt reopened", message=f"Pharmacy reviewed REQ-{supply.pk}. Verify the delivery and confirm receipt.", target_page="medicineRequests",
                object_type="medicine_request", object_id=supply.pk, deduplication_key=f"supply-receipt-review:{receipt.pk}")
        return Response(self.get_serializer(supply).data)

    @action(detail=True, methods=["get"], url_path=r"receipt-records/(?P<receipt_id>[1-9][0-9]{0,18})/proof", read_roles={User.Role.BHC, User.Role.PHARMACIST})
    def receipt_proof(self, request, pk=None, receipt_id=None):
        supply = self._supply_request()
        record = get_object_or_404(supply.receipt_records.exclude(proof=""), pk=receipt_id)
        try:
            file = record.proof.open("rb")
        except FileNotFoundError as exc:
            raise Http404("The receipt attachment could not be found.") from exc
        extension = record.proof.name.rsplit(".", 1)[-1]
        response = FileResponse(file, as_attachment=True, filename=f"REQ-{supply.pk}-receipt-{record.pk}.{extension}")
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response

    @action(detail=False, methods=["post"], url_path=r"referral-batches/(?P<batch_id>[1-9][0-9]{0,18})/dispatch",
            create_roles={User.Role.PHARMACIST})
    @transaction.atomic
    def dispatch_referral_batch(self, request, batch_id):
        payload = ReferralBatchDispatchSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        expected = {item["request_id"]: item["medicine_id"] for item in payload.validated_data["items"]}
        facility = pharmacy_facility(request.user)
        if not facility:
            raise serializers.ValidationError({"status": "An assigned CHO pharmacy facility is required."})

        rows = list(
            self.get_queryset().filter(referral_batch_id=batch_id, patient_request__isnull=False)
            .select_related(None).prefetch_related(None).select_for_update().order_by("pk"),
        )
        if not rows:
            raise Http404("No medicines from this referral are available at your pharmacy.")
        selected = [item for item in rows if item.pk in expected]
        if len(selected) != len(expected) or any(
            item.selected_medicine_id != expected[item.pk] for item in selected
        ):
            raise serializers.ValidationError({"status": "Selected stock changed. Review the referral and confirm the dispatch again."})
        stages = MedicineRequest.Status
        if all(item.status == stages.RELEASED for item in selected):
            return Response(self.get_serializer(selected, many=True).data)
        if {item.pk for item in rows if item.status == stages.APPROVED} != set(expected):
            raise serializers.ValidationError({"status": "Accepted medicines changed. Review the referral and confirm the dispatch again."})

        dispatched = self.get_serializer().dispatch_accepted_batch(selected, facility, request.user)
        for item in dispatched:
            self.record_activity("updated", item)
        return Response(self.get_serializer(dispatched, many=True).data)

    @action(detail=False, methods=["post"], url_path="refer-patient")
    @transaction.atomic
    def refer_patient(self, request):
        serializer = PatientMedicineReferralSerializer(data=request.data, context=self.get_serializer_context())
        serializer.is_valid(raise_exception=True)
        referral = serializer.save()
        if serializer.created:
            self.record_activity("created", referral)
        patient_request = PatientMedicineRequestSerializer(referral.patient_request, context=self.get_serializer_context())
        return Response(patient_request.data, status=status.HTTP_201_CREATED if serializer.created else status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="refer-patient-cart")
    @transaction.atomic
    def refer_patient_cart(self, request):
        cart = PatientMedicineCartSerializer(data=request.data)
        cart.is_valid(raise_exception=True)
        data = cart.validated_data
        context = self.get_serializer_context()
        items = []
        for line in data["items"]:
            item = PatientMedicineReferralSerializer(
                data={**line, "patient": data["patient"], "notes": data.get("notes", "")}, context=context,
            )
            item.is_valid(raise_exception=True)
            items.append(item)

        original = None
        original_item = None
        if data.get("request"):
            original = PatientMedicineRequest.objects.select_for_update().filter(
                pk=data["request"], patient_id=data["patient"], bhc_facility_id=request.user.staff_profile.facility_id,
            ).first()
            if not original:
                raise serializers.ValidationError({"request": "Select a request belonging to this patient and BHC."})
            if MedicineRequest.objects.filter(patient_request=original).exists():
                raise serializers.ValidationError({"request": "This patient request has already been referred."})
            name = original.medicine_name.strip().casefold()
            original_item = next((item for item in items if item.validated_data["medicine"].name.strip().casefold() == name), items[0])

        patient_requests = []
        created = False
        for item in items:
            values = dict(item.validated_data)
            if item is original_item:
                values["patient_request"] = original.pk
            referral = item.create_referral(values, catalog_selection=True, prescription_source=original)
            if item.created:
                created = True
                self.record_activity("created", referral)
            patient_requests.append(referral.patient_request)

        result = PatientMedicineRequestSerializer(patient_requests, many=True, context=context)
        return Response(result.data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="refer-for-review", parser_classes=(MultiPartParser,))
    def refer_for_review(self, request):
        try:
            items = json.loads(request.data.get("items", ""))
        except (ValueError, TypeError) as exc:
            raise serializers.ValidationError({"items": "Enter the medicines on the prescription."}) from exc
        payload = WalkInReferralReviewSerializer(data={
            "patient": request.data.get("patient"), "submission_id": request.data.get("submission_id"),
            "items": items, "prescription": request.data.get("prescription"),
        })
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        patient = data["patient"]
        self.get_serializer().validate({"patient": patient})
        facility = request.user.staff_profile.facility
        context = self.get_serializer_context()
        prescription_field = PatientMedicineRequest._meta.get_field("prescription")
        stored_name = None
        try:
            with transaction.atomic():
                PatientProfile.objects.select_for_update().get(pk=patient.pk)
                batch, created = PatientMedicineReferralBatch.objects.get_or_create(submission_id=data["submission_id"])
                if not created:
                    referrals = list(batch.referrals.select_related("patient_request").order_by("pk"))
                    if (not referrals or any((item.patient_id, item.source_facility_id) != (patient.pk, facility.pk) for item in referrals)
                            or [item.reviewed_medicine for item in referrals] != data["items"]):
                        raise serializers.ValidationError({"submission_id": "This referral has already been submitted with different details."})
                    return Response(PatientMedicineRequestSerializer(
                        [item.patient_request for item in referrals], many=True, context=context,
                    ).data)

                file = data["prescription"]
                stored_name = prescription_field.storage.save(prescription_field.generate_filename(PatientMedicineRequest(), file.name), file)
                patient_batch = PatientMedicineRequestBatch.objects.create()
                serializer = PatientMedicineReferralSerializer(context=context)
                local_stock = stock_by_formulation(facility)
                referrals = []
                for line in data["items"]:
                    item = PatientMedicineRequest.objects.create(
                        patient=patient, bhc_facility=facility, requested_by=request.user, batch=patient_batch,
                        medicine_name=line["name"], medicine_type=line["type"], dosage=line["dosage"],
                        quantity=line["quantity"], prescription=stored_name, status=PatientMedicineRequest.Status.WALK_IN,
                    )
                    referral = create_reviewed_referral(serializer, item, line, batch, local_stock)
                    referrals.append(referral)
                    self.record_activity("created", referral)
                notify_medicine_request_created(referrals[0], actor=request.user, referral_count=len(referrals))
                result = PatientMedicineRequestSerializer(
                    [item.patient_request for item in referrals], many=True, context=context,
                ).data
        except Exception:
            if stored_name:
                prescription_field.storage.delete(stored_name)
            raise
        return Response(result, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["post"], url_path="batch")
    @transaction.atomic
    def batch(self, request):
        items = request.data.get("items") if isinstance(request.data, dict) else None
        if not isinstance(items, list) or not 1 <= len(items) <= 100:
            return Response({"detail": "Select between 1 and 100 medicines."}, status=400)
        if any(not isinstance(item, dict) or set(item) != {"medicine", "quantity"} for item in items):
            return Response({"detail": "Each item must contain a medicine ID and quantity."}, status=400)
        serializer = self.get_serializer(data=items, many=True)
        serializer.is_valid(raise_exception=True)
        medicine_ids = [item["medicine"].pk for item in serializer.validated_data]
        if len(set(medicine_ids)) != len(medicine_ids):
            return Response({"detail": "Select each medicine only once."}, status=400)
        instances = serializer.save()
        for instance in instances:
            self.record_activity("created", instance)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user

        if user.role == User.Role.PHARMACIST:
            return queryset.filter(Q(selected_medicine__isnull=True) | Q(dispatch_facility=pharmacy_facility(user)))
        if user.role == User.Role.CHO:
            return queryset
        if user.role == User.Role.BHC:
            try:
                return queryset.filter(source_facility=user.staff_profile.facility)
            except StaffProfile.DoesNotExist:
                return queryset.none()
        return queryset.none()


class PatientMedicineDistributionViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    read_roles = {User.Role.CHO, User.Role.BHC, User.Role.PATIENT}
    create_roles = {User.Role.BHC}
    queryset = PatientMedicineDistribution.objects.select_related(
        "patient",
        "patient__user",
        "medicine",
        "facility",
        "distributed_by",
    ).order_by("-distributed_at")
    serializer_class = PatientMedicineDistributionSerializer
    http_method_names = ["get", "post", "head", "options"]

    @action(detail=False, methods=["post"], url_path="batch")
    @transaction.atomic
    def batch(self, request):
        cart = PatientMedicineCartSerializer(data=request.data)
        cart.is_valid(raise_exception=True)
        data = cart.validated_data
        serializer = self.get_serializer()
        items = []
        for line in data["items"]:
            item = self.get_serializer(data={
                **line, "patient": data["patient"], "request": data.get("request"),
                "instructions": data.get("instructions", ""), "notes": data.get("notes", ""),
            })
            item.is_valid(raise_exception=True)
            items.append(item.validated_data)
        distributions = serializer.create_distributions(items)
        for distribution in distributions:
            self.record_activity("created", distribution)
        return Response(self.get_serializer(distributions, many=True).data, status=status.HTTP_201_CREATED)

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user

        if not user.is_authenticated:
            return queryset.none()

        if user.role == User.Role.PATIENT:
            try:
                return queryset.filter(patient=user.patient_profile)
            except PatientProfile.DoesNotExist:
                return queryset.none()

        if user.role == User.Role.CHO:
            return queryset

        try:
            staff_profile = user.staff_profile
        except StaffProfile.DoesNotExist:
            return queryset.none()

        if user.role == User.Role.BHC:
            return queryset.filter(facility=staff_profile.facility)

        return queryset


class PatientMedicineRequestViewSet(ActivityMixin, viewsets.ModelViewSet):
    permission_classes = [RoleAccess]
    read_roles = {User.Role.CHO, User.Role.BHC, User.Role.PATIENT}
    create_roles = update_roles = {User.Role.BHC, User.Role.PATIENT}
    delete_roles = set()
    queryset = PatientMedicineRequest.objects.select_related(
        "patient",
        "patient__user",
        "requested_by",
        "bhc_facility",
        "batch",
        "pharmacy_request",
        "pharmacy_request__selected_medicine",
        "accepted_bhc_medicine",
    ).prefetch_related(prefetch_recent_distributions("patient__medicine_distributions")).order_by("-created_at")
    serializer_class = PatientMedicineRequestSerializer
    parser_classes = (MultiPartParser, FormParser, JSONParser)

    @action(detail=False, methods=["get"], url_path="lookup", read_roles={User.Role.BHC})
    def lookup(self, request):
        code = request.query_params.get("code", "").strip().upper()
        match = re.fullmatch(r"(PMB|PMR|MRB)-([1-9][0-9]{0,18})", code)
        if not match:
            raise serializers.ValidationError({"code": "Scan a medicine request or referral stub with a PMB, PMR, or MRB code."})
        prefix, number = match.groups()
        queryset = self.get_queryset()
        if prefix == "PMB":
            items = queryset.filter(batch_id=int(number))
        else:
            matching = queryset.filter(pk=int(number)) if prefix == "PMR" else queryset.filter(pharmacy_request__referral_batch_id=int(number))
            item = matching.values("batch_id").first()
            if item is None:
                raise Http404("No medicine request matches this code at your BHC.")
            items = queryset.filter(batch_id=item["batch_id"]) if item["batch_id"] else matching
        result = self.get_serializer(items.order_by("pk"), many=True).data
        if not result:
            raise Http404("No medicine request matches this code at your BHC.")
        return Response(result)

    @action(detail=False, methods=["post"], url_path="refer-unavailable", create_roles={User.Role.BHC})
    @transaction.atomic
    def refer_unavailable(self, request):
        selection = UnavailableMedicineReferralSerializer(data=request.data)
        selection.is_valid(raise_exception=True)
        request_ids = selection.validated_data["request_ids"]
        reviewed = {}
        for line in selection.validated_data.get("reviewed_items", []):
            reviewed[line.pop("request_id")] = line
        queryset = self.get_queryset()
        items = list(
            queryset.filter(pk__in=request_ids).select_related(None).prefetch_related(None)
            .select_for_update().order_by("pk"),
        )
        if len(items) != len(request_ids):
            raise serializers.ValidationError({"request_ids": "Select medicine requests belonging to your BHC."})
        first = items[0]
        if len(items) > 1 and (not first.batch_id or any(
            (item.batch_id, item.patient_id) != (first.batch_id, first.patient_id) for item in items
        )):
            raise serializers.ValidationError({"request_ids": "Select medicines from the same patient request."})

        existing = list(MedicineRequest.objects.filter(patient_request_id__in=request_ids))
        if existing:
            batch_id = existing[0].referral_batch_id
            if batch_id and len(existing) == len(items) and all(row.referral_batch_id == batch_id for row in existing):
                if MedicineRequest.objects.filter(referral_batch_id=batch_id).count() == len(items) and (
                    not reviewed or all(row.reviewed_medicine == reviewed[row.patient_request_id] for row in existing)
                ):
                    return Response(self.get_serializer(queryset.filter(pk__in=request_ids).order_by("pk"), many=True).data)
            raise serializers.ValidationError({"request_ids": "One or more medicines have already been referred."})
        if any(item.status != PatientMedicineRequest.Status.NOT_AVAILABLE_AT_BHC or not 1 <= item.quantity <= 1000 for item in items):
            raise serializers.ValidationError({"request_ids": "Select valid medicines marked Not Available at BHC."})

        local_stock = stock_by_formulation(first.bhc_facility_id)

        batch = PatientMedicineReferralBatch.objects.create()
        referrals = []
        serializer = PatientMedicineReferralSerializer(context=self.get_serializer_context())
        for item in items:
            if reviewed:
                referral = create_reviewed_referral(serializer, item, reviewed[item.pk], batch, local_stock)
            else:
                fields = {"name": item.medicine_name, "medicine_type": item.medicine_type, "dosage": item.dosage}
                medicine = Medicine.objects.filter(**fields).first() or Medicine.objects.create(**fields)
                if local_stock.get(formulation_key(medicine), 0) >= item.quantity:
                    raise serializers.ValidationError({"medicine": f"Your BHC has enough matching stock for {medicine.name}."})
                referral = serializer.create_referral({
                    "patient_request": item.pk, "patient": item.patient, "medicine": medicine,
                    "quantity": item.quantity, "referral_batch": batch,
                })
            referrals.append(referral)
            self.record_activity("created", referral)
        notify_medicine_request_created(referrals[0], actor=request.user, referral_count=len(referrals))
        result = self.get_serializer(queryset.filter(pk__in=request_ids).order_by("pk"), many=True)
        return Response(result.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="accept-stock", create_roles={User.Role.BHC})
    @transaction.atomic
    def accept_stock(self, request, pk=None):
        selection = BHCStockSelectionSerializer(data=request.data)
        selection.is_valid(raise_exception=True)
        serializer = self.get_serializer(self.get_object())
        data = selection.validated_data
        accepted_request = serializer.accept_bhc_stock(serializer.instance, data["inventory_selection"], data["quantity"])
        self.record_activity("updated", accepted_request)
        return Response(self.get_serializer(accepted_request).data)

    @action(detail=False, methods=["post"], url_path="batch")
    def batch(self, request):
        if request.user.role != User.Role.PATIENT:
            return Response({"detail": "Only patients can submit a prescription cart."}, status=status.HTTP_403_FORBIDDEN)
        items = request.data.get("items")
        if isinstance(items, str):
            try:
                items = json.loads(items)
            except (ValueError, TypeError):
                raise serializers.ValidationError({"items": "Select medicines for the request cart."})
        cart = PatientPrescriptionCartSerializer(data={
            "items": items, "prescription": request.data.get("prescription"), "notes": request.data.get("notes", ""),
        })
        cart.is_valid(raise_exception=True)
        data = cart.validated_data
        # Validate every selection before creating any requests or saving a file.
        selections = []
        for line in data["items"]:
            selection = self.get_serializer(data={**line, "prescription": data["prescription"], "notes": data.get("notes", "")})
            selection.is_valid(raise_exception=True)
            selection._get_patient()
            selections.append(selection)

        prescription_field = PatientMedicineRequest._meta.get_field("prescription")
        stored_name = None
        created = []
        try:
            with transaction.atomic():
                batch = PatientMedicineRequestBatch.objects.create()
                stored_name = prescription_field.storage.save(
                    prescription_field.generate_filename(PatientMedicineRequest(), data["prescription"].name),
                    data["prescription"],
                )
                for selection in selections:
                    patient_request = selection.save(prescription=stored_name, batch=batch)
                    self.record_activity("created", patient_request)
                    created.append(patient_request)
                notify_patient_medicine_request_created(created[0], actor=request.user)
                result = self.get_serializer(created, many=True).data
        except Exception:
            if stored_name:
                prescription_field.storage.delete(stored_name)
            raise
        return Response(result, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path="prescription")
    def prescription(self, request, pk=None):
        return prescription_download(self.get_object().prescription)

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user

        if not user.is_authenticated:
            return queryset.none()

        if user.role == User.Role.PATIENT:
            try:
                return queryset.filter(patient=user.patient_profile)
            except PatientProfile.DoesNotExist:
                return queryset.none()

        if user.role == User.Role.BHC:
            try:
                staff_profile = user.staff_profile
            except StaffProfile.DoesNotExist:
                return queryset.none()

            return queryset.filter(bhc_facility=staff_profile.facility)

        if user.role == User.Role.CHO:
            return queryset

        return queryset.none()
