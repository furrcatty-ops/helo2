"""
Run the end-to-end CAPE MVP experiment.

Pipeline:
1) Generate traffic through API gateway.
2) Optionally inject faults in a target service.
3) Query Prometheus + cAdvisor metrics over time.
4) Run Isolation Forest anomaly scoring.
5) Run cascade risk prediction over dependency graph.
"""

import argparse
import csv
import json
import os
import shutil
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import requests


PROM_URL = "http://localhost:9090"
GATEWAY_PROCESS_URL = "http://localhost:8000/process"

SERVICES = [
    "api-gateway",
    "auth-service",
    "payment-service",
    "notification-service",
    "database",
]

PROM_QUERIES = {
    "cpu_percent": (
        "100 * sum by (container_label_com_docker_compose_service) "
        "(rate(container_cpu_usage_seconds_total"
        "{container_label_com_docker_compose_service!=\"\"}[1m]))"
    ),
    "mem_mb": (
        "sum by (container_label_com_docker_compose_service) "
        "(container_memory_working_set_bytes"
        "{container_label_com_docker_compose_service!=\"\"}) / 1024 / 1024"
    ),
    "latency_ms": (
        "1000 * histogram_quantile(0.95, "
        "sum by (service, le) (rate(request_latency_seconds_bucket[1m])))"
    ),
    "error_rate": "sum by (service) (rate(error_count_total[1m]))",
    "req_throughput": "sum by (service) (rate(request_count_total[1m]))",
}


def query_prometheus(query: str) -> list[dict]:
    resp = requests.get(
        f"{PROM_URL}/api/v1/query",
        params={"query": query},
        timeout=5,
    )
    resp.raise_for_status()
    body = resp.json()
    if body.get("status") != "success":
        return []
    return body["data"].get("result", [])


def _metric_by_service(query_result: list[dict], key: str) -> dict[str, float]:
    values = {}
    for item in query_result:
        metric = item.get("metric", {})
        service = metric.get("service") or metric.get("container_label_com_docker_compose_service")
        if not service:
            continue
        raw = item.get("value", [None, "0"])[1]
        try:
            values[service] = float(raw)
        except (TypeError, ValueError):
            values[service] = 0.0
    return values


def collect_telemetry_snapshot() -> list[dict]:
    by_feature = {}
    for feature, query in PROM_QUERIES.items():
        result = query_prometheus(query)
        by_feature[feature] = _metric_by_service(result, feature)

    ts = time.time()
    rows = []
    for service in SERVICES:
        row = {"timestamp": ts, "service": service}
        for feature in PROM_QUERIES:
            row[feature] = by_feature[feature].get(service, 0.0)
        rows.append(row)
    return rows


def write_csv(path: Path, rows: list[dict]) -> None:
    if not rows:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)


def copy_latest(src: Path, latest_path: Path) -> None:
    latest_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, latest_path)


def write_manifest(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)


def aggregate_service_metrics(rows: list[dict]) -> list[dict]:
    if not rows:
        return []
    grouped = {svc: [] for svc in SERVICES}
    for row in rows:
        grouped.setdefault(row["service"], []).append(row)

    features = list(PROM_QUERIES.keys())
    out = []
    for service, samples in grouped.items():
        if not samples:
            out.append({"service": service, **{f: 0.0 for f in features}})
            continue
        agg = {"service": service}
        for feature in features:
            agg[feature] = sum(float(s.get(feature, 0.0)) for s in samples) / len(samples)
        out.append(agg)
    return out


def generate_traffic(stop_event: threading.Event, interval_s: float) -> None:
    while not stop_event.is_set():
        try:
            requests.post(GATEWAY_PROCESS_URL, timeout=2)
        except Exception:
            pass
        time.sleep(interval_s)


def set_chaos(service: str, payload: dict) -> None:
    port_map = {
        "api-gateway": 8000,
        "auth-service": 8001,
        "payment-service": 8002,
        "notification-service": 8003,
        "database": 8004,
    }
    port = port_map[service]
    requests.post(f"http://localhost:{port}/chaos/config", json=payload, timeout=3)


def run_cmd(cmd: list[str], cwd: Path) -> None:
    subprocess.run(cmd, cwd=str(cwd), check=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--duration", type=int, default=90, help="Experiment duration in seconds")
    parser.add_argument("--traffic-interval", type=float, default=0.1, help="Seconds between requests")
    parser.add_argument("--inject-service", default="payment-service", help="Service to inject fault into")
    parser.add_argument("--inject-at", type=int, default=30, help="Second to inject fault")
    parser.add_argument("--inject-for", type=int, default=30, help="Fault duration in seconds")
    parser.add_argument("--cpu-burn-ms", type=int, default=50)
    parser.add_argument("--delay-ms", type=int, default=150)
    parser.add_argument("--error-rate", type=float, default=0.2)
    parser.add_argument("--cascade-max-hops", type=int, default=1)
    parser.add_argument("--cascade-damping", type=float, default=1.0)
    parser.add_argument("--cascade-min-contribution", type=float, default=0.0)
    args = parser.parse_args()

    root = Path(__file__).resolve().parents[1]
    out_dir = root / "experiments" / "output"
    run_id = datetime.now(timezone.utc).strftime("run_%Y%m%dT%H%M%SZ")
    run_dir = out_dir / run_id
    raw_csv = run_dir / "telemetry_raw.csv"
    agg_csv = run_dir / "telemetry_aggregated.csv"
    anomaly_csv = run_dir / "anomaly_scores.csv"
    risk_csv = run_dir / "cascade_risks.csv"
    latest_raw_csv = out_dir / "telemetry_raw.csv"
    latest_agg_csv = out_dir / "telemetry_aggregated.csv"
    latest_anomaly_csv = out_dir / "anomaly_scores.csv"
    latest_risk_csv = out_dir / "cascade_risks.csv"
    manifest_path = run_dir / "manifest.json"

    print("Starting traffic generation...")
    stop_event = threading.Event()
    t = threading.Thread(target=generate_traffic, args=(stop_event, args.traffic_interval), daemon=True)
    t.start()

    all_rows = []
    start = time.time()
    injected = False
    cleared = False

    try:
        while True:
            elapsed = int(time.time() - start)
            if elapsed >= args.inject_at and not injected:
                print(f"Injecting fault into {args.inject_service}...")
                set_chaos(
                    args.inject_service,
                    {
                        "cpu_burn_ms": args.cpu_burn_ms,
                        "delay_ms": args.delay_ms,
                        "error_rate": args.error_rate,
                    },
                )
                injected = True

            if injected and not cleared and elapsed >= (args.inject_at + args.inject_for):
                print(f"Clearing fault from {args.inject_service}...")
                set_chaos(
                    args.inject_service,
                    {
                        "cpu_burn_ms": 0,
                        "delay_ms": 0,
                        "error_rate": 0.0,
                        "memory_leak_kb": 0,
                        "reset_memory": True,
                    },
                )
                cleared = True

            all_rows.extend(collect_telemetry_snapshot())
            if elapsed >= args.duration:
                break
            time.sleep(5)
    finally:
        stop_event.set()
        t.join(timeout=2)

    print(f"Writing telemetry to {raw_csv} and {agg_csv}")
    write_csv(raw_csv, all_rows)
    agg_rows = aggregate_service_metrics(all_rows)
    write_csv(agg_csv, agg_rows)
    copy_latest(raw_csv, latest_raw_csv)
    copy_latest(agg_csv, latest_agg_csv)

    print("Running Isolation Forest...")
    run_cmd(
        [
            os.sys.executable,
            str(root / "ai-engine" / "isolation_forest.py"),
            str(agg_csv),
            "--output",
            str(anomaly_csv),
        ],
        cwd=root,
    )
    copy_latest(anomaly_csv, latest_anomaly_csv)

    print("Running cascade risk prediction...")
    run_cmd(
        [
            os.sys.executable,
            str(root / "cascade-engine" / "cascade.py"),
            str(anomaly_csv),
            str(agg_csv),
            "--graph",
            str(root / "cascade-engine" / "dependency_graph.json"),
            "--max-hops",
            str(args.cascade_max_hops),
            "--damping",
            str(args.cascade_damping),
            "--min-contribution",
            str(args.cascade_min_contribution),
            "--output",
            str(risk_csv),
        ],
        cwd=root,
    )
    copy_latest(risk_csv, latest_risk_csv)

    finished_at = datetime.now(timezone.utc)
    write_manifest(
        manifest_path,
        {
            "run_id": run_id,
            "started_at": datetime.fromtimestamp(start, timezone.utc).isoformat(),
            "finished_at": finished_at.isoformat(),
            "parameters": {
                "duration": args.duration,
                "traffic_interval": args.traffic_interval,
                "inject_service": args.inject_service,
                "inject_at": args.inject_at,
                "inject_for": args.inject_for,
                "cpu_burn_ms": args.cpu_burn_ms,
                "delay_ms": args.delay_ms,
                "error_rate": args.error_rate,
                "cascade_max_hops": args.cascade_max_hops,
                "cascade_damping": args.cascade_damping,
                "cascade_min_contribution": args.cascade_min_contribution,
            },
            "artifacts": {
                "telemetry_raw": str(raw_csv),
                "telemetry_aggregated": str(agg_csv),
                "anomaly_scores": str(anomaly_csv),
                "cascade_risks": str(risk_csv),
            },
            "latest_aliases": {
                "telemetry_raw": str(latest_raw_csv),
                "telemetry_aggregated": str(latest_agg_csv),
                "anomaly_scores": str(latest_anomaly_csv),
                "cascade_risks": str(latest_risk_csv),
            },
            "sample_count": len(all_rows),
            "service_count": len(SERVICES),
        },
    )

    print(f"Experiment complete: {run_dir}")
    print(f"- Raw telemetry: {raw_csv}")
    print(f"- Aggregated telemetry: {agg_csv}")
    print(f"- Anomaly scores: {anomaly_csv}")
    print(f"- Cascade risks: {risk_csv}")


if __name__ == "__main__":
    main()
