from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.permissions import ADMIN
from apps.core.views import KikapuView

from . import services


class OutboxView(KikapuView):
    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> Response:
        return Response(services.outbox_summary(self.ctx(request).event))


class OutboxBuildView(KikapuView):
    allowed_roles = (ADMIN,)

    def post(self, request: Request) -> Response:
        ctx = self.ctx(request)
        return Response(services.build_outbox(ctx.event, staff=ctx.staff, device=ctx.device))


class OutboxSendView(KikapuView):
    """POST /sms/outbox/send {"dry_run": true}: batches of 100."""

    allowed_roles = (ADMIN,)

    def post(self, request: Request) -> Response:
        ctx = self.ctx(request)
        body = self.body(request)
        dry_run = body.get("dry_run", True) is not False
        return Response(services.send_outbox(ctx.event, dry_run=dry_run, staff=ctx.staff, device=ctx.device))
