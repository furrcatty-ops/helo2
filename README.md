CAPE - Cascade Propagation Experiment (MVP)

This repository intentionally targets a research MVP, not full production architecture.

## MVP Scope

The MVP contains exactly four core components:

1. Microservice environment
2. Telemetry collection
3. Anomaly detection model (Isolation Forest)
4. Cascade prediction logic

This is enough to run controlled experiments and produce publishable results.

## System Architecture

Request flow:

User -> API Gateway -> Auth Service -> Payment Service -> Database
																					-> Notification Service

Services are containerized and orchestrated with Docker Compose.

## Repository Layout

- `services/`: FastAPI services (`api-gateway`, `auth-service`, `payment-service`, `notification-service`)
- `database/`: simple DB service
- `prometheus/prometheus.yml`: service scrape targets
- `telemetry/prometheus.yml`: service + cAdvisor scrape targets
- `ai-engine/isolation_forest.py`: anomaly scoring
- `cascade-engine/cascade.py`: cascade risk calculator
- `cascade-engine/dependency_graph.json`: service dependency weights
- `experiments/run_experiment.py`: end-to-end experiment runner
- `docker-compose.yml`: local distributed test environment

## Step 1: Start the Microservice Test Environment

From `cape-system/`:

```bash
docker-compose up --build
```

Endpoints:

- API Gateway: `http://localhost:8000`
- Auth Service: `http://localhost:8001`
- Payment Service: `http://localhost:8002`
- Notification Service: `http://localhost:8003`
- Database: `http://localhost:8004`
- Prometheus: `http://localhost:9090`
- cAdvisor: `http://localhost:8080`

## Step 2: Telemetry Collection

Telemetry is pulled from Prometheus (including cAdvisor container stats):

- `cpu_percent`
- `mem_mb`
- `latency_ms`
- `error_rate`
- `req_throughput`

The experiment script writes:

- `experiments/output/telemetry_raw.csv`
- `experiments/output/telemetry_aggregated.csv`

Each experiment run also gets its own timestamped directory under `experiments/output/run_YYYYMMDDTHHMMSSZ/` containing:

- `telemetry_raw.csv`
- `telemetry_aggregated.csv`
- `anomaly_scores.csv`
- `cascade_risks.csv`
- `manifest.json`

The top-level files in `experiments/output/` are kept as the latest-run aliases for backward compatibility and dashboard loading.

## Step 3: Controlled Failure Injection

Each service exposes chaos endpoints:

- `GET /chaos/config`
- `POST /chaos/config`

Supported controls:

- `delay_ms`: add processing delay
- `cpu_burn_ms`: busy-loop CPU pressure
- `error_rate`: probabilistic 500 responses
- `memory_leak_kb`: allocate memory per request
- `reset_memory`: clear allocated leak buffers

Example manual injection (Payment service):

```bash
curl -X POST http://localhost:8002/chaos/config \
	-H "Content-Type: application/json" \
	-d '{"delay_ms": 200, "cpu_burn_ms": 80, "error_rate": 0.25}'
```

## Step 4: AI Anomaly Detection

Isolation Forest input features:

- `cpu_percent`
- `mem_mb`
- `latency_ms`
- `error_rate`
- `req_throughput`

Run manually:

```bash
python ai-engine/isolation_forest.py experiments/output/telemetry_aggregated.csv --output experiments/output/anomaly_scores.csv
```

Output:

- `service`
- `anomaly_score` (0-1, higher means more abnormal)

## Step 5: Dependency Graph and Cascade Risk

Dependency graph is in `cascade-engine/dependency_graph.json`.

Risk formula:

Cascade Risk = Anomaly Score x Dependency Weight x Traffic Load

Optional propagation controls:

- `--max-hops`: enable multi-hop traversal depth (default `1` keeps one-hop behavior)
- `--damping`: per-hop damping factor (default `1.0`)
- `--min-contribution`: prune tiny propagated contributions

Run manually:

```bash
python cascade-engine/cascade.py experiments/output/anomaly_scores.csv experiments/output/telemetry_aggregated.csv --graph cascade-engine/dependency_graph.json --output experiments/output/cascade_risks.csv
```

Example with multi-hop propagation:

```bash
python cascade-engine/cascade.py experiments/output/anomaly_scores.csv experiments/output/telemetry_aggregated.csv --graph cascade-engine/dependency_graph.json --max-hops 3 --damping 0.85 --min-contribution 0.0001 --output experiments/output/cascade_risks.csv
```

## One-Command MVP Experiment

Run the full workflow:

```bash
python experiments/run_experiment.py --duration 90 --inject-service payment-service --inject-at 30 --inject-for 30
```

Generated files:

- `experiments/output/telemetry_raw.csv`
- `experiments/output/telemetry_aggregated.csv`
- `experiments/output/anomaly_scores.csv`
- `experiments/output/cascade_risks.csv`

Per-run artifacts are also saved in a timestamped subdirectory with a `manifest.json` capturing the run parameters and artifact paths.

These artifacts are the core dataset/results for your research prototype.

## React Dashboard

A dedicated React dashboard is available in `dashboard/`.

Features:

- Live service health for all microservices
- Prometheus and cAdvisor telemetry charts (CPU, memory, latency, error rate, throughput)
- Chaos controls for failure injection (`delay_ms`, `cpu_burn_ms`, `error_rate`, `memory_leak_kb`)
- AI output inspection by loading experiment CSVs (`anomaly_scores.csv`, `cascade_risks.csv`)

Run it:

```bash
cd dashboard
npm install
npm run dev
```

Open `http://localhost:5173`.

Start the dashboard control backend (for one-click experiment run):

```bash
python dashboard-backend/main.py
```

or:

```bash
uvicorn dashboard-backend.main:app --host 0.0.0.0 --port 8010
```

Note:

- Keep your microservices and Prometheus stack running.
- Start the control backend before using the "Experiment Control" panel.
- You can still manually load CSV files, but "Load Latest Results" now resolves the newest timestamped run via the backend API.
