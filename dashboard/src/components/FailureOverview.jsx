function summarizeFault(config) {
  if (!config) return "No active injected fault";
  const parts = [];
  if (Number(config.delay_ms) > 0) parts.push(`${config.delay_ms} ms delay`);
  if (Number(config.cpu_burn_ms) > 0) parts.push(`${config.cpu_burn_ms} ms CPU burn`);
  if (Number(config.error_rate) > 0) parts.push(`${Math.round(config.error_rate * 100)}% errors`);
  if (Number(config.memory_leak_kb) > 0) parts.push(`${config.memory_leak_kb} KB leak/req`);
  return parts.length ? parts.join(" • ") : "No active injected fault";
}

function postureLabel(riskRows) {
  const top = riskRows[0];
  if (!top) return { title: "Waiting for telemetry", tone: "stable" };
  if (!top.up || top.score >= 80) return { title: "Incident in progress", tone: "critical" };
  if (top.score >= 55) return { title: "Elevated instability", tone: "elevated" };
  if (top.score >= 30) return { title: "Watch state", tone: "watch" };
  return { title: "Stable baseline", tone: "stable" };
}

export default function FailureOverview({ riskRows, lastSync }) {
  const posture = postureLabel(riskRows);
  const focus = riskRows[0];
  const watchlist = riskRows.slice(0, 3);
  const activeFaults = riskRows.filter((row) => row.chaosActive);
  const downCount = riskRows.filter((row) => !row.up).length;
  const shortlist = riskRows.filter((row) => row.score >= 30).length;

  return (
    <section className="panel overview-panel">
      <div className="panel-title-row">
        <h2>Failure Lens</h2>
        <span className="panel-subtle">Dynamic reading of instability, fault pressure, and blast radius</span>
      </div>

      <div className="overview-grid">
        <article className={`overview-card tone-${posture.tone}`}>
          <span className="eyebrow">System Posture</span>
          <h3>{posture.title}</h3>
          <div className="overview-metrics-row">
            <div className="metric-item">
              <span>Services Down</span>
              <strong>{downCount}</strong>
            </div>
            <div className="metric-item">
              <span>Watchlist</span>
              <strong>{shortlist}</strong>
            </div>
            <div className="metric-item">
              <span>Active Faults</span>
              <strong>{activeFaults.length}</strong>
            </div>
          </div>
          <p className="overview-explanation">
            {focus ? `${focus.service} is the lead suspect at risk score ${focus.score}/100.` : "Telemetry is still loading."}
          </p>
          <small>Last sync: {lastSync}</small>
        </article>

        {focus ? (
          <article className="overview-card focus-card">
            <span className="eyebrow">Lead Suspect</span>
            <h3>{focus.service}</h3>
            <div className="focus-metrics">
              <div>
                <span>Error Rate</span>
                <strong>{focus.error_rate.toFixed(3)}/s</strong>
              </div>
              <div>
                <span>Latency</span>
                <strong>{Math.round(focus.latency_ms)} ms</strong>
              </div>
              <div>
                <span>CPU</span>
                <strong>{Math.round(focus.cpu_percent)}%</strong>
              </div>
              <div>
                <span>Memory</span>
                <strong>{Math.round(focus.mem_mb)} MB</strong>
              </div>
            </div>
            <p className="drivers-list"><strong>Why suspect:</strong> {focus.drivers.join(" • ")}</p>
            <p className="fault-status"><strong>Chaos:</strong> {summarizeFault(focus.chaos)}</p>
          </article>
        ) : (
          <article className="overview-card">
            <span className="eyebrow">Lead Suspect</span>
            <h3>No data yet</h3>
            <p>Run traffic and wait for telemetry snapshots to rank suspect services.</p>
          </article>
        )}

        <article className="overview-card stats-card">
          <span className="eyebrow">Risk Distribution</span>
          <h3>Service Breakdown</h3>
          <div className="risk-distribution">
            <div className="risk-row">
              <span>Critical</span>
              <strong>{riskRows.filter((r) => r.score >= 80 || !r.up).length}</strong>
            </div>
            <div className="risk-row">
              <span>Elevated</span>
              <strong>{riskRows.filter((r) => r.score >= 55 && r.score < 80).length}</strong>
            </div>
            <div className="risk-row">
              <span>Watch</span>
              <strong>{riskRows.filter((r) => r.score >= 30 && r.score < 55).length}</strong>
            </div>
            <div className="risk-row">
              <span>Stable</span>
              <strong>{riskRows.filter((r) => r.score < 30).length}</strong>
            </div>
          </div>
          <p className="summary-note">Fault activity: {activeFaults.length} service{activeFaults.length !== 1 ? "s" : ""} with active chaos.</p>
        </article>
      </div>

      <div className="watchlist-block">
        <div className="watchlist-header">
          <h3>Blast Radius Watchlist</h3>
          <span className="panel-subtle">Top 3 services most likely to fail or propagate next</span>
        </div>
        <div className="watchlist-list">
          {watchlist.length ? (
            watchlist.map((row, idx) => (
              <article key={row.service} className="watchlist-item">
                <div className="watchlist-rank">{idx + 1}</div>
                <div className="watchlist-info">
                  <strong>{row.service}</strong>
                  <p className="watchlist-drivers">{row.drivers.join(" • ")}</p>
                </div>
                <div className="watchlist-metrics">
                  <span className={`severity-pill ${row.severity}`}>{row.severity}</span>
                  <div className="watchlist-score">
                    <strong>{row.score}</strong>
                    <small>/100</small>
                  </div>
                </div>
              </article>
            ))
          ) : (
            <p className="empty-state">All services are stable. Waiting for telemetry.</p>
          )}
        </div>
      </div>
    </section>
  );
}
