from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.errors import ApiError
from apps.core.permissions import ADMIN, LORRY
from apps.core.views import KikapuView

from . import services


class StockView(KikapuView):
    """GET /stock: items, recipes and where each item stands."""

    allowed_roles = (LORRY, ADMIN)

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        book = services.StockBook(ctx.event)
        positions = book.positions()
        return Response(
            {
                **services.stock_payload(ctx.event),
                "positions": positions,
                "packs_left": book.packs_left(positions),
            }
        )


class RecipesView(KikapuView):
    allowed_roles = (ADMIN,)

    def put(self, request: Request) -> Response:
        return Response(services.set_recipes(self.ctx(request), self.body(request)))


class StockCountsView(KikapuView):
    """POST /stock/counts: hourly (lorry, admin) or delivery (admin only)."""

    allowed_roles = (LORRY, ADMIN)

    def post(self, request: Request) -> Response:
        return Response(services.record_counts(self.ctx(request), self.body(request)), status=201)


class InkView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> Response:
        return Response(services.ink(self.ctx(request).event))


class CutoffPreviewView(KikapuView):
    """GET /event/preview?cutoff=6: standard and large counts for a cut-off, and whether the stock covers them."""

    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        raw = request.query_params.get("cutoff") or ctx.event.setting("large_cutoff")
        try:
            cutoff = int(raw)
        except (TypeError, ValueError):
            raise ApiError("validation_error", "The cut-off must be a whole number.") from None
        if not 2 <= cutoff <= 30:
            raise ApiError("validation_error", "The cut-off must be between 2 and 30.")
        return Response(services.cutoff_preview(ctx.event, cutoff))
