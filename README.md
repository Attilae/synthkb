# Synth KB

Ask a question about a synthesizer or Eurorack module, and get an answer that shows the manual page and the exact quote that prove it. If the manuals don't say, it tells you so.

[Magyar nyelvű esettanulmány](docs/case-study.hu.md)

**Built with** Next.js, TypeScript, Python, FastAPI, LlamaIndex, PostgreSQL with pgvector, MCP, Docker and GitHub Actions.

## The problem

Facts about music hardware are spread over hundreds of PDF manuals. A chatbot answers from memory, and a wrong answer looks just like a right one. That matters when someone adds up the current their modules draw from a power supply.

Plain vector search is not enough either. Product names are short and alike (mk3 and mk4), specs sit in tables, and vector search always returns something, even when no manual has the answer.

## The approach

**The model suggests, code checks, and a person decides what gets published.**

```mermaid
flowchart LR
    U([User]) -->|uploads a PDF| R{Admin review}
    R -->|approved| W[Worker: parse, chunk, embed]
    W --> P[(Postgres + pgvector)]
    W -->|draft specs| S{Admin review}
    S -->|confirmed| P
    P --> A[Answers, checked by code]
    P --> M[MCP tools and rack check]
```

| Decision | Why |
|---|---|
| Code checks every quote and number before an answer is shown | A prompt can ask a model to be honest, but cannot enforce it |
| A fixed workflow for answers, not an agent | The steps are always the same, so it is cheaper, faster and easier to test |
| One Postgres database for vectors, full text, permissions and jobs | A withdrawn manual disappears from search at once, because it is one SQL statement |
| Extracted specs stay drafts until an admin confirms them | A wrong power figure is worse than a missing one |
| Arithmetic is plain Python | `check_rack` says `unknown` when a value is missing, and never counts it as zero |
| Uploaded PDFs are read in a separate, limited process without credentials | They are files from strangers |

## Results

On 45 questions about eight manuals, asked three times each:

| | Result |
|---|---|
| Answerable questions answered right | 90 of 90 |
| Unanswerable questions refused | 45 of 45 |
| Median time to write an answer, without search | 1.0 s |
| Average model cost per answer | $0.00012 |

These questions were also used to tune the prompt, so the result is not proof of how it does on new ones. A held-out test set is the next step. [How answers are written](#how-answers-are-written) compares the models and the version without a framework.

## What went wrong, and what fixed it

- **True quotes, false conclusion.** The model quoted a manual correctly and then argued "no" because the manual didn't mention something. No quote check can see that. Now the model must first say whether a source states the answer, and only then is it shown.
- **The right number with the wrong unit.** "20 mm" could be backed by a source that says "20HP". The check now compares units too.
- **The right page was too far down.** Search often left it past the 30th place. A reranker now picks the passages from 100 results.
- **The reranker mixed up products.** It preferred another product's page if that page had the fact. Passages from other manuals are therefore kept out of reranking when the question names a product.

## Cost, privacy and security

- All model calls for answers and specs share a daily spending limit, which is reserved before each call. Admins see the cost per day.
- Requests to language models only go to providers that do not collect the data. Embeddings and reranking use Voyage directly, and web searches go to Exa. That rule does not cover either of them.
- Visitors' network addresses are stored as a keyed hash and erased after a day.
- Langfuse gets the cost, time and outcome of each step in production, never a question, an answer or text of a manual.
- Text from manuals is marked as data in the prompt, and code checks what comes back.
- Manuals are copyrighted, so the files stay private. Answers show short quotes with their page.

## Limits

- It is not online yet. The [deployment](docs/deployment.md) to Railway is prepared, and CI builds and starts the production images.
- The [research agent](#research-agent) needs an account, because it costs more than an ordinary answer. It answers one question at a time: a second part, next to a rack check for example, can go unanswered.
- Answers from the web are only as good as the pages they quote, and there is no evaluation of them yet. Exa's excerpts are checked, not the whole pages.
- Patch ideas for a saved rack are untested suggestions. Code only checks that the manuals name every jack and control, and there is no evaluation of them yet.
- Scanned manuals are not supported, because there is no OCR.
- There are no automated prompt injection tests yet.
- Evaluations cost money, so they are run by hand and not in CI.

Next: a held-out test set.

## How answers are written

Questions are answered by a [LlamaIndex](https://developers.llamaindex.ai/python/llamaagents/workflows/) workflow. The model writes a draft, and code checks it before anyone sees it: every quote must be in the source it names, and every number must be in a cited source with the same unit.

```mermaid
flowchart LR
    Q([Question]) --> F[find]
    F -->|no sources| N([Not in the manuals])
    F -->|sources| W[write]
    W -->|not stated in them| N
    W -->|draft| V[verify]
    V -->|refused, once| W
    V -->|every quote and number proven| A([Cited answer])
    V -->|refused again| X([Failed])
```

| Part | LlamaIndex | Where |
|---|---|---|
| Steps and the retry | `Workflow` with typed events | `AnswerWorkflow` in `ai/src/synthkb/answers.py` |
| Hybrid search in Postgres | custom `BaseRetriever` | `ai/src/synthkb/retrieval.py` |
| Reranking with Voyage | custom `BaseNodePostprocessor` | `ai/src/synthkb/retrieval.py` |
| Models through OpenRouter | `OpenAILike` with a strict JSON schema | `chat_model` in `ai/src/synthkb/openrouter.py` |

Some parts are custom on purpose:

- **Search** is one SQL statement that merges full-text and vector results and only sees published manuals, so a manual withdrawn during a request cannot appear. LlamaIndex's Postgres store keeps its own table and does not support SQLAlchemy 2.1.
- **Retries** of the model client are off. Every call is reserved against a daily spending limit first, and hidden retries would pass it.
- **PDF parsing and the job queue** stay outside the framework: uploads are hostile input, so they are read in a limited process without credentials.

The workflow replaced a version written without a framework. Both answered 45 questions about eight manuals, 15 of which the manuals do not answer, three times each and at the same time:

| | Model | Answered right | Refused right | Median | Cost per answer |
|---|---|---|---|---|---|
| Before | gpt-6-luna | 90/90 | 45/45 | 1.0 s | $0.00013 |
| LlamaIndex | gpt-6-luna | 90/90 | 45/45 | 1.0 s | $0.00012 |
| Before | mistral-5-flash | 90/90 | 45/45 | 2.0 s | $0.00023 |
| LlamaIndex | mistral-5-flash | 90/90 | 45/45 | 2.1 s | $0.00021 |

These questions were also used to tune the prompt, so they show that nothing got worse, not how well it does on new ones. The times leave out search. `ai/evals/compare_answers.py` repeats the test.

## Evaluations and tracing

| | Where | What it gets |
|---|---|---|
| Evaluations | [Phoenix](https://arize.com/docs/phoenix), on your own computer | everything, to see why an answer was wrong |
| Production | [Langfuse](https://langfuse.com), in the EU | numbers only |

`docker compose --profile evals up -d phoenix` starts Phoenix at http://localhost:6006. While it runs, `ai/evals/compare_answers.py` and `ai/evals/compare_search.py` save every run there with its model, prompt version and commit, so two runs can be compared question by question. Without it they only print.

Both read OpenTelemetry, so one small module, `ai/src/synthkb/tracing.py`, serves both.

## Tools for AI assistants

`kb mcp` is an [MCP](https://modelcontextprotocol.io) server, so assistants such as Claude can use the knowledge base. It only reads: Postgres refuses writes on its connection.

| Tool | What it does |
|---|---|
| `find_items` | Finds synths and modules by maker, name or alias |
| `get_specs` | Gives the specs an admin confirmed, each with its page |
| `search_manuals` | Searches published manuals and returns passages with pages |
| `check_rack` | Checks whether modules fit a case and its power supply |

```console
claude mcp add synthkb -- uv run --directory "$PWD/ai" --env-file "$PWD/.env" kb mcp
```

Run that in the root of the repository, then ask: "Do two Maths and a Morphagene fit in 84 HP, and is 500 mA at +12V enough?" `VOYAGE_API_KEY` is optional here; without it, search only matches words.

The same tools are online at `/mcp` of the website, for people without the repository. Their assistant signs in with OAuth, and they allow it on a consent page. The page `/assistants` has the steps, and a button to disconnect. For now an admin chooses who may do this, on `/review/people`. Each person gets 200 calls in 24 hours, 100 of them searches.

The assistant picks the modules, and code does the arithmetic. `check_rack` never takes a missing value for zero: it answers `unknown` and names the modules whose manuals do not give it.

## Research agent

Some questions take several steps: "Do these three modules fit in 42 HP, and is 200 mA at +12V enough?" A [LangGraph](https://docs.langchain.com/oss/python/langgraph/overview) agent chooses its own tools for those, and stops to ask a person before it uses a spec that no admin has confirmed.

```mermaid
flowchart LR
    Q([Question]) --> A[agent: choose tools]
    A --> T[tools: run and check]
    T --> A
    T -->|unconfirmed spec, with a proven quote| P{{person approves}}
    P --> A
    T -->|answer passes the checks| R([Result])
    T -->|not in the manuals| W[planner]
    W --> S1[search the web] & S2[search the web] & S3[search the web]
    S1 & S2 & S3 --> Y[synthesizer]
    Y --> V[reviewer]
    V -->|revise| W
    V -->|approved| R
```

It runs on the `/research` page, where you see its steps and approve, correct or refuse each value. It also runs from the command line:

```console
cd ai && uv run --env-file ../.env kb research "Do Rings and Maths fit in 42 HP?"
```

- **Two frameworks, two jobs.** Ordinary answers always take the same steps, so they stay a fixed LlamaIndex workflow. This needs a loop that can pause for a person and go on later, which is what LangGraph is built for.
- **The model proposes, code checks.** A proposed value needs an exact quote from that product's manual, with the right number and unit. Otherwise nobody is even asked.
- **Code gives the verdict.** The model cannot say "it fits" when the check does not, and cannot invent the size of a case. An early version let it comment on the result, and it backed a false statement with real quotes, so now only the calculation is shown.
- **The web comes last.** Only when the manuals do not answer the question does a planner split it into up to three searches that run at the same time. A synthesizer writes a report from the pages, and code checks its quotes and numbers like those of every answer. Then a different model reviews it. A refused report goes back to the planner once, and is never shown. The page says that the answer is from the web and links to its sources.
- **It can wait, and survive a crash.** Every step is saved in Postgres before the next one costs anything. A run can wait a week for an approval, and goes on after an error or a restart without paying for the earlier steps again. The saved steps are deleted once there is a result.
- **It is limited.** At most 15 steps, and every step is reserved against the daily budget. A person can start 10 runs a day, one at a time.
- **Approval is for one question only.** An approved value is never saved as a confirmed spec.

## Run it locally

| Path | What it is |
|---|---|
| `web/` | Next.js app |
| `ai/` | Python service, managed with uv |
| `compose.yml` | Postgres 17 with pgvector, S3-compatible storage, and an inbox that catches every email |

The passwords in `compose.yml` are for these local services only.

```console
docker compose up -d
cd ai && uv run alembic upgrade head
cd ai && uv run pytest
cd ai && uv run kb inspect ../manuals/modules/make-noise_maths.pdf
cd ai && uv run --env-file ../.env uvicorn synthkb.main:app --reload
cd ai && uv run --env-file ../.env kb worker
cd web && pnpm test
cd web && pnpm exec auth migrate
cd web && pnpm exec auth create-admin --email you@example.com
cd web && pnpm dev
```

Uploaded manuals go to a private bucket and wait for an admin. People send them at `/upload`, and admins approve or reject them at `/review`; `kb worker` then parses, chunks, embeds and publishes the approved ones. It then extracts their specs through OpenRouter, and an admin checks those at `/review/specs` before they appear on the item page. Anyone can browse items without an account. Signed-in users can ask questions, up to 30 a day: answers are written through OpenRouter from published manuals and checked specs only, and every statement shows its quote and page. They can also request missing manuals and vote at `/requests`; admins review those at `/review/requests`. Embeddings come from Voyage, with OpenAI as an optional fallback; Voyage also reranks the passages that answers are written from. Copy `.env.example` to `.env` and fill in the blank values to run the server and worker.

The web app reads `web/.env`; copy `web/.env.example` and use the same `AUTH_TOKEN_SECRET` as the root `.env`. Creating an account takes an invitation, which admins send at `/review/people`. With `OPEN_SIGN_UP=true` in `web/.env` anyone can sign up, after confirming their email address. Visitors can ask three questions a day without an account when the two `TURNSTILE_` keys are set; the example file has test keys. New accounts get the `user` role. Admins can make others admins, and block or unblock accounts, on the same page.

Answers and spec extraction stop when they have cost `DAILY_LIMIT_USD` in 24 hours, for all users together; the review pages show the total. Admins can withdraw a published manual from `/review`, or open it from there to correct its details, choose a picture, split its text into passages of another size, or delete it.

Email goes out over SMTP (`SMTP_URL` and `EMAIL_FROM` in both `.env` files): links to confirm an address or choose a new password from the web app, and news about requested manuals from the worker. Locally nothing leaves the computer; read it at http://localhost:8025.

`DATABASE_URL` for the local database is in `.env.example`. CI runs all tests on every push to any branch.

[docs/deployment.md](docs/deployment.md) explains how to put it online. `docker/check-images.sh` builds the production images and checks that they start.

## Integration and end-to-end tests

The integration and end-to-end tests use throwaway services, separate from the local ones:

```console
docker compose -f compose.test.yml up -d --wait
cd ai && TEST_DATABASE_URL=postgresql://synthkb:synthkb@localhost:55432/synthkb TEST_S3_ENDPOINT_URL=http://localhost:58333 uv run pytest
cd web && pnpm exec playwright install --only-shell chromium && pnpm test:e2e
docker compose -f compose.test.yml down
```
