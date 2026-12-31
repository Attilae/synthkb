"""OpenRouter without the network. The real extractor talks to this."""

import json
import re

import httpx
from langchain_openai import ChatOpenAI

from synthkb.answers import Writer, openrouter_writer
from synthkb.details import DetailsReader, ManualDetails, openrouter_reader
from synthkb.openrouter import OpenRouterExtractor
from synthkb.patches import Writer as PatchWriter
from synthkb.patches import openrouter_patch_writer
from synthkb.research import research_model
from synthkb.web_research import Web

FIELDS = {"hp": r"(\d+) ?HP", "current_plus_12v_ma": r"(\d+) ?mA"}


def fake_extractor() -> OpenRouterExtractor:
    """Reads a width and a current by pattern, and refuses "unreadable" text."""

    def answer(request: httpx.Request) -> httpx.Response:
        text = json.loads(request.content)["messages"][1]["content"]
        if "unreadable" in text:
            return httpx.Response(400)
        specs = {}
        for page, body in re.findall(r'<page number="(\d+)">(.*?)</page>', text, re.S):
            for field, pattern in FIELDS.items():
                if found := re.search(pattern, body):
                    specs[field] = {"value": int(found[1]), "page": int(page)}
        choice = {"finish_reason": "stop", "message": {"content": json.dumps(specs)}}
        return httpx.Response(
            200, json={"model": "fake", "choices": [choice], "usage": {"cost": 0.0001}}
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    return OpenRouterExtractor(client, "fake", ["fake"])


def fake_writer() -> Writer:
    """Quotes the first source with a long word of the question, or finds nothing."""

    def answer(request: httpx.Request) -> httpx.Response:
        text = json.loads(request.content)["messages"][1]["content"]
        text, question = text.rsplit("Question: ", 1)
        draft = {"evidence": "absent", "title": "", "points": []}
        for number, body in re.findall(
            r'<source number="(\d+)".*?>\n(.*?)\n</source>', text, re.S
        ):
            if any(word in body for word in re.findall(r"\w{8,}", question)):
                point = {
                    "text": "The manual describes it",
                    "citations": [{"source": int(number), "quote": body[:80]}],
                }
                draft = {"evidence": "stated", "title": "Here it is", "points": [point]}
                break
        # LlamaIndex refuses a message without a role.
        message = {"role": "assistant", "content": json.dumps(draft)}
        choice = {"finish_reason": "stop", "message": message}
        return httpx.Response(
            200, json={"model": "fake", "choices": [choice], "usage": {"cost": 0.0001}}
        )

    client = httpx.Client(transport=httpx.MockTransport(answer))
    return openrouter_writer(client, "fake", ["fake"])


def fake_patch_writer() -> PatchWriter:
    """Patches the first "Name output" of the sources into the first "Name input"."""

    def answer(request: httpx.Request) -> httpx.Response:
        text = json.loads(request.content)["messages"][1]["content"]
        jacks = {}
        for number, body in re.findall(
            r'<source number="(\d+)".*?>\n(.*?)\n</source>', text, re.S
        ):
            for name, kind in re.findall(r"(\w+ (output|input))", body):
                jack = {"source": int(number), "copy_number": 1}
                jacks.setdefault(kind, jack | {"name": name, "quote": name})
        patches = []
        if len(jacks) == 2:
            cable = jacks | {"why": "Sends the signal on"}
            patches = [
                {
                    "title": "First steps",
                    "idea": "One module drives the other.",
                    "cables": [cable],
                    "settings": [],
                    "listen": jacks["output"],
                    "sound": "A steady tone.",
                }
            ]
        content = json.dumps({"patches": patches})
        choice = {"finish_reason": "stop", "message": {"content": content}}
        return httpx.Response(
            200, json={"model": "fake", "choices": [choice], "usage": {"cost": 0.0001}}
        )

    client = httpx.Client(transport=httpx.MockTransport(answer))
    return openrouter_patch_writer(client, "fake", ["fake"])


def fake_details_reader() -> DetailsReader:
    """Reads "Field: value;" by pattern, and refuses "unreadable" text."""

    def answer(request: httpx.Request) -> httpx.Response:
        text = json.loads(request.content)["messages"][1]["content"]
        if "unreadable" in text:
            return httpx.Response(400)
        found = {
            name: re.search(rf"{name}: (.*?);", text)
            for name in ManualDetails.model_fields
        }
        details = {name: match and match[1] for name, match in found.items()}
        if details["functions"]:
            details["functions"] = details["functions"].split(", ")
        choice = {"finish_reason": "stop", "message": {"content": json.dumps(details)}}
        return httpx.Response(
            200, json={"model": "fake", "choices": [choice], "usage": {"cost": 0.0001}}
        )

    client = httpx.Client(transport=httpx.MockTransport(answer))
    return openrouter_reader(client, "fake", ["fake"])


def fake_research_model() -> ChatOpenAI:
    """Asks whether the last word before "fit" fits the HP of the question, and looks its
    width up in the manual. Fails once for a question with "unlucky"."""
    failed = set()

    def answer(request: httpx.Request) -> httpx.Response:
        _, asked, *rest = json.loads(request.content)["messages"]
        question = asked["content"]
        results = [row["content"] for row in rest if row["role"] == "tool"]
        if "unlucky" in question and results and question not in failed:
            failed.add(question)
            return httpx.Response(500)
        asked_fit = re.search(r"(\w+) fit.*?(\d+) HP", question)
        name, hp = asked_fit.groups() if asked_fit else ("nothing", 0)
        found = results and re.search(r'"item_id": (\d+)', results[0])
        item_id = int(found[1]) if found else 0
        rack = {"modules": [{"item_id": item_id}], "rack": {"row_hp": [int(hp)]}}
        search = {"question": "How wide is it?", "item_id": item_id}
        steps = [("find_items", {"query": name}), ("check_rack", rack)]
        steps += [("search_manuals", search)]
        if len(results) >= 3:
            quote = re.search(r"(\d+) ?HP wide", results[2])
            proposal = {"item_id": item_id, "field": "hp", "source": 1}
            proposal |= {"value": int(quote[1]), "quote": quote[0]}
            steps += [("propose_spec", proposal), ("check_rack", rack)]
        steps += [("answer", {"evidence": "stated", "title": "", "points": []})]
        if not asked_fit:
            steps = [("answer", {"evidence": "absent", "title": "", "points": []})]
        tool, arguments = steps[min(len(results), len(steps) - 1)]
        call = {"name": tool, "arguments": json.dumps(arguments)}
        message = {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {"id": f"call_{len(results)}", "type": "function", "function": call}
            ],
        }
        choice = {"index": 0, "finish_reason": "tool_calls", "message": message}
        return httpx.Response(
            200,
            json={"id": "1", "object": "chat.completion", "created": 0, "model": "fake"}
            | {"choices": [choice], "usage": {"cost": 0.0001}},
        )

    client = httpx.Client(transport=httpx.MockTransport(answer))
    return research_model(client, "fake", ["fake"])


def fake_web() -> Web:
    """Finds one page that repeats the question, but nothing for one with "nowhere"."""

    def answer(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        text = body["messages"][1]["content"]
        message = {"role": "assistant", "content": "Done."}
        if "tools" in body:
            page = {"url": "https://www.example.com/forum", "title": "A forum"}
            page |= {"content": f"Someone asked: {text}"}
            found = [] if "nowhere" in text else [page]
            message["annotations"] = [{"url_citation": row} for row in found]
        else:
            question = re.search(r"Question: (.*)", text)[1]
            quote = {"source": 1, "quote": question}
            point = {"text": "A forum discusses it", "citations": [quote]}
            replies = {
                "Plan": {"tasks": [question]},
                "DraftAnswer": {"evidence": "stated", "title": "Somebody knows"}
                | {"points": [point]},
                "Review": {"problems": [], "approved": True},
            }
            name = body["response_format"]["json_schema"]["name"]
            message["content"] = json.dumps(replies[name])
        choice = {"finish_reason": "stop", "message": message}
        return httpx.Response(
            200, json={"model": "fake", "choices": [choice], "usage": {"cost": 0.0001}}
        )

    client = httpx.Client(transport=httpx.MockTransport(answer))
    return Web(client, "fake", ["fake"])
