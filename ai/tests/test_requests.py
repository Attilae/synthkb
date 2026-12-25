"""Requests for missing manuals: duplicates, votes, reviews and fulfilment."""

import hashlib
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from synthkb import request_routes
from synthkb.api import create_app
from synthkb.database import get_session
from synthkb.models import Document, Item, Request
from synthkb.requests import fulfil_matching
from tokens import SECRET, auth

ADMIN = auth("admin", "boss")


@pytest.fixture
def client(engine, monkeypatch) -> TestClient:
    monkeypatch.setenv("AUTH_TOKEN_SECRET", SECRET)
    app = create_app(lambda: None)

    def session():
        with Session(engine) as session:
            yield session

    app.dependency_overrides[get_session] = session
    return TestClient(app)


def ask(client, maker="Make Noise", name="0-Coast", user="user_1"):
    body = {"maker": maker, "name": name}
    return client.post("/requests", json=body, headers=auth(sub=user))


def board(client, headers=None) -> dict:
    response = client.get("/requests", headers=headers)
    assert response.status_code == 200
    return response.json()


def review(client, request_id: int, action: str, **body) -> int:
    url = f"/requests/{request_id}/{action}"
    return client.post(url, json=body, headers=ADMIN).status_code


def publish(engine, maker="Make Noise", name="0-Coast", aliases=()) -> int:
    with Session(engine) as session:
        document = Document(
            item=Item(maker=maker, name=name, kind="synth", aliases=list(aliases)),
            sha256=hashlib.sha256(name.encode()).hexdigest(),
            uploaded_by="user_9",
            status="published",
        )
        session.add(document)
        session.flush()
        item_id = document.item_id
        fulfil_matching(session, item_id)
        session.commit()
        return item_id


def test_asking_for_the_same_thing_adds_a_vote(client) -> None:
    first = ask(client).json()
    assert (first["created"], first["vote_added"]) == (True, True)
    again = ask(client, "make noise", "0 COAST").json()
    assert again == {"id": first["id"], "created": False, "vote_added": False}
    other = ask(client, "MakeNoise", "0coast", user="user_2").json()
    assert other == {"id": first["id"], "created": False, "vote_added": True}
    [row] = board(client)["active"]
    assert (row["name"], row["votes"]) == ("0-Coast", 2)


def test_a_plus_is_another_product(client) -> None:
    assert ask(client, "Polyend", "Tracker").json()["created"]
    assert ask(client, "Polyend", "Tracker+").json()["created"]


@pytest.mark.parametrize("name", ["", "  ", "?!", "a\u0000b", "x" * 101])
def test_unusable_names_are_refused(client, name) -> None:
    assert ask(client, name=name).status_code == 422


def test_visitors_can_look_but_not_ask_or_vote(client) -> None:
    request_id = ask(client).json()["id"]
    [row] = board(client)["active"]
    assert row["voted"] is False
    assert "user_1" not in str(row)
    assert board(client, auth())["active"][0]["voted"] is True
    assert client.get("/requests", headers=auth(secret="x" * 32)).status_code == 401
    assert client.post("/requests", json={}).status_code == 401
    assert client.put(f"/requests/{request_id}/vote").status_code == 401
    for action in ("accept", "decline", "merge", "fulfil"):
        url = f"/requests/{request_id}/{action}"
        assert client.post(url, json={}, headers=auth()).status_code == 403


def test_votes_can_be_added_and_taken_back(client) -> None:
    low, high = ask(client, name="A").json()["id"], ask(client, name="B").json()["id"]
    url = f"/requests/{high}/vote"
    for _ in range(2):  # twice makes no difference
        assert client.put(url, headers=auth(sub="user_2")).status_code == 204
    rows = board(client)["active"]
    assert [(row["id"], row["votes"]) for row in rows] == [(high, 2), (low, 1)]
    for _ in range(2):
        assert client.delete(url, headers=auth(sub="user_2")).status_code == 204
    assert [row["votes"] for row in board(client)["active"]] == [1, 1]
    assert client.put("/requests/999/vote", headers=auth()).status_code == 404


def test_parallel_requests_make_one(client) -> None:
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(lambda n: ask(client, user=f"u{n}").json(), range(6)))
    assert sum(result["created"] for result in results) == 1
    [row] = board(client)["active"]
    assert row["votes"] == 6


def test_new_requests_are_limited_but_votes_are_not(client, monkeypatch) -> None:
    ask(client, name="Popular", user="user_2")
    monkeypatch.setattr(request_routes, "DAILY_REQUESTS", 2)
    codes = [ask(client, name=name).status_code for name in ("A", "B", "C")]
    assert codes == [200, 200, 429]
    assert ask(client, name="Popular").json()["vote_added"]


def test_publishing_fulfils_matching_requests(client, engine) -> None:
    exact = ask(client, name="0 coast").json()["id"]
    declined = ask(client, name="Zero Coast").json()["id"]
    ask(client, name="Strega")
    assert review(client, declined, "decline", reason="No copy we may use") == 204
    item_id = publish(engine, aliases=["Zero Coast"])
    result = board(client)
    assert [row["name"] for row in result["active"]] == ["Strega"]
    closed = {row["id"]: row for row in result["closed"]}
    assert set(closed) == {exact, declined}
    assert {row["item_id"] for row in closed.values()} == {item_id}
    assert closed[declined]["reason"] is None

    for name in ("0-Coast", "zero-coast"):
        response = ask(client, name=name)
        assert response.status_code == 409
        assert response.json()["detail"] == {
            "error": "already_available",
            "item_id": item_id,
        }


def test_a_withdrawn_manual_can_be_requested_again(client, engine) -> None:
    ask(client)
    publish(engine)
    with Session(engine) as session:
        session.execute(update(Document).values(status="withdrawn"))
        session.commit()
    assert board(client)["closed"] == []
    assert ask(client).json()["created"]


def test_declined_requests_show_the_reason_to_their_voters(client) -> None:
    request_id = ask(client).json()["id"]
    assert review(client, request_id, "decline", reason=" ") == 422
    assert review(client, request_id, "decline", reason="Not a synth") == 204
    assert board(client)["closed"] == []
    assert board(client, auth(sub="user_2"))["closed"] == []
    assert board(client, auth())["closed"][0]["reason"] == "Not a synth"
    assert board(client, ADMIN)["closed"][0]["reason"] == "Not a synth"
    response = ask(client, user="user_2")
    assert response.json()["detail"] == {
        "error": "request_declined",
        "reason": "Not a synth",
    }
    vote = client.put(f"/requests/{request_id}/vote", headers=auth())
    assert vote.status_code == 409

    assert review(client, request_id, "accept") == 204
    [row] = board(client)["active"]
    assert (row["status"], row["reason"], row["votes"]) == ("accepted", None, 1)
    assert review(client, request_id, "accept") == 409


def test_merging_moves_each_vote_once(client, engine) -> None:
    ids = [ask(client, name=name).json()["id"] for name in ("A", "B", "C")]
    first, second, third = ids
    client.put(f"/requests/{first}/vote", headers=auth(sub="user_2"))
    assert review(client, first, "merge", into=first) == 422
    assert review(client, first, "merge", into=999) == 404
    assert review(client, first, "merge", into=second) == 204
    [row] = [row for row in board(client)["active"] if row["id"] == second]
    assert row["votes"] == 2  # user_1 had voted for both
    assert review(client, first, "merge", into=third) == 409
    assert review(client, third, "merge", into=first) == 409

    assert review(client, second, "merge", into=third) == 204
    with Session(engine) as session:
        merged = session.scalars(select(Request.merged_into).where(Request.id == first))
        assert merged.one() == third
    # Asking by the old name votes for what it was merged into.
    assert ask(client, name="A", user="user_3").json()["id"] == third
    assert [row["votes"] for row in board(client)["active"]] == [3]


def test_an_admin_links_a_request_with_another_name(client, engine) -> None:
    request_id = ask(client, "ALM", "Pams").json()["id"]
    item_id = publish(engine, "ALM", "Pamela's PRO Workout")
    assert len(board(client)["active"]) == 1
    assert review(client, request_id, "fulfil", item_id=999) == 409
    assert review(client, request_id, "fulfil", item_id=item_id) == 204
    assert board(client)["closed"][0]["item_id"] == item_id
    assert ask(client, "ALM", "pams").json()["detail"]["item_id"] == item_id


def test_the_list_is_paged(client) -> None:
    for name in "ABC":
        ask(client, name=name)
    page = client.get("/requests?limit=2&offset=2").json()
    assert ([row["name"] for row in page["active"]], page["total"]) == (["C"], 3)


def test_admins_edit_aliases(client, engine) -> None:
    request_id = ask(client, "ALM", "Pams").json()["id"]
    item_id = publish(engine, "ALM", "Pamela's PRO Workout")
    url = f"/items/{item_id}/aliases"
    body = {"aliases": [" Pam's ", "PAMS", "pamelas pro workout", "PPW"]}
    assert client.put(url, json=body, headers=auth()).status_code == 403
    saved = client.put(url, json=body, headers=ADMIN)
    assert saved.json() == {"aliases": ["Pam's", "PPW"]}
    assert client.get(f"/catalog/{item_id}").json()["aliases"] == ["Pam's", "PPW"]
    [closed] = board(client)["closed"]
    assert (closed["id"], closed["item_id"]) == (request_id, item_id)

    for bad in ("?", "", "x" * 101):
        response = client.put(url, json={"aliases": [bad]}, headers=ADMIN)
        assert response.status_code == 422
    missing = client.put("/items/999/aliases", json=body, headers=ADMIN)
    assert missing.status_code == 404
