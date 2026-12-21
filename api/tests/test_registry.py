"""Rule 3: auto-link only on an exact match to exactly one household; anything fuzzy is a flag."""

import pytest

from apps.core.errors import ApiError
from apps.core.models import AuditLog
from apps.core.uuid7 import uuid7
from apps.registry.models import Flag, Household, Person
from apps.registry.services import add_person, create_household, search

pytestmark = pytest.mark.django_db

FAMILY = [
    "Mary Kamau",
    "John Kamau",
    "Kevin Kamau",
    "Grace Kamau",
    "Faith Kamau",
    "David Kamau",
    "Esther Kamau",
    "Brian Kamau",
]


def test_register_creates_house_people_audit_and_size(register):
    result = register("Mary Wanjiru", "Kevin Wanjiru", "John Wanjiru")
    house = Household.objects.get(id=result["household"]["id"])
    assert house.size == 3
    assert house.status == Household.Status.GREEN
    assert house.surname_initial == "W"
    assert AuditLog.objects.filter(action="household.create", record_id=str(house.id)).exists()


def test_phone_key_is_unique_per_event(register):
    register("Mary Wanjiru", phone="0712345678")
    with pytest.raises(ApiError) as exc:
        register("John Mutua", phone="+254 712 345 678")
    assert exc.value.code == "key_taken"
    assert exc.value.details["display_name"] == "Mary Wanjiru"


def test_church_id_house_is_flagged_for_a_deacon(register):
    result = register("Mary Wanjiru", key_type="church_id", key="D1-001")
    assert result["household"]["status"] == "orange"
    assert [f["type"] for f in result["flags"]] == ["church_id"]


def test_shared_phone_flags_both_houses(register):
    first = register("Mary Wanjiru", phone="0712345678")
    second = register(
        "John Mutua", key_type="church_id", key="D1-002", shares_phone_with=first["household"]["id"]
    )
    assert {f["type"] for f in second["flags"]} == {"shared_phone"}
    assert Flag.objects.filter(household_id=first["household"]["id"], type="shared_phone").exists()
    assert Household.objects.get(id=first["household"]["id"]).status == "orange"


def test_youth_links_to_the_only_house_whose_adult_matches_a_parent_exactly(register, ctx):
    house = register("Mary Wanjiru", "John Wanjiru")
    result = add_person(
        ctx("desk"),
        {
            "id": str(uuid7()),
            "full_name": "Kevin Wanjiru",
            "kind": "youth",
            "parent1_name": "Mary  Wanjiru",
            "parent2_name": "John Wanjiru",
        },
    )
    assert result["link"] == "linked"
    assert result["household"]["id"] == house["household"]["id"]


def test_youth_with_parent_phone_links_by_phone(register, ctx):
    house = register("Mary Wanjiru", phone="0712345678")
    result = add_person(
        ctx("desk"),
        {
            "id": str(uuid7()),
            "full_name": "Kevin Wanjiru",
            "kind": "youth",
            "parent1_name": "Mary Wanjiru",
            "parent1_phone": "0712 345 678",
        },
    )
    assert result["household"]["id"] == house["household"]["id"]


def test_parent_name_matching_two_houses_is_flagged_never_linked(register, ctx):
    register("Mary Wanjiru")
    register("Mary Wanjiru", "Peter Kamau")
    result = add_person(
        ctx("desk"),
        {"id": str(uuid7()), "full_name": "Kevin Wanjiru", "kind": "youth", "parent1_name": "Mary Wanjiru"},
    )
    assert result["household"] is None
    assert result["link"] == "several_houses"
    assert result["flags"][0]["type"] == "near_match"
    assert Person.objects.get(id=result["person"]["id"]).household is None


def test_youth_with_no_parent_registered_is_parked_and_joins_later(register, ctx):
    result = add_person(
        ctx("desk"),
        {"id": str(uuid7()), "full_name": "Kevin Otieno", "kind": "youth", "parent1_name": "Esther Otieno"},
    )
    assert result["link"] == "no_match"
    assert result["flags"][0]["type"] == "parked_youth"
    house = register("Esther Otieno")
    assert [p["full_name"] for p in house["joined"]] == ["Kevin Otieno"]
    youth = Person.objects.get(id=result["person"]["id"])
    assert str(youth.household_id) == house["household"]["id"]
    assert Flag.objects.get(person=youth).status == "resolved"


def test_same_person_in_two_houses_is_flagged_as_possible_duplicate(register):
    register("Kevin Otieno Ouma")
    second = register("Kevin Ouma Otieno")
    assert "possible_duplicate" in {f["type"] for f in second["flags"]}
    assert second["household"]["status"] == "orange"


def test_single_word_names_do_not_flag_across_houses(register):
    register("Mary")
    second = register("Mary")
    assert "possible_duplicate" not in {f["type"] for f in second["flags"]}


def test_same_surname_and_initial_in_one_house_is_flagged(register):
    result = register("John Mutua", "Johnny Mutua")
    assert "possible_duplicate" in {f["type"] for f in result["flags"]}


def test_phone_one_digit_from_another_key_is_flagged(register):
    register("Mary Wanjiru", phone="0712345678")
    second = register("John Mutua", phone="0712345679")
    assert "near_match" in {f["type"] for f in second["flags"]}


def test_large_house_gets_a_large_size_suggestion_not_a_large_basket(register):
    result = register(*FAMILY[:6])
    assert result["household"]["basket_size"] == "standard"
    assert "large_size" in {f["type"] for f in result["flags"]}
    assert result["household"]["status"] == "green"  # large_size does not block


def test_only_desk_and_admin_register(ctx):
    with pytest.raises(ApiError) as exc:
        create_household(
            ctx("lorry"),
            {
                "id": str(uuid7()),
                "key": "0712345678",
                "people": [{"id": str(uuid7()), "full_name": "Mary Wanjiru"}],
            },
        )
    assert exc.value.code == "role_forbidden"


def test_search_by_phone_part_and_by_fuzzy_name(register, event):
    register("Chris Mwangi", phone="0712345678")
    assert search(event, "345678")[0].display_name == "Chris Mwangi"
    assert search(event, "Kiris")[0].display_name == "Chris Mwangi"
