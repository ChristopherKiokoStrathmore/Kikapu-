"""Normalise before comparing (brief section 8)."""

import hashlib
import hmac
import re
import unicodedata

_SEPARATORS = re.compile(r"[\s\-().]")
_APOSTROPHES = re.compile("['\u2019\u2018`]")  # straight and curly apostrophes, backtick
_PUNCTUATION = re.compile(r"[^\w\s]|_")
_SPACES = re.compile(r"\s+")
CHURCH_ID_RE = re.compile(r"^[A-Z0-9]{1,3}-\d{3,4}$")


class InvalidPhone(ValueError):
    pass


def normalise_phone(raw: str | None) -> str:
    """Kenyan numbers to E.164: 07xx and 01xx become +2547xx and +2541xx; spaces and dashes go."""
    text = _SEPARATORS.sub("", str(raw or ""))
    if not text:
        raise InvalidPhone("Phone number is empty.")
    if text.startswith("00"):
        text = "+" + text[2:]
    if text.startswith("+"):
        digits = text[1:]
        if not digits.isdigit():
            raise InvalidPhone("Phone number has letters in it.")
        if not digits.startswith("254"):
            if 8 <= len(digits) <= 15:
                return "+" + digits  # another country: keep as given
            raise InvalidPhone("Phone number is too short or too long.")
        national = digits[3:]
    elif not text.isdigit():
        raise InvalidPhone("Phone number has letters in it.")
    elif text.startswith("254") and len(text) == 12:
        national = text[3:]
    elif text.startswith("0") and len(text) == 10:
        national = text[1:]
    elif len(text) == 9:
        national = text
    else:
        raise InvalidPhone("Phone number is too short or too long.")
    if len(national) != 9 or national[0] not in "17":
        raise InvalidPhone("Kenyan mobile numbers start 07 or 01 and have 10 digits.")
    return "+254" + national


def try_normalise_phone(raw: str | None) -> str | None:
    try:
        return normalise_phone(raw)
    except InvalidPhone:
        return None


def normalise_name(raw: str | None) -> str:
    """Lower case, accents and punctuation removed, spaces collapsed."""
    text = unicodedata.normalize("NFKD", raw or "")
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = _APOSTROPHES.sub("", text.lower())
    text = _PUNCTUATION.sub(" ", text)
    return _SPACES.sub(" ", text).strip()


def clean_display_name(raw: str | None) -> str:
    return _SPACES.sub(" ", (raw or "").strip())


def surname(full_name: str | None) -> str:
    tokens = normalise_name(full_name).split()
    return tokens[-1] if tokens else ""


def surname_initial(full_name: str | None) -> str:
    last = surname(full_name)
    return last[0].upper() if last and last[0].isalpha() else ""


def national(e164: str) -> str:
    """+254712345678 -> 0712345678."""
    return "0" + e164[4:] if e164.startswith("+254") else e164.lstrip("+")


def mask_phone(e164: str | None) -> str:
    return f"*****{e164[-3:]}" if e164 else ""


def key_hash(secret: str, e164: str) -> str:
    """HMAC of a phone number with the event secret, so a lorry phone can match a typed number offline."""
    return hmac.new(secret.encode(), e164.encode(), hashlib.sha256).hexdigest()[:32]


def is_church_id(value: str) -> bool:
    return bool(CHURCH_ID_RE.match(value or ""))
