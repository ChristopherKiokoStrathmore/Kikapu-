"""Rule 9 and section 12: the donor Excel holds totals only; the internal export is audited."""

import io

import pytest
from openpyxl import load_workbook

from apps.core.models import AuditLog
from apps.core.uuid7 import uuid7
from apps.guests.services import register_guest
from apps.handout.services import hand_out
from apps.reports.services import donor_workbook, fallback_rows, summary

pytestmark = pytest.mark.django_db


@pytest.fixture
def busy_day(register, ctx, delivered):
    delivered(500)
    houses = [
        register("Mary Wanjiru", phone="0712345678"),
        register("John Mutua", "Kevin Mutua"),
        register("Esther Otieno", key_type="church_id", key="D1-017"),
    ]
    hand_out(ctx("lorry", action_id=uuid7()), {"household_id": houses[0]["household"]["id"]})
    register_guest(
        ctx("gate"),
        {
            "id": str(uuid7()),
            "slip_number": 41,
            "name": "Ann Akinyi",
            "area": "Mwiki",
            "phone": "0722000111",
            "sms_consent": True,
        },
    )
    hand_out(ctx("lorry", action_id=uuid7()), {"slip_number": 41})
    return houses


def all_cells(content: bytes) -> str:
    wb = load_workbook(io.BytesIO(content))
    return " ".join(
        str(cell.value)
        for ws in wb.worksheets
        for row in ws.iter_rows()
        for cell in row
        if cell.value is not None
    )


def test_donor_workbook_has_no_personal_data(event, busy_day):
    text = all_cells(donor_workbook(event))
    for forbidden in (
        "Mary",
        "Wanjiru",
        "Mutua",
        "Otieno",
        "Ann",
        "Akinyi",
        "Mwiki",
        "0712",
        "712345678",
        "+254",
        "722000111",
        "D1-017",
    ):
        assert forbidden not in text, forbidden
    wb = load_workbook(io.BytesIO(donor_workbook(event)))
    assert wb.sheetnames == ["Summary", "Stock", "By hour", "Guests"]


def test_summary_headline_and_insights(event, busy_day):
    data = summary(event)
    assert data["headline"]["households_served"] == 1
    assert data["headline"]["guest_packs"] == 1
    assert data["headline"]["people_reached"] == 2
    assert any("registered the most households" in line for line in data["insights"])


def test_internal_export_is_audited(api, busy_day):
    response = api("admin").get("/api/v1/reports/internal.xlsx")
    assert response.status_code == 200
    assert AuditLog.objects.filter(action="exports.internal").count() == 1


def test_fallback_list_is_green_houses_a_to_z_with_masked_keys(event, busy_day, api):
    rows = fallback_rows(event)
    assert [r["surname"] for r in rows] == ["Mutua"]  # Mary collected; Esther is orange
    assert rows[0]["key"].startswith("*****")
    response = api("admin").get("/api/v1/exports/fallback.pdf")
    assert response.status_code == 200
    assert response["Content-Type"] == "application/pdf"
    assert response.content[:4] == b"%PDF"


def test_reports_are_admin_only(api, busy_day):
    for path in ("/api/v1/reports/summary", "/api/v1/reports/donor.xlsx", "/api/v1/exports/fallback.pdf"):
        assert api("desk").get(path).status_code == 403
