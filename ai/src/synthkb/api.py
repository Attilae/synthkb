import asyncio
import logging
import os
from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException

from synthkb.answers import router as answers_router
from synthkb.auth import CurrentAdmin
from synthkb.catalog import router as catalog_router
from synthkb.details import router as details_router
from synthkb.documents import router as documents_router
from synthkb.extract import (
    Extractor,
    ExtractSpecsRequest,
    InvalidSpecs,
    validate_extracted,
)
from synthkb.manuals import router as manuals_router
from synthkb.mcp_http import serve_mcp
from synthkb.patches import router as patches_router
from synthkb.picture_routes import router as pictures_router
from synthkb.racks import router as racks_router
from synthkb.request_routes import router as requests_router
from synthkb.research_runs import router as research_router
from synthkb.search import router as search_router
from synthkb.specs import ItemSpecs
from synthkb.spending import router as spending_router
from synthkb.usage import router as usage_router


logger = logging.getLogger(__name__)

REQUIRED_SETTINGS = ("AUTH_TOKEN_SECRET", "DATABASE_URL", "S3_BUCKET")


def create_app(
    get_extractor: Callable[[], Extractor], timeout: float = 30
) -> FastAPI:
    app = FastAPI(lifespan=serve_mcp)
    app.include_router(answers_router)
    app.include_router(catalog_router)
    app.include_router(details_router)
    app.include_router(documents_router)
    app.include_router(manuals_router)
    app.include_router(patches_router)
    app.include_router(pictures_router)
    app.include_router(racks_router)
    app.include_router(requests_router)
    app.include_router(research_router)
    app.include_router(search_router)
    app.include_router(spending_router)
    app.include_router(usage_router)

    @app.get("/health")
    def health() -> str:
        """The host sends no traffic to a new version until this answers 200.

        It leaves out the database: the host also restarts what is unhealthy.
        """
        missing = [name for name in REQUIRED_SETTINGS if not os.environ.get(name)]
        if missing:
            logger.error("not healthy, settings missing: %s", ", ".join(missing))
            raise HTTPException(status_code=503, detail={"error": "missing_settings"})
        return "ok"

    @app.post("/extract-specs", response_model=ItemSpecs)
    async def extract_specs(
        admin: CurrentAdmin,
        body: ExtractSpecsRequest,
        extractor: Annotated[Extractor, Depends(get_extractor)],
    ) -> ItemSpecs:
        try:
            async with asyncio.timeout(timeout):
                raw = await extractor.extract_specs(body.pages)
        except TimeoutError:
            raise HTTPException(
                status_code=504, detail={"error": "timeout"}
            ) from None
        except Exception as exc:
            logger.warning("spec extraction failed: %r", exc)
            raise HTTPException(
                status_code=502, detail={"error": "provider_failed"}
            ) from None
        try:
            return validate_extracted(raw, body.pages)
        except InvalidSpecs:
            raise HTTPException(
                status_code=422, detail={"error": "invalid_specs"}
            ) from None

    return app
