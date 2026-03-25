"""
Isolation Forest anomaly scoring for service telemetry.

Expected input columns per row:
- service
- cpu_percent
- mem_mb
- latency_ms
- error_rate
- req_throughput
"""

import argparse
import pandas as pd
from sklearn.ensemble import IsolationForest


FEATURE_ALIASES = {
    "cpu_percent": ["cpu_percent", "cpu"],
    "mem_mb": ["mem_mb", "mem"],
    "latency_ms": ["latency_ms", "latency"],
    "error_rate": ["error_rate", "errors"],
    "req_throughput": ["req_throughput", "req_count"],
}


def _resolve_feature_columns(df: pd.DataFrame) -> list[str]:
    resolved = []
    for canonical, aliases in FEATURE_ALIASES.items():
        found = next((name for name in aliases if name in df.columns), None)
        if not found:
            raise ValueError(f"Missing required feature column for '{canonical}'")
        if found != canonical:
            df[canonical] = df[found]
        resolved.append(canonical)
    return resolved


def score(metrics_csv: str) -> pd.DataFrame:
    df = pd.read_csv(metrics_csv)
    features = _resolve_feature_columns(df)
    X = df[features].fillna(0.0)

    model = IsolationForest(contamination=0.1, random_state=42)
    model.fit(X)
    raw_scores = model.decision_function(X)

    # Convert model score to [0, 1], where 1.0 means most anomalous in the sample.
    min_score = raw_scores.min()
    max_score = raw_scores.max()
    denom = max(max_score - min_score, 1e-9)
    df["anomaly_score"] = 1.0 - ((raw_scores - min_score) / denom)

    return (
        df[["service", "anomaly_score"]]
        .groupby("service", as_index=False)
        .mean()
        .sort_values("anomaly_score", ascending=False)
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("metrics_csv", help="Path to telemetry CSV")
    parser.add_argument(
        "--output",
        default="",
        help="Optional output CSV path for anomaly scores",
    )
    args = parser.parse_args()

    result = score(args.metrics_csv)
    if args.output:
        result.to_csv(args.output, index=False)
        print(f"Wrote anomaly scores to {args.output}")
    else:
        print(result.to_csv(index=False))


if __name__ == "__main__":
    main()
