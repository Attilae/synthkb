# Synth KB

A reviewed knowledge base for synthesizers and Eurorack modules.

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

The web app reads `web/.env`; copy `web/.env.example` and use the same `AUTH_TOKEN_SECRET` as the root `.env`. Creating an account takes an invitation, which admins send at `/review/people`. With `OPEN_SIGN_UP=true` in `web/.env` anyone can sign up, after confirming their email address. Visitors can ask three questions a day without an account when the two `TURNSTILE_` keys are set; the example file has test keys. New accounts get the `user` role.

Answers and spec extraction stop when they have cost `DAILY_LIMIT_USD` in 24 hours, for all users together; the review pages show the total. Admins can withdraw a published manual from `/review`.

Email goes out over SMTP (`SMTP_URL` and `EMAIL_FROM` in both `.env` files): links to confirm an address or choose a new password from the web app, and news about requested manuals from the worker. Locally nothing leaves the computer; read it at http://localhost:8025.

`DATABASE_URL` for the local database is in `.env.example`. CI runs all tests on every push to any branch.

[docs/deployment.md](docs/deployment.md) explains how to put it online. `docker/check-images.sh` builds the production images and checks that they start.

The integration and end-to-end tests use throwaway services, separate from the local ones:

```console
docker compose -f compose.test.yml up -d --wait
cd ai && TEST_DATABASE_URL=postgresql://synthkb:synthkb@localhost:55432/synthkb TEST_S3_ENDPOINT_URL=http://localhost:58333 uv run pytest
cd web && pnpm exec playwright install --only-shell chromium && pnpm test:e2e
docker compose -f compose.test.yml down
```
