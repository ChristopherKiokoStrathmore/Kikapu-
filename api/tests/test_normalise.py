import pytest

from apps.registry.normalise import (
    InvalidPhone,
    is_church_id,
    mask_phone,
    normalise_name,
    normalise_phone,
    surname_initial,
)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("0712345678", "+254712345678"),
        ("0712 345 678", "+254712345678"),
        ("0712-345-678", "+254712345678"),
        ("+254 712 345 678", "+254712345678"),
        ("254712345678", "+254712345678"),
        ("712345678", "+254712345678"),
        ("0112345678", "+254112345678"),
        ("00254712345678", "+254712345678"),
        ("+447700900123", "+447700900123"),
    ],
)
def test_kenyan_numbers_become_e164(raw, expected):
    assert normalise_phone(raw) == expected


@pytest.mark.parametrize("raw", ["", "07123", "0812345678", "07123456789", "07I2345678", "+254812345678"])
def test_bad_numbers_are_refused(raw):
    with pytest.raises(InvalidPhone):
        normalise_phone(raw)


def test_names_are_lowercased_without_accents_or_punctuation():
    assert normalise_name("  Mary-Ann   Wanjirú ") == "mary ann wanjiru"
    assert normalise_name("O'Brien, John") == "obrien john"


def test_helpers():
    assert surname_initial("Mary Wanjiru") == "W"
    assert mask_phone("+254712345678") == "*****678"
    assert is_church_id("D3-017")
    assert not is_church_id("D3017")
