import { useMemo, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";

const METRICS = {
  latency_ms: { label: "P95 Latency", unit: "ms", threshold: 180 },
  error_rate: { label: "Error Rate", unit: "/s", threshold: 0.08 },
  cpu_percent: { label: "CPU", unit: "%", threshold: 75 },
  mem_mb: { label: "Memory", unit: "MB", threshold: 350 },
  req_throughput: { label: "Throughput", unit: "req/s", threshold: null }
};

const COLORS = ["#f26430", "#1d6f52", "#cc8b00", "#2d4fff", "#7a3048"];

function formatMetric(value, unit) {
  const safe = Number.isFinite(value) ? value : 0;
  if (unit === "/s") return `${safe.toFixed(2)} ${unit}`;
  return `${Math.round(safe)} ${unit}`;
}

export default function TelemetryCharts({ serviceHistory, services }) {
  const [metric, setMetric] = useState("latency_ms");

  const chartData = useMemo(
    () =>
      serviceHistory.map((point) => {
        const row = { time: point.time };
        Object.entries(point.services).forEach(([service, values]) => {
          row[service] = Number(values?.[metric] || 0);
        });
        return row;
      }),
    [metric, serviceHistory]
  );

  const topRows = useMemo(
    () => [...services].sort((a, b) => Number(b[metric] || 0) - Number(a[metric] || 0)).slice(0, 3),
    [metric, services]
  );

  const meta = METRICS[metric];

  return (
    <section className="panel telemetry-panel">
      <div className="panel-title-row">
        <h2>Failure Telemetry</h2>
        <span className="panel-subtle">Service-by-service trends for the selected metric</span>
      </div>

      <div className="metric-toggle-row">
        {Object.entries(METRICS).map(([key, value]) => (
          <button
            key={key}
            className={`chip-button ${metric === key ? "active" : ""}`}
            type="button"
            onClick={() => setMetric(key)}
          >
            {value.label}
          </button>
        ))}
      </div>

      <div className="metric-summary-grid">
        {topRows.map((row) => (
          <article key={`${metric}-${row.service}`} className="metric-summary-card">
            <span>{row.service}</span>
            <strong>{formatMetric(Number(row[metric] || 0), meta.unit)}</strong>
            <small>{row.drivers.join(" • ")}</small>
          </article>
        ))}
      </div>

      <div className="chart-wrap">
        <ResponsiveContainer width="100%" height={320}>
          <LineChart data={chartData} margin={{ top: 20, right: 30, left: 0, bottom: 5 }}>
            <CartesianGrid strokeDasharray="4 4" stroke="rgba(24, 66, 50, 0.25)" />
            <XAxis dataKey="time" stroke="#1f4f3a" tick={{ fontSize: 12 }} />
            <YAxis stroke="#1f4f3a" tick={{ fontSize: 12 }} />
            <Tooltip formatter={(value) => formatMetric(Number(value || 0), meta.unit)} />
            <Legend />
            {meta.threshold ? (
              <ReferenceLine y={meta.threshold} stroke="#b52a2a" strokeDasharray="6 6" label="watch threshold" />
            ) : null}
            {services.map((row, index) => (
              <Line
                key={row.service}
                type="monotone"
                dataKey={row.service}
                name={row.service}
                stroke={COLORS[index % COLORS.length]}
                strokeWidth={row.severity === "critical" ? 3 : 2}
                dot={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
