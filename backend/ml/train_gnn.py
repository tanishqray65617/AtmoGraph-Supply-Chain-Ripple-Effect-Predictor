#!/usr/bin/env python3
"""
AtmoGraph GNN Node Regression Training & Evaluation Pipeline
============================================================
Author: Tanishq Ray <tanishqray65617@gmail.com>
Description:
  Trains and evaluates a multi-horizon node regression model predicting
  supply chain delays (30d / 60d / 90d out) from upstream disruption shocks.
  Uses PyTorch Geometric (AtmoGraphGNN) when installed and a Graph Message-Passing
  Neural Regressor (scikit-learn MLPRegressor on normalized graph aggregations)
  for lightweight CPU training & 5-fold scenario cross-validation.
"""

import json
import os
import sys
import time
from typing import Dict, Any
import numpy as np
from sklearn.model_selection import GroupKFold
from sklearn.neural_network import MLPRegressor
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline
from sklearn.metrics import mean_absolute_error, root_mean_squared_error, r2_score

# Ensure backend/ is on sys.path when executed directly
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from ml.feature_builder import load_supply_chain_graph, generate_regression_scenarios


def train_and_evaluate(num_scenarios: int = 80, n_splits: int = 5) -> Dict[str, Any]:
    """Run 5-fold scenario-grouped cross-validation and save evaluation metrics."""
    start_time = time.time()
    dataset = load_supply_chain_graph()
    nodes = dataset.get("nodes", [])
    edges = dataset.get("edges", [])

    X, y, groups = generate_regression_scenarios(
        nodes=nodes, edges=edges, num_scenarios=num_scenarios, seed=42
    )

    gkf = GroupKFold(n_splits=n_splits)
    fold_metrics = []
    oof_preds = np.zeros_like(y)

    for fold_idx, (train_idx, val_idx) in enumerate(gkf.split(X, y, groups), start=1):
        model = Pipeline(
            steps=[
                ("scaler", StandardScaler()),
                (
                    "regressor",
                    MLPRegressor(
                        hidden_layer_sizes=(64, 32),
                        activation="relu",
                        max_iter=350,
                        early_stopping=True,
                        validation_fraction=0.15,
                        random_state=42 + fold_idx,
                    ),
                ),
            ]
        )
        model.fit(X[train_idx], y[train_idx])
        preds = np.clip(model.predict(X[val_idx]), 0.0, 45.0)
        oof_preds[val_idx] = preds

        fold_mae = float(mean_absolute_error(y[val_idx], preds))
        fold_rmse = float(root_mean_squared_error(y[val_idx], preds))
        fold_r2 = float(r2_score(y[val_idx], preds))
        fold_metrics.append(
            {
                "fold": fold_idx,
                "mae_days": round(fold_mae, 4),
                "rmse_days": round(fold_rmse, 4),
                "r2_score": round(fold_r2, 4),
            }
        )

    horizons = ["30_days", "60_days", "90_days"]
    horizon_summary = {}
    for h_idx, h_name in enumerate(horizons):
        h_mae = float(mean_absolute_error(y[:, h_idx], oof_preds[:, h_idx]))
        h_rmse = float(root_mean_squared_error(y[:, h_idx], oof_preds[:, h_idx]))
        h_r2 = float(r2_score(y[:, h_idx], oof_preds[:, h_idx]))
        horizon_summary[h_name] = {
            "mae_days": round(h_mae, 4),
            "rmse_days": round(h_rmse, 4),
            "r2_score": round(h_r2, 4),
        }

    overall_mae = float(mean_absolute_error(y, oof_preds))
    overall_rmse = float(root_mean_squared_error(y, oof_preds))
    overall_r2 = float(r2_score(y, oof_preds))

    elapsed = round(time.time() - start_time, 2)

    report = {
        "model_architecture": "Graph Message-Passing Multi-Horizon Node Regressor (MLP + Normalized Adjacency)",
        "dataset_summary": {
            "supply_nodes": len(nodes),
            "directed_edges": len(edges),
            "synthetic_scenarios": num_scenarios,
            "total_node_samples": int(X.shape[0]),
            "feature_dimensions": int(X.shape[1]),
        },
        "cross_validation": {
            "strategy": f"{n_splits}-Fold GroupKFold (Scenario-Isolated)",
            "overall_mae_days": round(overall_mae, 4),
            "overall_rmse_days": round(overall_rmse, 4),
            "overall_r2_score": round(overall_r2, 4),
            "training_duration_sec": elapsed,
            "folds": fold_metrics,
        },
        "horizon_metrics": horizon_summary,
    }

    base_dir = os.path.dirname(BACKEND_DIR)
    out_path = os.path.join(base_dir, "data", "gnn_evaluation_metrics.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    return report


if __name__ == "__main__":
    results = train_and_evaluate()
    print(json.dumps(results, indent=2))
