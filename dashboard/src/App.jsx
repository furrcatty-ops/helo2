import { useEffect, useMemo, useState } from "react";
import ChaosControl from "./components/ChaosControl";
import ExperimentRunner from "./components/ExperimentRunner";
import FailureOverview from "./components/FailureOverview";
import ModelOutputs from "./components/ModelOutputs";
import ServiceGrid from "./components/ServiceGrid";
import TelemetryCharts from "./components/TelemetryCharts";
import { fetchAllChaosConfigs, fetchHealth, fetchTelemetrySnapshot } from "./lib/api";

function aggregate(snapshot) {
  const totals = snapshot.reduce(
    (acc, row) => {
      acc.cpu += row.cpu_percent;
      acc.mem += row.mem_mb;
      acc.lat += row.latency_ms;
      acc.err += row.error_rate;
      acc.tp += row.req_throughput;
      return acc;
    },
    { cpu: 0, mem: 0, lat: 0, err: 0, tp: 0 }
  );
  const n = Math.max(snapshot.length, 1);
  return {
    cpu_percent: totals.cpu / n,
    mem_mb: totals.mem / n,
    latency_ms: totals.lat / n,
    error_rate: totals.err,
    req_throughput: totals.tp
  };
}

function isFaultActive(config) {
  if (!config) return false;
  return ["delay_ms", "cpu_burn_ms", "error_rate", "memory_leak_kb"].some((key) => Number(config[key] || 0) > 0);
}

function computeDrivers(row, healthItem, chaosConfig) {
  const drivers = [];

  if (!healthItem?.up) drivers.push("health check failing");
  if ((row?.error_rate || 0) >= 0.08) drivers.push(`error rate ${row.error_rate.toFixed(2)}/s`);
  if ((row?.latency_ms || 0) >= 180) drivers.push(`latency ${Math.round(row.latency_ms)} ms`);
  if ((row?.cpu_percent || 0) >= 75) drivers.push(`cpu ${Math.round(row.cpu_percent)}%`);
  if ((row?.mem_mb || 0) >= 350) drivers.push(`memory ${Math.round(row.mem_mb)} MB`);
  if (isFaultActive(chaosConfig)) drivers.push("chaos injection active");

  return drivers.length ? drivers : ["steady state"];
}

function computeRiskRows(health, telemetry, chaosByService) {
  return telemetry
    .map((row) => {
      const healthItem = health.find((item) => item.service === row.service);
      const chaosConfig = chaosByService[row.service];
      const latency = Math.min((row.latency_ms || 0) / 300, 1);
      const error = Math.min((row.error_rate || 0) / 0.25, 1);
      const cpu = Math.min((row.cpu_percent || 0) / 100, 1);
      const mem = Math.min((row.mem_mb || 0) / 512, 1);
      const throughput = Math.min((row.req_throughput || 0) / 12, 1);
      const faultBoost = isFaultActive(chaosConfig) ? 0.2 : 0;
      const unavailable = healthItem && !healthItem.up ? 0.45 : 0;

      const score = Math.min(
        100,
        Math.round(
          100 * (error * 0.32 + latency * 0.24 + cpu * 0.14 + mem * 0.1 + throughput * 0.05 + faultBoost + unavailable)
        )
      );

      let severity = "stable";
      if (score >= 80 || !healthItem?.up) severity = "critical";
      else if (score >= 55) severity = "elevated";
      else if (score >= 30) severity = "watch";

      return {
        ...row,
        up: healthItem?.up ?? false,
        status: healthItem?.status || "unknown",
        chaos: chaosConfig || null,
        chaosActive: isFaultActive(chaosConfig),
        score,
        severity,
        drivers: computeDrivers(row, healthItem, chaosConfig)
      };
    })
    .sort((a, b) => b.score - a.score);
}

export default function App() {
  const [health, setHealth] = useState([]);
  const [telemetry, setTelemetry] = useState([]);
  const [history, setHistory] = useState([]);
  const [serviceHistory, setServiceHistory] = useState([]);
  const [chaosByService, setChaosByService] = useState({});
  const [lastSync, setLastSync] = useState("never");
  const [error, setError] = useState("");
  const [resultRefreshNonce, setResultRefreshNonce] = useState(0);

  useEffect(() => {
    let stopped = false;

    async function refresh() {
      try {
        const [h, liveTelemetry, chaosConfigs] = await Promise.all([
          fetchHealth(),
          fetchTelemetrySnapshot(),
          fetchAllChaosConfigs()
        ]);
        if (stopped) return;
        const t = aggregate(liveTelemetry);
        const label = new Date().toLocaleTimeString();
        setHealth(h);
        setTelemetry(liveTelemetry);
        setChaosByService(chaosConfigs);
        setHistory((prev) => [...prev.slice(-23), { time: label, ...t }]);
        setServiceHistory((prev) => [
          ...prev.slice(-23),
          {
            time: label,
            services: Object.fromEntries(liveTelemetry.map((item) => [item.service, item]))
          }
        ]);
        setLastSync(label);
        setError("");
      } catch {
        if (!stopped) {
          setError("Could not query services or Prometheus. Ensure backend stack is running.");
        }
      }
    }

    refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  const upCount = useMemo(() => health.filter((h) => h.up).length, [health]);
  const riskRows = useMemo(() => computeRiskRows(health, telemetry, chaosByService), [health, telemetry, chaosByService]);
  const activeFaultCount = useMemo(
    () => Object.values(chaosByService).filter((config) => isFaultActive(config)).length,
    [chaosByService]
  );
  const systemState = useMemo(() => {
    const topScore = riskRows[0]?.score || 0;
    if (riskRows.some((row) => !row.up) || topScore >= 80) return "Incident";
    if (topScore >= 55) return "Elevated";
    if (topScore >= 30) return "Watch";
    return "Stable";
  }, [riskRows]);

  return (
    <div className="app-shell">
      <header className="hero">
        <div>
          <p className="kicker">CAPE Research Console</p>
          <h1>Cascade Failure Dashboard</h1>
          <p>
            Observe live microservice telemetry, inject controlled faults, and inspect anomaly plus cascade risk outputs in one place.
          </p>
        </div>
        <div className="hero-stats">
          <article>
            <span>Services Up</span>
            <strong>
              {upCount}/{health.length || 5}
            </strong>
          </article>
          <article>
            <span>System State</span>
            <strong>{systemState}</strong>
          </article>
          <article>
            <span>Active Faults</span>
            <strong>{activeFaultCount}</strong>
          </article>
          <article>
            <span>Last Sync</span>
            <strong>{lastSync}</strong>
          </article>
        </div>
      </header>

      {error ? <div className="error-banner">{error}</div> : null}

      <main className="content-grid">
        <section className="layout-row">
          <ServiceGrid services={riskRows} />
        </section>

        <section className="layout-row">
          <FailureOverview riskRows={riskRows} lastSync={lastSync} />
        </section>

        <section className="layout-row layout-body">
          <div className="left-stack">
            <TelemetryCharts history={history} serviceHistory={serviceHistory} services={riskRows} />
            <ModelOutputs reloadNonce={resultRefreshNonce} />
          </div>
          <aside className="right-stack">
            <ExperimentRunner onCompleted={() => setResultRefreshNonce((x) => x + 1)} />
            <ChaosControl />
          </aside>
        </section>
      </main>
          <div className="dashboard-footnote">Live failure analysis view: telemetry + chaos + anomaly + cascade outputs in one flow.</div>
    </div>
  );
}
