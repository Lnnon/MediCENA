from pathlib import PurePosixPath

from django.core import signing
from django.core.files.base import ContentFile
from django.http import FileResponse, Http404
from django.views.decorators.clickjacking import xframe_options_exempt
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from core.models.uploads import StoredUpload
from core.services.upload_storage import UPLOAD_SALT, UPLOAD_URL_AGE


@xframe_options_exempt
@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def stored_upload(request):
    # A short-lived signed capability is generated only when an authenticated
    # account receives a file URL from the existing record APIs.
    try:
        payload = signing.loads(request.query_params.get("token", ""), salt=UPLOAD_SALT, max_age=UPLOAD_URL_AGE)
    except (signing.BadSignature, ValueError, TypeError):
        return Response({"detail": "This file link is invalid or expired. Refresh the record and try again."}, status=403)
    if not isinstance(payload, dict) or not isinstance(payload.get("key"), str) or not payload["key"].startswith("media/"):
        raise Http404()
    try:
        upload = StoredUpload.objects.get(pk=payload["key"])
    except StoredUpload.DoesNotExist as exc:
        raise Http404() from exc
    preview_types = {"image/jpeg", "image/png", "image/webp", "application/pdf"}
    content_type = upload.content_type if upload.content_type in preview_types else "application/octet-stream"
    filename = PurePosixPath(upload.name).name
    response = FileResponse(ContentFile(bytes(upload.data), name=filename), content_type=content_type,
                            as_attachment=content_type not in preview_types, filename=filename)
    response["Cache-Control"] = "private, no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response
