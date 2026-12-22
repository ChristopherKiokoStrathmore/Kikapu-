"""Role checks. Every rule is checked in the permission class AND again in the service layer."""

from contextlib import contextmanager
from contextvars import ContextVar

from rest_framework.permissions import SAFE_METHODS, BasePermission

from .errors import ApiError
from .versioning import is_older

DESK, LORRY, GATE, ADMIN, DEVELOPER = "desk", "lorry", "gate", "admin", "developer"
ALL = (DESK, LORRY, GATE, ADMIN, DEVELOPER)

# True while the current request only reads (GET, HEAD, OPTIONS). Set by HasRole for each request.
_reading: ContextVar[bool] = ContextVar("kikapu_reading", default=False)
# True only inside trusted server code that acts for an allowed person (practice mode's "Load practice families").
_trusted: ContextVar[bool] = ContextVar("kikapu_trusted", default=False)


@contextmanager
def trusted_internal():
    """Let server code create records for someone whose role could not, e.g. practice families for a developer.
    Never wrap anything a phone sends."""
    token = _trusted.set(True)
    try:
        yield
    finally:
        _trusted.reset(token)


def edit_unlocked(staff) -> bool:
    """A developer's break-glass window: open for a few minutes after they give a reason."""
    from .timeutil import now

    until = getattr(staff, "edit_unlocked_until", None)
    return bool(until and until > now())


def view_role(staff) -> str:
    """The role whose view of the data this person gets. A developer sees what the administrator sees."""
    return ADMIN if staff.role == DEVELOPER else staff.role


def acts_as_admin(staff) -> bool:
    """Admin, or a developer inside their break-glass window."""
    return staff.role == ADMIN or (staff.role == DEVELOPER and edit_unlocked(staff))


def session_of(request):
    return getattr(request, "auth", None)


class IsSignedIn(BasePermission):
    def has_permission(self, request, view) -> bool:
        if getattr(view, "public", False):
            return True
        session = session_of(request)
        if session is None:
            raise ApiError("token_invalid", "Please sign in again.")
        if session.staff.must_change_pin and not getattr(view, "while_pin_change_due", False):
            raise ApiError("pin_change_required", "Choose your own PIN before you carry on.")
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
        _reading.set(request.method in SAFE_METHODS)
        require_role(session.staff, *roles)
        return True


def require_role(staff, *roles: str) -> None:
    if staff.role in roles or _trusted.get():
        return
    # A developer may do what the administrator may, but only reading, unless editing is unlocked.
    if staff.role == DEVELOPER and ADMIN in roles and (_reading.get() or edit_unlocked(staff)):
        return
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
