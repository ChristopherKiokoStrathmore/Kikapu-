from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.errors import ApiError
from apps.core.permissions import ADMIN
from apps.core.timeutil import iso, now
from apps.core.views import KikapuView

from . import services
from .models import Device, Staff
from .throttles import PinIpThrottle, PinStaffThrottle


class PinLoginView(APIView):
    """POST /auth/pin. 10 tries a minute per IP and per staff code; 5 wrong PINs lock for 15 minutes."""

    public = True
    authentication_classes: list = []
    permission_classes: list = []
    throttle_classes = [PinIpThrottle, PinStaffThrottle]

    def post(self, request: Request) -> Response:
        if not isinstance(request.data, dict):
            raise ApiError("validation_error", "Send a JSON object.")
        return Response(services.pin_login(request.data))


class LogoutView(KikapuView):
    def post(self, request: Request) -> Response:
        services.logout(request.auth)
        return Response({"ok": True})


class DeaconListView(KikapuView):
    """The named deacons, for the lorry's "collecting for someone who cannot come" choice."""

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        deacons = Staff.objects.filter(event=ctx.event, is_named_deacon=True, active=True)
        return Response(
            {"deacons": [{"id": str(s.pk), "code": s.staff_code, "name": s.display_name} for s in deacons]}
        )


class DeviceListView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        moment = now()
        rows = []
        for device in Device.objects.filter(event=ctx.event).prefetch_related("sessions__staff"):
            live = next(
                (s for s in device.sessions.all() if s.revoked_at is None and s.ends_at > moment), None
            )
            age = (moment - device.last_sync_at).total_seconds() if device.last_sync_at else None
            rows.append(
                {
                    "id": str(device.id),
                    "label": device.label,
                    "short_code": device.short_code,
                    "claimed": device.install_id is not None,
                    "revoked": device.revoked,
                    "staff": live.staff.display_name if live else None,
                    "staff_code": live.staff.staff_code if live else None,
                    "role": live.staff.role if live else None,
                    "last_sync_at": iso(device.last_sync_at),
                    "sync_age_seconds": int(age) if age is not None else None,
                    "outbox_pending": device.outbox_pending,
                    "app_version": device.app_version,
                    "unhealthy": age is None or age > 60 or device.outbox_pending > 10,
                }
            )
        return Response({"devices": rows})


class DeviceRevokeView(KikapuView):
    allowed_roles = (ADMIN,)
    release = False

    def post(self, request: Request, device_id: str) -> Response:
        return Response(
            services.revoke_device(self.ctx(request), device_id, self.body(request), release=self.release)
        )


class DeviceReleaseView(DeviceRevokeView):
    release = True


class StaffListView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        moment = now()
        return Response(
            {
                "staff": [
                    {
                        **services.staff_payload(s),
                        "active": s.active,
                        "locked": bool(s.locked_until and s.locked_until > moment),
                        "locked_until": iso(s.locked_until),
                    }
                    for s in Staff.objects.filter(event=ctx.event)
                ]
            }
        )


class StaffUnlockView(KikapuView):
    allowed_roles = (ADMIN,)

    def post(self, request: Request, staff_id: str) -> Response:
        return Response(services.unlock_staff(self.ctx(request), staff_id, self.body(request)))


class StaffRevokeView(KikapuView):
    allowed_roles = (ADMIN,)

    def post(self, request: Request, staff_id: str) -> Response:
        return Response(services.revoke_staff(self.ctx(request), staff_id, self.body(request)))
