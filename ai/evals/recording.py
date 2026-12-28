"""Keep evaluation runs in Phoenix, to compare them question by question.

    docker compose --profile evals up -d phoenix     # then open http://localhost:6006

The scripts save their runs there if it is running, and otherwise only print. It only
ever sends to this computer: the runs contain text from the manuals.
"""

import subprocess
from collections.abc import Iterable, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import httpx
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from phoenix.client import Client

from synthkb import tracing

URL = "http://localhost:6006"
PROJECT = "synthkb-evals"


@dataclass
class Run:
    question: str
    output: Any
    start: datetime
    end: datetime
    # Each is a number, and why. Phoenix shows the average.
    scores: Mapping[str, tuple[float, str | None]]
    repetition: int = 1
    trace_id: str | None = None
    error: str | None = None


@dataclass
class Experiment:
    name: str
    settings: Mapping[str, Any] = field(default_factory=dict)
    runs: list[Run] = field(default_factory=list)


def code_version() -> str:
    def git(*args: str) -> str:
        done = subprocess.run(["git", *args], capture_output=True, text=True)
        return done.stdout.strip()

    changed = git("status", "--porcelain", "--untracked-files=no")
    return git("rev-parse", "--short", "HEAD") + (" with changes" if changed else "")


class Recorder:
    """Made before the run, so that its traces are sent too."""

    def __init__(self, url: str = URL) -> None:
        self._url = url
        self._client = Client(base_url=url)
        self._traces = tracing.send_to(
            OTLPSpanExporter(endpoint=f"{url}/v1/traces"),
            content=True,
            resource={"openinference.project.name": PROJECT},
        )

    def save(
        self,
        dataset: str,
        rows: Iterable[Mapping[str, Any]],
        experiments: Iterable[Experiment],
        repetitions: int = 1,
    ) -> None:
        """`rows` are the questions as in the JSON file. Changing one there makes a new
        version of the dataset, and older experiments keep theirs."""
        self._traces.force_flush()
        saved = self._client.datasets.create_dataset(
            name=dataset,
            examples=[
                {
                    "id": row["question"],
                    "input": {"question": row["question"]},
                    "output": {
                        key: value for key, value in row.items() if key != "question"
                    },
                    "metadata": {},
                }
                for row in rows
            ],
        )
        # `id` is the question here, and `node_id` what Phoenix calls it.
        ids = {row["id"]: row["node_id"] for row in saved.examples}
        api = self._client.experiments
        version = code_version()
        for experiment in experiments:
            created = api.create(
                dataset_id=saved.id,
                dataset_version_id=saved.version_id,
                experiment_name=experiment.name,
                experiment_metadata={"code": version, **experiment.settings},
                repetitions=repetitions,
            )

            def save_run(run: Run, experiment_id: str = created["id"]) -> None:
                logged = api.log_run(
                    experiment_id=experiment_id,
                    dataset_example_id=ids[run.question],
                    output=run.output,
                    start_time=run.start,
                    end_time=run.end,
                    repetition_number=run.repetition,
                    trace_id=run.trace_id,
                    error=run.error,
                )
                for name, (score, why) in run.scores.items():
                    api.log_evaluation(
                        experiment_run_id=logged["id"],
                        name=name,
                        score=score,
                        explanation=why,
                    )

            with ThreadPoolExecutor(8) as pool:
                list(pool.map(save_run, experiment.runs))
        print(f"\nSaved in Phoenix: {self._url}/datasets/{saved.id}/experiments")


def recorder() -> Recorder | None:
    """Asked before anything is spent."""
    try:
        httpx.get(f"{URL}/v1/datasets", timeout=5).raise_for_status()
    except httpx.TransportError:
        print("Phoenix is not running, so this run is only printed.")
        return None
    return Recorder()
