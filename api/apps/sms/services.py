"""Follow-up texts (brief 13). Built from consenting guests, sent in batches by the administrator after the day.

Never sent while the event is live (docs/decisions.md D30). No text goes to a guest without sms_consent.
"""

from typing import Any

from django.conf import settings
from django.db import transaction

from apps.core.audit import audit
from apps.core.errors import ApiError
from apps.core.models import Event
from apps.core.timeutil import now
from apps.guests.models import Guest

from .models import SmsOutbox

BATCH = 100


def render(event: Event) -> str:
    template = event.setting("sms_template")
    return template.format(
        event=event.name, church=event.setting("church_name"), service_times=event.setting("service_times")
    )


@transaction.atomic
def build_outbox(event: Event, *, staff=None, device=None) -> dict[str, Any]:
    if event.status == Event.Status.LIVE:
        raise ApiError("event_live", "Texts are built and sent after the day, when the event is closed.")
    body = render(event)
    already = set(
        SmsOutbox.objects.filter(event=event).exclude(guest=None).values_list("guest_id", flat=True)
    )
    queued = 0
    for guest in Guest.objects.filter(event=event, sms_consent=True).exclude(phone=""):
        if guest.id in already:
            continue
        SmsOutbox.objects.create(event=event, guest=guest, phone=guest.phone, body=body)
        queued += 1
    audit(
        event,
        "sms.build",
        table="sms_outbox",
        record_id=event.id,
        staff=staff,
        device=device,
        after={"queued": queued},
    )
    return {
        "queued": queued,
        "body": body,
        "total_queued": SmsOutbox.objects.filter(event=event, status="queued").count(),
    }


def _client():  # pragma: no cover - network
    import africastalking

    africastalking.initialize(settings.AT_USERNAME, settings.AT_API_KEY)
    return africastalking.SMS


def send_outbox(
    event: Event, *, dry_run: bool, staff=None, device=None, batch: int = BATCH, client=None
) -> dict[str, Any]:
    if event.status == Event.Status.LIVE:
        raise ApiError("event_live", "Texts are built and sent after the day, when the event is closed.")
    rows = list(
        SmsOutbox.objects.filter(event=event, status=SmsOutbox.Status.QUEUED).select_related("guest")[
            : max(1, batch)
        ]
    )
    # Consent is checked again at the moment of sending.
    allowed = [r for r in rows if r.guest is not None and r.guest.sms_consent and r.phone]
    refused = [r for r in rows if r not in allowed]
    if dry_run:
        return {
            "dry_run": True,
            "would_send": len(allowed),
            "would_skip": len(refused),
            "sample": allowed[0].body if allowed else None,
        }
    for row in refused:
        row.status = SmsOutbox.Status.FAILED
        row.error = "No consent or no phone number."
        row.save(update_fields=["status", "error", "updated_at"])
    sent = failed = 0
    if allowed:
        if not settings.AT_API_KEY and client is None:
            raise ApiError("validation_error", "AT_API_KEY is not set, so texts cannot be sent.")
        sms = client or _client()
        by_body: dict[str, list[SmsOutbox]] = {}
        for row in allowed:
            by_body.setdefault(row.body, []).append(row)
        for body, group in by_body.items():
            recipients = [row.phone for row in group]
            try:
                kwargs = {"sender_id": settings.AT_SENDER_ID} if settings.AT_SENDER_ID else {}
                response = sms.send(body, recipients, **kwargs)
                results = {
                    r.get("number"): r for r in response.get("SMSMessageData", {}).get("Recipients", [])
                }
            except Exception as exc:  # the provider said no, or the network failed
                results = {}
                error = str(exc)[:200]
            else:
                error = "No result from the provider."
            for row in group:
                result = results.get(row.phone)
                if result and str(result.get("status")).lower() == "success":
                    row.status = SmsOutbox.Status.SENT
                    row.provider_id = str(result.get("messageId") or "")[:64]
                    row.sent_at = now()
                    row.error = ""
                    sent += 1
                else:
                    row.status = SmsOutbox.Status.FAILED
                    row.error = str(result.get("status")) if result else error
                    failed += 1
                row.save(update_fields=["status", "provider_id", "sent_at", "error", "updated_at"])
    audit(
        event,
        "sms.send",
        table="sms_outbox",
        record_id=event.id,
        staff=staff,
        device=device,
        after={"sent": sent, "failed": failed + len(refused)},
    )
    return {
        "dry_run": False,
        "sent": sent,
        "failed": failed + len(refused),
        "left": SmsOutbox.objects.filter(event=event, status=SmsOutbox.Status.QUEUED).count(),
    }


def outbox_summary(event: Event) -> dict[str, Any]:
    counts = {s: SmsOutbox.objects.filter(event=event, status=s).count() for s in SmsOutbox.Status.values}
    consented = Guest.objects.filter(event=event, sms_consent=True).exclude(phone="").count()
    return {"counts": counts, "consented": consented, "preview": render(event)}
