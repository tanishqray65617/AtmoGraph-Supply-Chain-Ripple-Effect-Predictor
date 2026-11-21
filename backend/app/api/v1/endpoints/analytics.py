from fastapi import APIRouter, HTTPException, Query
from typing import Dict, Any, List, Optional
from app.services.graph_service import graph_service
from app.services.analytics_service import graph_analytics

router = APIRouter()

@router.get("/analytics/resilience")
async def get_resilience_metrics():
    """
    Computes global supply chain network resilience metrics,
    including network-wide betweenness centrality and single points of failure.
    """
    graph_data = graph_service.get_full_graph()
    nodes = graph_data.get("nodes", [])
    edges = graph_data.get("edges", [])

    centrality_scores = graph_analytics.compute_betweenness_centrality(nodes, edges)
    spofs = graph_analytics.identify_single_points_of_failure(nodes, edges)

    # Attach centrality to nodes
    ranked_nodes = []
    for n in nodes:
        nid = n["id"]
        c_score = centrality_scores.get(nid, 0.0)
        ranked_nodes.append({
            "id": nid,
            "name": n.get("name"),
            "type": n.get("type"),
            "location": n.get("location"),
            "betweenness_centrality": c_score,
            "is_critical_chokepoint": c_score > 0.05
        })

    ranked_nodes.sort(key=lambda x: x["betweenness_centrality"], reverse=True)

    return {
        "status": "success",
        "total_nodes": len(nodes),
        "total_edges": len(edges),
        "spof_count": len(spofs),
        "single_points_of_failure": spofs,
        "top_bottlenecks": ranked_nodes[:10]
    }

@router.post("/analytics/reroute")
async def compute_reroute(origin_id: str, destination_id: str, disrupted_nodes: Optional[List[str]] = None):
    """
    Calculates alternative transit corridor bypassing disrupted ports or manufacturing facilities.
    """
    graph_data = graph_service.get_full_graph()
    edges = graph_data.get("edges", [])

    disrupted_set = set(disrupted_nodes or [])
    path = graph_analytics.find_alternative_reroute(origin_id, destination_id, disrupted_set, edges)

    if not path and origin_id != destination_id:
        return {
            "status": "unreachable",
            "message": f"No active alternative route available from {origin_id} to {destination_id} bypassing disrupted nodes.",
            "path": []
        }

    total_transit_days = sum(float(e.get("lead_time_days", 0)) for e in path)

    return {
        "status": "reroute_found",
        "origin_id": origin_id,
        "destination_id": destination_id,
        "total_transit_days": total_transit_days,
        "hops": len(path),
        "route_segments": path
    }
