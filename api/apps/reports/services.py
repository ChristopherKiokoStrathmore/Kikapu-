"""The Reports tab (brief 12) and the fallback list (brief 3.2).

The donor workbook holds totals only: no names, phone numbers, areas or church IDs. A test opens it and checks.
"""

import io
from collections import Counter, defaultdict
from datetime import datetime
from typing import Any

from django.db.models import Count
from django.utils import timezone

from apps.core.audit import audit
from apps.core.context import Ctx
from apps.core.permissions import ADMIN, require_role
from apps.core.timeutil import clock, iso
from apps.guests.models import Guest
from apps.handout.models import Conflict, Handout
from apps.registry.models import Flag, Household, Person
from apps.registry.normalise import mask_phone, surname
from apps.stock.models import BasketKind, StockItem
from apps.stock.services import StockBook, ink, recipe_table


def _hour_label(hour: int) -> str:
    def h(value: int) -> str:
        suffix = "am" if value < 12 or value == 24 else "pm"
        return f"{value % 12 or 12} {suffix}"

    return f"{h(hour)} to {h(hour + 1)}"


def _ran_out(event, book: StockBook) -> list[tuple[str, datetime]]:
    """When each item's expected stock first reached zero, walking the handouts in time order."""
    left = {item.id: book.delivered(item.id) for item in book.items}
    names = {item.id: item.name for item in book.items}
    out: dict[int, datetime] = {}
    for size, at in sorted(book.handouts, key=lambda row: row[1]):
        for item_id, qty in book.recipes.get(size, {}).items():
            if item_id not in left:
                continue
            left[item_id] -= qty
            if left[item_id] <= 0 and item_id not in out and book.delivered(item_id) > 0:
                out[item_id] = at
    return sorted(((names[i], at) for i, at in out.items()), key=lambda row: row[1])


def summary(event) -> dict[str, Any]:
    book = StockBook(event)
    houses = Household.objects.filter(event=event, merged_into__isnull=True).exclude(size=0)
    live = Handout.objects.filter(event=event, voided_at__isnull=True)
    member_handouts = list(
        live.exclude(basket_size=Handout.Size.GUEST)
        .select_related("device", "household")
        .order_by("handed_at_device")
    )
    guest_packs = live.filter(basket_size=Handout.Size.GUEST).count()
    served_people = sum(h.household.size for h in member_handouts if h.household)
    by_size = Counter(h.basket_size for h in member_handouts)

    per_hour: Counter[int] = Counter(timezone.localtime(h.handed_at_device).hour for h in member_handouts)
    busiest = max(per_hour.items(), key=lambda kv: kv[1]) if per_hour else None
    per_device: dict[str, list[datetime]] = defaultdict(list)
    for h in member_handouts:
        per_device[h.device.label if h.device else "Unknown"].append(h.handed_at_device)
    paces = []
    for times in per_device.values():
        if len(times) >= 2:
            paces.append((max(times) - min(times)).total_seconds() / (len(times) - 1))
    avg_seconds = round(sum(paces) / len(paces)) if paces else None

    registrations = Counter(
        house.device.label if house.device else "Unknown" for house in houses.select_related("device")
    )
    late = houses.filter(created_at__gt=event.handout_started_at).count() if event.handout_started_at else 0

    positions = book.positions()
    guests = Guest.objects.filter(event=event)
    consented = guests.filter(sms_consent=True).exclude(phone="").count()
    from apps.sms.models import SmsOutbox

    texts_sent = SmsOutbox.objects.filter(event=event, status=SmsOutbox.Status.SENT).count()

    flags = Flag.objects.filter(event=event)
    flags_by_type = {row["type"]: row["n"] for row in flags.values("type").annotate(n=Count("id"))}
    decisions: dict[str, Counter] = defaultdict(Counter)
    for flag in (
        flags.filter(status=Flag.Status.RESOLVED)
        .exclude(resolution=Flag.Resolution.AUTO)
        .select_related("resolved_by")
    ):
        who = flag.resolved_by.display_name if flag.resolved_by else "Unknown"
        decisions[who][flag.resolution] += 1
    for h in live.exclude(vouched_by=None).select_related("vouched_by"):
        decisions[h.vouched_by.display_name]["vouched_collection"] += 1
    conflicts = [
        {
            "at": iso(c.losing_time),
            "status": c.status,
            "resolution": c.resolution,
            "winning_device": c.winning_handout.device.label if c.winning_handout.device else None,
            "losing_device": c.losing_device.label if c.losing_device else None,
        }
        for c in Conflict.objects.filter(event=event).select_related(
            "winning_handout__device", "losing_device"
        )
    ]

    ink_figures = ink(event)
    insights: list[str] = []
    ran_out = _ran_out(event, book)
    if ran_out:
        name, at = ran_out[0]
        insights.append(f"{name} ran out first, at {clock(at)}.")
    if busiest and member_handouts:
        share = round(100 * busiest[1] / len(member_handouts))
        insights.append(f"The {_hour_label(busiest[0])} hour handled {share}% of members.")
    if registrations:
        top_desk, top_count = registrations.most_common(1)[0]
        insights.append(f"{top_desk} registered the most households ({top_count}).")
    gaps = [p for p in positions if p["gap"]]
    if gaps:
        insights.append(f"{len(gaps)} item{'s' if len(gaps) != 1 else ''} had a gap at the last count.")

    return {
        "event": {"name": event.name, "date": event.date.isoformat(), "status": event.status},
        "headline": {
            "households_registered": houses.count(),
            "households_served": len(member_handouts),
            "baskets_standard": by_size.get(Handout.Size.STANDARD, 0),
            "baskets_large": by_size.get(Handout.Size.LARGE, 0),
            "guest_packs": guest_packs,
            "people_reached": served_people + guest_packs,
        },
        "stock": [
            {
                "name": p["name"],
                "unit": p["unit"],
                "delivered": p["delivered"],
                "used_members": p["used_members"],
                "used_guests": p["used_guests"],
                "left": p["left_now"],
                "gap": p["gap"],
                "gap_since": p["gap_since"],
            }
            for p in positions
        ],
        "activity": {
            "per_hour": [
                {"hour": hour, "label": _hour_label(hour), "baskets": n}
                for hour, n in sorted(per_hour.items())
            ],
            "busiest_hour": _hour_label(busiest[0]) if busiest else None,
            "busiest_share": round(100 * busiest[1] / len(member_handouts))
            if busiest and member_handouts
            else None,
            "average_seconds_per_basket": avg_seconds,
            "registrations_per_desk": dict(sorted(registrations.items())),
            "late_registrations": late,
        },
        "guests": {
            "slips_issued": guests.count(),
            "served": guest_packs,
            "gate_closed_at": iso(event.gate_closed_at),
            "closed_at_slip": event.serving_up_to,
        },
        "decisions": {
            "flags_by_type": flags_by_type,
            "by_deacon": {who: dict(counts) for who, counts in decisions.items()},
            "conflicts": conflicts,
        },
        "ink": {"calculated": ink_figures["vials"], "used": ink_figures["vials_used"]},
        "texts": {"consented": consented, "sent": texts_sent},
        "insights": insights,
    }


# ----------------------------------------------------------------------------- donor Excel (totals only)


def donor_workbook(event) -> bytes:
    from openpyxl import Workbook
    from openpyxl.chart import BarChart, Reference
    from openpyxl.styles import Font

    data = summary(event)
    wb = Workbook()
    bold = Font(bold=True)

    ws = wb.active
    ws.title = "Summary"
    ws.append([event.name, event.date.isoformat()])
    ws["A1"].font = bold
    ws.append([])
    ws.append(["Measure", "Total"])
    headline = data["headline"]
    for label, key in (
        ("Households registered", "households_registered"),
        ("Households served", "households_served"),
        ("Standard baskets", "baskets_standard"),
        ("Large baskets", "baskets_large"),
        ("Guest packs", "guest_packs"),
        ("People reached", "people_reached"),
    ):
        ws.append([label, headline[key]])
    chart = BarChart()
    chart.title = "Baskets and packs"
    chart.add_data(Reference(ws, min_col=2, min_row=6, max_row=8), titles_from_data=False)
    chart.set_categories(Reference(ws, min_col=1, min_row=6, max_row=8))
    chart.legend = None
    ws.add_chart(chart, "D3")

    stock = wb.create_sheet("Stock")
    stock.append(["Item", "Unit", "Delivered", "Used by members", "Used by guests", "Left"])
    for row in data["stock"]:
        stock.append(
            [row["name"], row["unit"], row["delivered"], row["used_members"], row["used_guests"], row["left"]]
        )
    if data["stock"]:
        chart = BarChart()
        chart.title = "Stock used and left"
        chart.add_data(
            Reference(stock, min_col=4, max_col=6, min_row=1, max_row=len(data["stock"]) + 1),
            titles_from_data=True,
        )
        chart.set_categories(Reference(stock, min_col=1, min_row=2, max_row=len(data["stock"]) + 1))
        stock.add_chart(chart, "H2")

    hours = wb.create_sheet("By hour")
    hours.append(["Hour", "Baskets"])
    for row in data["activity"]["per_hour"]:
        hours.append([row["label"], row["baskets"]])
    if data["activity"]["per_hour"]:
        chart = BarChart()
        chart.title = "Baskets by hour"
        rows = len(data["activity"]["per_hour"]) + 1
        chart.add_data(Reference(hours, min_col=2, min_row=1, max_row=rows), titles_from_data=True)
        chart.set_categories(Reference(hours, min_col=1, min_row=2, max_row=rows))
        chart.legend = None
        hours.add_chart(chart, "D2")

    guests = wb.create_sheet("Guests")
    guests.append(["Measure", "Total"])
    guests.append(["Slips issued", data["guests"]["slips_issued"]])
    guests.append(["Guests served", data["guests"]["served"]])
    guests.append(["Guests who agreed to texts", data["texts"]["consented"]])
    guests.append(["Texts sent", data["texts"]["sent"]])

    for sheet in wb.worksheets:
        sheet.column_dimensions["A"].width = 30
        for cell in sheet[1]:
            cell.font = bold
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


# ----------------------------------------------------------------------------- internal export (audited)


def internal_workbook(ctx: Ctx) -> bytes:
    """Personal records, for the administrator only. Every download is written to the audit log."""
    from openpyxl import Workbook

    require_role(ctx.staff, ADMIN)
    event = ctx.event
    wb = Workbook()
    ws = wb.active
    ws.title = "Households"
    ws.append(["Household id", "Key", "Key type", "Name", "Size", "Basket", "Status", "Collected at", "Desk"])
    for h in Household.objects.filter(event=event, merged_into__isnull=True).select_related("device"):
        ws.append(
            [
                str(h.id),
                h.key,
                h.key_type,
                h.display_name,
                h.size,
                h.basket_size,
                h.status,
                iso(h.collected_at),
                h.device.label if h.device else "",
            ]
        )
    people = wb.create_sheet("People")
    people.append(["Person id", "Household id", "Name", "Kind", "Phone", "Parent 1", "Parent 2"])
    for p in Person.objects.filter(event=event):
        people.append(
            [
                str(p.id),
                str(p.household_id or ""),
                p.full_name,
                p.kind,
                p.phone,
                p.parent1_name,
                p.parent2_name,
            ]
        )
    guests = wb.create_sheet("Guests")
    guests.append(
        ["Slip", "Name", "Area", "Phone", "Texts allowed", "Registered", "Served", "Left", "Delete after"]
    )
    for g in Guest.objects.filter(event=event):
        guests.append(
            [
                g.slip_number,
                g.name,
                g.area,
                g.phone,
                "Yes" if g.sms_consent else "No",
                iso(g.registered_at),
                iso(g.served_at),
                iso(g.left_at),
                g.delete_after.isoformat(),
            ]
        )
    handouts = wb.create_sheet("Handouts")
    handouts.append(
        [
            "Handout id",
            "Household id",
            "Slip",
            "Basket",
            "Device",
            "Staff",
            "Handed at",
            "Voided at",
            "Void reason",
            "Source",
        ]
    )
    for h in Handout.objects.filter(event=event).select_related("device", "staff"):
        handouts.append(
            [
                str(h.id),
                str(h.household_id or ""),
                h.guest_slip_number or "",
                h.basket_size,
                h.device.label if h.device else "",
                h.staff.display_name if h.staff else "",
                iso(h.handed_at_device),
                iso(h.voided_at),
                h.void_reason,
                h.source,
            ]
        )
    audit(event, "exports.internal", table="event", record_id=event.id, staff=ctx.staff, device=ctx.device)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


# ----------------------------------------------------------------------------- PDFs


def _pdf(build) -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.platypus import SimpleDocTemplate

    out = io.BytesIO()
    doc = SimpleDocTemplate(out, pagesize=A4, leftMargin=36, rightMargin=36, topMargin=36, bottomMargin=36)
    doc.build(build())
    return out.getvalue()


def fallback_rows(event) -> list[dict[str, Any]]:
    houses = Household.objects.filter(
        event=event, merged_into__isnull=True, status=Household.Status.GREEN
    ).exclude(size=0)
    rows = [
        {
            "surname": surname(h.display_name).title(),
            "name": h.display_name,
            "key": mask_phone(h.key) if h.key_type == Household.KeyType.PHONE else h.key,
            "size": h.size,
            "basket": "Large" if h.basket_size == Household.BasketSize.LARGE else "Standard",
        }
        for h in houses
    ]
    return sorted(rows, key=lambda r: (r["surname"].lower(), r["name"].lower()))


def fallback_pdf(ctx: Ctx) -> bytes:
    """All green households, A to Z by surname, key masked to the last 3 digits, with a tick column."""
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, Spacer, Table, TableStyle

    require_role(ctx.staff, ADMIN)
    event = ctx.event
    rows = fallback_rows(event)
    styles = getSampleStyleSheet()
    stamp = timezone.localtime().strftime("%d %b %Y, %H:%M")

    def build():
        story = [
            Paragraph(f"{event.name}: fallback list", styles["Title"]),
            Paragraph(
                f"Green households, A to Z by surname. Printed {stamp}. Tick when the basket is handed over.",
                styles["Normal"],
            ),
            Spacer(1, 10),
        ]
        table_rows = [["", "Surname", "Household", "Key", "Size", "Basket", "Tick"]]
        letter = None
        for index, row in enumerate(rows, 1):
            first = (row["surname"][:1] or "#").upper()
            if first != letter:
                letter = first
                table_rows.append([letter, "", "", "", "", "", ""])
            table_rows.append(
                [str(index), row["surname"], row["name"], row["key"], str(row["size"]), row["basket"], ""]
            )
        table = Table(table_rows, colWidths=[30, 80, 170, 70, 35, 60, 40], repeatRows=1)
        style = [
            ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 10),
            ("FONT", (0, 1), (-1, -1), "Helvetica", 10),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#4A5468")),
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#E4E8F0")),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ]
        for i, cells in enumerate(table_rows):
            if i and cells[1] == "" and cells[0]:
                style.append(("BACKGROUND", (0, i), (-1, i), colors.HexColor("#F3F5F9")))
                style.append(("FONT", (0, i), (-1, i), "Helvetica-Bold", 11))
        table.setStyle(TableStyle(style))
        story.append(table)
        story.append(Spacer(1, 12))
        story.append(Paragraph(f"{len(rows)} households.", styles["Normal"]))
        return story

    pdf = _pdf(build)
    audit(
        event,
        "exports.fallback",
        table="event",
        record_id=event.id,
        staff=ctx.staff,
        device=ctx.device,
        after={"households": len(rows)},
    )
    return pdf


def summary_pdf(ctx: Ctx) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, Spacer, Table, TableStyle

    require_role(ctx.staff, ADMIN)
    data = summary(ctx.event)
    styles = getSampleStyleSheet()

    def grid(rows, widths):
        table = Table(rows, colWidths=widths)
        table.setStyle(
            TableStyle(
                [
                    ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 10),
                    ("FONT", (0, 1), (-1, -1), "Helvetica", 10),
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#4A5468")),
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#E4E8F0")),
                ]
            )
        )
        return table

    def build():
        h = data["headline"]
        story = [
            Paragraph(f"{ctx.event.name}: summary", styles["Title"]),
            grid(
                [
                    ["Measure", "Total"],
                    ["Households served", f"{h['households_served']} of {h['households_registered']}"],
                    ["Standard baskets", h["baskets_standard"]],
                    ["Large baskets", h["baskets_large"]],
                    ["Guest packs", h["guest_packs"]],
                    ["People reached", h["people_reached"]],
                ],
                [250, 150],
            ),
            Spacer(1, 12),
            Paragraph("Stock", styles["Heading2"]),
            grid(
                [["Item", "Delivered", "Members", "Guests", "Left", "Gap"]]
                + [
                    [s["name"], s["delivered"], s["used_members"], s["used_guests"], s["left"], s["gap"]]
                    for s in data["stock"]
                ],
                [150, 65, 65, 65, 55, 45],
            ),
            Spacer(1, 12),
            Paragraph("Insights", styles["Heading2"]),
        ]
        story += [Paragraph(line, styles["Normal"]) for line in data["insights"] or ["No insights yet."]]
        return story

    return _pdf(build)


def recipe_sizes(event) -> dict[str, dict[str, int]]:
    """Recipes by item name, for the handover card."""
    table = recipe_table(event)
    names = {item.id: item.name for item in StockItem.objects.filter(event=event)}
    return {size: {names[i]: q for i, q in table[size].items() if q} for size in BasketKind.values}
