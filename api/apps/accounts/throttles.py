"""Rate limits (brief 14): 10/min on PIN login per IP and per staff code, 120/min per device on
/actions (counted per request: docs/decisions.md D23), 60/min per device on online guest registration."""

from rest_framework.throttling import SimpleRateThrottle

from apps.registry.normalise import try_normalise_phone


class PinIpThrottle(SimpleRateThrottle):
    scope = "pin_ip"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class PinStaffThrottle(SimpleRateThrottle):
    scope = "pin_staff"

    def get_cache_key(self, request, view):
        data = request.data if isinstance(request.data, dict) else {}
        raw = str(data.get("staff_code", "")).strip()
        code = try_normalise_phone(raw) or raw.upper()
        if not code:
            return None
        return self.cache_format % {"scope": self.scope, "ident": code}


class _DeviceThrottle(SimpleRateThrottle):
    def get_cache_key(self, request, view):
        session = getattr(request, "auth", None)
        if session is None:
            return None
        return self.cache_format % {"scope": self.scope, "ident": str(session.device_id)}


class DeviceActionsThrottle(_DeviceThrottle):
    scope = "actions"


class DeviceGuestThrottle(_DeviceThrottle):
    scope = "guests"
