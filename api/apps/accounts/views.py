from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.errors import ApiError
from apps.core.permissions import ADMIN, DEVELOPER
from apps.core.timeutil import iso, now
from apps.core.views import KikapuView

from . import services, staff_admin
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
    while_pin_change_due = True

    def post(self, request: Request) -> Response:
        services.logout(request.auth)
        return Response({"ok": True})


class DeaconListView(KikapuView):
    """The named deacons, for the lorry's "collecting for someone who cannot come" choice."""

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        deacons = Staff.objects.filter(event=ctx.people_event, is_named_deacon=True, active=True)
        return Response({"deacons": [{"id": str(s.pk), "name": s.display_name} for s in deacons]})


class DeviceListView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        moment = now()
        rows = []
        for device in Device.objects.filter(event=ctx.people_event).prefetch_related("sessions__staff"):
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
    """GET the staff list; POST {phone, name, role, is_named_deacon} adds someone with the default PIN."""

    allowed_roles = (ADMIN, DEVELOPER)

    def get(self, request: Request) -> Response:
        from django.db.models import Max

        ctx = self.ctx(request)
        moment = now()
        rows = Staff.objects.filter(event=ctx.people_event).annotate(last_sign_in=Max("sessions__started_at"))
        return Response(
            {
                "staff": [
                    {
                        **services.staff_payload(s),
                        "active": s.active,
                        "locked": bool(s.locked_until and s.locked_until > moment),
                        "locked_until": iso(s.locked_until),
                        "last_sign_in": iso(s.last_sign_in),
                    }
                    for s in rows
                ]
            }
        )

    def post(self, request: Request) -> Response:
        staff = staff_admin.create(self.ctx(request), self.body(request))
        return Response({"staff": services.staff_payload(staff)}, status=201)


class StaffEditView(KikapuView):
    """POST /staff/<id> {name?, role?, is_named_deacon?}"""

    allowed_roles = (ADMIN, DEVELOPER)

    def post(self, request: Request, staff_id: str) -> Response:
        staff = staff_admin.update(self.ctx(request), staff_id, self.body(request))
        return Response({"staff": services.staff_payload(staff)})


class StaffUnlockView(KikapuView):
    allowed_roles = (ADMIN,)

    def post(self, request: Request, staff_id: str) -> Response:
        return Response(services.unlock_staff(self.ctx(request), staff_id, self.body(request)))


class StaffRevokeView(KikapuView):
    """Deactivate (no hard delete). Needs a reason; ends their sessions."""

    allowed_roles = (ADMIN, DEVELOPER)

    def post(self, request: Request, staff_id: str) -> Response:
        ctx = self.ctx(request)
        staff = staff_admin.set_active(ctx, staff_id, False, self.body(request).get("reason"))
        return Response({"staff": services.staff_payload(staff)})


class StaffReactivateView(KikapuView):
    allowed_roles = (ADMIN, DEVELOPER)

    def post(self, request: Request, staff_id: str) -> Response:
        ctx = self.ctx(request)
        staff = staff_admin.set_active(ctx, staff_id, True, self.body(request).get("reason"))
        return Response({"staff": services.staff_payload(staff)})


class StaffResetPinView(KikapuView):
    """Back to the default PIN; they must choose a new one at their next sign-in."""

    allowed_roles = (ADMIN, DEVELOPER)

    def post(self, request: Request, staff_id: str) -> Response:
        staff = staff_admin.reset_pin(self.ctx(request), staff_id)
        return Response({"staff": services.staff_payload(staff)})


class ChangePinView(KikapuView):
    """POST /auth/pin/change {old_pin, new_pin}: any role, and the only call allowed while a change is due."""

    while_pin_change_due = True

    def post(self, request: Request) -> Response:
        staff = staff_admin.change_own_pin(self.ctx(request), self.body(request))
        return Response({"staff": services.staff_payload(staff)})
