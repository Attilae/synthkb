"""The real API and worker with fake embeddings and specs, for the tests in web/e2e.

python tests/e2e_services.py api PORT | worker
"""

import sys

import uvicorn

from fake_embeddings import fake_embedders, fake_reranker
from fake_openrouter import (
    fake_details_reader,
    fake_extractor,
    fake_patch_writer,
    fake_research_model,
    fake_web,
    fake_writer,
)
from synthkb import cli
from synthkb.answers import writer_from_env
from synthkb.details import details_reader_from_env
from synthkb.embed import embedders_from_env
from synthkb.main import app
from synthkb.patches import patch_writer_from_env
from synthkb.rerank import reranker_from_env
from synthkb.research_runs import model_from_env
from synthkb.web_research import web_from_env

embedders = fake_embedders()

match sys.argv[1:]:
    case ["api", port]:
        app.dependency_overrides[embedders_from_env] = lambda: embedders
        app.dependency_overrides[reranker_from_env] = lambda: fake_reranker()
        app.dependency_overrides[writer_from_env] = fake_writer
        app.dependency_overrides[details_reader_from_env] = fake_details_reader
        app.dependency_overrides[patch_writer_from_env] = fake_patch_writer
        research_model = fake_research_model()
        app.dependency_overrides[model_from_env] = lambda: research_model
        web = fake_web()
        app.dependency_overrides[web_from_env] = lambda: web
        uvicorn.run(app, host="127.0.0.1", port=int(port), log_level="warning")
    case ["worker"]:
        cli.embedders_from_env = lambda: embedders
        cli.openrouter_from_env = fake_extractor
        cli.worker()
    case _:
        sys.exit(__doc__)
