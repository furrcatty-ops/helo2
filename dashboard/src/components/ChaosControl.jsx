import { useEffect, useState } from "react";
import { SERVICES, fetchChaosConfig, updateChaosConfig } from "../lib/api";

const INITIAL = { delay_ms: 0, cpu_burn_ms: 0, error_rate: 0, memory_leak_kb: 0 };

export default function ChaosControl() {
  const [service, setService] = useState("payment-service");
  const [form, setForm] = useState(INITIAL);
  const [status, setStatus] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchChaosConfig(service)
      .then((cfg) => {
        if (!cancelled && cfg.chaos) {
          setForm({ ...INITIAL, ...cfg.chaos });
        }
      })
      .catch(() => {
        if (!cancelled) setStatus("Could not load chaos config");
      });
    return () => {
      cancelled = true;
    };
  }, [service]);

  const onChange = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const apply = async () => {
    setStatus("Applying...");
    try {
      await updateChaosConfig(service, {
        delay_ms: Number(form.delay_ms),
        cpu_burn_ms: Number(form.cpu_burn_ms),
        error_rate: Number(form.error_rate),
        memory_leak_kb: Number(form.memory_leak_kb)
      });
      setStatus(`Updated ${service}`);
    } catch {
      setStatus("Failed to update chaos config");
    }
  };

  const reset = async () => {
    setStatus("Resetting...");
    try {
      await updateChaosConfig(service, {
        delay_ms: 0,
        cpu_burn_ms: 0,
        error_rate: 0,
        memory_leak_kb: 0,
        reset_memory: true
      });
      setForm(INITIAL);
      setStatus(`Reset ${service}`);
    } catch {
      setStatus("Failed to reset chaos config");
    }
  };

  return (
    <section className="panel chaos-panel">
      <div className="panel-title-row">
        <h2>Failure Injection</h2>
        <span className="panel-subtle">Control experimental faults per service</span>
      </div>
      <div className="chaos-grid">
        <label>
          Service
          <select value={service} onChange={(e) => setService(e.target.value)}>
            {SERVICES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          Delay (ms)
          <input type="number" min="0" value={form.delay_ms} onChange={(e) => onChange("delay_ms", e.target.value)} />
        </label>
        <label>
          CPU Burn (ms)
          <input type="number" min="0" value={form.cpu_burn_ms} onChange={(e) => onChange("cpu_burn_ms", e.target.value)} />
        </label>
        <label>
          Error Rate (0..1)
          <input
            type="number"
            min="0"
            max="1"
            step="0.05"
            value={form.error_rate}
            onChange={(e) => onChange("error_rate", e.target.value)}
          />
        </label>
        <label>
          Memory Leak (KB/req)
          <input
            type="number"
            min="0"
            value={form.memory_leak_kb}
            onChange={(e) => onChange("memory_leak_kb", e.target.value)}
          />
        </label>
      </div>
      <div className="btn-row">
        <button onClick={apply}>Apply Fault</button>
        <button className="secondary" onClick={reset}>
          Reset Fault
        </button>
        <span className="status-line">{status}</span>
      </div>
    </section>
  );
}
