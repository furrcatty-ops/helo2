function formatValue(value, digits = 0) {
  return Number.isFinite(value) ? value.toFixed(digits) : "0";
}

export default function ServiceGrid({ services }) {
  return (
    <section className="panel">
      <div className="panel-title-row">
        <h2>Service Pressure Map</h2>
        <span className="panel-subtle">Availability, active faults, and live risk per service</span>
      </div>
      <div className="service-grid">
        {services.map((item) => (
          <article key={item.service} className={`service-card ${item.up ? "up" : "down"}`}>
            <div className="service-card-header">
              <div>
                <h3>{item.service}</h3>
                <p>{item.up ? "Healthy" : "Unavailable"}</p>
              </div>
              <div className="service-card-badges">
                <span className={`severity-pill ${item.severity}`}>{item.severity}</span>
                {item.chaosActive ? <span className="fault-pill">fault active</span> : null}
              </div>
            </div>

            <div className="service-metrics">
              <div>
                <span>Risk</span>
                <strong>{item.score}/100</strong>
              </div>
              <div>
                <span>Latency</span>
                <strong>{formatValue(item.latency_ms)} ms</strong>
              </div>
              <div>
                <span>Error</span>
                <strong>{formatValue(item.error_rate, 2)}/s</strong>
              </div>
              <div>
                <span>CPU</span>
                <strong>{formatValue(item.cpu_percent)}%</strong>
              </div>
            </div>

            <small>{item.drivers.join(" • ")}</small>
          </article>
        ))}
      </div>
    </section>
  );
}
