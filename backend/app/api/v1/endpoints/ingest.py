from fastapi import APIRouter
from app.schemas.graph import NewsIngestRequest, NewsIngestResponse
from app.services.graph_service import graph_service
from nlp.entity_extractor import nlp_extractor
from ml.gnn_model import ripple_predictor

router = APIRouter()


@router.post("/ingest", response_model=NewsIngestResponse)
async def ingest_news_feed(payload: NewsIngestRequest):
    """
    Ingest unstructured news alerts or incident reports.
    Runs spaCy/regex NER extraction, classifies disruption severity,
    applies primary node shock, and executes multi-hop GNN ripple prediction.
    """
    text = f"{payload.headline}. {payload.content}"
    graph_data = graph_service.get_full_graph()
    nodes = graph_data.get("nodes", [])
    edges = graph_data.get("edges", [])

    nlp_result = nlp_extractor.extract(text, known_entities=nodes)
    matched_nodes = nlp_result.get("matched_nodes", [])
    disruption = len(matched_nodes) > 0

    if payload.override_severity is not None:
        severity = float(payload.override_severity)
    elif disruption:
        severity = float(nlp_result.get("severity_index", 0.85))
    else:
        severity = 0.10

    est_delay = float(nlp_result.get("estimated_delay_days", severity * 20.0))

    # Apply initial shock to matched primary nodes
    for mn in matched_nodes:
        graph_service.update_node_risk(mn["id"], severity, delay_days=est_delay)

    # Propagate downstream ripple effect across multi-hop graph edges
    downstream_impacted = 0
    if disruption:
        updated_graph = graph_service.get_full_graph()
        ripple_results = ripple_predictor.predict_ripple(
            updated_graph.get("nodes", []),
            updated_graph.get("edges", []),
            horizon_days=30,
        )
        for nid, metrics in ripple_results.items():
            if metrics["risk_score"] > 0.15:
                downstream_impacted += 1
            graph_service.update_node_risk(
                nid,
                metrics["risk_score"],
                metrics["predicted_delay"],
            )

    extracted = nlp_result.get("spacy_entities", [])
    if not extracted:
        extracted = [{"text": mn["name"], "label": "SUPPLY_ENTITY"} for mn in matched_nodes]

    return NewsIngestResponse(
        status="processed",
        extracted_entities=extracted,
        matched_nodes=matched_nodes,
        disruption_detected=disruption,
        assessed_risk_score=severity,
        propagation_summary={
            "disruption_type": nlp_result.get("disruption_type", "Unspecified Incident"),
            "initial_shock_nodes": len(matched_nodes),
            "downstream_impacted_nodes": downstream_impacted,
            "estimated_tier1_delay_days": round(est_delay, 1),
        },
    )
