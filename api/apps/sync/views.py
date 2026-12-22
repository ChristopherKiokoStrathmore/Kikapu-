from rest_framework.request import Request
from rest_framework.response import Response

from apps.accounts.services import record_sync
from apps.accounts.throttles import DeviceActionsThrottle
from apps.core.changelog import head
from apps.core.errors import ApiError
from apps.core.practice import action_event
from apps.core.views import KikapuView

from . import services


def _int(value, default: int) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


class SyncView(KikapuView):
    """GET /sync?since=<cursor>&limit=500 (brief 7.2)."""

    def get(self, request: Request) -> Response:
        session = request.auth
        staff = session.staff
        since = max(0, _int(request.query_params.get("since"), 0))
        limit = min(
            max(1, _int(request.query_params.get("limit"), services.DEFAULT_LIMIT)), services.MAX_LIMIT
        )
        page = services.feed(staff, since, limit)
        pending = request.headers.get("X-Outbox-Pending")
        record_sync(
            session,
            cursor=page["cursor"],
            outbox_pending=_int(pending, 0) if pending is not None else None,
            app_version=request.headers.get("X-App-Version", ""),
        )
        page["board"] = services.board_for(staff)
        page["min_app_version"] = staff.event.setting("min_app_version")
        return Response(page)


class ActionsView(KikapuView):
    """POST /actions: up to 50 outbox actions, applied in seq order, one transaction each (brief 7.3)."""

    throttle_classes = [DeviceActionsThrottle]

    def post(self, request: Request) -> Response:
        actions = self.body(request).get("actions")
        if not isinstance(actions, list) or not actions:
            raise ApiError("validation_error", "Send at least one action.")
        if len(actions) > services.MAX_BATCH:
            raise ApiError("validation_error", f"Send at most {services.MAX_BATCH} actions at a time.")
        # Each batch names the event its actions were made in (practice mode, D66), so an action saved before
        # practice was switched on or off still lands where it was made, and never in the other event.
        home = request.auth.staff.event
        event = action_event(home, request.headers.get("X-Event-Id"))
        if event is None:
            raise ApiError(
                "other_event",
                "These actions were saved for practice data that has since been wiped, so they were not sent.",
            )
        results = services.apply_batch(request.auth, actions, event)
        return Response({"results": results, "cursor": head(event)})
