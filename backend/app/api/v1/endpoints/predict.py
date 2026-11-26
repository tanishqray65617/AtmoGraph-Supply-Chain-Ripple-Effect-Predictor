import json
import os
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from typing import Optional, Dict, Any
from app.services.graph_service import graph_service
from ml.gnn_model import ripple_predictor

router = APIRouter()


class RipplePredictRequest(BaseModel):
    origin_node_id: Optional[str] = Field(
        None, description="Optional node ID to inject shock before forecasting"
    )
    severity: float = Field(0.85, ge=0.0, le=1.0)
    horizon_days: int = Field(30, ge=0, le=90)
    apply_to_graph: bool = Field(False, description="Persist predicted risks to active graph")


@router.post("/predict/ripple")
async def predict_supply_ripple(payload: RipplePredictRequest) -> Dict[str, Any]:
    """
    Execute multi-hop GNN delay regression forecast across a 0/30/60/90-day horizon.
    Optionally injects an upstream shock at origin_node_id prior to diffusion.
    """
    graph_data = graph_service.get_full_graph()
    nodes = [dict(n) for n in graph_data.get("nodes", [])]
    edges = graph_data.get("edges", [])

    if payload.origin_node_id:
        found = False
        for n in nodes:
            if n["id"] == payload.origin_node_id:
                n["current_risk_score"] = payload.severity
                n["predicted_delay_days"] = round(payload.severity * 22.0, 1)
                found = True
                break
        if not found:
            raise HTTPException(
                status_code=404, detail=f"Origin node {payload.origin_node_id} not found"
            )

    predictions = ripple_predictor.predict_ripple(
        nodes, edges, horizon_days=payload.horizon_days
    )

    if payload.apply_to_graph:
        for nid, metrics in predictions.items():
            graph_service.update_node_risk(
                nid, metrics["risk_score"], metrics["predicted_delay"]
            )

    impacted_nodes = [
        {"id": nid, **metrics}
        for nid, metrics in predictions.items()
        if metrics["risk_score"] >= 0.30
    ]
    impacted_nodes.sort(key=lambda item: item["risk_score"], reverse=True)

    return {
        "status": "success",
        "horizon_days": payload.horizon_days,
        "total_nodes_evaluated": len(nodes),
        "impacted_nodes_count": len(impacted_nodes),
        "top_impacted": impacted_nodes[:12],
        "predictions": predictions,
    }


@router.get("/predict/metrics")
async def get_gnn_evaluation_metrics() -> Dict[str, Any]:
    """Return latest GNN multi-horizon regression training & cross-validation metrics."""
    base_dir = os.path.dirname(
        os.path.dirname(
            os.path.dirname(
                os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            )
        )
    )
    metrics_path = os.path.join(base_dir, "data", "gnn_evaluation_metrics.json")
    if not os.path.exists(metrics_path):
        return {
            "status": "not_trained",
            "message": "Run backend/ml/train_gnn.py to generate evaluation metrics.",
        }
    with open(metrics_path, "r", encoding="utf-8") as f:
        return json.load(f)
