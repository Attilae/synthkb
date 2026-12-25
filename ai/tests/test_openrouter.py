import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from synthkb.api import create_app
from synthkb.auth import current_admin
from synthkb.extract import ManualPage
from synthkb.openrouter import URL, OpenRouterExtractor, openrouter_from_env
from synthkb.specs import ItemSpecs

PAGES = [ManualPage(page=2, text="Maths. 20hp")]
SPECS = {"hp": {"value": 20, "page": 2}}


def answer(content: str = json.dumps(SPECS), finish_reason: str = "stop") -> dict:
    return {
        "model": "maker/second",
        "choices": [
            {"finish_reason": finish_reason, "message": {"content": content}}
        ],
        "usage": {"cost": 0.002},
    }


def extractor(status: int, body: dict, requests: list | None = None):
    def handle(request: httpx.Request) -> httpx.Response:
        if requests is not None:
            requests.append(request)
        return httpx.Response(status, json=body)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
    return OpenRouterExtractor(client, "key", ["maker/first", "maker/second"])


def test_the_request_names_the_models_and_keeps_data_private() -> None:
    requests: list[httpx.Request] = []
    result = asyncio.run(extractor(200, answer(), requests).extract(PAGES))
    assert result == (ItemSpecs.model_validate(SPECS), "maker/second", 0.002)

    [request] = requests
    assert str(request.url) == URL
    assert request.headers["Authorization"] == "Bearer key"
    body = json.loads(request.content)
    assert body["models"] == ["maker/first", "maker/second"]
    assert body["provider"] == {"require_parameters": True, "data_collection": "deny"}
    assert '<page number="2">' in body["messages"][1]["content"]


def test_the_schema_is_strict_everywhere() -> None:
    requests: list[httpx.Request] = []
    asyncio.run(extractor(200, answer(), requests).extract(PAGES))
    sent = json.loads(requests[0].content)["response_format"]["json_schema"]
    assert sent["strict"] is True
    schema = sent["schema"]
    assert set(schema["properties"]) == set(ItemSpecs.model_fields)
    for part in [schema, *schema["$defs"].values()]:
        assert part["required"] == list(part["properties"])
        assert part["additionalProperties"] is False
    # A property called "name" is kept, and unsupported keywords are not.
    assert "name" in schema["$defs"]["CvRange"]["properties"]
    assert not {'"default"', '"minimum"', '"title"'} & set(
        json.dumps(schema).replace(":", " ").split()
    )


@pytest.mark.parametrize(
    ("status", "body"),
    [
        (402, {"error": {"code": 402, "message": "no credits"}}),
        (200, {"error": {"code": 502, "message": "provider died"}}),
        (200, answer("", "length")),
        (200, answer('{"hp": ')),
        (200, answer('{"hp": {"value": "wide", "page": 2}}')),
    ],
)
def test_failures_are_a_clean_error(status, body) -> None:
    app = create_app(lambda: extractor(status, body))
    app.dependency_overrides[current_admin] = lambda: None
    client = TestClient(app)
    pages = [page.model_dump() for page in PAGES]
    response = client.post("/extract-specs", json={"pages": pages})
    assert response.status_code == 502
    assert response.json() == {"detail": {"error": "provider_failed"}}


def test_a_key_is_required(monkeypatch) -> None:
    openrouter_from_env.cache_clear()
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="OPENROUTER_API_KEY"):
        openrouter_from_env()
