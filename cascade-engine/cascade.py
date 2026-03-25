"""
Cascade risk calculator.

Base risk per service:
    Base Risk = Anomaly Score * Traffic Load

Propagation per edge:
    Edge Risk = Upstream Path Contribution * Dependency Weight * Damping

With default arguments (max_hops=1, damping=1.0), this is equivalent to the
original one-hop formula:
    Cascade Risk = Anomaly Score * Dependency Weight * Traffic Load
"""

import argparse
import json
from collections import defaultdict
import pandas as pd


DEFAULT_GRAPH = {
    "api-gateway": {"auth-service": 0.7},
    "auth-service": {"payment-service": 0.8},
    "payment-service": {"database": 0.9, "notification-service": 0.6},
}


def _traffic_load_map(metrics_df: pd.DataFrame) -> dict[str, float]:
    if "req_throughput" not in metrics_df.columns:
        return {}
    throughput = metrics_df.groupby("service", as_index=False)["req_throughput"].mean()
    max_tp = float(throughput["req_throughput"].max()) if not throughput.empty else 0.0
    if max_tp <= 0.0:
        return {row["service"]: 0.0 for _, row in throughput.iterrows()}
    return {
        row["service"]: float(row["req_throughput"]) / max_tp
        for _, row in throughput.iterrows()
    }


def _base_risk_map(
    scores_df: pd.DataFrame,
    metrics_df: pd.DataFrame,
) -> tuple[dict[str, float], dict[str, float], dict[str, float]]:
    score_map = dict(zip(scores_df["service"], scores_df["anomaly_score"]))
    load_map = _traffic_load_map(metrics_df)

    services = set(score_map) | set(load_map)
    base_risk = {
        service: float(score_map.get(service, 0.0)) * float(load_map.get(service, 0.0))
        for service in services
    }
    return base_risk, score_map, load_map


def compute_risks(
    graph: dict[str, dict[str, float]],
    scores_df: pd.DataFrame,
    metrics_df: pd.DataFrame,
    max_hops: int = 1,
    damping: float = 1.0,
    min_contribution: float = 0.0,
) -> pd.DataFrame:
    if max_hops < 1:
        raise ValueError("max_hops must be >= 1")
    if damping < 0.0:
        raise ValueError("damping must be >= 0")

    base_risk_map, score_map, load_map = _base_risk_map(scores_df, metrics_df)

    rows = []
    node_total_risk = defaultdict(float)

    # DFS-style bounded traversal from each origin service.
    for origin, base_risk in base_risk_map.items():
        if base_risk <= 0.0:
            continue

        stack = [(origin, 0, float(base_risk), [origin])]
        while stack:
            current, current_hop, path_contrib, path_nodes = stack.pop()
            if current_hop >= max_hops:
                continue

            for dest, weight in graph.get(current, {}).items():
                weight_f = float(weight)
                next_hop = current_hop + 1
                edge_risk = path_contrib * weight_f * damping

                if edge_risk <= min_contribution:
                    continue

                node_total_risk[dest] += edge_risk
                full_path_nodes = path_nodes + [dest]
                rows.append(
                    {
                        "origin": origin,
                        "source": current,
                        "target": dest,
                        "hop": next_hop,
                        "path": "->".join(full_path_nodes),
                        "anomaly_score": float(score_map.get(origin, 0.0)),
                        "dependency_weight": weight_f,
                        "traffic_load": float(load_map.get(origin, 0.0)),
                        "path_contrib": edge_risk,
                        "cascade_risk": edge_risk,
                    }
                )

                # Avoid simple path cycles while still allowing convergence by max_hops.
                if next_hop < max_hops and dest not in path_nodes:
                    stack.append((dest, next_hop, edge_risk, full_path_nodes))

    if not rows:
        return pd.DataFrame(
            columns=[
                "origin",
                "source",
                "target",
                "hop",
                "path",
                "anomaly_score",
                "dependency_weight",
                "traffic_load",
                "path_contrib",
                "cascade_risk",
                "total_node_risk",
            ]
        )

    result = pd.DataFrame(rows)
    result["total_node_risk"] = result["target"].map(node_total_risk).fillna(0.0)
    return result.sort_values(["cascade_risk", "hop"], ascending=[False, True])


def _load_graph(graph_path: str) -> dict[str, dict[str, float]]:
    if not graph_path:
        return DEFAULT_GRAPH
    with open(graph_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return data


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("anomaly_csv", help="CSV with service, anomaly_score")
    parser.add_argument("metrics_csv", help="Telemetry CSV with req_throughput")
    parser.add_argument("--graph", default="", help="Path to dependency graph JSON")
    parser.add_argument("--max-hops", type=int, default=1, help="Propagation depth in hops")
    parser.add_argument(
        "--damping",
        type=float,
        default=1.0,
        help="Per-hop damping multiplier (default keeps original one-hop behavior)",
    )
    parser.add_argument(
        "--min-contribution",
        type=float,
        default=0.0,
        help="Prune propagated edge contributions below this threshold",
    )
    parser.add_argument("--output", default="", help="Optional output CSV path")
    args = parser.parse_args()

    graph = _load_graph(args.graph)
    scores_df = pd.read_csv(args.anomaly_csv)
    metrics_df = pd.read_csv(args.metrics_csv)
    result = compute_risks(
        graph,
        scores_df,
        metrics_df,
        max_hops=args.max_hops,
        damping=args.damping,
        min_contribution=args.min_contribution,
    )

    if args.output:
        result.to_csv(args.output, index=False)
        print(f"Wrote cascade risks to {args.output}")
    else:
        print(result.to_csv(index=False))


if __name__ == "__main__":
    main()
