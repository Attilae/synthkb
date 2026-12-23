# The API and the worker share this image; the worker is started with `kb worker`.
FROM ghcr.io/astral-sh/uv:0.11.26-python3.11-trixie-slim AS build
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --locked --no-dev --no-install-project
COPY src ./src
RUN uv sync --locked --no-dev --no-editable

FROM python:3.11-slim-trixie
WORKDIR /app
RUN useradd --system app
COPY --from=build /app/.venv ./.venv
COPY alembic.ini ./
COPY migrations ./migrations
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1
USER app
# An empty host listens on both IPv4 and IPv6; private networks may use either.
CMD ["sh", "-c", "exec uvicorn synthkb.main:app --host '' --port ${PORT:-8000}"]
