# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Synth KB is a reviewed knowledge base for synthesizers and Eurorack modules. The web app has accounts with `user` and `admin` roles, public pages to browse items and their specs, an upload page and admin review pages. The Python package has `kb inspect`, Pydantic `ItemSpecs`, spec extraction, and an upload, review and ingestion flow backed by Postgres and a private S3 bucket, hybrid search over published chunks, and cited answers written from what search finds by a LlamaIndex workflow. People can ask questions on the home page and on item pages: three a day without an account, 30 with one.

## Commands

There is no root-level task runner; run commands from the relevant directory.

```console
docker compose up -d              # Postgres on localhost:5432, S3 storage (SeaweedFS) on localhost:8333, email inbox (Mailpit) on localhost:8025 (from the root)

docker compose --profile evals up -d phoenix   # keeps evaluation runs, at http://localhost:6006

# ai/ (Python >=3.11, uv)
uv sync --locked --dev
uv run pytest
uv run pytest tests/test_database.py::test_name
TEST_DATABASE_URL=postgresql://synthkb:synthkb@localhost:5432/synthkb uv run pytest   # also runs the schema tests
uv run alembic upgrade head       # DATABASE_URL, or the local database
uv run alembic revision --autogenerate -m "message"
uv run synthkb                    # only prints the local database URL
uv run kb inspect path/to/manual.pdf
uv run --env-file ../.env uvicorn synthkb.main:app --reload   # copy .env.example to .env and fill in the blanks first
uv run --env-file ../.env kb worker         # ingests approved documents; --once drains the queue and exits
uv run --env-file ../.env kb reembed        # new vectors for all published manuals; costs money
uv run --env-file ../.env kb mcp            # read-only MCP tools over stdio
uv run --env-file ../.env kb research "Do Rings and Maths fit in 42 HP?"   # research agent; costs money

# web/ (pnpm; CI uses Node 22)
pnpm install --frozen-lockfile
pnpm exec auth migrate            # creates or updates the Better Auth tables
pnpm exec auth create-admin --email you@example.com   # first admin
pnpm dev
pnpm build
pnpm lint
pnpm test                         # vitest run
pnpm vitest run lib/database.test.ts -t "test name"
pnpm exec tsc --noEmit            # excludes *.test.ts
TEST_DATABASE_URL=postgresql://synthkb:synthkb@localhost:5432/synthkb pnpm test   # also runs the auth tests

# integration and e2e tests, against throwaway services on their own ports
docker compose -f compose.test.yml up -d --wait     # from the root; `down` removes everything
TEST_DATABASE_URL=postgresql://synthkb:synthkb@localhost:55432/synthkb TEST_S3_ENDPOINT_URL=http://localhost:58333 uv run pytest tests/test_integration.py   # in ai/
pnpm exec playwright install --only-shell chromium  # in web/, once
pnpm test:e2e                                       # in web/; builds the app and starts the API, worker and web server
```

CI (`.github/workflows/ci.yml`) runs the `ai`, `web`, `integration`, `images` and `e2e` jobs on every push to any branch. Lint is not covered, so run it locally.

Branches: `develop` is the default. Branch features from it and merge them back; `main` is for releases.

### Deployment

`docs/deployment.md` has the steps. Railway deploys `main` after CI passes, from `.railway/railway.ts`, which describes every service.

- Applying that file deletes what is missing from it. Railway's older `railway.json` format is retired, so don't add one.
- `ai/Dockerfile` serves both the API and the worker; `web/Dockerfile` keeps `node_modules` because the Better Auth CLI runs migrations before each deploy. `auth` is therefore a normal dependency.
- `docker/check-images.sh` builds the images and runs them with `compose.images.yml` on Railway's Postgres image. Run it after changing a Dockerfile, a migration command or startup.
- A new setting goes in `.railway/railway.ts`, both `.env.example` files where it applies, and, if the app cannot work without it, the health check (`REQUIRED_SETTINGS` in `api.py`, `app/api/health/route.ts`). Health checks leave out the database on purpose: Railway restarts what is unhealthy.
- On SIGTERM the worker finishes its job and exits, so its draining time must be longer than a job.
- Migrations run while the old version still serves, so they must work with both.
- The visitor's address comes from `x-real-ip` (`lib/auth.ts`). Without one, everyone shares one sign-in limit.

### Integration and e2e tests

- `ai/tests/test_integration.py` runs upload, review, the real `kb worker --once` and search in one process against real Postgres and S3. It skips without `TEST_S3_ENDPOINT_URL`.
- `web/e2e/` runs a browser against the production build, with the API and worker as separate processes (`ai/tests/e2e_services.py`). Steps that have no page yet call the AI service directly with a token from `lib/ai-token.ts`; replace them with page actions as pages are added.
- Only Voyage, OpenAI and OpenRouter are faked, in `ai/tests/fake_embeddings.py` and `fake_openrouter.py`. The real clients run against a mock transport.
- All settings are in `web/e2e/env.ts`; `.env` is not used. The database is kept between local runs, so e2e tests must use unique names and compare counts with a starting value.
- Next.js keeps the previous page hidden in the DOM. Find form fields with `field()` from `e2e/helpers.ts`, not `getByLabel`.

## Architecture

`web/` (Next.js App Router) and `ai/` (Python) are independent projects with their own lockfiles. They share no code; the Postgres database in `compose.yml` is their intended common point.

**The local database URL is duplicated.** It is hardcoded in `ai/src/synthkb/__init__.py` and `web/lib/database.ts`, and also appears in `.env.example`. `ai/src/synthkb/database.py` lets the `DATABASE_URL` environment variable override it, and `web/lib/auth.ts` does the same. Tests on both sides read `compose.yml` and `docker/postgres/init.sql` as text and assert on exact strings, so changing the image, credentials or extension setup means updating both projects and their tests together. These tests never connect to Postgres.

`POST /extract-specs` takes `{"pages": [{"page", "text"}]}` (up to `MAX_PAGES`, unique page numbers) and returns `ItemSpecs`. It is for admins and only for trying things out: the worker extracts specs itself, with the same code. The flow spans several files in `ai/src/synthkb/`:

- `specs.py`: the output schema. Scalar fields are wrapped in `Cited` (value plus page number), `cv_ranges` items carry their own `page`, and a field not stated in the manual is null.
- `extract.py`: request models, the `Extractor` protocol, and `validate_extracted`, which rejects citations to pages that weren't in the request. `cited_pages` special-cases `cv_ranges` by name, so a new list-valued field must be added there or its citations go unchecked.
- `openrouter.py`: the production `Extractor`, using strict JSON output through OpenRouter. Its system prompt states units and null rules that must stay in step with `specs.py`. `OPENROUTER_MODELS` lists models in the order they are tried, with a default that is duplicated in `.env.example`. Requests only go to providers that support the schema and do not collect data; keep both settings.
- `api.py`: `create_app(get_extractor)` injects the extractor; `main.py` wires in OpenRouter. Errors are 504 `timeout`, 502 `provider_failed` and 422 `invalid_specs`. The extractor validates against `ItemSpecs` itself, so malformed output surfaces as 502; with the real extractor, 422 `invalid_specs` means a bad page citation.

Extract tests inject a fake extractor through `create_app`. They do not call the API and do not need `OPENROUTER_API_KEY`. The key is checked per request, not at startup, so a server without it starts normally and then returns a plain 500 on every extraction.

`ai/evals/compare_specs.py` scores models on the eight week 1 manuals against answers read by hand (`evals/specs.json`). It needs a key and the local PDFs, and costs money, so it is not part of the tests. Run it before changing the default models or the prompt.

Alembic (`ai/migrations/`) owns `items`, `documents`, `chunks`, `submissions`, `requests`, `request_votes`, `ingestion_jobs`, `answers`, `research_runs`, `racks`, `patch_suggestions`, `expenses`, `assistant_calls` and `manual_readings`, defined in `ai/src/synthkb/models.py`. Points that are easy to miss:

- Better Auth keeps its own tables (`user`, `session`, `account`, `verification`, `rateLimit`, and our plugin's `invite`) in the same database, created by `auth migrate` in `web/`. `env.py` hides tables that aren't in the models from autogenerate, so dropping one of our own tables must be written by hand. User id columns (`uploaded_by`, `reviewed_by`, ...) are text without foreign keys for the same reason.
- `documents.status` is the full lifecycle; `submissions.status` is only the review decision. Only `published` documents may be searched: read chunks through `published_chunks()` in `search.py`, which filters for that.
- Statuses are text plus a CHECK constraint. Autogenerate does not notice a changed status list or any other CHECK, so write those migrations by hand.
- `items.specs` holds a dumped `ItemSpecs`, and `ItemKind` must match its `kind` values.
- `Request.votes` is counted from `request_votes` when loaded; there is no stored total.
- `chunks.embedding` holds Voyage vectors and `chunks.openai_embedding` OpenAI ones. The two can't be compared, so never query one column with the other provider's vector. Both are fixed at 1024 dimensions; another size needs a migration and re-embedding.

Tests that use the `migrated`, `session` or `engine` fixtures (`ai/tests/conftest.py`) run only when `TEST_DATABASE_URL` is set (CI sets it). They create and drop their own temporary database on that server.

### Upload and ingestion

`POST /documents` (raw PDF body, details in the query string) → `pending_review` → `POST /submissions/{id}/approve` or `/reject` → `kb worker` → `published`. `POST /documents/{id}/ingest` reruns a failed or published document. `POST /documents/{id}/withdraw` takes an approved one offline for good: it deletes the chunks, keeps the file, and puts the reason on the submission. Admins review with `GET /submissions` (pending by default and oldest first, reviewed ones newest first, paged with `after`) and `GET /documents/{id}/file`, which proxies the PDF so the bucket stays private. Any signed-in user can call `GET /uploads` (their own submissions, without the reviewer) and `GET /items`.

- `auth.py`: every route here needs an HS256 token signed with `AUTH_TOKEN_SECRET`, carrying `sub`, `role` (`user` or `admin`), `exp` and `aud: synthkb-ai`. `web/lib/ai-token.ts` signs it, so change the two together.
- `documents.py`: the body is streamed rather than multipart so the size limit applies while it arrives. Files are stored under their SHA-256 (`storage.py`), so there is no storage column, and deleting a stored file must first check that no other document row has the same hash.
- `parse.py`: PDFs are hostile input, so pypdf runs in a child process with no environment variables, a timeout and, on Linux, a memory limit. Don't parse uploads in the API or worker process.
- `jobs.py`: approval and job creation share a transaction. A partial unique index allows one active job per document. Workers claim jobs with `SKIP LOCKED` and a lease; `attempts` is the fencing value that stops a worker whose lease expired from writing. `publish` replaces all chunks in one transaction, so reruns are safe, and a published document stays searchable during a rerun.
- `ingestion_jobs.kind` separates publishing (`ingest`) from spec extraction (`specs`), with one active job per document and kind. Publishing queues the extraction in the same transaction, so a failing model never holds back a manual. Without `OPENROUTER_API_KEY` the worker leaves those jobs waiting.
- Lock order is job then document in the worker. Routes lock the document and must check `has_active_job` before inserting a job, never lock an existing one.
- `embed.py`: Voyage `voyage-4` is preferred, OpenAI `text-embedding-3-small` is the fallback when `OPENAI_API_KEY` is set. `Embedders` maps each provider's `chunks` column to its client, preferred first. Ingestion asks every provider and publishes if at least one answers.
- `with_item_name` in `chunk.py` puts the item's maker and name in front of what is embedded and reranked. `chunks.text` stays as printed, because quotes are checked against it. After a change to what is embedded, compare it with `evals/compare_search.py`, then run `kb reembed` where manuals are already published.
- `fill_embeddings` in `jobs.py` adds the vectors a provider missed, for published chunks only. The worker runs it at startup and every five minutes when no job is due, so setting `OPENAI_API_KEY` later also embeds existing manuals.

### Managing manuals

`manuals.py` has `GET`, `PUT` and `DELETE /documents/{id}` for admins, and `/review/manuals/[id]` is their page. Picking a picture there uses `picture_routes.py`.

- Moving a manual to another item drops its vectors, which carry the old name; the worker makes new ones within five minutes. It takes its picture along, unless that item has one. Specs confirmed from it become the draft again, because they were checked for another product.
- `POST /documents/{id}/ingest` takes an optional `Chunking` (`chunk.py`), kept on the document for later reruns. Null columns mean the defaults. The limits are repeated in `web/lib/manuals.ts`. Larger chunks make every answer cost more.
- Deleting removes the document, its chunks, jobs, submissions, picture and file, but not the item. An upload that waits for review must be rejected first. It locks jobs before the document, like the worker, because the jobs are deleted with it.
- `lock_file` keeps deleting a file apart from adding a document with the same one. Whatever adds a document must take it and check that the file still exists.
- Withdrawing keeps the file and tells the uploader why; deleting tells nobody.

### Filling in the forms

`details.py` suggests the maker, name, kind, functions, revision, language, link and rights note of a PDF, for the upload form and the review form.

- `POST /documents/details` reads a file when it is attached, before it is uploaded, and does not keep it. `POST /documents/{id}/details` is for admins. Both return what is saved in `manual_readings` under the file's SHA-256, so a file is normally paid for once. The review form reads the PDF itself if nothing was saved.
- Only suggestions: they never go to `documents` or `items` without a person sending the form. The forms must not overwrite what someone typed.
- The revision, link and rights note are dropped unless they are printed in the pages that were read. The maker and name are not checked, because they are often only a logo.
- Only the first 6 and last 2 pages are parsed, one file at a time in the API, in the same limited child process as in the worker. That is why the API may use 3 GB on Railway.
- Users get 30 readings in 24 hours, failed ones included; admins have no limit of their own. `DAILY_LIMIT_USD` counts them all.
- Don't list the known makers in the prompt: the model then picks one of them for other makers' manuals. `known_maker` matches the spelling afterwards.

### Specs and item pages

`catalog.py` holds both the public catalog and the admin review of extracted specs.

- A model's draft goes to `documents.extracted_specs`. `items.specs` only ever holds specs an admin confirmed; a CHECK requires `specs`, `specs_verified_by` and `specs_document_id` together. Never write a draft to `items`.
- `GET /catalog` and `GET /catalog/{id}` need no token, because visitors may browse. They must only show items with a published document, and never user ids. Specs disappear when the manual they cite is no longer published.
- Admins edit `items.aliases` on the item page. Saving also fulfils requests made under a new alias. Two items may share an alias.
- `items.functions` holds what a module does: up to two `ModuleFunction` values, the main one first, and never for other kinds. Admins set them on the review form and the item page; `details.py` only suggests them. A new function goes in `models.py`, a migration (the CHECK is not autogenerated) and `web/lib/functions.ts`. The list is our own; it is not copied from ModularGrid.
- `pictures.py` finds pictures of the product for an admin to choose from, on the review form or the item page. It renders pages with pdfium, blanks the text and offers what is left in one piece, in the same limited child process as `parse.py`. The browser only sends a page and a box, and the picture is cut from the stored PDF again, so nothing else can become one. Like specs, a picture disappears when its manual is no longer published. Nothing is chosen in advance: a picture is part of someone's manual.
- Page numbers in specs count PDF pages of `specs_document_id`, not printed page numbers.
- `web/lib/specs.ts` mirrors `ItemSpecs` without `maker`, `name` and `kind`, which belong to the item. A new spec field must be added there, in `specFields`, and in `specs.py`.

### Search

`GET /search?q=` (`search.py`, any signed-in user; optional `item_id` and `limit`) merges full-text and vector results with reciprocal rank fusion.

- Everything runs in one SQL statement, so a document withdrawn mid-request cannot appear.
- Full-text matches any word, not all of them, because full questions rarely satisfy an AND query.
- `text_rank` counts the item's maker, name and aliases as part of each chunk and uses `ts_rank`, not `ts_rank_cd`. On the 40 local manuals this put a right passage first for 15 of 16 trial questions, against 4 before. That is a small tuning set, not an evaluation.
- `hnsw.iterative_scan` is required: the status filter runs after the vector index, so without it unpublished neighbours crowd out results. `test_unpublished_neighbours_do_not_crowd_out_results` forces the index to prove this.
- If Voyage fails, the question is embedded by OpenAI and compared with `openai_embedding`. If that fails too, search uses full-text only and returns `degraded: true`.
- `evals/compare_search.py` compares keyword, BM25, vector, hybrid and reranked search on `evals/search_questions.json` (25 questions over all local manuals, in a database of its own called `search_evals`). It costs money, so it is not part of the tests. Only answers are reranked, not `GET /search`.
- On those questions and 24 from `questions.json`, the item's name in the vectors put a right page in the top 5 of hybrid search for 43 of 49, against 38 without. Section titles from the PDF outline on top of that changed nothing worth their code, so `chunks.section` stays empty. Reranked search found nearly all of them either way.
- Vector search always returns its nearest chunks, however unrelated, so a result is not evidence that the manuals answer the question.

### Answers

`POST /answers` (`answers.py`, users and visitors) finds sources, asks a model through OpenRouter, checks the draft and saves it. `GET /answers/{id}` shows it to its asker only, so a reload costs nothing.

- `AnswerWorkflow` in `answers.py` is a LlamaIndex workflow: find, write, verify, and back to write once if the draft is refused. Only an error while finding sources is raised; `Written` carries every other result, with its cost.
- `retrieval.py` wraps search as a LlamaIndex retriever and reranking as a node postprocessor. Don't use LlamaIndex's own Postgres store: it needs SQLAlchemy below 2.1 and its own table, and would not go through `published_chunks()`.
- `chat_model` in `openrouter.py` is LlamaIndex's client for OpenRouter. Keep `max_retries=0`: the default repeats failed calls three times, which nobody reserved. `test_the_request_is_private_strict_and_names_every_model` compares the whole request, so new defaults of LlamaIndex show up there.
- Only answers use LlamaIndex. Specs and details call OpenRouter with httpx, and share `routing` and `response_format` with it.
- The model returns a draft with source numbers and quotes. `check` refuses it unless every quote is in the source it names and every number is in a cited source or the question, with the same unit (`UNITS`). A refused draft goes back to the model once with the problems, then the request fails with `answer_failed`. Never show a draft that `check` did not pass.
- Sources are published chunks plus `items.specs`, never `documents.extracted_specs`. Items named in the question are searched first.
- Real quotes can still be used to argue "no" from silence, which `check` cannot see. So the model must first classify its `evidence`, and only `stated` becomes an answer.
- `rerank.py` lets Voyage `rerank-3-lite` pick the passages from 100 search results. If it fails, the order of search is kept. The few passages from other manuals next to a named item are not reranked on purpose: the reranker prefers another product's page that has the fact, and the model then mixed the products up.
- `names.py` recognises item names. A misspelled one only counts when no name in the question is spelled right; then the search uses the right spelling, all manuals are searched as well, and the model is told it is a guess. Digits must match, so mk3 is never taken for mk4. `closeItems` in `web/lib/catalog.ts` does the same for the home page.
- "Not in the manuals" is a saved result (`not_found`), not an error. No sources means no model call.
- `reserve_question` counts a question before it costs anything, under an advisory lock per user. The limit is 30 in any 24 hours; failed ones do not count, up to 60 attempts. The web app repeats the number in `lib/answers.ts`.
- Visitors without an account send a token with the role `visitor`. Only `CurrentAsker` accepts it, on the three routes for answers. Never add it to `User.role`: that would open every other route. `test_a_visitor_token_opens_nothing_else` tries them all.
- A visitor gets 3 questions and 6 attempts in 24 hours, and one network address 10 attempts (`visitor_limit`, `visitor_busy`). All visitors share `VISITOR_LIMIT_USD` inside `DAILY_LIMIT_USD`, so they cannot use up the answers of accounts.
- `answers.visitor_address` is a keyed hash. The worker erases it after a day (`forget_addresses`).
- When a quoted manual is withdrawn, old answers that cite it turn into `withdrawn` and lose their text.
- `cited_chunk_ids` can point to chunks that a rerun has replaced; the saved quotes and pages are what is shown.
- `spending.py` limits what models may cost in any 24 hours for all users together (`DAILY_LIMIT_USD`, default 1). `reserve` saves the expected cost before a call and `settle` corrects it, so every new paid call needs both. At the limit, questions get 503 `spending_limit` and spec extraction waits. `/extract-specs` and embeddings are not counted.
- `usage.py` adds up `expenses` and `answers` for `/review/usage`, and `web/lib/usage.ts` mirrors its response. It returns totals only: never question texts or who asked. Days are in UTC. A new `ExpenseKind` needs a name and a colour in `app/review/usage/page.tsx`.
- Raise `PROMPT_VERSION` with every change to `SYSTEM`. `OPENROUTER_ANSWER_MODELS` has a default that is duplicated in `.env.example`.
- `evals/compare_answers.py` scores models on `evals/questions.json` (45 questions, 15 of which the manuals do not answer). It costs money, so it is not part of the tests. Run it before changing the prompt, the models, chunking or search.

### Tracing and evaluation runs

`tracing.py` sends spans to one receiver: Langfuse in production (`start_from_env`, in the API and the worker), or Phoenix in evaluations (`evals/recording.py`). Without settings nothing is sent.

- Langfuse gets no content. `note` is for numbers and our own labels only; anything a person, manual or model wrote goes through `write_input` and `write_output`, which do nothing there. A failed step sends the type of the exception, because messages quote drafts. `test_langfuse_never_gets_what_people_manuals_or_models_wrote` proves it; add new kinds of calls to it. `/privacy` describes this.
- Never make the provider the global one of OpenTelemetry, and don't add the Langfuse SDK or auto-instrumentation: those send content.
- A new paid call goes inside `tracing.model_call`. `read_reply` and `ask_model` add the model, tokens and cost. Embeddings and reranking are not traced.
- `evals/recording.py` saves runs in Phoenix if it is running. It only sends to this computer, because runs hold text of the manuals. The scripts keep their own scoring; Phoenix only stores it.

### MCP server and rack check

`kb mcp` (`mcp_server.py`) serves `find_items`, `get_specs`, `search_manuals` and `check_rack` over stdio. `rack.py` holds the arithmetic and knows nothing about MCP.

- `kb mcp` has no sign-in: it runs on the computer of someone who has the database settings.
- Assistants elsewhere use `/mcp` of the web app (`web/app/mcp/route.ts`), which signs them in with OAuth (`mcp()` in `lib/auth.ts`, `/consent`) and forwards to `/mcp` of the API (`mcp_http.py`) with our own token, always with the role `user`. The API's route is added when it starts, so it is not in `/openapi.json`.
- Only testers may connect assistants: `user.assistants`, off by default, which admins switch on `/review/people`, also for themselves.
- A token of an assistant lives for an hour, so `/mcp` checks the account, that switch and the consent on every call (`assistantAccess` in `lib/users.ts`). Without a consent it answers 401, so that the assistant asks the person again.
- `/assistants` has the steps to connect and the connected apps (`lib/connections.ts`). Only testers see it, and people who still have a connection. It repeats the limits of `assistants.py`. Disconnecting deletes the tokens along with the consent, because Better Auth keeps them.
- An assistant is only allowed `manuals:read`. Don't add the scope `openid`: it gives away names and addresses. Keep open client registration off; assistants name themselves with a public document (CIMD).
- Its connection is read-only in Postgres, so a tool that writes fails. `test_tools_cannot_write` proves it.
- Nothing may print to stdout, which carries the protocol. Logs go to stderr.
- `check_rack` only uses `items.specs` of published manuals. A value that is not stated makes a check `unknown`, never zero. Over the limit is `does_not_fit` even when values are missing.
- `place` puts modules in rows widest first. With several rows, finding no arrangement does not prove there is none, so that is `unknown` too.
- With `kb mcp`, searches embed the question, which costs money and is not counted, like `GET /search`.
- `assistants.py` limits `/mcp`: 200 calls in 24 hours per person, 100 of them searches, counted in `assistant_calls` before they run. The worker deletes the rows after a day (`forget_calls`). A new tool goes in `TOOLS`, or it is counted and logged as `unknown`.
- Searches through `/mcp` reserve `ExpenseKind.ASSISTANT_SEARCH`. When the daily budget is used up, they match words only.
- The log says which tool ran, how it ended and how long it took. Never log or save what was asked, or who asked.

### Racks and patch suggestions

`racks.py` has saved racks and `patches.py` the suggestions for them. `/racks` is their page.

- `POST /racks/check` needs no token, because visitors may plan a rack. It takes any item id, so it must not name items without a published manual.
- `load_modules(missing_ok=True)` keeps such items as modules nothing is known about. Dropping them would make a total look complete.
- The planner asks `app/api/racks/check` and not a Server Action, because those wait for each other. An unsaved plan is a `useDraft` in the tab.
- A question with `rack_id` only searches the manuals of that rack (`within` in `answers.py`). The answer page asks without it.
- A patch over several modules is not in any manual, so `check` of `answers.py` cannot prove it. `check_patch` proves less: each jack and control is named in an exact quote from its module's manual, copies exist, an input takes one cable, and numbers are cited. It cannot see that an output is an output, or that a patch sounds good, so the page must keep saying that these are untested ideas.
- One good patch is enough. Only when none passes does the model get the problems, once.
- At most `MAX_MODULES` manuals are read: those named in the goal first, then different functions. The others are listed as `left_out`.
- Deleting a rack empties its suggestions but keeps the rows, because they count towards the daily limit.
- Raise `PROMPT_VERSION` in `patches.py` with every change to its `SYSTEM`. It uses `OPENROUTER_ANSWER_MODELS`. There is no evaluation of the suggestions yet.

### Research agent

`research.py` is a LangGraph graph (`agent`, `tools`, `approve`) for questions that take several steps. `kb research` runs it with the state in memory, and `research_runs.py` for the web app with the state in Postgres.

- `answers.py` stays a fixed LlamaIndex workflow. Don't move it into the agent.
- A spec that is not in `items.specs` needs `propose_spec`: code checks the quote, number and unit, then `interrupt()` asks a person. Approved values live in the state of that run and are never written to `items`.
- LangGraph runs a node again from its first line on resume, so nothing with an effect may come before `interrupt()` in `approve`.
- `verdict` words the result of a rack check. Never show the model's title or points next to it: a point with real quotes and numbers can still be false. So a second question next to a rack question goes unanswered.
- Limits of a case or supply must be numbers in the question (`check_limits`).
- `web_research.py` adds the nodes `plan`, `search` (in parallel), `synthesize` and `review` for a run that ends in `not_found`. A `failed` run or a rack check never goes there. Without a `Web`, `create_agent` leaves them out.
- Sources from the web are the excerpts in the `url_citation` annotations, never what the searching model says. Keep the engine `exa`: native search returns no excerpts to check quotes against, and OpenAI's ignores `excluded_domains`, which keeps ModularGrid out.
- `check_report` runs `check` of `answers.py` on them. If the question states HP, mA or A, that number proves nothing and the title is a fixed one, because the model added up widths against its instructions. The reviewer starts with the last of `OPENROUTER_ANSWER_MODELS`, so that no model reviews itself. Never show a report it refused.
- What the web says stays in `research_runs.web_points` and never goes to `items`. The page must keep saying that nobody checked it.
- Web calls reserve `ExpenseKind.WEB_RESEARCH`, which has its own limit (`WEB_RESEARCH_LIMIT_USD`) inside `DAILY_LIMIT_USD`. `plan` only starts a round that fits the budget; otherwise the run stays `not_found`.
- Parallel searches write `cost`, `pages` and `searched` together, so nodes return what to add, not the new total.
- Models stop early or skip the rack check, and a prompt did not prevent it. So `answer` is refused once for each of two reasons (`sent_back`): the question states a limit in HP, mA or A but there was no `check_rack`, or values are missing that nobody was asked about. After that it may finish.
- Every model call about the manuals reserves `ExpenseKind.RESEARCH`. When the budget is used up, the run can go on later on the same thread.
- Keep the state plain data, because the Postgres checkpointer saves it. That creates its own tables (`checkpoint*`), which our migrations must not touch. `migrations/env.py` sets them up after every upgrade.
- `research_runs` holds what the page shows. A run works in a thread pool of the API, and `durability="sync"` saves each step before the next one costs money. The saved steps are deleted with the result, or after a week by the worker (`forget_runs`).
- `attempt` is the fencing value: whoever goes on with a run raises it, and `save` refuses writes with an older one. A run that is `running` but untouched for `STALE` has lost its process. It counts as `paused` and can go on.
- A run that stops by itself can go on `MAX_CONTINUES` times, because a failed call may have cost money. One run per person at a time is a partial unique index.
- `/research` polls while a run is working. `web/lib/research.ts` mirrors the responses and error codes. Nothing is chosen in advance in the approval form.
- LangSmith tracing turns itself on when `LANGSMITH_TRACING` is set, and then sends questions and manual text away. Don't set it; `tracing.py` covers research too.

### Requests

`request_routes.py` has the routes for requesting missing manuals, voting and the admin review; `requests.py` has the matching that `jobs.py` also uses.

- `GET /requests` is public and never says who asked or voted. Everything else needs a token. Users can add 10 requests in 24 hours; voting is not limited.
- `match_key` decides what is the same product: letters, digits and `+` only, so "0-Coast" equals "0coast" but Tracker+ is not Tracker. The expression is in the generated column in `models.py` and in `requests.py`; change both, with a migration.
- Every write to requests or votes, and `publish` in the worker, first takes the lock in `lock_requests`. That is what keeps merging, voting and publishing apart, so new writes must take it too.
- Publishing a manual fulfils the requests that match its item's name or aliases, declined ones included. An admin links requests with other wording by hand. A withdrawn manual can be requested again.
- Merging moves the votes, once per user, and `merged_into` is always one step long.
- `notices.py` emails voters from the worker. A vote on a fulfilled request without `notified_at` is due, so there is no queue to fill. It reads Better Auth's `user` table, which may not exist yet, and only writes to people with a confirmed address. It gives up after 5 attempts or 7 days.

`docker/postgres/init.sql` runs only when the `pgdata` volume is first created. Edits to it don't reach an existing database unless the volume is recreated (`docker compose down -v`, which deletes local data).

## Manuals

`manuals/` holds manufacturer PDFs for popular Eurorack modules and synths. The PDFs are copyrighted and gitignored, so they exist only locally; `manuals/sources.csv` is the committed record of rank, source URL, checksum, and which manuals are link-only. `manuals/week1.md` records the eight manuals chosen for the first extraction pass. Module ranks come from DivKid's published 2024 list and synth ranks from Reverb's 2025 bestsellers. Don't scrape ModularGrid: its robots.txt blocks AI crawlers and requires written authorization to extract data for other datasets. Inspect tests build fixture PDFs; they do not read `manuals/`.

## Web specifics

@web/AGENTS.md

- Env vars live in `web/.env` (copy `web/.env.example`). It is separate from the root `.env`, and `AUTH_TOKEN_SECRET` must be the same in both.
- `lib/auth.ts` is the Better Auth config. Its CLI loads the file directly, so it can't import `server-only` or use the `@/` alias. After adding a plugin or field, run `pnpm exec auth migrate`.
- Email goes out over plain SMTP: `lib/email.ts` for accounts and `ai/src/synthkb/mail.py` for voters, both with `SMTP_URL` and `EMAIL_FROM`. Without them, development uses Mailpit and production fails to send. The worker needs `WEB_URL` too, and sends nothing if one is missing.
- Sign-up needs an invitation unless `OPEN_SIGN_UP=true`. `lib/invite-plugin.ts` holds the rules and table, `lib/invites.ts` what `/review/people` does. A valid token proves the address, so those accounts start confirmed. Only the token's hash is stored.
- `/review/people` also lists accounts (`lib/users.ts`), makes admins and blocks people, through the admin plugin of Better Auth. Admins cannot change their own account there, so one always remains. Blocking ends all sessions, hides nothing the person added, and the reason is only shown to admins.
- `lib/turnstile.ts` checks visitors' questions and open sign-ups with Cloudflare Turnstile, and refuses when in doubt. Without both keys the question box asks visitors to sign in, and sign-up has no such check. `web/e2e/turnstile.mjs` stands in for Cloudflare.
- `lib/asker.ts` knows who is asking: the account, or the signed `visitor` cookie. Answers stay with the visitor after signing in, because moving them would reset the count, so read them through `fetchAnswer`. Use `AskBox`, not `AskForm`, on pages.
- `lib/next-path.ts` lists the pages people may return to after signing in; add new ones there. `lib/return-to.ts` keeps the page and the question in the browser. Never put a question in a link or an email.
- The quote in `app/answers/[id]/evidence.tsx` is one element that CSS moves to the side on wide screens. Don't add a second copy for phones: screen readers would read both.
- `/privacy` says what is saved. Change it together with what is saved.
- `web/e2e` runs invite-only, with a second server on port 3101 for open sign-up.
- People must confirm their address before they can sign in, and signing in sends a new link. Sign-up and password reset give the same answer whether or not an account exists; keep it that way. Never put a name from the sign-up form in an email.
- Read the session through `lib/session.ts` (`getCurrentUser`, `requireUser`, `requireAdmin`), below a `<Suspense>` boundary: with Cache Components a session read outside one fails the build. Check it in every page, action and route handler. Sessions are deliberately not cached, so role changes and bans apply at once.
- `lib/ai-service.ts` is the only way to call the AI service. It signs a 60-second token for the current user. Use `aiGet` or `tryAiFetch` rather than catching errors from `aiFetch`: Next.js cancels fetches with an error while prefetching, and that must be rethrown or it looks like an outage.
- `lib/answers.ts` mirrors the responses of `answers.py`, and `lib/requests.ts` those of `request_routes.py`. Don't give form fields a fixed `id`: the hidden previous page can hold the same one, so use `useId`.
- `lib/uploads.ts` mirrors the response shapes and error codes of `ai/src/synthkb/documents.py`, so change the two together.
- Uploads go through the route handlers in `app/api/uploads`, which stream the body with `lib/send-pdf.ts`; Server Actions buffer it and stop at 1 MB. Requiring `Content-Type: application/pdf` in `lib/send-pdf.ts` is also the CSRF protection, so don't loosen it.
- `/review` keeps its tab and selected upload in the query string. Its Server Actions check `requireAdmin` themselves, and the PDF frame uses `app/api/documents/[id]/file`, which answers 404 to anyone but an admin.
- `useDraft` in `lib/draft-store.ts` keeps unsaved spec corrections for as long as the tab is open. A draft only counts for the values it was made from.
- On phones, `ReviewList` shows only the current entry, which it finds by `aria-current="true"`, and `PdfFrame` leaves the PDF out. Hiding it with CSS is not enough: browsers load it anyway.
- The address of the site is only known at runtime, so use `siteUrl` after a request-time call (`app/robots.ts`, `app/sitemap.ts`, item pages), never in static metadata. New private pages go in the list in `app/robots.ts`, new public ones in `app/sitemap.ts`.
- `lib/share-picture.tsx` draws the pictures for shared links, with the fonts in `assets/` (the Dockerfile copies them) and its own copy of the colours. Only checked specs may appear there.
- Items in a list are shown with `ItemCard`, from `GET /catalog` (`pickItems` when only the ids are known). `ItemPicture` draws a panel or a keyboard for items without a picture. `/items/[id]/photo` is the picture from the manual, `/items/[id]/picture` the one for shared links.
- Links on a line of their own use `tapLinkClass`, which gives them 44 px on touch screens without moving anything.
- `htmlLimitedBots` in `next.config.ts` adds Googlebot to the list of Next.js, because Google ignores a canonical address outside the head.
- People can fill in a form before React loads, which fires no change event. Read values from the form on submit instead of relying only on state.
- The site is light only. Colours are named tokens in `app/globals.css`; shared control classes are in `components/styles.ts`.
- On yellow, use `strongInputClass`: the grey field border is too faint there. On black, set `--focus-ring` to a colour that shows, as the review bar does.
- Nothing may move while a page loads: a `<Suspense>` fallback must be as tall as what replaces it, and `AskPlaceholder` as tall as `AskForm`. `e2e/pages.spec.ts` measures this on a phone. The phone menu is a popover in the header, which stays when the page changes, so links in it must close it.
- `app/not-found.tsx` is sent with every page, so keep client components out of it. `app/global-error.tsx` replaces the layout, so it loads its own font and styles.

- `next.config.ts` enables `cacheComponents` and `partialPrefetching`, which change how rendering, caching and prefetching behave. Check the bundled docs before adding data fetching or dynamic routes.
- Tailwind v4 runs through the `@tailwindcss/turbopack` loader rule in `next.config.ts`, not PostCSS. Theme tokens live in `app/globals.css` (`@theme inline`); there is no Tailwind config file.
- Vitest uses the `node` environment with no DOM or React testing setup, and the `@/*` path alias from `tsconfig.json` is not configured for it.
