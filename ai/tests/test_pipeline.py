"""Parsing, chunking, storage and embedding. None of these need Postgres."""

import io
import json
import signal

import boto3
import httpx
import pytest
from moto import mock_aws

from pdfs import write_pdf
from synthkb import cli, parse
from synthkb.chunk import MAX_CHARACTERS, OVERLAP, Chunking, chunk_pages, split_text
from synthkb.embed import (
    BATCH_SIZE,
    OpenAIEmbedder,
    VoyageEmbedder,
    embedders_from_env,
)
from synthkb.extract import ManualPage
from synthkb.models import EMBEDDING_DIMENSIONS
from synthkb.parse import ParseError, parse_pdf
from synthkb.storage import S3Storage, storage_from_env


def pdf_bytes(tmp_path, pages) -> bytes:
    write_pdf(tmp_path / "manual.pdf", pages)
    return (tmp_path / "manual.pdf").read_bytes()


def test_parse_keeps_page_numbers_and_skips_empty_pages(tmp_path) -> None:
    assert parse_pdf(pdf_bytes(tmp_path, ["Oscillator", None, "Filter"])) == [
        ManualPage(page=1, text="Oscillator"),
        ManualPage(page=3, text="Filter"),
    ]


def test_parse_rejects_a_file_that_only_looks_like_a_pdf() -> None:
    with pytest.raises(ParseError, match="could not be read"):
        parse_pdf(b"%PDF-1.7 not really")


def test_parse_reports_scans(tmp_path) -> None:
    with pytest.raises(ParseError, match="OCR"):
        parse_pdf(pdf_bytes(tmp_path, [None]))


def test_parse_stops_a_slow_file(tmp_path) -> None:
    with pytest.raises(ParseError, match="too long"):
        parse_pdf(pdf_bytes(tmp_path, ["x"]), timeout=0.001)


def test_parse_limits_pages_and_text(tmp_path, monkeypatch) -> None:
    data = pdf_bytes(tmp_path, ["one", "two"])
    monkeypatch.setattr(parse, "MAX_PAGES", 1)
    with pytest.raises(ParseError, match="2 pages"):
        parse.read_pages(data)
    monkeypatch.setattr(parse, "MAX_PAGES", 2)
    monkeypatch.setattr(parse, "MAX_CHARACTERS", 4)
    with pytest.raises(ParseError, match="too much text"):
        parse.read_pages(data)


def test_clean_drops_characters_postgres_cannot_store() -> None:
    assert parse.clean(" a\x00b\ud800c ") == "abc"


def test_split_keeps_every_word_and_the_size_limit() -> None:
    words = [f"word{number}" for number in range(2000)]
    parts = split_text(" ".join(words))
    assert max(map(len, parts)) <= MAX_CHARACTERS
    assert {word for part in parts for word in part.split()} == set(words)
    first, second = parts[0].split(), parts[1].split()
    assert second[0] in first and first[-1] in second


def test_split_handles_text_without_spaces() -> None:
    parts = split_text("x" * 4000)
    assert parts[0] + "".join(part[OVERLAP:] for part in parts[1:]) == "x" * 4000


@pytest.mark.parametrize(("characters", "overlap"), [(300, 0), (300, 75), (3000, 750)])
def test_split_follows_the_chosen_sizes(characters, overlap) -> None:
    chunking = Chunking(characters=characters, overlap=overlap)
    words = [f"word{number}." for number in range(2000)]
    parts = split_text(" ".join(words), chunking)
    assert characters / 2 < max(map(len, parts)) <= characters
    assert {word for part in parts for word in part.split()} == set(words)
    if not overlap:
        assert " ".join(parts) == " ".join(words)


def test_chunks_never_span_pages() -> None:
    pages = [ManualPage(page=1, text="a"), ManualPage(page=2, text="b " * 1000)]
    assert [chunk.page for chunk in chunk_pages(pages)] == [1, 2, 2]


def test_s3_storage_round_trips(monkeypatch) -> None:
    for name in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        monkeypatch.setenv(name, "test")
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    with mock_aws():
        client = boto3.client("s3", region_name="us-east-1")
        client.create_bucket(Bucket="manuals")
        storage = S3Storage(client, "manuals")
        storage.put("documents/x.pdf", io.BytesIO(b"%PDF-"))
        assert storage.get("documents/x.pdf") == b"%PDF-"
        assert storage.exists("documents/x.pdf")
        storage.delete("documents/x.pdf")
        storage.delete("documents/x.pdf")
        assert not storage.exists("documents/x.pdf")


@pytest.mark.parametrize(
    ("style", "address"),
    [("", "https://s3.test/manuals/a.pdf"), ("virtual", "https://manuals.s3.test/a.pdf")],
)
def test_the_bucket_can_be_in_the_path_or_the_host(monkeypatch, style, address) -> None:
    for name in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        monkeypatch.setenv(name, "test")
    monkeypatch.setenv("AWS_DEFAULT_REGION", "auto")
    monkeypatch.setenv("S3_BUCKET", "manuals")
    monkeypatch.setenv("S3_ENDPOINT_URL", "https://s3.test")
    monkeypatch.setenv("S3_ADDRESSING_STYLE", style)
    client = storage_from_env.__wrapped__()._client
    params = {"Bucket": "manuals", "Key": "a.pdf"}
    url = client.generate_presigned_url("get_object", Params=params)
    assert url.split("?")[0] == address


def test_the_worker_finishes_its_job_before_it_stops(monkeypatch) -> None:
    finished = []

    def job(*_: object) -> bool:
        signal.raise_signal(signal.SIGTERM)
        finished.append(True)
        return True

    for name in ("get_engine", "storage_from_env", "embedders_from_env"):
        monkeypatch.setattr(cli, name, lambda: None)
    monkeypatch.setattr(cli, "specs_reader", lambda *_: None)
    monkeypatch.setattr(cli, "fill_embeddings", lambda *_: iter(()))
    monkeypatch.setattr(cli, "forget_addresses", lambda *_: None)
    monkeypatch.setattr(cli, "forget_calls", lambda *_: None)
    monkeypatch.setattr("synthkb.research_runs.forget_runs", lambda *_: None)
    monkeypatch.setattr(cli, "run_next_job", job)
    before = signal.getsignal(signal.SIGTERM)
    try:
        cli.worker()
    finally:
        signal.signal(signal.SIGTERM, before)
    assert finished == [True]


def voyage(handler) -> VoyageEmbedder:
    return VoyageEmbedder(httpx.Client(transport=httpx.MockTransport(handler)), "key")


def test_voyage_batches_and_keeps_order() -> None:
    sizes = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert request.headers["authorization"] == "Bearer key"
        assert body["input_type"] == "document"
        assert body["output_dimension"] == EMBEDDING_DIMENSIONS
        sizes.append(len(body["input"]))
        rows = [
            {"index": index, "embedding": [float(text)]}
            for index, text in enumerate(body["input"])
        ]
        return httpx.Response(200, json={"data": rows[::-1]})

    texts = [str(number) for number in range(BATCH_SIZE + 2)]
    vectors = voyage(handler).embed_documents(texts)
    assert vectors == [[float(text)] for text in texts]
    assert sizes == [BATCH_SIZE, 2]


def test_voyage_embeds_questions_as_queries() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert (body["input"], body["input_type"]) == (["rise time"], "query")
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0]}]})

    assert voyage(handler).embed_query("rise time") == [1.0]


def test_voyage_rejects_missing_embeddings() -> None:
    embedder = voyage(lambda _: httpx.Response(200, json={"data": []}))
    with pytest.raises(RuntimeError, match="one embedding per text"):
        embedder.embed_documents(["a"])


def test_openai_batches_and_asks_for_our_dimensions() -> None:
    sizes = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert request.url == "https://api.openai.com/v1/embeddings"
        assert request.headers["authorization"] == "Bearer key"
        assert body["dimensions"] == EMBEDDING_DIMENSIONS
        assert "input_type" not in body
        sizes.append(len(body["input"]))
        rows = [
            {"index": index, "embedding": [float(text)]}
            for index, text in enumerate(body["input"])
        ]
        return httpx.Response(200, json={"data": rows[::-1]})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    embedder = OpenAIEmbedder(client, "key")
    texts = [str(number) for number in range(BATCH_SIZE + 2)]
    assert embedder.embed_documents(texts) == [[float(text)] for text in texts]
    assert sizes == [BATCH_SIZE, 2]
    assert embedder.embed_query("7") == [7.0]


def test_voyage_is_required_and_openai_is_optional(monkeypatch) -> None:
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "key")
    with pytest.raises(RuntimeError, match="VOYAGE_API_KEY"):
        embedders_from_env.__wrapped__()
    monkeypatch.setenv("VOYAGE_API_KEY", "key")
    assert list(embedders_from_env.__wrapped__()) == ["embedding", "openai_embedding"]
    monkeypatch.setenv("OPENAI_API_KEY", "")
    assert list(embedders_from_env.__wrapped__()) == ["embedding"]
