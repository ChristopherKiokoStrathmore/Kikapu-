from rest_framework.request import Request
from rest_framework.response import Response

from apps.accounts.throttles import DeviceGuestThrottle
from apps.core.errors import ApiError
from apps.core.permissions import ADMIN, GATE, view_role
from apps.core.views import KikapuView
from apps.handout.models import Conflict
from apps.sync.projection import project

from . import services


class BoardView(KikapuView):
    """GET /board: packs left against the pen for Gate and Admin; Admin also gets devices, flags and conflicts."""

    allowed_roles = (GATE, ADMIN)

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        figures = services.gate_figures(ctx.event)
        if view_role(ctx.staff) != ADMIN:
            figures.pop("positions", None)
            return Response({"board": figures})
        from apps.registry.models import Flag, Household
        from apps.stock.services import ink

        houses = Household.objects.filter(event=ctx.event, merged_into__isnull=True)
        figures["households"] = {
            "registered": houses.exclude(size=0).count(),
            "collected": houses.filter(status=Household.Status.RED).count(),
            "green": houses.filter(status=Household.Status.GREEN).exclude(size=0).count(),
            "orange": houses.filter(status=Household.Status.ORANGE).count(),
            "large": houses.filter(basket_size=Household.BasketSize.LARGE).count(),
        }
        figures["open_flags"] = Flag.objects.filter(event=ctx.event, status=Flag.Status.OPEN).count()
        figures["open_conflicts"] = Conflict.objects.filter(
            event=ctx.event, status=Conflict.Status.OPEN
        ).count()
        figures["ink"] = ink(ctx.event)
        return Response({"board": figures})


class GuestCreateView(KikapuView):
    """POST /guests: online registration (the phone normally sends guest.create through /actions)."""

    allowed_roles = (GATE, ADMIN)
    throttle_classes = [DeviceGuestThrottle]

    def post(self, request: Request) -> Response:
        ctx = self.ctx(request)
        result = services.register_guest(ctx, self.body(request))
        result["guest"] = project("guest", result["guest"], ctx.staff, ctx.event)
        return Response(result, status=201)


class GateCloseView(KikapuView):
    allowed_roles = (GATE, ADMIN)

    def post(self, request: Request) -> Response:
        return Response(services.close_gate(self.ctx(request), self.body(request)))


class GateReopenView(KikapuView):
    allowed_roles = (ADMIN,)

    def post(self, request: Request) -> Response:
        return Response(services.reopen_gate(self.ctx(request), self.body(request)))


class GuestPurgeView(KikapuView):
    """POST /guests/purge: deletes guests past delete_after (audited). {"everyone": true} needs a reason."""

    allowed_roles = (ADMIN,)

    def post(self, request: Request) -> Response:
        ctx = self.ctx(request)
        body = self.body(request)
        everyone = bool(body.get("everyone"))
        if everyone and not str(body.get("reason") or "").strip():
            raise ApiError("reason_required", "Give a reason to delete every guest now.")
        count = services.purge_guests(ctx.event, staff=ctx.staff, device=ctx.device, everyone=everyone)
        return Response({"deleted": count})
