"""The outbox endpoint (/actions) and the change feed (/sync), brief 7.2 and 7.3."""

import json
import logging
from collections.abc import Callable
from typing import Any

from django.core.cache import cache
from django.db import connection, transaction

from apps.accounts.services import staff_for_action
from apps.core.changelog import head
from apps.core.context import Ctx
from apps.core.errors import ApiError
from apps.core.locks import lock_action
from apps.core.permissions import view_role
from apps.core.practice import data_event
from apps.core.refs import parse_uuid
from apps.core.timeutil import now, parse_client_time
from apps.guests import services as guests
from apps.handout import services as handout
from apps.registry import services as registry
from apps.stock import services as stock

from .models import ClientAction
from .projection import effective_roles, project

logger = logging.getLogger("kikapu.sync")

MAX_BATCH = 50
DEFAULT_LIMIT = 500
MAX_LIMIT = 2000

ACTIONS: dict[str, Callable[[Ctx, dict], Any]] = {
    "household.create": registry.create_household,
    "person.add": registry.add_person,
    "flag.resolve": registry.resolve_flag,
    "household.confirm_size": registry.confirm_size,
    "handout.create": handout.hand_out,
    "handout.void": handout.void,
    "guest.create": guests.register_guest,
    "guest.mark_left": guests.mark_left,
    "stock.count": stock.record_counts,
    "paper.catchup": handout.paper_catchup,
    "gate.close": guests.close_gate,
}


def _seq(raw: Any) -> int:
    try:
        return int(raw.get("seq") or 0) if isinstance(raw, dict) else 0
    except (TypeError, ValueError):
        return 0


def _entity_id(kind: str, payload: dict, action_id) -> str:
    if kind in ("household.create", "person.add", "guest.create") and payload.get("id"):
        return str(payload["id"])[:64]
    return str(action_id)


def summarise(kind: str, data: dict) -> dict[str, Any]:
    """The stored result is kept small and holds no phone numbers: full records reach the phone through the
    role-masked feed, never through an action result."""
    out: dict[str, Any] = {}
    flags = data.get("flags")
    if isinstance(flags, list):
        out["flags"] = [{"id": f.get("id"), "type": f.get("type")} for f in flags if isinstance(f, dict)]
    if kind == "person.add":
        house = data.get("household") or {}
        out["link"] = data.get("link")
        out["household_id"] = house.get("id")
    if kind in ("handout.create", "handout.void"):
        record = data.get("handout") or {}
        keep = ("id", "household_id", "slip_number", "basket_size", "handed_at", "voided_at", "outside_range")
        out["handout"] = {k: record.get(k) for k in keep}
    if kind == "paper.catchup":
        out["ticks"] = data.get("ticks")
        out["applied"] = data.get("applied")
        out["conflicts"] = data.get("conflicts")
    if kind == "guest.create":
        out["gate_closed"] = bool(data.get("gate_closed"))
        out["serving_up_to"] = data.get("serving_up_to")
    if data.get("replayed"):
        out["replayed"] = True
    return out


def _not_processed(action_id: Any) -> dict[str, Any]:
    return {
        "id": str(action_id) if action_id else None,
        "status": "error",
        "retry": True,
        "error": {"code": "not_processed", "message": "Not sent yet. It will be sent again.", "details": {}},
    }


def apply_batch(session, actions: list, event=None) -> list[dict[str, Any]]:
    """Applied in seq order, each in its own transaction. Results come back in the order sent.

    If one action fails for a reason that may pass (a server error), the rest of the batch is left for the
    phone to send again, so nothing later is refused only because an earlier action did not run yet.
    """
    order = sorted(range(len(actions)), key=lambda i: (_seq(actions[i]), i))
    results: list[dict[str, Any] | None] = [None] * len(actions)
    stopped = False
    for index in order:
        raw = actions[index]
        if stopped:
            results[index] = _not_processed(raw.get("id") if isinstance(raw, dict) else None)
            continue
        result = apply_one(session, raw, event)
        results[index] = result
        if result.get("status") == "error":
            stopped = True
    return [r for r in results if r is not None]


def apply_one(session, raw: Any, event=None) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {
            "id": None,
            "status": "rejected",
            "error": {"code": "validation_error", "message": "Not an action.", "details": {}},
        }
    try:
        action_id = parse_uuid(raw.get("id"), "id")
    except ApiError as exc:
        return {"id": raw.get("id"), "status": "rejected", "error": exc.as_dict()}
    kind = str(raw.get("type") or "")[:32]
    payload: dict[str, Any] = raw["payload"] if isinstance(raw.get("payload"), dict) else {}
    try:
        with transaction.atomic():
            lock_action(action_id)
            stored = ClientAction.objects.filter(id=action_id).first()
            if stored is not None:
                return {"id": str(action_id), "status": stored.status, **stored.result, "replayed": True}
            staff = None
            try:
                service = ACTIONS.get(kind)
                if service is None:
                    raise ApiError("validation_error", f"Unknown action type: {kind or 'none'}.")
                at = parse_client_time(raw.get("at"), now())
                staff = staff_for_action(session, raw.get("staff_id"), at)
                ctx = Ctx(
                    event=event or data_event(staff.event),
                    staff=staff,
                    device=session.device,
                    at=at,
                    action_id=action_id,
                    home_event=staff.event,
                )
                with transaction.atomic():
                    outcome = service(ctx, payload)
            except ApiError as exc:
                status = (
                    ClientAction.Status.CONFLICT
                    if exc.code == "already_collected"
                    else ClientAction.Status.REJECTED
                )
                result: dict[str, Any] = {"error": exc.as_dict()}
            else:
                if isinstance(outcome, handout.Result):
                    if outcome.ok:
                        status, result = ClientAction.Status.APPLIED, summarise(kind, outcome.body)
                    else:
                        status, result = ClientAction.Status.CONFLICT, {"error": outcome.body["error"]}
                else:
                    status, result = ClientAction.Status.APPLIED, summarise(kind, outcome or {})
            ClientAction.objects.create(
                id=action_id,
                device=session.device,
                staff=staff,
                type=kind,
                seq=max(0, _seq(raw)),
                entity_id=_entity_id(kind, payload, action_id),
                status=status,
                result=result,
            )
            return {"id": str(action_id), "status": status, **result}
    except Exception:
        logger.exception("Action failed", extra={"action_type": kind})
        return {
            "id": str(action_id),
            "status": "error",
            "retry": True,
            "error": {
                "code": "server_error",
                "message": "Something went wrong. It will be sent again.",
                "details": {},
            },
        }


# ----------------------------------------------------------------------------- the feed

FEED_SQL = """
SELECT id, entity, entity_id, op, payload FROM (
    SELECT DISTINCT ON (entity, entity_id) id, entity, entity_id, op, payload
    FROM core_changelog
    WHERE event_id = %s AND id > %s AND id <= %s AND roles && %s::varchar[]
    ORDER BY entity, entity_id, id DESC
) newest
ORDER BY id
LIMIT %s
"""


def _decode(payload: Any) -> dict:
    if isinstance(payload, dict):
        return payload
    return json.loads(payload)


def feed(staff, since: int, limit: int) -> dict[str, Any]:
    """Only the newest change per record after the cursor (docs/decisions.md D28). since=0 is a full snapshot,
    in pages. The head is read first and the page never goes past it, so a row that commits during this
    request is picked up by the next one, never skipped (D29)."""
    event = data_event(staff.event)
    top = head(event)
    if since > top:
        return {"cursor": top, "more": False, "reset": True, "changes": [], "event_id": str(event.id)}
    with connection.cursor() as cursor:
        cursor.execute(FEED_SQL, [event.id, since, top, effective_roles(staff), limit + 1])
        rows = cursor.fetchall()
    more = len(rows) > limit
    rows = rows[:limit]
    changes = []
    for row_id, entity, entity_id, op, payload in rows:
        data = project(entity, _decode(payload), staff, event, op)
        if data is not None:
            changes.append({"id": row_id, "entity": entity, "entity_id": entity_id, "op": op, "data": data})
    cursor_out = rows[-1][0] if more else top
    return {"cursor": cursor_out, "more": more, "changes": changes, "event_id": str(event.id)}


def board_for(staff) -> dict[str, Any]:
    event = data_event(staff.event)
    board: dict[str, Any] = {
        "phase": event.phase,
        "status": event.status,
        "locked": event.is_locked,
        "gate": "closed" if event.gate_closed_at else "open",
        "serving_up_to": event.serving_up_to,
    }
    if view_role(staff) in ("gate", "lorry", "admin"):
        board.update(gate_summary(event))
    return board


def gate_summary(event) -> dict[str, Any]:
    """The gate figures, cached for 3 seconds: every gate, lorry and admin phone asks every 5 seconds."""

    def build() -> dict[str, Any]:
        figures = guests.gate_figures(event)
        keep = (
            "packs_left",
            "people_in_pen",
            "gate",
            "serving_up_to",
            "margin",
            "warn_threshold",
            "serve_rate_per_min",
            "stock_known",
            "registered",
            "served",
        )
        return {k: figures[k] for k in keep}

    key = f"kikapu:gate:{event.id}:{event.updated_at.timestamp()}"
    return cache.get_or_set(key, build, 3)
