import { useEffect, useState } from "react";
import { fetchExperimentStatus, runExperiment, stopExperiment } from "../lib/api";

const DEFAULTS = {
  duration: 90,
  traffic_interval: 0.1,
  inject_service: "payment-service",
  inject_at: 30,
  inject_for: 30,
  cpu_burn_ms: 50,
  delay_ms: 150,
  error_rate: 0.2
};

export default function ExperimentRunner({ onCompleted }) {
  const [params, setParams] = useState(DEFAULTS);
  const [status, setStatus] = useState({ running: false, log_tail: [] });
  const [info, setInfo] = useState("");

  useEffect(() => {
    let dead = false;

    async function poll() {
      try {
        const s = await fetchExperimentStatus();
        if (!dead) {
          const justFinished = status.running && !s.running && s.exit_code === 0;
          setStatus(s);
          if (justFinished && onCompleted) {
            onCompleted();
          }
        }
      } catch {
        if (!dead) setInfo("Control API is unreachable. Start dashboard backend.");
      }
    }

    poll();
    const timer = setInterval(poll, 3000);
    return () => {
      dead = true;
      clearInterval(timer);
    };
  }, [onCompleted, status.running]);

  const onChange = (key, value) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const start = async () => {
    setInfo("Starting experiment...");
    try {
      await runExperiment({
        duration: Number(params.duration),
        traffic_interval: Number(params.traffic_interval),
        inject_service: params.inject_service,
        inject_at: Number(params.inject_at),
        inject_for: Number(params.inject_for),
        cpu_burn_ms: Number(params.cpu_burn_ms),
        delay_ms: Number(params.delay_ms),
        error_rate: Number(params.error_rate)
      });
      setInfo("Experiment started");
    } catch (err) {
      setInfo(`Failed to start: ${err.message}`);
    }
  };

  const stop = async () => {
    setInfo("Stopping experiment...");
    try {
      await stopExperiment();
      setInfo("Stop signal sent");
    } catch (err) {
      setInfo(`Failed to stop: ${err.message}`);
    }
  };

  return (
    <section className="panel">
      <div className="panel-title-row">
        <h2>Experiment Control</h2>
        <span className="panel-subtle">One-click run for anomaly + cascade pipeline</span>
      </div>

      <div className="chaos-grid">
        <label>
          Duration (s)
          <input type="number" min="10" value={params.duration} onChange={(e) => onChange("duration", e.target.value)} />
        </label>
        <label>
          Traffic Interval (s)
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={params.traffic_interval}
            onChange={(e) => onChange("traffic_interval", e.target.value)}
          />
        </label>
        <label>
          Inject Service
          <select value={params.inject_service} onChange={(e) => onChange("inject_service", e.target.value)}>
            <option value="api-gateway">api-gateway</option>
            <option value="auth-service">auth-service</option>
            <option value="payment-service">payment-service</option>
            <option value="notification-service">notification-service</option>
            <option value="database">database</option>
          </select>
        </label>
        <label>
          Inject At (s)
          <input type="number" min="0" value={params.inject_at} onChange={(e) => onChange("inject_at", e.target.value)} />
        </label>
        <label>
          Inject For (s)
          <input type="number" min="1" value={params.inject_for} onChange={(e) => onChange("inject_for", e.target.value)} />
        </label>
        <label>
          CPU Burn (ms)
          <input type="number" min="0" value={params.cpu_burn_ms} onChange={(e) => onChange("cpu_burn_ms", e.target.value)} />
        </label>
        <label>
          Delay (ms)
          <input type="number" min="0" value={params.delay_ms} onChange={(e) => onChange("delay_ms", e.target.value)} />
        </label>
        <label>
          Error Rate (0..1)
          <input
            type="number"
            min="0"
            max="1"
            step="0.05"
            value={params.error_rate}
            onChange={(e) => onChange("error_rate", e.target.value)}
          />
        </label>
      </div>

      <div className="btn-row">
        <button disabled={status.running} onClick={start}>
          Run Experiment
        </button>
        <button className="secondary" disabled={!status.running} onClick={stop}>
          Stop
        </button>
        <span className="status-line">{status.running ? "Running" : "Idle"}</span>
      </div>

      <p className="status-line">{info}</p>
      {status.latest_run_dir ? <p className="status-line">Latest run: {status.latest_run_dir}</p> : null}

      <div className="log-box">
        {(status.log_tail || []).slice(-12).map((line, idx) => (
          <div key={`${idx}-${line}`}>{line}</div>
        ))}
      </div>
    </section>
  );
}
