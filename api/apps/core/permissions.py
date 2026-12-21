"""Role checks. Every rule is checked in the permission class AND again in the service layer."""

from rest_framework.permissions import BasePermission

from .errors import ApiError
from .versioning import is_older

DESK, LORRY, GATE, ADMIN = "desk", "lorry", "gate", "admin"
ALL = (DESK, LORRY, GATE, ADMIN)


def session_of(request):
    return getattr(request, "auth", None)


class IsSignedIn(BasePermission):
    def has_permission(self, request, view) -> bool:
        if getattr(view, "public", False):
            return True
        if session_of(request) is None:
            raise ApiError("token_invalid", "Please sign in again.")
        return True


class AppVersionAllowed(BasePermission):
    """426 app_too_old when the phone runs a version below the event's min_app_version."""

    def has_permission(self, request, view) -> bool:
        version = request.headers.get("X-App-Version")
        if not version:
            return True
        session = session_of(request)
        if session is not None:
            event = session.staff.event
        else:
            from .models import Event

            event = Event.objects.current()
        if event is None:
            return True
        minimum = event.setting("min_app_version")
        if is_older(version, minimum):
            raise ApiError("app_too_old", "Please update the app.", {"min_app_version": minimum})
        return True


class HasRole(BasePermission):
    """Views set ``allowed_roles``; methods can be narrowed with ``roles_by_method``."""

    def has_permission(self, request, view) -> bool:
        session = session_of(request)
        if session is None:
            return True  # IsSignedIn decides
        roles = getattr(view, "roles_by_method", {}).get(request.method) or getattr(
            view, "allowed_roles", ALL
        )
        require_role(session.staff, *roles)
        return True


def require_role(staff, *roles: str) -> None:
    if staff.role not in roles:
        raise ApiError("role_forbidden", "Your role cannot do this.", {"role": staff.role})


def can_vouch(staff) -> bool:
    return bool(staff.is_named_deacon or staff.role == ADMIN)


def require_deacon(staff) -> None:
    if not can_vouch(staff):
        raise ApiError("not_named_deacon", "Only a named deacon or the administrator can do this.")


def require_not_own(staff, *households) -> None:
    if not staff.own_household_id:
        return
    own = str(staff.own_household_id)
    for household in households:
        if household is None:
            continue
        if str(household.id) == own or str(household.merged_into_id) == own:
            raise ApiError(
                "own_household",
                "You can't approve your own family. Ask another deacon.",
                {"household_id": str(household.id)},
            )
