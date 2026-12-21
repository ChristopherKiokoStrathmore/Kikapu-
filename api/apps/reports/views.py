from django.http import HttpResponse
from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.audit import audit
from apps.core.permissions import ADMIN
from apps.core.views import KikapuView

from . import services

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _file(content: bytes, content_type: str, filename: str) -> HttpResponse:
    response = HttpResponse(content, content_type=content_type)
    response["Content-Disposition"] = f'attachment; filename="{filename}"'
    response["Cache-Control"] = "no-store"
    return response


class SummaryView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> Response:
        return Response(services.summary(self.ctx(request).event))


class DonorWorkbookView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> HttpResponse:
        ctx = self.ctx(request)
        content = services.donor_workbook(ctx.event)
        audit(
            ctx.event,
            "exports.donor",
            table="event",
            record_id=ctx.event.id,
            staff=ctx.staff,
            device=ctx.device,
        )
        return _file(content, XLSX, f"kikapu-donor-{ctx.event.date.isoformat()}.xlsx")


class InternalWorkbookView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> HttpResponse:
        ctx = self.ctx(request)
        return _file(
            services.internal_workbook(ctx), XLSX, f"kikapu-internal-{ctx.event.date.isoformat()}.xlsx"
        )


class SummaryPdfView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> HttpResponse:
        ctx = self.ctx(request)
        return _file(
            services.summary_pdf(ctx), "application/pdf", f"kikapu-summary-{ctx.event.date.isoformat()}.pdf"
        )


class FallbackPdfView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> HttpResponse:
        ctx = self.ctx(request)
        return _file(
            services.fallback_pdf(ctx), "application/pdf", f"kikapu-fallback-{ctx.event.date.isoformat()}.pdf"
        )
