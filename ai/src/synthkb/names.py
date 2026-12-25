"""Recognising item names in what people type, misspelled ones too."""

import re
from collections.abc import Iterable
from typing import Annotated

from pydantic import AfterValidator, StringConstraints


def has_letters(text: str) -> str:
    """Names of only punctuation would all look the same."""
    if not any(character.isalnum() for character in text):
        raise ValueError("needs a letter or digit")
    return text


Name = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=100,
        pattern=r"^[^\x00-\x1f\x7f]+$",
    ),
    AfterValidator(has_letters),
]


def plain(text: str) -> str:
    """So "Pamelas pro workout" is recognised as "Pamela's PRO Workout"."""
    words = re.sub(r"[^\w\s]|_", "", text.lower()).split()
    return f" {' '.join(words)} "


def edits(a: str, b: str) -> int:
    """Letters to add, drop, change or swap with a neighbour to get from a to b."""
    before: list[int] = []
    row = list(range(len(b) + 1))
    for i, left in enumerate(a, start=1):
        previous, before, row = before, row, [i]
        for j, right in enumerate(b, start=1):
            cost = min(before[j] + 1, row[-1] + 1, before[j - 1] + (left != right))
            if i > 1 and j > 1 and left == b[j - 2] and a[i - 2] == right:
                cost = min(cost, previous[j - 2] + 1)
            row.append(cost)
    return row[-1]


def is_misspelling(typed: str, name: str) -> bool:
    """Both without spaces. Careful, because many products have similar names."""
    if typed == name:
        return len(name) >= 3
    # mk3 is not a misspelling of mk4, and short words are often other words.
    if len(name) < 5 or typed[:1] != name[:1]:
        return False
    if re.findall(r"\d+", typed) != re.findall(r"\d+", name):
        return False
    return edits(typed, name) <= (1 if len(name) < 9 else 2)


def corrected(text: str, names: Iterable[str]) -> str | None:
    """The text with a misspelled name put right, or None if there is none."""
    # Punctuation on its own is not a word; the rest stays as it was typed.
    typed = [word for word in text.split() if plain(word).strip()]
    words = [plain(word).strip() for word in typed]
    for name in names:
        parts = plain(name).split()
        # One word more or less, for "micro freak" and "drumbrute impact".
        for size in range(max(1, len(parts) - 1), len(parts) + 2):
            for start in range(len(words) - size + 1):
                end = start + size
                if is_misspelling("".join(words[start:end]), "".join(parts)):
                    mark = re.search(r"[?!.,;:]*$", typed[end - 1]).group()
                    return " ".join([*typed[:start], name + mark, *typed[end:]])
    return None
