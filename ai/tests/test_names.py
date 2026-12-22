import pytest

from synthkb.names import corrected, edits


@pytest.mark.parametrize(
    ("a", "b", "count"),
    [("maths", "maths", 0), ("mahts", "maths", 1), ("math", "maths", 1), ("", "ab", 2)],
)
def test_edits(a, b, count) -> None:
    assert edits(a, b) == edits(b, a) == count


@pytest.mark.parametrize(
    ("text", "name"),
    [
        ("how heavy is the syntact?", "Syntakt"),
        ("the micro freak keyboard", "MicroFreak"),
        ("pamelas pro workuot tempo", "Pamela's PRO Workout"),
        ("disting mk 4 power", "disting mk4"),
        ("tuning a mini moog model d", "Minimoog Model D"),
        ("what does mahts do", "Maths"),
    ],
)
def test_misspelled_names_are_found(text, name) -> None:
    assert name in corrected(text, [name])


@pytest.mark.parametrize(
    ("text", "name"),
    [
        ("disting mk3 power", "disting mk4"),
        ("sp-303 pads", "SP-404"),
        ("arturia minifreak voices", "MicroFreak"),
        ("the signal paths", "Maths"),
        ("which match", "Maths"),
        ("an m4 screw", "M8"),
        ("a mimeophon", "Morphagene"),
        ("", "Maths"),
    ],
)
def test_other_products_and_words_are_not(text, name) -> None:
    assert corrected(text, [name]) is None


def test_only_the_name_is_corrected() -> None:
    names = ["Digitakt", "Syntakt"]
    assert corrected("How heavy is the Syntact?", names) == "How heavy is the Syntakt?"
    assert corrected("Syntact - its I/O?", names) == "Syntakt its I/O?"
