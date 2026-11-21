"""
AtmoGraph Supply Chain Bottleneck & Resilience Analytics Suite
==============================================================
Author: Tanishq Ray <tanishqray65617@gmail.com>
Description: High-performance graph analytics module computing:
  - Critical Path Vulnerability Indices
  - Multi-hop Betweenness Centrality & Transit Bottlenecks
  - Alternative Route Finder for Disrupted Corridors
  - Single-Point-of-Failure (SPOF) Detection
"""

import logging
from typing import Dict, List, Any, Set, Tuple
from collections import defaultdict, deque
import heapq

logger = logging.getLogger(__name__)

class GraphAnalyticsEngine:
    """
    Computes topological supply chain resilience, identifying critical bottlenecks,
    chokepoints, and mitigating reroute paths when upstream shocks occur.
    """

    def __init__(self):
        pass

    def compute_betweenness_centrality(self, nodes: List[Dict[str, Any]], edges: List[Dict[str, Any]]) -> Dict[str, float]:
        """
        Brandes algorithm for betweenness centrality to isolate network chokepoints.
        """
        node_ids = [n["id"] for n in nodes]
        adj = defaultdict(list)
        for e in edges:
            src = e["source"] if isinstance(e["source"], str) else e["source"].get("id")
            tgt = e["target"] if isinstance(e["target"], str) else e["target"].get("id")
            adj[src].append(tgt)

        cb = {nid: 0.0 for nid in node_ids}

        for s in node_ids:
            stack = []
            predecessors = defaultdict(list)
            sigma = dict.fromkeys(node_ids, 0)
            sigma[s] = 1
            dist = dict.fromkeys(node_ids, -1)
            dist[s] = 0
            q = deque([s])

            while q:
                v = q.popleft()
                stack.append(v)
                for w in adj[v]:
                    if dist[w] < 0:
                        dist[w] = dist[v] + 1
                        q.append(w)
                    if dist[w] == dist[v] + 1:
                        sigma[w] += sigma[v]
                        predecessors[w].append(v)

            delta = dict.fromkeys(node_ids, 0.0)
            while stack:
                w = stack.pop()
                for v in predecessors[w]:
                    if sigma[w] > 0:
                        delta[v] += (sigma[v] / sigma[w]) * (1.0 + delta[w])
                if w != s:
                    cb[w] += delta[w]

        # Normalize centrality scores
        n = len(node_ids)
        norm_factor = 1.0 / max(1.0, (n - 1) * (n - 2)) if n > 2 else 1.0
        return {nid: round(score * norm_factor, 4) for nid, score in cb.items()}

    def find_alternative_reroute(
        self,
        origin_id: str,
        destination_id: str,
        disrupted_node_ids: Set[str],
        edges: List[Dict[str, Any]]
    ) -> List[Dict[str, Any]]:
        """
        Dijkstra-based pathfinding to calculate optimal rerouting bypass
        avoiding shocked/disrupted port or transit facilities.
        """
        graph = defaultdict(list)
        for e in edges:
            src = e["source"] if isinstance(e["source"], str) else e["source"].get("id")
            tgt = e["target"] if isinstance(e["target"], str) else e["target"].get("id")
            cost = float(e.get("lead_time_days", 7))
            graph[src].append((tgt, cost, e))

        # Priority Queue: (cost, current_node, path)
        pq = [(0.0, origin_id, [])]
        visited = set()

        while pq:
            cost, curr, path = heapq.heappop(pq)
            if curr in visited:
                continue
            visited.add(curr)

            if curr == destination_id:
                return path

            for neighbor, weight, edge_info in graph[curr]:
                if neighbor in disrupted_node_ids and neighbor != destination_id:
                    continue
                if neighbor not in visited:
                    heapq.heappush(pq, (cost + weight, neighbor, path + [edge_info]))

        return []

    def identify_single_points_of_failure(self, nodes: List[Dict[str, Any]], edges: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Identifies cut-vertices (articulation points) where node failure partitions the supply network.
        """
        adj = defaultdict(set)
        for e in edges:
            src = e["source"] if isinstance(e["source"], str) else e["source"].get("id")
            tgt = e["target"] if isinstance(e["target"], str) else e["target"].get("id")
            adj[src].add(tgt)
            adj[tgt].add(src)

        node_lookup = {n["id"]: n for n in nodes}
        visited = set()
        tin = {}
        low = {}
        timer = 0
        cut_vertices = set()

        def dfs(v: str, p: str = None):
            nonlocal timer
            visited.add(v)
            tin[v] = low[v] = timer
            timer += 1
            children = 0
            for to in adj[v]:
                if to == p:
                    continue
                if to in visited:
                    low[v] = min(low[v], tin[to])
                else:
                    dfs(to, v)
                    low[v] = min(low[v], low[to])
                    if low[to] >= tin[v] and p is not None:
                        cut_vertices.add(v)
                    children += 1
            if p is None and children > 1:
                cut_vertices.add(v)

        for n in nodes:
            nid = n["id"]
            if nid not in visited:
                dfs(nid)

        spof_nodes = []
        for cv_id in cut_vertices:
            node_info = node_lookup.get(cv_id, {})
            spof_nodes.append({
                "id": cv_id,
                "name": node_info.get("name", "Unknown"),
                "type": node_info.get("type", "Unknown"),
                "location": node_info.get("location", "Unknown"),
                "criticality_level": "CRITICAL_SPOF",
                "risk_exposure": "High risk of network partition upon disruption"
            })

        return spof_nodes

# Global singleton
graph_analytics = GraphAnalyticsEngine()
