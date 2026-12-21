from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.permissions import ADMIN
from apps.core.views import KikapuView

from . import services
from .models import Conflict


class ConflictListView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        rows = Conflict.objects.filter(event=ctx.event).select_related(
            "winning_handout__device",
            "winning_handout__staff",
            "losing_device",
            "losing_staff",
            "household",
            "resolved_by",
        )
        if request.query_params.get("status") in ("open", "resolved"):
            rows = rows.filter(status=request.query_params["status"])
        return Response({"conflicts": [services.conflict_payload(c) for c in rows.order_by("-created_at")]})


class ConflictResolveView(KikapuView):
    allowed_roles = (ADMIN,)

    def post(self, request: Request, conflict_id: str) -> Response:
        payload = {**self.body(request), "conflict_id": conflict_id}
        return Response(services.resolve_conflict(self.ctx(request), payload))


class HandoutVoidView(KikapuView):
    allowed_roles = (ADMIN,)

    def post(self, request: Request, handout_id: str) -> Response:
        payload = {**self.body(request), "handout_id": handout_id}
        return Response(services.void(self.ctx(request), payload))
