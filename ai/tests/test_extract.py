from fastapi.testclient import TestClient

from synthkb.api import REQUIRED_SETTINGS, create_app
from synthkb.auth import current_admin
from synthkb.extract import ManualPage
from tokens import SECRET, auth


MATHS_PAGES = [
    {"page": 1, "text": "Maths"},
    {
        "page": 2,
        "text": (
            "Make Noise Maths. Width: 20hp. Depth: 25mm. "
            "Power: +12V 60mA, -12V 10mA. Signal I/O: -10V to +10V."
        ),
    },
]

MATHS_SPECS = {
    "maker": {"value": "Make Noise", "page": 2},
    "name": {"value": "Maths", "page": 1},
    "kind": {"value": "module", "page": 2},
    "hp": {"value": 20, "page": 2},
    "depth": {"value": 25, "page": 2},
    "current_plus_12v_ma": {"value": 60, "page": 2},
    "current_minus_12v_ma": {"value": 10, "page": 2},
    "current_plus_5v_ma": None,
    "midi": None,
    "cv_ranges": [
        {"name": "signal", "min_v": -10, "max_v": 10, "page": 2},
    ],
}


class FakeExtractor:
    def __init__(
        self,
        result: object | None = None,
        *,
        error: Exception | None = None,
    ) -> None:
        self.result = result
        self.error = error
        self.pages: list[ManualPage] | None = None

    async def extract_specs(self, pages: list[ManualPage]) -> object:
        self.pages = pages
        if self.error is not None:
            raise self.error
        return self.result


def client_for(extractor: FakeExtractor) -> TestClient:
    app = create_app(lambda: extractor)
    app.dependency_overrides[current_admin] = lambda: None
    return TestClient(app)


def test_health_needs_every_required_setting(monkeypatch) -> None:
    client = TestClient(create_app(lambda: FakeExtractor(MATHS_SPECS)))
    for name in REQUIRED_SETTINGS:
        monkeypatch.setenv(name, "set")
    assert client.get("/health").status_code == 200
    monkeypatch.delenv("S3_BUCKET")
    assert client.get("/health").status_code == 503


def test_extract_specs_is_for_admins(monkeypatch) -> None:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    client = TestClient(create_app(lambda: FakeExtractor(MATHS_SPECS)))
    body = {"pages": MATHS_PAGES}
    assert client.post("/extract-specs", json=body).status_code == 401
    response = client.post("/extract-specs", json=body, headers=auth())
    assert response.status_code == 403


def test_extract_specs_returns_validated_item_specs() -> None:
    extractor = FakeExtractor(MATHS_SPECS)
    response = client_for(extractor).post(
        "/extract-specs", json={"pages": MATHS_PAGES}
    )

    assert response.status_code == 200
    assert response.json() == MATHS_SPECS
    assert extractor.pages is not None
    assert [page.page for page in extractor.pages] == [1, 2]


def test_extract_specs_keeps_missing_fields_null() -> None:
    response = client_for(FakeExtractor({"name": {"value": "Maths", "page": 1}})).post(
        "/extract-specs",
        json={"pages": [{"page": 1, "text": "Maths"}]},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["name"] == {"value": "Maths", "page": 1}
    assert body["hp"] is None
    assert body["midi"] is None
    assert body["cv_ranges"] is None


def test_extract_specs_rejects_a_value_without_a_page() -> None:
    response = client_for(FakeExtractor({"hp": {"value": 20}})).post(
        "/extract-specs",
        json={"pages": MATHS_PAGES},
    )

    assert response.status_code == 422
    assert response.json() == {"detail": {"error": "invalid_specs"}}


def test_extract_specs_rejects_a_page_that_was_not_sent() -> None:
    response = client_for(
        FakeExtractor({"hp": {"value": 20, "page": 9}})
    ).post("/extract-specs", json={"pages": MATHS_PAGES})

    assert response.status_code == 422
    assert response.json() == {"detail": {"error": "invalid_specs"}}


def test_extract_specs_provider_failure_is_a_clean_error() -> None:
    response = client_for(
        FakeExtractor(error=RuntimeError("secret upstream body"))
    ).post("/extract-specs", json={"pages": MATHS_PAGES})

    assert response.status_code == 502
    assert response.json() == {"detail": {"error": "provider_failed"}}
    assert "secret upstream body" not in response.text
