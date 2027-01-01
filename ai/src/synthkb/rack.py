"""Does a set of modules fit a case and its power supply? Plain arithmetic, no model.

Only specs an admin confirmed count. A value the manual does not state is never
taken for zero: the check then says `unknown` and names the module.
"""

import math
from collections.abc import Iterable
from typing import Annotated, Literal

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from synthkb.catalog import confirmed_specs
from synthkb.models import Document, DocumentStatus, Item
from synthkb.specs import Cited, ItemSpecs

# `not_checked`: the size of the case or supply was not given, so this is only a total.
Status = Literal["fits", "does_not_fit", "unknown", "not_checked"]
Rail = Literal["+12V", "-12V", "+5V"]

RAILS: dict[Rail, str] = {
    "+12V": "current_plus_12v_ma",
    "-12V": "current_minus_12v_ma",
    "+5V": "current_plus_5v_ma",
}

Milliamps = Annotated[float, Field(ge=0, le=100_000, allow_inf_nan=False)]


class Pick(BaseModel):
    item_id: int
    quantity: int = Field(default=1, ge=1, le=20)


class Rack(BaseModel):
    """The case and its supply. Leave out what is not known."""

    row_hp: list[Annotated[int, Field(ge=1, le=1000)]] | None = Field(
        default=None,
        min_length=1,
        max_length=20,
        description="Width of each row in HP. Two rows of 104 HP are [104, 104].",
    )
    plus_12v_ma: Milliamps | None = None
    minus_12v_ma: Milliamps | None = Field(
        default=None, description="As a positive number."
    )
    plus_5v_ma: Milliamps | None = None


class RackModule(BaseModel):
    item_id: int
    name: str
    quantity: int
    # The manual that the page numbers of the specs belong to.
    document_id: int | None
    hp: Cited[int] | None
    current_plus_12v_ma: Cited[float] | None
    current_minus_12v_ma: Cited[float] | None
    current_plus_5v_ma: Cited[float] | None


class Check(BaseModel):
    status: Status
    # Without the modules in `not_stated`, so the real total can be higher.
    used: float
    available: float | None
    not_stated: list[str]


class WidthCheck(Check):
    # One way to place the modules, if there is one.
    rows: list[list[str]] | None


class PowerCheck(Check):
    rail: Rail


class RackReport(BaseModel):
    width_hp: WidthCheck
    power_ma: list[PowerCheck]
    modules: list[RackModule]


class UnknownItems(Exception):
    def __init__(self, item_ids: list[int]) -> None:
        self.item_ids = item_ids
        super().__init__(f"no published item with id {', '.join(map(str, item_ids))}")


def load_modules(
    session: Session, picks: Iterable[Pick], missing_ok: bool = False
) -> list[RackModule]:
    """The picks in their order, the same item only once.

    Raises UnknownItems, or with missing_ok keeps items without a published manual as
    modules that nothing is known about, so that no total looks complete.
    """
    quantities: dict[int, int] = {}
    for pick in picks:
        quantities[pick.item_id] = quantities.get(pick.item_id, 0) + pick.quantity
    published: dict[int, set[int]] = {}
    for item_id, document_id in session.execute(
        select(Document.item_id, Document.id).where(
            Document.item_id.in_(quantities),
            Document.status == DocumentStatus.PUBLISHED,
        )
    ):
        published.setdefault(item_id, set()).add(document_id)
    missing = [item_id for item_id in quantities if item_id not in published]
    if missing and not missing_ok:
        raise UnknownItems(missing)
    items = {
        item.id: item
        for item in session.scalars(select(Item).where(Item.id.in_(quantities)))
    }
    modules = []
    for item_id, quantity in quantities.items():
        if item_id not in published:
            modules.append(
                RackModule(
                    item_id=item_id,
                    # Anyone can check a rack, so the real name must not come out.
                    name=f"Item {item_id}, no longer available",
                    quantity=quantity,
                    document_id=None,
                    hp=None,
                    **dict.fromkeys(RAILS.values()),
                )
            )
            continue
        item = items[item_id]
        confirmed = confirmed_specs(item, published[item_id])
        specs = confirmed or ItemSpecs()
        modules.append(
            RackModule(
                item_id=item_id,
                name=f"{item.maker} {item.name}",
                quantity=quantity,
                document_id=item.specs_document_id if confirmed else None,
                hp=specs.hp,
                **{field: getattr(specs, field) for field in RAILS.values()},
            )
        )
    return modules


def add_up(modules: list[RackModule], field: str) -> tuple[float, list[str]]:
    """The total of the stated values, and the modules without one."""
    used, not_stated = [], []
    for module in modules:
        cited: Cited[float] | None = getattr(module, field)
        if cited is None:
            not_stated.append(module.name)
        else:
            # Some manuals print the current at -12V as a negative number.
            used.append(abs(cited.value) * module.quantity)
    return round(math.fsum(used), 3), not_stated


def compare(used: float, available: float | None, not_stated: list[str]) -> Status:
    if available is None:
        return "not_checked"
    if used > available:  # what is not stated could only make it worse
        return "does_not_fit"
    return "unknown" if not_stated else "fits"


def place(widths: list[tuple[str, int]], row_hp: list[int]) -> list[list[str]] | None:
    """Widest first, each in the fullest row that has room for it.

    None does not prove that there is no other way, unless there is one row.
    """
    free = list(row_hp)
    rows: list[list[str]] = [[] for _ in row_hp]
    for name, width in sorted(widths, key=lambda module: -module[1]):
        options = [row for row, space in enumerate(free) if space >= width]
        if not options:
            return None
        row = min(options, key=lambda each: free[each])
        free[row] -= width
        rows[row].append(name)
    return rows


def check_width(modules: list[RackModule], row_hp: list[int] | None) -> WidthCheck:
    used, not_stated = add_up(modules, "hp")
    available = sum(row_hp) if row_hp else None
    status = compare(used, available, not_stated)
    rows = None
    if row_hp and status != "does_not_fit":
        widths = [
            (module.name, abs(module.hp.value))
            for module in modules
            if module.hp is not None
            for _ in range(module.quantity)
        ]
        if any(width > max(row_hp) for _, width in widths):
            status = "does_not_fit"
        elif (placed := place(widths, row_hp)) is None:
            status = "unknown"
        elif status == "fits":
            rows = placed
    return WidthCheck(
        status=status, used=used, available=available, not_stated=not_stated, rows=rows
    )


def check_rack(modules: list[RackModule], rack: Rack) -> RackReport:
    supply: dict[Rail, float | None] = {
        "+12V": rack.plus_12v_ma,
        "-12V": rack.minus_12v_ma,
        "+5V": rack.plus_5v_ma,
    }
    power = []
    for rail, field in RAILS.items():
        used, not_stated = add_up(modules, field)
        power.append(
            PowerCheck(
                rail=rail,
                status=compare(used, supply[rail], not_stated),
                used=used,
                available=supply[rail],
                not_stated=not_stated,
            )
        )
    return RackReport(
        width_hp=check_width(modules, rack.row_hp), power_ma=power, modules=modules
    )
