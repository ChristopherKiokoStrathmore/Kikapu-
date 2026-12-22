"""The error envelope: { "error": { "code", "message", "details" } } on every non-2xx response."""

from typing import Any

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.http import Http404, JsonResponse
from rest_framework import exceptions as drf_exc
from rest_framework.response import Response

CODE_STATUS: dict[str, int] = {
    "validation_error": 400,
    "reason_required": 400,
    "pin_invalid": 401,
    "token_invalid": 401,
    "token_expired": 401,
    "role_forbidden": 403,
    "pin_change_required": 403,
    "pin_weak": 400,
    "staff_exists": 409,
    "own_household": 403,
    "not_named_deacon": 403,
    "staff_mismatch": 403,
    "event_closed": 403,
    "not_found": 404,
    "device_unknown": 404,
    "already_collected": 409,
    "slip_taken": 409,
    "key_taken": 409,
    "gate_closed": 409,
    "locked_after_handout": 409,
    "needs_deacon": 409,
    "event_not_live": 409,
    "event_live": 409,
    "device_taken": 409,
    "already_resolved": 409,
    "depends_on_rejected": 409,
    "pin_locked": 423,
    "app_too_old": 426,
    "rate_limited": 429,
}


def envelope(code: str, message: str, details: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "details": details or {}}}


class ApiError(drf_exc.APIException):
    """Raise from services. The message is shown to the person using the phone."""

    def __init__(
        self, code: str, message: str, details: dict[str, Any] | None = None, status: int | None = None
    ):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}
        self.status_code = status or CODE_STATUS.get(code, 400)

    def as_dict(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, "details": self.details}


def exception_handler(exc: Exception, context: dict) -> Response | None:
    if isinstance(exc, ApiError):
        return Response(envelope(exc.code, exc.message, exc.details), status=exc.status_code)
    if isinstance(exc, Http404):
        exc = drf_exc.NotFound()
    if isinstance(exc, DjangoPermissionDenied):
        exc = drf_exc.PermissionDenied()
    if isinstance(exc, drf_exc.Throttled):
        wait = int(exc.wait or 0)
        response = Response(
            envelope("rate_limited", "Too many tries. Wait a moment and try again.", {"wait_seconds": wait}),
            status=429,
        )
        if wait:
            response["Retry-After"] = str(wait)
        return response
    if isinstance(exc, drf_exc.ValidationError | drf_exc.ParseError):
        return Response(
            envelope("validation_error", "Some details are missing or not valid.", {"fields": exc.detail}),
            status=400,
        )
    if isinstance(exc, drf_exc.NotAuthenticated | drf_exc.AuthenticationFailed):
        response = Response(envelope("token_invalid", "Please sign in again."), status=401)
        response["WWW-Authenticate"] = "Bearer"
        return response
    if isinstance(exc, drf_exc.PermissionDenied):
        return Response(envelope("role_forbidden", "Your role cannot do this."), status=403)
    if isinstance(exc, drf_exc.NotFound):
        return Response(envelope("not_found", "Not found."), status=404)
    if isinstance(exc, drf_exc.MethodNotAllowed):
        return Response(envelope("method_not_allowed", "This method is not allowed here."), status=405)
    if isinstance(exc, drf_exc.APIException):
        return Response(envelope("error", str(exc.detail)), status=exc.status_code)
    return None


def json_404(request, exception=None) -> JsonResponse:
    return JsonResponse(envelope("not_found", "Not found."), status=404)


def json_500(request) -> JsonResponse:
    return JsonResponse(envelope("server_error", "Something went wrong on the server."), status=500)
