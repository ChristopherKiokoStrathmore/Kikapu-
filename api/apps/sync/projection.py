"""What each role may see (brief section 2). Masking happens here, in the API, not only in the UI.

Desk and Admin see full phone numbers. Lorry sees the last 3 digits, plus a keyed hash of the household key so a
full number typed at the lorry still matches offline (docs/decisions.md D25). Gate sees guests in full and no
member phones. Named deacons get the review flags whatever their role.
"""

from typing import Any

from apps.core.events import PUBLIC_SETTINGS
from apps.core.permissions import view_role
from apps.registry.normalise import key_hash, mask_phone

PHONE_FIELDS = ("phone", "parent1_phone", "parent2_phone")


def effective_roles(staff) -> list[str]:
    roles = [view_role(staff)]
    if staff.is_named_deacon:
        roles.append("deacon")
    return roles


def _strip_people(people: list[dict]) -> list[dict]:
    return [{k: v for k, v in person.items() if k not in PHONE_FIELDS} for person in people]


def household_for(data: dict, role: str, event) -> dict | None:
    if role in ("desk", "admin"):
        return data
    if role not in ("lorry", "gate"):
        return None
    out = dict(data)
    if data.get("key_type") == "phone":
        out["key"] = mask_phone(data.get("key"))
        if role == "lorry" and data.get("key"):
            out["key_hash"] = key_hash(event.hash_secret, data["key"])
    out["people"] = _strip_people(data.get("people") or [])
    return out


def person_for(data: dict, role: str) -> dict | None:
    if role in ("desk", "admin"):
        return data
    if role == "lorry":
        return {k: v for k, v in data.items() if k not in PHONE_FIELDS}
    return None


def guest_for(data: dict, role: str) -> dict | None:
    if role in ("gate", "admin"):
        return data
    if role == "lorry":
        keep = ("id", "slip_number", "name", "registered_at", "served_at", "left_at")
        return {k: data.get(k) for k in keep}
    return None


def event_for(data: dict, role: str) -> dict:
    if role == "admin":
        return data
    out = dict(data)
    settings = data.get("settings") or {}
    out["settings"] = {k: settings[k] for k in PUBLIC_SETTINGS if k in settings}
    return out


def project(entity: str, data: dict, staff, event, op: str = "upsert") -> dict | None:
    """The record as this person's role may see it, or None if they may not see it at all."""
    role = view_role(staff)
    if op == "delete":
        return {"id": data.get("id")}
    if entity == "household":
        return household_for(data, role, event)
    if entity == "person":
        return person_for(data, role)
    if entity == "guest":
        return guest_for(data, role)
    if entity == "event":
        return event_for(data, role)
    if entity == "flag":
        return data if role in ("desk", "admin") or staff.is_named_deacon else None
    if entity == "conflict":
        return data if role == "admin" else None
    if entity == "stock":
        return data if role in ("lorry", "admin") else None
    return data if role == "admin" else None


def project_many(entity: str, rows: list[dict], staff, event) -> list[dict[str, Any]]:
    projected = (project(entity, row, staff, event) for row in rows)
    return [row for row in projected if row is not None]
