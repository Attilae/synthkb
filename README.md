# Synth KB

A reviewed knowledge base for synthesizers and Eurorack modules.

| Path | What it is |
|---|---|
| `web/` | Next.js app |
| `ai/` | Python service, managed with uv |
| `compose.yml` | Postgres 17 with pgvector |

The database password in `compose.yml` is for this local database only.

```console
docker compose up -d
cd ai && uv run alembic upgrade head
cd ai && uv run pytest
cd ai && uv run kb inspect ../manuals/modules/make-noise_maths.pdf
cd ai && uv run --env-file ../.env uvicorn synthkb.main:app --reload
cd web && pnpm test
cd web && pnpm dev
```

`POST /extract-specs` takes manual pages and returns validated `ItemSpecs`. Tests use a fake extractor and do not call the API. `.env` needs `ANTHROPIC_API_KEY` to run the server.

`DATABASE_URL` for the local database is in `.env.example`. CI runs the Python and Next.js test suites.
