import hashlib

from rest_framework.authentication import BaseAuthentication

from apps.core.errors import ApiError
from apps.core.timeutil import now

from .models import DeviceSession


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class DeviceTokenAuthentication(BaseAuthentication):
    """Authorization: Bearer <token>. Only the token's sha256 is stored."""

    keyword = "Bearer"

    def authenticate(self, request):
        header = request.headers.get("Authorization", "")
        if not header:
            return None
        parts = header.split()
        if len(parts) != 2 or parts[0] != self.keyword:
            raise ApiError("token_invalid", "Please sign in again.")
        session = (
            DeviceSession.objects.select_related("staff", "staff__event", "staff__user", "device")
            .filter(token_hash=hash_token(parts[1]))
            .first()
        )
        if session is None or session.revoked_at is not None:
            raise ApiError("token_invalid", "Please sign in again.")
        if session.ends_at <= now():
            raise ApiError("token_expired", "Your sign-in has ended. Please sign in again.")
        if not session.staff.active or session.device.revoked:
            raise ApiError("token_invalid", "This sign-in was revoked. Ask the administrator.")
        device_header = request.headers.get("X-Device-Id")
        if device_header and device_header != str(session.device_id):
            raise ApiError("token_invalid", "This sign-in belongs to another phone.")
        return (session.staff.user, session)

    def authenticate_header(self, request) -> str:
        return self.keyword
