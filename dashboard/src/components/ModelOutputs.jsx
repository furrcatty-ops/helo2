import Papa from "papaparse";
import { useEffect, useMemo, useState } from "react";
import { fetchOutputRows } from "../lib/api";

function CsvLoader({ label, onData }) {
  const [name, setName] = useState("No file selected");

  const onChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setName(file.name);
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (result) => onData(result.data || [])
    });
  };

  return (
    <label className="file-loader">
      {label}
      <input type="file" accept=".csv" onChange={onChange} />
      <span>{name}</span>
    </label>
  );
}

function toNumberSafe(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export default function ModelOutputs({ reloadNonce = 0 }) {
  const [anomaly, setAnomaly] = useState([]);
  const [cascade, setCascade] = useState([]);
  const [status, setStatus] = useState("");

  const reloadFromBackend = async () => {
    setStatus("Loading latest outputs...");
    try {
      const [a, c] = await Promise.all([fetchOutputRows("anomaly_scores"), fetchOutputRows("cascade_risks")]);
      setAnomaly(a);
      setCascade(c);
      setStatus("Loaded latest experiment outputs");
    } catch {
      setStatus("Could not load backend outputs yet");
    }
  };

  useEffect(() => {
    reloadFromBackend();
  }, [reloadNonce]);

  const anomalyRows = useMemo(
    () =>
      anomaly
        .map((row) => ({
          service: row.service,
          anomaly_score: toNumberSafe(row.anomaly_score)
        }))
        .filter((row) => row.service)
        .sort((a, b) => b.anomaly_score - a.anomaly_score),
    [anomaly]
  );

  const cascadeRows = useMemo(
    () =>
      cascade
        .map((row) => ({
          source: row.source,
          target: row.target,
          cascade_risk: toNumberSafe(row.cascade_risk)
        }))
        .filter((row) => row.source && row.target)
        .sort((a, b) => b.cascade_risk - a.cascade_risk),
    [cascade]
  );

  const topAnomaly = anomalyRows[0] || null;
  const topCascade = cascadeRows[0] || null;
  const hotspotTargets = useMemo(() => {
    const totals = cascadeRows.reduce((acc, row) => {
      acc[row.target] = (acc[row.target] || 0) + row.cascade_risk;
      return acc;
    }, {});

    return Object.entries(totals)
      .map(([service, totalRisk]) => ({ service, totalRisk }))
      .sort((a, b) => b.totalRisk - a.totalRisk)
      .slice(0, 3);
  }, [cascadeRows]);

  return (
    <section className="panel">
      <div className="panel-title-row">
        <h2>AI Outputs</h2>
        <span className="panel-subtle">Likely source, cascade path, and hotspot targets from latest run</span>
      </div>

      <div className="btn-row">
        <button onClick={reloadFromBackend}>Load Latest Results</button>
        <span className="status-line">{status}</span>
      </div>

      <div className="summary-card-grid">
        <article className="summary-card">
          <span>Likely source</span>
          <strong>{topAnomaly?.service || "No data yet"}</strong>
          <small>{topAnomaly ? `Anomaly score ${topAnomaly.anomaly_score.toFixed(3)}` : "Run experiment or load CSV"}</small>
        </article>
        <article className="summary-card">
          <span>Highest cascade edge</span>
          <strong>{topCascade ? `${topCascade.source} → ${topCascade.target}` : "No data yet"}</strong>
          <small>{topCascade ? `${(topCascade.cascade_risk * 100).toFixed(1)}% projected risk` : "Waiting for cascade output"}</small>
        </article>
        <article className="summary-card">
          <span>Hotspot targets</span>
          <strong>{hotspotTargets[0]?.service || "No data yet"}</strong>
          <small>
            {hotspotTargets.length
              ? hotspotTargets.map((row) => `${row.service} ${(row.totalRisk * 100).toFixed(1)}%`).join(" • ")
              : "Load results to rank impacted targets"}
          </small>
        </article>
      </div>

      <div className="file-loader-row">
        <CsvLoader label="Anomaly Scores CSV" onData={setAnomaly} />
        <CsvLoader label="Cascade Risks CSV" onData={setCascade} />
      </div>

      <div className="table-grid">
        <div>
          <h3>Top Anomalous Services</h3>
          <table>
            <thead>
              <tr>
                <th>Service</th>
                <th>Anomaly Score</th>
              </tr>
            </thead>
            <tbody>
              {anomalyRows.slice(0, 8).map((row) => (
                <tr key={row.service}>
                  <td>{row.service}</td>
                  <td>{row.anomaly_score.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div>
          <h3>Top Cascade Edges</h3>
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th>Target</th>
                <th>Risk</th>
              </tr>
            </thead>
            <tbody>
              {cascadeRows.slice(0, 8).map((row) => (
                <tr key={`${row.source}-${row.target}`}>
                  <td>{row.source}</td>
                  <td>{row.target}</td>
                  <td>{(row.cascade_risk * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
