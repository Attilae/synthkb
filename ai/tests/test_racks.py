"""Saved racks, questions about one, and patch suggestions for it."""

import hashlib

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from fake_embeddings import fake_reranker
from fake_openrouter import fake_patch_writer
from synthkb import patches, racks, spending
from synthkb.answers import DraftAnswer, Source, writer_from_env
from synthkb.api import create_app
from synthkb.database import get_session
from synthkb.embed import embedders_from_env
from synthkb.models import (
    Chunk,
    Document,
    Expense,
    ExpenseKind,
    Item,
    PatchSuggestion,
)
from synthkb.openrouter import Reply
from synthkb.patches import DraftPatch, DraftPatches, check_patch, patch_writer_from_env
from synthkb.rerank import reranker_from_env
from tokens import SECRET, auth

LFO = "The Triangle Out jack gives a slow wave of 8 volts. Rate sets its speed."
FILTER = "Patch CV into the Cutoff In jack. The Main Out jack is the filtered sound."


def jack(name, source, quote=None, copy_number=1) -> dict:
    quote = quote or name
    return {"source": source, "copy_number": copy_number, "name": name, "quote": quote}


def patch(**changes) -> DraftPatch:
    return DraftPatch.model_validate(
        {
            "title": "Slow sweep",
            "idea": "The wave opens and closes the filter.",
            "cables": [
                {
                    "output": jack("Triangle Out", 1),
                    "input": jack("Cutoff In", 2),
                    "why": "Moves the cutoff",
                }
            ],
            "settings": [{"control": jack("Rate", 1), "position": "About 9 o'clock"}],
            "listen": jack("Main Out", 2),
            "sound": "A slow sweep.",
            **changes,
        }
    )


SOURCES = [
    Source("passage", 1, "A LFO", 10, 3, LFO),
    Source("passage", 2, "B Filter", 20, 4, FILTER),
]


def problems(draft, goal="", quantities=None) -> str:
    found, texts = check_patch(draft, SOURCES, quantities or {1: 1, 2: 1}, goal)
    assert (found is None) == bool(texts)
    return " ".join(texts)


def cable(output, input_) -> dict:
    return {"output": output, "input": input_, "why": "Because"}


def test_a_patch_keeps_the_page_that_names_each_jack() -> None:
    found, _ = check_patch(patch(), SOURCES, {1: 1, 2: 1}, "")
    [first] = found.cables
    assert (first.output.item, first.output.page) == ("A LFO", 3)
    assert (first.input.document_id, first.input.copy_number) == (20, None)
    assert first.shared is False


@pytest.mark.parametrize(
    ("change", "problem"),
    [
        ({"listen": jack("Main Out", 9)}, "no source 9"),
        ({"listen": jack("Main Out", 1)}, "not in source 1 word for word"),
        ({"listen": jack("Sub Out", 2, "The Main Out jack")}, "not contain the name"),
        # Part of another word is not the name.
        ({"listen": jack("in", 2, "The Main Out jack")}, "not contain the name"),
        ({"listen": jack("Main Out", 2, copy_number=2)}, "The rack has 1 of B Filter"),
        ({"cables": []}, "no cables"),
        ({"sound": "It sweeps in 30 seconds."}, "30 is not in the sources"),
        (
            {"cables": [cable(jack("Main Out", 2), jack("Main Out", 2))]},
            "as an input and an output",
        ),
        (
            {"cables": [cable(jack("Triangle Out", 1), jack("Cutoff In", 2))] * 2},
            "Two cables go into 'Cutoff In'",
        ),
    ],
)
def test_what_the_manuals_do_not_name_is_refused(change, problem) -> None:
    assert problem in problems(patch(**change))


def test_numbers_may_come_from_the_manual_or_the_goal() -> None:
    assert not problems(patch(sound="It moves by 8 volts."))
    assert not problems(patch(sound="It takes 30 seconds."), goal="30 seconds long")


def test_a_second_copy_and_a_shared_output_are_marked() -> None:
    draft = patch(
        cables=[
            cable(jack("Triangle Out", 1), jack("Cutoff In", 2)),
            cable(jack("Triangle Out", 1), jack("Cutoff In", 2, copy_number=2)),
        ]
    )
    found, _ = check_patch(draft, SOURCES, {1: 1, 2: 2}, "")
    assert [row.input.copy_number for row in found.cables] == [1, 2]
    assert all(row.shared for row in found.cables)


def test_a_large_rack_is_read_for_named_and_different_modules(monkeypatch) -> None:
    monkeypatch.setattr(patches, "MAX_MODULES", 3)
    items = [
        Item(id=number, functions=[function])
        for number, function in enumerate(["vca", "vca", "vca", "lfo", "mixer"], 1)
    ]
    assert [item.id for item in patches.choose(items, [3])] == [3, 4, 5]


# Routes


class FakeWriter:
    def __init__(self) -> None:
        self.drafts: list = []
        self.sent: list = []

    def __call__(self, messages):
        self.sent.append(messages)
        output = self.drafts.pop(0)
        if isinstance(output, Exception):
            raise output
        return Reply(output, "maker/model", 0.001)


@pytest.fixture
def writer() -> FakeWriter:
    return FakeWriter()


@pytest.fixture
def client(engine, writer, monkeypatch) -> TestClient:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    app = create_app(lambda: None)

    def session():
        with Session(engine) as session:
            yield session

    app.dependency_overrides[get_session] = session
    app.dependency_overrides[embedders_from_env] = lambda: {}
    app.dependency_overrides[reranker_from_env] = lambda: fake_reranker()
    app.dependency_overrides[writer_from_env] = lambda: writer
    app.dependency_overrides[patch_writer_from_env] = lambda: writer
    return TestClient(app)


@pytest.fixture
def add_manual(engine):
    def add(name, text, status="published", hp=None) -> int:
        with Session(engine) as session:
            item = Item(maker="Maker", name=name, kind="module")
            document = Document(
                item=item,
                sha256=hashlib.sha256(name.encode()).hexdigest(),
                status=status,
                source_url="https://example.com/m.pdf",
                uploaded_by="user_9",
                chunks=[Chunk(position=0, page=6, text=text)],
            )
            session.add(document)
            session.flush()
            if hp:
                item.specs = {"hp": {"value": hp, "page": 2}}
                item.specs_verified_by = "user_9"
                item.specs_document_id = document.id
            session.commit()
            return item.id

    return add


def body(*item_ids, name="Travel case", **rack) -> dict:
    modules = [{"item_id": item_id} for item_id in item_ids]
    return {"name": name, "modules": modules, "rack": rack}


def save(client, *item_ids, user="user_1", **rack) -> int:
    response = client.post(
        "/racks", json=body(*item_ids, **rack), headers=auth(sub=user)
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def withdraw(engine, item_id) -> None:
    with Session(engine) as session:
        session.execute(
            update(Document)
            .where(Document.item_id == item_id)
            .values(status="withdrawn")
        )
        session.commit()


def failure(response) -> tuple[int, str]:
    return response.status_code, response.json()["detail"]["error"]


def test_a_rack_is_saved_changed_and_deleted(client, add_manual) -> None:
    lfo, vcf = add_manual("Lfo", LFO, hp=8), add_manual("Vcf", FILTER, hp=10)
    rack_id = save(client, lfo, row_hp=[84], plus_12v_ma=500)
    url = f"/racks/{rack_id}"
    page = client.get(url, headers=auth()).json()
    assert page["name"] == "Travel case"
    assert page["check"]["report"]["width_hp"]["used"] == 8
    assert page["check"]["report"]["power_ma"][0]["status"] == "unknown"
    assert page["check"]["manuals"][0]["source_url"] == "https://example.com/m.pdf"

    changed = body(lfo, vcf, name="Big case")
    assert client.put(url, json=changed, headers=auth()).status_code == 200
    [row] = client.get("/racks", headers=auth()).json()
    assert (row["name"], row["modules"]) == ("Big case", 2)
    assert client.get(url, headers=auth()).json()["rack"]["row_hp"] is None

    assert client.delete(url, headers=auth()).status_code == 204
    assert client.get("/racks", headers=auth()).json() == []


def test_nobody_else_can_use_a_rack(client, add_manual) -> None:
    lfo = add_manual("Lfo", LFO)
    url = f"/racks/{save(client, lfo)}"
    other = auth(sub="user_2", role="admin")
    tries = [
        client.get(url, headers=other),
        client.put(url, json=body(lfo), headers=other),
        client.delete(url, headers=other),
        client.get(f"{url}/patches", headers=other),
        client.post(f"{url}/patches", json={}, headers=other),
        client.post(
            "/answers",
            json={"question": "How slow?", "rack_id": int(url.split("/")[-1])},
            headers=other,
        ),
    ]
    assert {failure(each) for each in tries} == {(404, "rack_not_found")}
    assert client.get("/racks", headers=other).json() == []


def test_checking_needs_no_account_and_tells_nothing_unpublished(
    client, add_manual
) -> None:
    lfo = add_manual("Lfo", LFO, hp=8)
    secret = add_manual("Secret", FILTER, status="pending_review", hp=10)
    contents = body(lfo, secret, row_hp=[84])
    del contents["name"]
    response = client.post("/racks/check", json=contents)
    found = response.json()
    assert found["unavailable"] == [secret]
    assert found["report"]["width_hp"]["status"] == "unknown"
    assert "Secret" not in response.text
    # And it cannot be saved.
    refused = client.post("/racks", json=body(secret), headers=auth())
    assert failure(refused) == (404, "item_not_found")


def test_a_withdrawn_module_stays_but_nothing_is_known_about_it(
    client, engine, add_manual
) -> None:
    lfo, vcf = add_manual("Lfo", LFO, hp=8), add_manual("Vcf", FILTER, hp=10)
    url = f"/racks/{save(client, lfo, vcf, row_hp=[84])}"
    withdraw(engine, vcf)
    check = client.get(url, headers=auth()).json()["check"]
    assert check["unavailable"] == [vcf]
    assert check["report"]["width_hp"]["status"] == "unknown"
    changed = body(lfo, vcf, name="Renamed")
    assert client.put(url, json=changed, headers=auth()).status_code == 200


def test_racks_are_limited(client, add_manual, monkeypatch) -> None:
    monkeypatch.setattr(racks, "MAX_RACKS", 1)
    lfo = add_manual("Lfo", LFO)
    save(client, lfo)
    refused = client.post("/racks", json=body(lfo), headers=auth())
    assert failure(refused) == (409, "too_many_racks")
    save(client, lfo, user="user_2")
    twice = client.post("/racks", json=body(lfo, lfo), headers=auth())
    assert twice.status_code == 422


def test_a_question_about_a_rack_only_reads_its_manuals(
    client, writer, add_manual
) -> None:
    lfo, vcf = add_manual("Lfo", LFO), add_manual("Vcf", FILTER)
    add_manual("Other", "The Cutoff In jack of another filter.")
    rack_id = save(client, lfo, vcf)
    absent = DraftAnswer(evidence="absent", title="", points=[])
    for question in ("Where is the cutoff jack?", "Where is the cutoff jack of Vcf?"):
        writer.drafts = [absent]
        asked = {"question": question, "rack_id": rack_id}
        assert client.post("/answers", json=asked, headers=auth()).is_success
        sent = writer.sent[-1][1]["content"]
        assert "Maker Vcf" in sent
        assert "Maker Other" not in sent
    both = {"question": "Which?", "rack_id": rack_id, "item_id": lfo}
    assert client.post("/answers", json=both, headers=auth()).status_code == 422


def ask(client, rack_id, **more):
    return client.post(f"/racks/{rack_id}/patches", json=more, headers=auth())


def ready(sent: str) -> DraftPatches:
    """The patch, with the sources numbered as they were sent."""
    lfo = 1 if sent.index("Triangle") < sent.index("Cutoff") else 2
    vcf = 3 - lfo
    draft = patch(
        cables=[cable(jack("Triangle Out", lfo), jack("Cutoff In", vcf))],
        settings=[],
        listen=jack("Main Out", vcf),
    )
    return DraftPatches(patches=[draft])


@pytest.fixture
def rack_id(client, add_manual) -> int:
    return save(client, add_manual("Lfo", LFO), add_manual("Vcf", FILTER))


NUMBERED = "Triangle Cutoff"


def test_suggestions_are_saved_with_their_evidence(
    client, engine, writer, rack_id
) -> None:
    writer.drafts = [ready(NUMBERED)]
    created = ask(client, rack_id, goal="Slow sweeps")
    assert (created.status_code, created.json()["status"]) == (201, "ready")
    assert "Goal: Slow sweeps" in writer.sent[0][1]["content"]
    url = f"/patches/{created.json()['id']}"
    page = client.get(url, headers=auth()).json()
    [found] = page["patches"]
    assert found["cables"][0]["input"]["quote"] == "Cutoff In"
    assert page["rack_name"] == "Travel case"
    assert len(page["manuals"]) == 2
    assert client.get(url, headers=auth(sub="user_2")).status_code == 404

    # Asking again wants something new.
    writer.drafts = [ready(NUMBERED)]
    ask(client, rack_id)
    assert "- Slow sweep" in writer.sent[1][1]["content"]
    rows = client.get(f"/racks/{rack_id}/patches", headers=auth()).json()
    assert [row["titles"] for row in rows] == [["Slow sweep"]] * 2
    with Session(engine) as session:
        paid = 0.001 + spending.RERANK_COST
        assert list(session.scalars(select(Expense.cost))) == pytest.approx([paid] * 2)


def test_refused_patches_are_corrected_once(client, engine, writer, rack_id) -> None:
    wrong = DraftPatches(patches=[patch(listen=jack("Sub Out", 2))])
    writer.drafts = [wrong, ready(NUMBERED)]
    assert ask(client, rack_id).json()["status"] == "ready"
    assert "Sub Out" in writer.sent[1][-1]["content"]

    writer.drafts = [wrong, wrong]
    assert failure(ask(client, rack_id)) == (502, "patches_failed")
    writer.drafts = [RuntimeError("timeout")]
    assert failure(ask(client, rack_id)) == (502, "patches_failed")
    with Session(engine) as session:
        costs = list(session.scalars(select(Expense.cost).order_by(Expense.id)))
    rerank, expected = spending.RERANK_COST, spending.EXPECTED[ExpenseKind.PATCHES]
    assert costs == pytest.approx([0.002 + rerank, 0.002 + rerank, expected])
    # Failed ones are not on the list.
    assert len(client.get(f"/racks/{rack_id}/patches", headers=auth()).json()) == 1


def test_one_good_patch_is_enough(client, writer, rack_id) -> None:
    good = ready(NUMBERED).patches[0]
    writer.drafts = [DraftPatches(patches=[patch(cables=[]), good])]
    assert ask(client, rack_id).json()["status"] == "ready"
    assert len(writer.sent) == 1


def test_no_patches_is_not_an_error(client, writer, rack_id) -> None:
    writer.drafts = [DraftPatches(patches=[])]
    assert ask(client, rack_id).json()["status"] == "not_found"


def test_suggestions_disappear_with_a_manual_or_the_rack(
    client, engine, writer, add_manual
) -> None:
    lfo, vcf = add_manual("Lfo", LFO), add_manual("Vcf", FILTER)
    rack_id = save(client, lfo, vcf)
    writer.drafts = [ready(NUMBERED)]
    url = f"/patches/{ask(client, rack_id, goal='Slow sweeps').json()['id']}"
    withdraw(engine, vcf)
    page = client.get(url, headers=auth())
    assert page.json()["status"] == "withdrawn"
    assert 'Slow sweep"' not in page.text and "Cutoff" not in page.text

    client.delete(f"/racks/{rack_id}", headers=auth())
    assert client.get(url, headers=auth()).status_code == 404
    with Session(engine) as session:
        row = session.scalars(select(PatchSuggestion)).one()  # still counts
        assert (row.goal, row.patches) == (None, [])


def test_suggestions_are_limited(client, writer, rack_id, monkeypatch) -> None:
    monkeypatch.setattr(patches, "DAILY_SUGGESTIONS", 1)
    writer.drafts = [RuntimeError("down"), DraftPatches(patches=[])]
    codes = [ask(client, rack_id).status_code for _ in range(3)]
    assert codes == [502, 201, 429]
    monkeypatch.setattr(patches, "DAILY_SUGGESTIONS", 10)
    monkeypatch.setenv("DAILY_LIMIT_USD", "0.02")
    assert failure(ask(client, rack_id)) == (503, "spending_limit")


def test_a_manual_that_was_not_read_is_named(
    client, writer, add_manual, monkeypatch
) -> None:
    monkeypatch.setattr(patches, "MAX_MODULES", 1)
    rack_id = save(client, add_manual("Lfo", LFO), add_manual("Vcf", FILTER))
    writer.drafts = [DraftPatches(patches=[])]
    created = ask(client, rack_id, goal="Use the Vcf").json()
    page = client.get(f"/patches/{created['id']}", headers=auth()).json()
    assert page["left_out"] == ["Maker Lfo"]


def test_the_real_client_reads_the_form_of_a_patch() -> None:
    """The one the e2e tests use."""
    text = "The Wave output and the Tone input."
    sources = [Source("passage", 1, "A", 1, 1, text)]
    found = patches.suggest(sources, {1: 1}, None, [], fake_patch_writer())
    assert [row.title for row in found.patches] == ["First steps"], found.error
