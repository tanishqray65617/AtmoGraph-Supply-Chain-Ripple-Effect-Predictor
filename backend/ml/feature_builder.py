"""
AtmoGraph Graph Feature Engineering & Synthetic Training Dataset Builder
======================================================================
Author: Tanishq Ray <tanishqray65617@gmail.com>
Description:
  Constructs node feature tensors and normalized graph adjacency propagation
  matrices from supply chain topology data for GNN node regression tasks
  (predicting downstream delivery delay days across 30/60/90-day horizons).
"""

import json
import os
from typing import Dict, List, Any, Tuple
import numpy as np

NODE_TYPE_ENCODING = {
    "RawMaterialSupplier": 0.0,
    "Port": 0.25,
    "Manufacturer": 0.5,
    "DistributionCenter": 0.75,
    "Retailer": 1.0,
}


def load_supply_chain_graph(data_path: str | None = None) -> Dict[str, Any]:
    """Load the procedural supply chain graph from data/supply_chain_data.json."""
    if data_path is None:
        base_dir = os.path.dirname(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        )
        data_path = os.path.join(base_dir, "data", "supply_chain_data.json")

    with open(data_path, "r", encoding="utf-8") as f:
        return json.load(f)


def build_adjacency_matrix(
    nodes: List[Dict[str, Any]], edges: List[Dict[str, Any]]
) -> Tuple[np.ndarray, Dict[str, int]]:
    """
    Construct a weighted directed adjacency matrix A (shape N x N) where entry
    A[u, v] encodes supply dependency strength inversely scaled by lead time.
    """
    num_nodes = len(nodes)
    node_idx = {n["id"]: i for i, n in enumerate(nodes)}
    adj = np.zeros((num_nodes, num_nodes), dtype=np.float32)

    for edge in edges:
        src = edge["source"] if isinstance(edge["source"], str) else edge["source"].get("id")
        tgt = edge["target"] if isinstance(edge["target"], str) else edge["target"].get("id")
        if src in node_idx and tgt in node_idx:
            u, v = node_idx[src], node_idx[tgt]
            lead_time = max(1.0, float(edge.get("lead_time_days", 7)))
            reliability = float(edge.get("reliability_score", 0.9))
            # Higher weight for tighter lead times and lower route reliability
            weight = (1.0 / np.log1p(lead_time)) * (1.2 - 0.3 * reliability)
            adj[u, v] = max(adj[u, v], float(weight))

    return adj, node_idx


def extract_node_features(
    nodes: List[Dict[str, Any]],
    edges: List[Dict[str, Any]],
    shock_vector: np.ndarray | None = None,
) -> np.ndarray:
    """
    Build node feature matrix X of shape (N, 7):
      0: base_risk_score
      1: injected_upstream_shock
      2: normalized_criticality_tier
      3: normalized_in_degree
      4: normalized_out_degree
      5: normalized_avg_inbound_lead_time
      6: node_tier_encoding
    """
    num_nodes = len(nodes)
    node_idx = {n["id"]: i for i, n in enumerate(nodes)}
    in_deg = np.zeros(num_nodes, dtype=np.float32)
    out_deg = np.zeros(num_nodes, dtype=np.float32)
    inbound_lt_sum = np.zeros(num_nodes, dtype=np.float32)

    for edge in edges:
        src = edge["source"] if isinstance(edge["source"], str) else edge["source"].get("id")
        tgt = edge["target"] if isinstance(edge["target"], str) else edge["target"].get("id")
        if src in node_idx and tgt in node_idx:
            u, v = node_idx[src], node_idx[tgt]
            out_deg[u] += 1.0
            in_deg[v] += 1.0
            inbound_lt_sum[v] += float(edge.get("lead_time_days", 7))

    max_in = max(1.0, float(np.max(in_deg)))
    max_out = max(1.0, float(np.max(out_deg)))

    features = np.zeros((num_nodes, 7), dtype=np.float32)
    for i, node in enumerate(nodes):
        base_risk = float(node.get("base_risk_score", 0.0))
        shock = (
            float(shock_vector[i])
            if shock_vector is not None
            else float(node.get("current_risk_score", 0.0))
        )
        crit = float(node.get("criticality_tier", 2)) / 3.0
        avg_lt = (inbound_lt_sum[i] / max(1.0, in_deg[i])) / 30.0
        tier_enc = NODE_TYPE_ENCODING.get(node.get("type", "Manufacturer"), 0.5)

        features[i] = [
            base_risk,
            shock,
            crit,
            in_deg[i] / max_in,
            out_deg[i] / max_out,
            min(1.0, avg_lt),
            tier_enc,
        ]

    return features


def generate_regression_scenarios(
    nodes: List[Dict[str, Any]],
    edges: List[Dict[str, Any]],
    num_scenarios: int = 80,
    seed: int = 42,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Synthesize multi-shock supply chain disruption scenarios for GNN node regression.
    Returns:
      X_scenarios: (num_scenarios * N, 14) node + 1-hop/2-hop aggregated features
      y_delays:    (num_scenarios * N, 3) target delay days [30d, 60d, 90d]
      scenario_ids: scenario index for GroupKFold / scenario-level train-test split
    """
    rng = np.random.default_rng(seed)
    adj, _ = build_adjacency_matrix(nodes, edges)
    num_nodes = len(nodes)

    # Row-normalize incoming propagation matrix A_prop = A^T normalized
    adj_t = adj.T
    row_sums = adj_t.sum(axis=1, keepdims=True)
    adj_norm = np.divide(adj_t, np.maximum(row_sums, 1e-6))

    X_all = []
    y_all = []
    groups = []

    for s_idx in range(num_scenarios):
        shock = np.zeros(num_nodes, dtype=np.float32)
        num_origins = int(rng.integers(1, 4))
        origins = rng.choice(num_nodes, size=num_origins, replace=False)
        for o in origins:
            shock[o] = float(rng.uniform(0.45, 0.98))

        base_feats = extract_node_features(nodes, edges, shock_vector=shock)
        hop1_feats = adj_norm @ base_feats
        # Combine ego features + 1-hop upstream message aggregation (14 dims)
        combined = np.hstack([base_feats, hop1_feats])

        # Ground-truth multi-hop delay cascade with realistic damping & recovery decay
        hop1_shock = adj_norm @ shock
        hop2_shock = adj_norm @ hop1_shock
        hop3_shock = adj_norm @ hop2_shock

        effective_shock = np.clip(
            shock + 0.65 * hop1_shock + 0.42 * hop2_shock + 0.25 * hop3_shock,
            0.0,
            1.0,
        )
        crit_mult = 1.0 + 0.2 * (3.0 - np.array([float(n.get("criticality_tier", 2)) for n in nodes]))
        noise = rng.normal(0.0, 0.35, size=num_nodes)

        delay_30d = np.clip(effective_shock * 22.0 * crit_mult + noise, 0.0, 45.0)
        delay_60d = np.clip(delay_30d * 0.72 + hop2_shock * 14.0 + noise * 0.6, 0.0, 40.0)
        delay_90d = np.clip(delay_30d * 0.45 + hop3_shock * 10.0 + noise * 0.4, 0.0, 30.0)

        targets = np.vstack([delay_30d, delay_60d, delay_90d]).T
        X_all.append(combined)
        y_all.append(targets)
        groups.extend([s_idx] * num_nodes)

    return (
        np.vstack(X_all).astype(np.float32),
        np.vstack(y_all).astype(np.float32),
        np.array(groups, dtype=np.int32),
    )
