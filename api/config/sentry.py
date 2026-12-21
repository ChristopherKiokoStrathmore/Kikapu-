"""Sentry with personal data removed.

sentry-sdk 3 replaced ``send_default_pii`` with ``data_collection``. The configuration below is the
equivalent of ``send_default_pii=False`` plus no bodies, no query strings, no cookies and no local
variables. ``before_send`` then removes anything that still looks like a phone number or a name.
"""

import re
from typing import Any

PHONE_RE = re.compile(r"(\+?254|0)[17]\d{8}|\b\d{9,13}\b")
NAME_KEYS = {"full_name", "name", "display_name", "parent1_name", "parent2_name", "area", "key", "phone", "q"}
REDACTED = "[redacted]"


def scrub(value: Any) -> Any:
    if isinstance(value, str):
        return PHONE_RE.sub(REDACTED, value)
    if isinstance(value, dict):
        return {k: (REDACTED if k in NAME_KEYS else scrub(v)) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [scrub(v) for v in value]
    return value


def before_send(event: Any, hint: Any) -> Any:
    for key in ("request", "extra", "contexts", "breadcrumbs", "exception", "logentry", "message"):
        if key in event:
            event[key] = scrub(event[key])
    event.pop("user", None)
    return event


def init_sentry() -> None:
    from django.conf import settings

    if not getattr(settings, "SENTRY_DSN", ""):
        return
    import sentry_sdk

    sentry_sdk.init(
        dsn=settings.SENTRY_DSN,
        environment=settings.SENTRY_ENVIRONMENT,
        release=f"kikapu-api@{settings.API_VERSION}",
        traces_sample_rate=0.0,
        data_collection={
            "user_info": False,
            "cookies": {"mode": "off"},
            "http_bodies": [],
            "url_query_params": {"mode": "off"},
            "database_query_data": False,
            "stack_frame_variables": False,
        },
        before_send=before_send,
    )
