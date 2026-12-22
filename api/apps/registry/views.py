from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.errors import ApiError
from apps.core.permissions import ADMIN, DESK, require_deacon, view_role
from apps.core.views import KikapuView
from apps.sync.projection import project, project_many

from . import services
from .models import Flag, Household
from .payloads import flag_payload, household_payload


class HouseholdSearchView(KikapuView):
    """GET /households/search?q=: phones (any part) and names (fuzzy), masked per role."""

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        query = (request.query_params.get("q") or "").strip()
        if len(query) < 2:
            return Response({"results": []})
        houses = services.search(ctx.event, query[:60])
        rows = [household_payload(h) for h in houses]
        return Response({"results": project_many("household", rows, ctx.staff, ctx.event)})


class HouseholdDetailView(KikapuView):
    def get(self, request: Request, household_id: str) -> Response:
        ctx = self.ctx(request)
        house = Household.objects.filter(event=ctx.event, id=household_id).first()
        if house is None:
            raise ApiError("not_found", "That household was not found.")
        data = project("household", household_payload(house), ctx.staff, ctx.event)
        if data is None:
            raise ApiError("role_forbidden", "Your role cannot see households.")
        return Response({"household": data})


class ReviewView(KikapuView):
    """GET /review: the deacon review list, open flags grouped by type."""

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        if view_role(ctx.staff) not in (DESK, ADMIN):
            require_deacon(ctx.staff)
        flags = (
            Flag.objects.filter(event=ctx.event, status=Flag.Status.OPEN)
            .select_related("household", "person", "resolved_by")
            .order_by("type", "created_at")
        )
        grouped: dict[str, list] = {}
        for flag in flags:
            grouped.setdefault(flag.type, []).append(flag_payload(flag))
        return Response(
            {"groups": grouped, "own_household_id": str(ctx.staff.own_household_id or "") or None}
        )


class FlagResolveView(KikapuView):
    def post(self, request: Request, flag_id: str) -> Response:
        ctx = self.ctx(request)
        result = services.resolve_flag(ctx, {**self.body(request), "flag_id": flag_id})
        result["households"] = project_many("household", result["households"], ctx.staff, ctx.event)
        return Response(result)


class ConfirmSizeView(KikapuView):
    def post(self, request: Request, household_id: str) -> Response:
        ctx = self.ctx(request)
        result = services.confirm_size(ctx, {**self.body(request), "household_id": household_id})
        return Response({"household": project("household", result["household"], ctx.staff, ctx.event)})
