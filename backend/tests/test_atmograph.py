import os
import sys
import unittest
from fastapi.testclient import TestClient

# Ensure backend directory is importable
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.main import app


class AtmoGraphIntegrationTests(unittest.TestCase):
    """End-to-end test suite for AtmoGraph REST, NLP, GNN, Analytics, and WebSockets."""

    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def setUp(self):
        self.client.post("/api/v1/graph/reset")

    def test_health_endpoint(self):
        resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["status"], "healthy")
        self.assertTrue(body["graph_nodes_loaded"])
        self.assertEqual(body["nodes_count"], 50)
        self.assertEqual(body["edges_count"], 113)

    def test_get_supply_graph(self):
        resp = self.client.get("/api/v1/graph")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["total_nodes"], 50)
        self.assertEqual(data["total_edges"], 113)

    def test_nlp_ingest_and_downstream_ripple(self):
        payload = {
            "headline": "Dockworker strike paralyzes Port of Rotterdam",
            "content": "A sudden labor strike has halted cargo unloading at Port of Rotterdam for 18 days.",
        }
        resp = self.client.post("/api/v1/ingest", json=payload)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body["disruption_detected"])
        self.assertGreaterEqual(len(body["matched_nodes"]), 1)
        self.assertEqual(body["propagation_summary"]["disruption_type"], "Labor Strike")
        self.assertGreater(body["propagation_summary"]["downstream_impacted_nodes"], 1)

    def test_gnn_predict_horizons(self):
        for horizon in (0, 30, 60, 90):
            resp = self.client.post(
                "/api/v1/predict/ripple",
                json={
                    "origin_node_id": "PRT-012",
                    "severity": 0.9,
                    "horizon_days": horizon,
                    "apply_to_graph": False,
                },
            )
            self.assertEqual(resp.status_code, 200)
            body = resp.json()
            self.assertEqual(body["horizon_days"], horizon)
            self.assertGreater(body["impacted_nodes_count"], 0)
            self.assertIn("PRT-012", body["predictions"])

    def test_gnn_metrics_endpoint(self):
        resp = self.client.get("/api/v1/predict/metrics")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertIn("cross_validation", body)
        self.assertIn("horizon_metrics", body)

    def test_resilience_analytics_and_reroute(self):
        resp = self.client.get("/api/v1/analytics/resilience")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["total_nodes"], 50)
        self.assertGreater(len(body["top_bottlenecks"]), 0)

    def test_websocket_risk_stream(self):
        with self.client.websocket_connect("/ws/risk-stream") as ws:
            initial = ws.receive_json()
            self.assertEqual(initial["type"], "INITIAL_GRAPH_STATE")
            self.assertEqual(len(initial["data"]["nodes"]), 50)

            ws.send_json(
                {
                    "action": "TRIGGER_SHOCK",
                    "node_id": "PRT-012",
                    "severity": 0.92,
                    "delay_days": 20.0,
                    "horizon_days": 30,
                }
            )
            updated = ws.receive_json()
            self.assertEqual(updated["type"], "GRAPH_RISK_UPDATED")
            self.assertEqual(updated["origin_node_id"], "PRT-012")
            self.assertEqual(updated["horizon_days"], 30)

            ws.send_json({"action": "SET_HORIZON", "horizon_days": 90})
            horizon_msg = ws.receive_json()
            self.assertEqual(horizon_msg["type"], "GRAPH_RISK_UPDATED")
            self.assertEqual(horizon_msg["horizon_days"], 90)


if __name__ == "__main__":
    unittest.main()
