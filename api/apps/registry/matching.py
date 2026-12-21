"""Auto-link on an exact match only; flag anything fuzzy for a deacon (brief section 8)."""

import uuid
from dataclasses import dataclass, field

from rapidfuzz import fuzz, process
from rapidfuzz.distance import Levenshtein

from .models import Household, Person
from .normalise import normalise_name, surname


def live_households(event):
    return Household.objects.filter(event=event, merged_into__isnull=True)


def households_for_phone(event, e164: str | None) -> set[uuid.UUID]:
    """A phone equal to a household key, or to any person's phone."""
    if not e164:
        return set()
    ids = set(live_households(event).filter(key=e164).values_list("id", flat=True))
    ids |= set(
        Person.objects.filter(
            event=event, phone=e164, household__isnull=False, household__merged_into__isnull=True
        ).values_list("household_id", flat=True)
    )
    return ids


def households_for_adult_name(event, name_norm: str) -> set[uuid.UUID]:
    """An adult whose normalised name equals this one exactly."""
    if not name_norm:
        return set()
    return set(
        Person.objects.filter(
            event=event,
            name_norm=name_norm,
            kind=Person.Kind.ADULT,
            household__isnull=False,
            household__merged_into__isnull=True,
        ).values_list("household_id", flat=True)
    )


@dataclass
class YouthLink:
    household_id: uuid.UUID | None
    reason: str  # linked | no_match | several_houses | parent_name_mismatch
    candidates: list[uuid.UUID] = field(default_factory=list)


def link_youth(event, *, parent_names: list[str], parent_phones: list[str], threshold: int) -> YouthLink:
    by_phone: set[uuid.UUID] = set()
    for phone in parent_phones:
        by_phone |= households_for_phone(event, phone)
    by_name: set[uuid.UUID] = set()
    for name in parent_names:
        by_name |= households_for_adult_name(event, normalise_name(name))
    candidates = by_phone | by_name
    if not candidates:
        return YouthLink(None, "no_match")
    if len(candidates) > 1:
        return YouthLink(None, "several_houses", sorted(candidates, key=str))
    (only,) = candidates
    # The number belongs to a house whose adults are not the parents named: a deacon decides.
    if by_phone and parent_names:
        adults = list(
            Person.objects.filter(household_id=only, kind=Person.Kind.ADULT).values_list(
                "name_norm", flat=True
            )
        )
        if len(adults) >= 2:
            for name in parent_names:
                norm = normalise_name(name)
                if norm and not any(fuzz.token_set_ratio(norm, adult) >= threshold for adult in adults):
                    return YouthLink(None, "parent_name_mismatch", [only])
    return YouthLink(only, "linked")


def parked_youths_pointing_at(event, household: Household) -> list[Person]:
    """Parked youths whose parent phone or parent name points at this house."""
    people = list(household.people.all())
    phones = {p.phone for p in people if p.phone}
    if household.key_type == Household.KeyType.PHONE:
        phones.add(household.key)
    adult_names = {p.name_norm for p in people if p.kind == Person.Kind.ADULT}
    matches = []
    for youth in Person.objects.filter(event=event, household__isnull=True, kind=Person.Kind.YOUTH):
        youth_phones = {youth.parent1_phone, youth.parent2_phone} - {""}
        youth_names = {normalise_name(youth.parent1_name), normalise_name(youth.parent2_name)} - {""}
        if youth_phones & phones or youth_names & adult_names:
            matches.append(youth)
    return matches


@dataclass
class DuplicateHit:
    person: Person
    other_person_id: uuid.UUID
    other_name: str
    other_household_id: uuid.UUID
    score: float
    same_household: bool = False


def duplicate_hits(event, people: list[Person], threshold: int) -> list[DuplicateHit]:
    """Name match (token-set ratio >= threshold) across houses, and the same surname and first initial
    inside one house. Single-word names are skipped for the cross-house check: "Mary" would match
    every Mary in the church (docs/decisions.md)."""
    new_ids = {p.id for p in people}
    rows = list(
        Person.objects.filter(event=event, household__isnull=False, household__merged_into__isnull=True)
        .exclude(id__in=new_ids)
        .values_list("id", "name_norm", "household_id")
    )
    choices = {pid: name for pid, name, _ in rows}
    household_of = {pid: hid for pid, _, hid in rows}
    hits: list[DuplicateHit] = []
    for person in people:
        if person.household_id is None:
            continue
        if len(person.name_norm.split()) >= 2 and choices:
            for match, score, pid in process.extract(
                person.name_norm, choices, scorer=fuzz.token_set_ratio, score_cutoff=threshold, limit=10
            ):
                if household_of[pid] == person.household_id or len(match.split()) < 2:
                    continue
                hits.append(DuplicateHit(person, pid, match, household_of[pid], float(score)))
        last, first = surname(person.full_name), person.name_norm[:1]
        if last and first:
            housemates = Person.objects.filter(household_id=person.household_id).exclude(id=person.id)
            for other in housemates:
                if other.id in new_ids and str(other.id) > str(person.id):
                    continue  # report each pair once
                if surname(other.full_name) == last and other.name_norm[:1] == first:
                    hits.append(
                        DuplicateHit(person, other.id, other.full_name, person.household_id, 100.0, True)
                    )
    return hits


def phone_neighbours(event, household: Household) -> list[tuple[uuid.UUID, str]]:
    """Other phone keys one digit apart: probably a typing mistake at a desk."""
    if household.key_type != Household.KeyType.PHONE:
        return []
    keys = dict(
        live_households(event)
        .filter(key_type=Household.KeyType.PHONE)
        .exclude(id=household.id)
        .values_list("id", "key")
    )
    if not keys:
        return []
    hits = process.extract(household.key, keys, scorer=Levenshtein.distance, score_cutoff=1, limit=5)
    return [(hid, key) for key, distance, hid in hits if distance == 1 and len(key) == len(household.key)]


def search_people(event, query: str, limit: int = 20) -> list[uuid.UUID]:
    """Fuzzy name search for the online search endpoint: "Kiris" still finds Chris."""
    norm = normalise_name(query)
    if not norm:
        return []
    rows = list(
        Person.objects.filter(event=event)
        .exclude(household__isnull=True)
        .values_list("household_id", "name_norm")
    )
    scored: dict[uuid.UUID, float] = {}
    query_tokens = norm.split()
    for household_id, name in rows:
        tokens = name.split()
        if not tokens:
            continue
        total = 0.0
        for token in query_tokens:
            best = 0.0
            for candidate in tokens:
                if candidate.startswith(token):
                    best = 100.0
                    break
                distance = Levenshtein.distance(token, candidate)
                allowed = 0 if len(token) <= 3 else 1 if len(token) <= 4 else 2
                if distance <= allowed:
                    best = max(best, 100.0 - 15 * distance)
            total += best
        score = total / len(query_tokens)
        if score >= 70:
            scored[household_id] = max(scored.get(household_id, 0.0), score)
    ranked = sorted(scored.items(), key=lambda item: -item[1])
    return [household_id for household_id, _ in ranked[:limit]]
