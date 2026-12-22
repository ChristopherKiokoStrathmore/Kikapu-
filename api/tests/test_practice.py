"""Practice mode (D66): practice data never reaches real counts or the real duplicate check; wipe is practice only."""

import pytest

from apps.core.models import Event
from apps.registry.models import Household

pytestmark = pytest.mark.django_db


def test_practice_data_stays_out_of_real_counts_and_duplicates_and_wipe_is_practice_only(
    api, register, event
):
    register("Mary Wanjiru", phone="0712000001")  # real
    admin = api("admin")
    assert admin.post("/api/v1/event/practice", {"on": True}, format="json").status_code == 200
    twin = Event.objects.get(practice_of=event)
    assert admin.get("/api/v1/event").json()["event"]["practice"] is True

    loaded = admin.post("/api/v1/practice/load", {"households": 5, "guests": 2}, format="json")
    assert loaded.status_code == 200
    # The same phone as a real house is not a duplicate in practice: the real list is never searched.
    assert Household.objects.filter(event=twin).count() == 5
    assert Household.objects.filter(event=event).count() == 1
    assert admin.get("/api/v1/board").json()["board"]["households"]["registered"] == 5  # practice view

    admin.post("/api/v1/event/practice", {"on": False}, format="json")
    assert admin.get("/api/v1/board").json()["board"]["households"]["registered"] == 1  # real again
    assert admin.get("/api/v1/event").json()["event"]["practice"] is False

    wiped = admin.post("/api/v1/practice/wipe", {"reason": "Training done"}, format="json")
    assert wiped.status_code == 200
    assert Household.objects.filter(event=twin).count() == 0
    assert Household.objects.filter(event=event).count() == 1


def test_practice_cannot_start_after_real_handovers(api, register, ctx):
    from apps.core.uuid7 import uuid7
    from apps.handout.services import hand_out

    house = register("Mary Wanjiru")["household"]["id"]
    hand_out(ctx("lorry", action_id=uuid7()), {"household_id": house})
    response = api("admin").post("/api/v1/event/practice", {"on": True}, format="json")
    assert response.json()["error"]["code"] == "practice_refused"


def test_only_admin_and_developer_switch_practice(api):
    assert api("desk").post("/api/v1/event/practice", {"on": True}, format="json").status_code == 403
    assert api("developer").post("/api/v1/event/practice", {"on": True}, format="json").status_code == 200
