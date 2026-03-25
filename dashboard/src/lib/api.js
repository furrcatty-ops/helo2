const SERVICE_ROUTES = {
  "api-gateway": "/api/gateway",
  "auth-service": "/api/auth",
  "payment-service": "/api/payment",
  "notification-service": "/api/notify",
  database: "/api/db"
};

const PROM_QUERIES = {
  cpu_percent:
    '100 * sum by (container_label_com_docker_compose_service) (rate(container_cpu_usage_seconds_total{container_label_com_docker_compose_service!=""}[1m]))',
  mem_mb:
    'sum by (container_label_com_docker_compose_service) (container_memory_working_set_bytes{container_label_com_docker_compose_service!=""}) / 1024 / 1024',
  latency_ms:
    "1000 * histogram_quantile(0.95, sum by (service, le) (rate(request_latency_seconds_bucket[1m])))",
  error_rate: "sum by (service) (rate(error_count_total[1m]))",
  req_throughput: "sum by (service) (rate(request_count_total[1m]))"
};

export const SERVICES = Object.keys(SERVICE_ROUTES);

async function asJson(resp) {
  if (!resp.ok) {
    throw new Error(`${resp.status} ${resp.statusText}`);
  }
  return resp.json();
}

export async function fetchHealth() {
  const results = await Promise.all(
    SERVICES.map(async (service) => {
      const route = SERVICE_ROUTES[service];
      try {
        const data = await asJson(await fetch(`${route}/health`));
        return { service, up: data.status === "ok", status: data.status || "unknown" };
      } catch {
        return { service, up: false, status: "down" };
      }
    })
  );
  return results;
}

export async function fetchChaosConfig(service) {
  const route = SERVICE_ROUTES[service];
  return asJson(await fetch(`${route}/chaos/config`));
}

export async function fetchAllChaosConfigs() {
  const entries = await Promise.all(
    SERVICES.map(async (service) => {
      try {
        const data = await fetchChaosConfig(service);
        return [service, data.chaos || null];
      } catch {
        return [service, null];
      }
    })
  );

  return Object.fromEntries(entries);
}

export async function updateChaosConfig(service, payload) {
  const route = SERVICE_ROUTES[service];
  return asJson(
    await fetch(`${route}/chaos/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  );
}

async function promQuery(query) {
  try {
    const params = new URLSearchParams({ query });
    const data = await asJson(await fetch(`/prom/api/v1/query?${params.toString()}`));
    if (data.status !== "success") {
      return [];
    }
    return data.data.result || [];
  } catch {
    // Keep dashboard functional even if one query/source is unavailable.
    return [];
  }
}

function valueByService(results, serviceKey = "service") {
  const map = {};
  for (const row of results) {
    const metric = row.metric || {};
    const service = metric[serviceKey] || metric.container_label_com_docker_compose_service;
    if (!service) continue;
    map[service] = Number(row.value?.[1] || 0);
  }
  return map;
}

export async function fetchTelemetrySnapshot() {
  const [cpuRaw, memRaw, latencyRaw, errorRaw, throughputRaw] = await Promise.all([
    promQuery(PROM_QUERIES.cpu_percent),
    promQuery(PROM_QUERIES.mem_mb),
    promQuery(PROM_QUERIES.latency_ms),
    promQuery(PROM_QUERIES.error_rate),
    promQuery(PROM_QUERIES.req_throughput)
  ]);

  const cpu = valueByService(cpuRaw, "container_label_com_docker_compose_service");
  const mem = valueByService(memRaw, "container_label_com_docker_compose_service");
  const latency = valueByService(latencyRaw, "service");
  const errorRate = valueByService(errorRaw, "service");
  const throughput = valueByService(throughputRaw, "service");

  return SERVICES.map((service) => ({
    service,
    cpu_percent: cpu[service] || 0,
    mem_mb: mem[service] || 0,
    latency_ms: latency[service] || 0,
    error_rate: errorRate[service] || 0,
    req_throughput: throughput[service] || 0
  }));
}

export async function runExperiment(params) {
  return asJson(
    await fetch("/control/run-experiment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params)
    })
  );
}

export async function stopExperiment() {
  return asJson(
    await fetch("/control/run-experiment/stop", {
      method: "POST"
    })
  );
}

export async function fetchExperimentStatus() {
  return asJson(await fetch("/control/run-experiment/status"));
}

export async function fetchOutputRows(name) {
  const data = await asJson(await fetch(`/control/outputs/${name}`));
  return data.rows || [];
}
