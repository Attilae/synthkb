import pytest
from pydantic import ValidationError

from synthkb.specs import ItemSpecs


def test_cited_value_keeps_its_page() -> None:
    specs = ItemSpecs.model_validate(
        {
            "maker": {"value": "Make Noise", "page": 1},
            "name": {"value": "Maths", "page": 1},
            "kind": {"value": "module", "page": 1},
            "hp": {"value": 20, "page": 1},
            "depth": {"value": 25, "page": 2},
            "current_plus_12v_ma": {"value": 60, "page": 2},
            "current_minus_12v_ma": {"value": 10, "page": 2},
            "current_plus_5v_ma": None,
            "midi": None,
            "cv_ranges": [
                {"name": "signal", "min_v": -10, "max_v": 10, "page": 3},
            ],
        }
    )

    assert specs.hp is not None
    assert specs.hp.value == 20
    assert specs.hp.page == 1
    assert specs.current_plus_5v_ma is None
    assert specs.midi is None
    assert specs.cv_ranges is not None
    assert specs.cv_ranges[0].page == 3


def test_omitted_fields_are_null() -> None:
    specs = ItemSpecs()

    assert specs.maker is None
    assert specs.hp is None
    assert specs.cv_ranges is None


def test_value_without_a_page_is_rejected() -> None:
    with pytest.raises(ValidationError):
        ItemSpecs.model_validate({"hp": {"value": 20}})


def test_bare_value_is_rejected() -> None:
    with pytest.raises(ValidationError):
        ItemSpecs.model_validate({"hp": 20})
