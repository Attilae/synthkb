from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, Field

T = TypeVar("T")


class Cited(BaseModel, Generic[T]):
    """A spec value and the manual page it came from."""

    value: T
    page: int = Field(ge=1)


class CvRange(BaseModel):
    name: str
    min_v: float
    max_v: float
    page: int = Field(ge=1)


class ItemSpecs(BaseModel):
    maker: Cited[str] | None = None
    name: Cited[str] | None = None
    kind: Cited[Literal["synth", "module", "other"]] | None = None
    hp: Cited[int] | None = None
    depth: Cited[float] | None = None
    current_plus_12v_ma: Cited[float] | None = None
    current_minus_12v_ma: Cited[float] | None = None
    current_plus_5v_ma: Cited[float] | None = None
    midi: Cited[str] | None = None
    cv_ranges: list[CvRange] | None = None
