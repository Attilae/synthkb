import pytest
from sqlalchemy.orm import Session

from synthkb.models import Document, DocumentStatus, Item
from synthkb.rack import (
    Pick,
    Rack,
    RackModule,
    UnknownItems,
    check_rack,
    load_modules,
)

FIELDS = ("hp", "current_plus_12v_ma", "current_minus_12v_ma", "current_plus_5v_ma")


def module(name="Maths", hp=20, plus=60, minus=50, five=0, quantity=1) -> RackModule:
    values = zip(FIELDS, (hp, plus, minus, five), strict=True)
    return RackModule(
        item_id=1,
        name=name,
        quantity=quantity,
        document_id=1,
        **{
            field: None if value is None else {"value": value, "page": 1}
            for field, value in values
        },
    )


def width(modules, *row_hp):
    return check_rack(modules, Rack(row_hp=list(row_hp))).width_hp


def power(modules, **supply):
    return {row.rail: row for row in check_rack(modules, Rack(**supply)).power_ma}


def test_totals_count_every_copy_and_the_limit_itself_fits() -> None:
    modules = [module(quantity=2), module("Pam", hp=8, plus=60.5, minus=10)]
    found = width(modules, 48)
    assert (found.status, found.used, found.available) == ("fits", 48, 48)
    rails = power(modules, plus_12v_ma=180.5, minus_12v_ma=109, plus_5v_ma=0)
    assert (rails["+12V"].status, rails["+12V"].used) == ("fits", 180.5)
    assert (rails["-12V"].status, rails["-12V"].used) == ("does_not_fit", 110)
    assert rails["+5V"].status == "fits"


def test_a_value_that_is_not_stated_is_never_zero() -> None:
    modules = [module(), module("Pam", hp=None, five=None)]
    found = width(modules, 84)
    assert (found.status, found.not_stated, found.rows) == ("unknown", ["Pam"], None)
    rails = power(modules, plus_12v_ma=500, plus_5v_ma=500)
    assert rails["+12V"].status == "fits"
    assert (rails["+5V"].status, rails["+5V"].not_stated) == ("unknown", ["Pam"])


def test_too_much_is_certain_even_when_a_value_is_missing() -> None:
    modules = [module(plus=600), module("Pam", plus=None)]
    assert power(modules, plus_12v_ma=500)["+12V"].status == "does_not_fit"


def test_a_negative_current_does_not_lower_the_total() -> None:
    modules = [module(minus=-50), module(minus=50)]
    assert power(modules, minus_12v_ma=99)["-12V"].status == "does_not_fit"


def test_without_limits_there_are_only_totals() -> None:
    report = check_rack([module()], Rack())
    checks = [report.width_hp, *report.power_ma]
    assert {check.status for check in checks} == {"not_checked"}
    assert [check.used for check in checks] == [20, 60, 50, 0]


def test_a_module_cannot_be_split_over_two_rows() -> None:
    wide = [module(name, hp=30) for name in "ABC"]
    found = width(wide, 50, 50)
    assert (found.status, found.used, found.not_stated) == ("unknown", 90, [])
    assert width([module(hp=60)], 50, 50).status == "does_not_fit"


def test_modules_are_placed_in_rows() -> None:
    modules = [module(name, hp=hp) for name, hp in zip("ABCD", (10, 40, 44, 74))]
    found = width(modules, 84, 84)
    assert (found.status, found.rows) == ("fits", [["D", "A"], ["C", "B"]])


def add(session, name, specs=None, status=DocumentStatus.PUBLISHED) -> int:
    document = Document(
        item=Item(maker="Make Noise", name=name, kind="module"),
        sha256=f"{abs(hash(name)):064x}",
        uploaded_by="user_1",
        status=status,
    )
    session.add(document)
    session.flush()
    if specs:
        document.item.specs = specs
        document.item.specs_document_id = document.id
        document.item.specs_verified_by = "admin_1"
        session.flush()
    return document.item_id


def test_only_confirmed_specs_of_published_manuals_count(session: Session) -> None:
    specs = {"hp": {"value": 20, "page": 3}}
    maths = add(session, "Maths", specs)
    unchecked = add(session, "Morphagene")
    withdrawn = add(session, "Phonogene", specs, DocumentStatus.WITHDRAWN)

    picks = [Pick(item_id=n) for n in (maths, unchecked, maths)]
    first, second = load_modules(session, picks)
    assert (first.name, first.quantity) == ("Make Noise Maths", 2)
    assert (first.hp.value, first.hp.page) == (20, 3)
    assert first.document_id is not None
    assert (second.hp, second.document_id) == (None, None)

    with pytest.raises(UnknownItems) as caught:
        load_modules(session, [Pick(item_id=n) for n in (maths, withdrawn, 999_999)])
    assert caught.value.item_ids == [withdrawn, 999_999]
