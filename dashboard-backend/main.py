from __future__ import annotations

import csv
import json
import os
import subprocess
import threading
import time
from collections import deque
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
EXPERIMENT_SCRIPT = ROOT / "experiments" / "run_experiment.py"
OUTPUT_DIR = ROOT / "experiments" / "output"

app = FastAPI(title="CAPE Dashboard Control API")


class ExperimentParams(BaseModel):
    duration: int = 90
    traffic_interval: float = 0.1
    inject_service: str = "payment-service"
    inject_at: int = 30
    inject_for: int = 30
    cpu_burn_ms: int = 50
    delay_ms: int = 150
    error_rate: float = 0.2


_process: subprocess.Popen | None = None
_started_at: float | None = None
_finished_at: float | None = None
_exit_code: int | None = None
_log_tail = deque(maxlen=300)
_lock = threading.Lock()


def _list_run_dirs() -> list[Path]:
    if not OUTPUT_DIR.exists():
        return []
    return sorted(
        [path for path in OUTPUT_DIR.iterdir() if path.is_dir() and path.name.startswith("run_")],
        key=lambda path: path.name,
    )


def _latest_run_dir() -> Path | None:
    run_dirs = _list_run_dirs()
    if not run_dirs:
        return None
    return run_dirs[-1]


def _read_manifest(run_dir: Path | None) -> dict | None:
    if run_dir is None:
        return None
    manifest_path = run_dir / "manifest.json"
    if not manifest_path.exists():
        return None
    with manifest_path.open("r", encoding="utf-8") as f:
        return json.load(f)


def _resolve_output_paths() -> dict[str, Path]:
    latest_run = _latest_run_dir()
    if latest_run is not None:
        manifest = _read_manifest(latest_run)
        if manifest is not None:
            artifacts = manifest.get("artifacts", {})
            resolved = {
                name: Path(path)
                for name, path in artifacts.items()
                if name in {"anomaly_scores", "cascade_risks", "telemetry_aggregated", "telemetry_raw"}
            }
            if resolved:
                return resolved

    return {
        "telemetry_raw": OUTPUT_DIR / "telemetry_raw.csv",
        "telemetry_aggregated": OUTPUT_DIR / "telemetry_aggregated.csv",
        "anomaly_scores": OUTPUT_DIR / "anomaly_scores.csv",
        "cascade_risks": OUTPUT_DIR / "cascade_risks.csv",
    }


def _reader_thread(stream) -> None:
    for line in iter(stream.readline, ""):
        _log_tail.append(line.rstrip())
    stream.close()


def _monitor_thread(proc: subprocess.Popen) -> None:
    global _process, _finished_at, _exit_code
    code = proc.wait()
    with _lock:
        _exit_code = code
        _finished_at = time.time()
        _process = None


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.post("/run-experiment")
def run_experiment(params: ExperimentParams):
    global _process, _started_at, _finished_at, _exit_code

    with _lock:
        if _process is not None:
            raise HTTPException(status_code=409, detail="Experiment already running")

        cmd = [
            os.sys.executable,
            str(EXPERIMENT_SCRIPT),
            "--duration",
            str(params.duration),
            "--traffic-interval",
            str(params.traffic_interval),
            "--inject-service",
            params.inject_service,
            "--inject-at",
            str(params.inject_at),
            "--inject-for",
            str(params.inject_for),
            "--cpu-burn-ms",
            str(params.cpu_burn_ms),
            "--delay-ms",
            str(params.delay_ms),
            "--error-rate",
            str(params.error_rate),
        ]

        _log_tail.clear()
        _log_tail.append(f"Starting: {' '.join(cmd)}")

        proc = subprocess.Popen(
            cmd,
            cwd=str(ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

        _process = proc
        _started_at = time.time()
        _finished_at = None
        _exit_code = None

        t_reader = threading.Thread(target=_reader_thread, args=(proc.stdout,), daemon=True)
        t_reader.start()

        t_monitor = threading.Thread(target=_monitor_thread, args=(proc,), daemon=True)
        t_monitor.start()

    return {"started": True}


@app.post("/run-experiment/stop")
def stop_experiment():
    global _process
    with _lock:
        if _process is None:
            return {"stopped": False, "reason": "No running experiment"}
        _process.terminate()
        return {"stopped": True}


@app.get("/run-experiment/status")
def experiment_status():
    with _lock:
        running = _process is not None
        output_paths = _resolve_output_paths()
        latest_run = _latest_run_dir()
        return {
            "running": running,
            "started_at": _started_at,
            "finished_at": _finished_at,
            "exit_code": _exit_code,
            "log_tail": list(_log_tail),
            "latest_run_dir": str(latest_run) if latest_run else None,
            "outputs": {
                "anomaly_scores": str(output_paths["anomaly_scores"]),
                "cascade_risks": str(output_paths["cascade_risks"]),
                "telemetry_aggregated": str(output_paths["telemetry_aggregated"]),
            },
        }


@app.get("/outputs/{name}")
def read_output(name: str):
    allowed = _resolve_output_paths()
    path = allowed.get(name)
    if path is None:
        raise HTTPException(status_code=404, detail="Unknown output")
    if not path.exists():
        raise HTTPException(status_code=404, detail="Output not found")

    with path.open("r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        rows = list(reader)
    return JSONResponse(content={"rows": rows})


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8010)
