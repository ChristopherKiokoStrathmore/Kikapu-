import re

_PART = re.compile(r"\d+")


def parse_version(value: str | None) -> tuple[int, int, int]:
    parts = [int(p) for p in _PART.findall(value or "")][:3]
    while len(parts) < 3:
        parts.append(0)
    return parts[0], parts[1], parts[2]


def is_older(version: str | None, minimum: str | None) -> bool:
    if not version or not minimum:
        return False
    return parse_version(version) < parse_version(minimum)
