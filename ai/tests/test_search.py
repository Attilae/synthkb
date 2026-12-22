import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from synthkb.api import create_app
from synthkb.database import get_session
from synthkb.embed import embedders_from_env
from synthkb.models import (
    EMBEDDING_DIMENSIONS,
    Chunk,
    Document,
    DocumentStatus,
    Item,
)
from synthkb.search import search_chunks
from tokens import SECRET, auth


def vector(*start: float) -> list[float]:
    return [*start, *[0.0] * (EMBEDDING_DIMENSIONS - len(start))]


class FakeEmbedder:
    def __init__(self) -> None:
        self.result: list[float] | Exception = vector(1)

    def embed_query(self, text: str) -> list[float]:
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


@pytest.fixture
def embedder() -> FakeEmbedder:
    return FakeEmbedder()


@pytest.fixture
def fallback() -> FakeEmbedder:
    """OpenAI. Down unless a test gives it a result."""
    fake = FakeEmbedder()
    fake.result = httpx.ConnectError("down")
    return fake


@pytest.fixture
def offline(embedder, fallback, monkeypatch) -> TestClient:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    app = create_app(lambda: None)
    app.dependency_overrides[embedders_from_env] = lambda: {
        "embedding": embedder,
        "openai_embedding": fallback,
    }
    app.dependency_overrides[get_session] = lambda: None
    return TestClient(app)


@pytest.fixture
def client(offline, engine) -> TestClient:
    def session():
        with Session(engine) as session:
            yield session

    offline.app.dependency_overrides[get_session] = session
    return offline


documents = 0


def add(engine, name: str, *chunks, status=DocumentStatus.PUBLISHED) -> int:
    """Store an item with one document. Each chunk is (text, embedding, OpenAI's)."""
    global documents
    documents += 1
    with Session(engine) as session:
        document = Document(
            item=Item(maker="Maker", name=name, kind="module"),
            sha256=f"{documents:064x}",
            uploaded_by="user_1",
            status=status,
            chunks=[
                Chunk(
                    position=n,
                    page=n + 1,
                    text=body,
                    embedding=embedding,
                    openai_embedding=openai[0] if openai else None,
                )
                for n, (body, embedding, *openai) in enumerate(chunks)
            ],
        )
        session.add(document)
        session.commit()
        return document.item_id


def find(client, q: str, **params):
    response = client.get("/search", params={"q": q, **params}, headers=auth())
    assert response.status_code == 200, response.text
    return response.json()


def texts(found) -> list[str]:
    return [result["text"] for result in found["results"]]


def test_search_needs_a_token(offline) -> None:
    assert offline.get("/search", params={"q": "x"}).status_code == 401


@pytest.mark.parametrize(
    "params",
    [{}, {"q": "  "}, {"q": "x" * 501}, {"q": "a\x00b"}, {"q": "x", "limit": 51}],
)
def test_bad_queries_are_refused(offline, params) -> None:
    response = offline.get("/search", params=params, headers=auth())
    assert response.status_code == 422


def test_results_cite_the_item_and_page(client, engine) -> None:
    item_id = add(
        engine, "Maths", ("Cover", vector(0, 1)), ("Rise time knob", vector(1))
    )
    found = find(client, "What does the rise knob do?")
    first = found["results"][0]
    assert first["item"] == {
        "id": item_id,
        "maker": "Maker",
        "name": "Maths",
        "kind": "module",
    }
    assert (first["page"], first["text"]) == (2, "Rise time knob")
    assert found["degraded"] is False


@pytest.mark.parametrize(
    "status", [s for s in DocumentStatus if s is not DocumentStatus.PUBLISHED]
)
def test_unpublished_chunks_are_never_found(client, engine, embedder, status) -> None:
    hidden = add(engine, "Hidden", ("secret envelope", vector(1)), status=status)
    assert find(client, "secret envelope")["results"] == []
    assert find(client, "secret envelope", item_id=hidden)["results"] == []
    add(engine, "Shown", ("public envelope", vector(0, 1)))
    assert texts(find(client, "secret envelope")) == ["public envelope"]
    embedder.result = httpx.ConnectError("down")
    assert texts(find(client, "secret envelope")) == ["public envelope"]


def test_withdrawing_a_document_hides_it_at_once(client, engine) -> None:
    add(engine, "Maths", ("envelope", vector(1)))
    assert texts(find(client, "envelope")) == ["envelope"]
    with engine.begin() as connection:
        connection.execute(text("UPDATE documents SET status = 'withdrawn'"))
    assert find(client, "envelope")["results"] == []


def test_a_chunk_found_both_ways_ranks_first(client, engine) -> None:
    add(
        engine,
        "Maths",
        ("oscillator", vector(1)),  # nearest vector, no matching word
        ("slew limiter", None),  # matching words, not in the vector results
        ("slew limiter circuit", vector(1, 0.1)),  # good at both
    )
    assert texts(find(client, "slew limiter"))[0] == "slew limiter circuit"


def test_a_question_matches_without_every_word(client, engine, embedder) -> None:
    embedder.result = httpx.ConnectError("down")
    add(
        engine,
        "Maths",
        ("Turn the rise knob to change the attack time.", None),
        ("The attack jack.", None),
        ("Power supply.", None),
    )
    found = find(client, "How do I lengthen the attack with the rise knob?")
    assert texts(found) == [
        "Turn the rise knob to change the attack time.",
        "The attack jack.",
    ]


def test_naming_an_item_ranks_its_manual_first(client, engine, embedder) -> None:
    embedder.result = httpx.ConnectError("down")
    add(engine, "Plaits", ("Set the rise time. Rise time, rise time.", None))
    add(engine, "Maths", ("The rise knob on channel 1.", None))
    question = "How do I set the rise time on Maths?"
    assert texts(find(client, question))[0] == "The rise knob on channel 1."


def test_different_words_beat_a_repeated_one(client, engine, embedder) -> None:
    embedder.result = httpx.ConnectError("down")
    add(
        engine,
        "Pam",
        ("step step step step step step", None),
        ("Euclidean patterns set the number of steps.", None),
    )
    assert texts(find(client, "euclidean steps"))[0].startswith("Euclidean")


def test_search_falls_back_to_text_when_embedding_fails(
    client, engine, embedder
) -> None:
    add(engine, "Maths", ("envelope", vector(1)), ("nothing", vector(1)))
    embedder.result = httpx.ReadTimeout("slow")
    found = find(client, "envelope")
    assert (texts(found), found["degraded"]) == (["envelope"], True)


@pytest.mark.parametrize("error", [httpx.ReadTimeout("slow"), RuntimeError("odd")])
def test_openai_answers_when_voyage_fails(
    client, engine, embedder, fallback, error
) -> None:
    # The same question points at a different chunk in each provider's vectors.
    add(
        engine,
        "Maths",
        ("voyage's", vector(1), vector(0, 1)),
        ("openai's", vector(0, 1), vector(1)),
        ("not embedded by openai", vector(1), None),
    )
    assert texts(find(client, "zzz"))[0] != "openai's"
    embedder.result, fallback.result = error, vector(1)
    found = find(client, "zzz")
    assert (texts(found), found["degraded"]) == (["openai's", "voyage's"], False)


def test_search_can_be_limited(client, engine) -> None:
    maths = add(engine, "Maths", ("envelope a", vector(1)), ("envelope b", vector(1)))
    add(engine, "Plaits", ("envelope c", vector(1)))
    assert len(find(client, "envelope")["results"]) == 3
    assert len(find(client, "envelope", limit=1)["results"]) == 1
    assert set(texts(find(client, "envelope", item_id=maths))) == {
        "envelope a",
        "envelope b",
    }


@pytest.mark.parametrize("q", ["the of and", "!!! & | ' \\ :*", "http://x.y/?a=1&b=2"])
def test_odd_queries_do_not_fail(client, engine, q) -> None:
    add(engine, "Maths", ("envelope", vector(1)))
    assert texts(find(client, q)) == ["envelope"]  # by vector only


@pytest.mark.parametrize("column", ["embedding", "openai_embedding"])
def test_unpublished_neighbours_do_not_crowd_out_results(engine, column) -> None:
    pending = DocumentStatus.PENDING_REVIEW
    near = [("draft", *[vector(1, n / 10_000)] * 2) for n in range(400)]
    add(engine, "Draft", *near, status=pending)
    add(engine, "Shown", ("public", *[vector(0.2, 1)] * 2))
    with Session(engine) as session:
        # Small tables are read in full; make Postgres use the vector index.
        for setting in ("enable_seqscan", "enable_sort", "enable_bitmapscan"):
            session.execute(text(f"SET LOCAL {setting} = off"))
        found = search_chunks(session, "zzz", (column, vector(1)))
    assert [result.text for result in found] == ["public"]
