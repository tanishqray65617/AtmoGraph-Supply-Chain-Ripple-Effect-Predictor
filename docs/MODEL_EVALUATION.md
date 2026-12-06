# AtmoGraph GNN Multi-Horizon Model Evaluation Report

## 1. Problem Formulation
AtmoGraph models multi-tier global supply chains as a directed property graph $G = (V, E)$, where $|V| = 50$ supply entities (Raw Material Suppliers, Maritime Ports, Manufacturers, Distribution Centers, Retailers) and $|E| = 113$ directed logistics corridors. Given an upstream shock vector $S_0 \in [0, 1]^{|V|}$ extracted from unstructured news alerts, the model performs **multi-horizon node regression** predicting downstream delivery delay days at **30-day**, **60-day**, and **90-day** horizons.

---

## 2. Feature Engineering (`backend/ml/feature_builder.py`)
Each node $v \in V$ is represented by a 14-dimensional feature vector combining 7 local attributes and 7 normalized 1-hop upstream message-passing aggregations ($A_{\text{norm}} X$):
- `base_risk_score` & `injected_upstream_shock`
- `normalized_criticality_tier`
- `normalized_in_degree` & `normalized_out_degree`
- `normalized_avg_inbound_lead_time`
- `node_tier_encoding` (`RawMaterialSupplier` -> `Retailer`)

---

## 3. Cross-Validation Results (`backend/ml/train_gnn.py`)
Evaluated across **80 synthetic multi-shock scenarios** (**4,000 node samples**) using **5-Fold `GroupKFold`** (scenario-isolated splits to prevent topology leakage):

| Metric | Overall (All Horizons) | 30-Day Horizon | 60-Day Horizon | 90-Day Horizon |
| :--- | :---: | :---: | :---: | :---: |
| **MAE (days)** | `0.4112` | `0.3579` | `0.5967` | `0.2791` |
| **RMSE (days)** | `0.6570` | `0.5503` | `1.0027` | `0.4181` |
| **$R^2$ Score** | `0.9461` | `0.9835` | `0.9010` | `0.9537` |

- **Training Duration**: `2.64 seconds` on CPU (`data/gnn_evaluation_metrics.json`).

---

## 4. Production API & Verification (`backend/tests/test_atmograph.py`)
All 7 end-to-end backend integration tests pass (`python -m unittest discover -s tests -v`), covering:
- `GET /health` & `GET /api/v1/graph`
- `POST /api/v1/ingest` (NLP NER + multi-hop GNN propagation)
- `POST /api/v1/predict/ripple` (`0 / 30 / 60 / 90` days) & `GET /api/v1/predict/metrics`
- `GET /api/v1/analytics/resilience` (Betweenness centrality & Single Points of Failure)
- `WS /ws/risk-stream` (`TRIGGER_SHOCK` and `SET_HORIZON`)
