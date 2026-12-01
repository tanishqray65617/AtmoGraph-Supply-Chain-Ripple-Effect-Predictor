import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Database, GitBranch, ArrowRight, Search } from 'lucide-react';
import { SupplyNode, SupplyEdge } from '../types/graph';

interface Neo4jExplorerProps {
  nodes: SupplyNode[];
  edges: SupplyEdge[];
  selectedNode: SupplyNode | null;
  onSelectNode: (node: SupplyNode | null) => void;
}

const TYPE_COLORS: Record<string, string> = {
  RawMaterialSupplier: '#7B5CFF',
  Manufacturer: '#111216',
  Port: '#0EA5E9',
  DistributionCenter: '#D4F542',
  Retailer: '#10B981'
};

const getEdgeId = (endpoint: string | SupplyNode): string =>
  typeof endpoint === 'object' ? endpoint.id : endpoint;

export const Neo4jExplorer: React.FC<Neo4jExplorerProps> = ({
  nodes,
  edges,
  selectedNode,
  onSelectNode
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [relFilter, setRelFilter] = useState<string>('ALL');
  const svgRef = useRef<SVGSVGElement | null>(null);

  const nodeById = useMemo(() => {
    const map = new Map<string, SupplyNode>();
    nodes.forEach(n => map.set(n.id, n));
    return map;
  }, [nodes]);

  // Default focus node: selectedNode, or first Port (e.g. Port of Rotterdam / Shanghai), or first node
  const focusNode = useMemo(() => {
    if (selectedNode) {
      return nodeById.get(selectedNode.id) || selectedNode;
    }
    return nodes.find(n => n.type === 'Port') || nodes[0] || null;
  }, [selectedNode, nodeById, nodes]);

  // Compute incoming and outgoing linked edges for focusNode
  const { incomingLinks, outgoingLinks } = useMemo(() => {
    if (!focusNode) return { incomingLinks: [], outgoingLinks: [] };
    const incoming: Array<{ edge: SupplyEdge; peer: SupplyNode }> = [];
    const outgoing: Array<{ edge: SupplyEdge; peer: SupplyNode }> = [];

    edges.forEach(e => {
      const srcId = getEdgeId(e.source);
      const tgtId = getEdgeId(e.target);
      if (tgtId === focusNode.id) {
        const peer = nodeById.get(srcId);
        if (peer) incoming.push({ edge: e, peer });
      }
      if (srcId === focusNode.id) {
        const peer = nodeById.get(tgtId);
        if (peer) outgoing.push({ edge: e, peer });
      }
    });

    return { incomingLinks: incoming, outgoingLinks: outgoing };
  }, [focusNode, edges, nodeById]);

  // Render crisp Neo4j Ego-Network Subgraph (Upstream -> Focus Node -> Downstream)
  useEffect(() => {
    if (!svgRef.current || !focusNode) return;

    const svg = d3.select(svgRef.current);
    const width = svgRef.current.clientWidth || 720;
    const height = 340;
    svg.selectAll('*').remove();

    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const defs = svg.append('defs');
    defs
      .append('marker')
      .attr('id', 'neo-arrow')
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 10)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-5L10,0L0,5')
      .attr('fill', '#111216');

    defs
      .append('marker')
      .attr('id', 'neo-arrow-risk')
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 10)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-5L10,0L0,5')
      .attr('fill', '#FF5722');

    const centerX = width / 2;
    const centerY = height / 2;
    const leftX = Math.max(110, width * 0.16);
    const rightX = Math.min(width - 110, width * 0.84);

    // Column headers
    svg
      .append('text')
      .attr('x', leftX)
      .attr('y', 22)
      .attr('text-anchor', 'middle')
      .attr('font-family', 'Montserrat, sans-serif')
      .attr('font-size', '10px')
      .attr('font-weight', '800')
      .attr('fill', '#525252')
      .text(`UPSTREAM (${incomingLinks.length})`);

    svg
      .append('text')
      .attr('x', centerX)
      .attr('y', 22)
      .attr('text-anchor', 'middle')
      .attr('font-family', 'Montserrat, sans-serif')
      .attr('font-size', '10px')
      .attr('font-weight', '800')
      .attr('fill', '#FF5722')
      .text('SELECTED NEO4J NODE');

    svg
      .append('text')
      .attr('x', rightX)
      .attr('y', 22)
      .attr('text-anchor', 'middle')
      .attr('font-family', 'Montserrat, sans-serif')
      .attr('font-size', '10px')
      .attr('font-weight', '800')
      .attr('fill', '#525252')
      .text(`DOWNSTREAM (${outgoingLinks.length})`);

    // Helper for vertical distribution
    const getYPositions = (count: number) => {
      if (count <= 1) return [centerY];
      const top = 56;
      const bottom = height - 34;
      const step = (bottom - top) / (count - 1);
      return Array.from({ length: count }, (_, idx) => top + idx * step);
    };

    const visibleIn = incomingLinks.slice(0, 6);
    const visibleOut = outgoingLinks.slice(0, 6);
    const inYs = getYPositions(visibleIn.length);
    const outYs = getYPositions(visibleOut.length);

    // Draw incoming edges
    visibleIn.forEach((item, idx) => {
      const y1 = inYs[idx];
      const isRisk = (item.peer.current_risk_score || 0) >= 0.4 || (focusNode.current_risk_score || 0) >= 0.4;
      const midX = (leftX + 55 + (centerX - 64)) / 2;
      const midY = (y1 + centerY) / 2;

      svg
        .append('line')
        .attr('x1', leftX + 55)
        .attr('y1', y1)
        .attr('x2', centerX - 66)
        .attr('y2', centerY)
        .attr('stroke', isRisk ? '#FF5722' : '#111216')
        .attr('stroke-width', isRisk ? 2.5 : 1.5)
        .attr('marker-end', isRisk ? 'url(#neo-arrow-risk)' : 'url(#neo-arrow)');

      // Relationship label tag
      svg
        .append('rect')
        .attr('x', midX - 42)
        .attr('y', midY - 9)
        .attr('width', 84)
        .attr('height', 16)
        .attr('fill', '#FAF9F6')
        .attr('stroke', '#111216')
        .attr('stroke-width', 1);

      svg
        .append('text')
        .attr('x', midX)
        .attr('y', midY + 2)
        .attr('text-anchor', 'middle')
        .attr('font-family', 'Montserrat, sans-serif')
        .attr('font-size', '8px')
        .attr('font-weight', '700')
        .attr('fill', '#111216')
        .text(`${item.edge.type} · ${item.edge.lead_time_days}d`);
    });

    // Draw outgoing edges
    visibleOut.forEach((item, idx) => {
      const y2 = outYs[idx];
      const isRisk = (focusNode.current_risk_score || 0) >= 0.4 || (item.peer.current_risk_score || 0) >= 0.4;
      const midX = (centerX + 64 + (rightX - 55)) / 2;
      const midY = (centerY + y2) / 2;

      svg
        .append('line')
        .attr('x1', centerX + 64)
        .attr('y1', centerY)
        .attr('x2', rightX - 58)
        .attr('y2', y2)
        .attr('stroke', isRisk ? '#FF5722' : '#111216')
        .attr('stroke-width', isRisk ? 2.5 : 1.5)
        .attr('marker-end', isRisk ? 'url(#neo-arrow-risk)' : 'url(#neo-arrow)');

      svg
        .append('rect')
        .attr('x', midX - 42)
        .attr('y', midY - 9)
        .attr('width', 84)
        .attr('height', 16)
        .attr('fill', '#FAF9F6')
        .attr('stroke', '#111216')
        .attr('stroke-width', 1);

      svg
        .append('text')
        .attr('x', midX)
        .attr('y', midY + 2)
        .attr('text-anchor', 'middle')
        .attr('font-family', 'Montserrat, sans-serif')
        .attr('font-size', '8px')
        .attr('font-weight', '700')
        .attr('fill', '#111216')
        .text(`${item.edge.type} · ${item.edge.lead_time_days}d`);
    });

    // Helper to draw clickable square Neo4j node card
    const drawNodeBox = (
      x: number,
      y: number,
      n: SupplyNode,
      isCenter: boolean
    ) => {
      const boxW = isCenter ? 128 : 112;
      const boxH = isCenter ? 54 : 38;
      const risk = n.current_risk_score || 0;
      const fillColor =
        risk >= 0.75 ? '#FF5722' : risk >= 0.4 ? '#F59E0B' : TYPE_COLORS[n.type] || '#FFFFFF';
      const darkFill =
        risk >= 0.75 || n.type === 'Manufacturer' || n.type === 'RawMaterialSupplier' || n.type === 'Port' || n.type === 'Retailer';

      const g = svg
        .append('g')
        .attr('cursor', 'pointer')
        .on('click', () => onSelectNode(n));

      // Solid black shadow
      g.append('rect')
        .attr('x', x - boxW / 2 + 3)
        .attr('y', y - boxH / 2 + 3)
        .attr('width', boxW)
        .attr('height', boxH)
        .attr('fill', '#111216');

      // Main square box
      g.append('rect')
        .attr('x', x - boxW / 2)
        .attr('y', y - boxH / 2)
        .attr('width', boxW)
        .attr('height', boxH)
        .attr('fill', fillColor)
        .attr('stroke', '#111216')
        .attr('stroke-width', isCenter ? 2.5 : 2);

      // Node ID
      g.append('text')
        .attr('x', x)
        .attr('y', y - (isCenter ? 8 : 3))
        .attr('text-anchor', 'middle')
        .attr('font-family', 'Montserrat, sans-serif')
        .attr('font-size', isCenter ? '10px' : '9px')
        .attr('font-weight', '800')
        .attr('fill', darkFill ? '#FFFFFF' : '#111216')
        .text(n.id);

      // Truncated Name
      const shortName = n.name.length > 15 ? `${n.name.slice(0, 14)}…` : n.name;
      g.append('text')
        .attr('x', x)
        .attr('y', y + (isCenter ? 7 : 10))
        .attr('text-anchor', 'middle')
        .attr('font-family', 'Montserrat, sans-serif')
        .attr('font-size', '9px')
        .attr('font-weight', '600')
        .attr('fill', darkFill ? '#FFFFFF' : '#111216')
        .text(shortName);

      if (isCenter) {
        g.append('text')
          .attr('x', x)
          .attr('y', y + 20)
          .attr('text-anchor', 'middle')
          .attr('font-family', 'Montserrat, sans-serif')
          .attr('font-size', '8px')
          .attr('font-weight', '700')
          .attr('fill', darkFill ? '#FAF9F6' : '#111216')
          .text(`:${n.type}`);
      }
    };

    visibleIn.forEach((item, idx) => drawNodeBox(leftX, inYs[idx], item.peer, false));
    drawNodeBox(centerX, centerY, focusNode, true);
    visibleOut.forEach((item, idx) => drawNodeBox(rightX, outYs[idx], item.peer, false));
  }, [focusNode, incomingLinks, outgoingLinks, onSelectNode]);

  // Filter full linked relationships list
  const filteredEdges = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return edges.filter(e => {
      if (relFilter !== 'ALL' && e.type !== relFilter) return false;
      if (!q) return true;
      const src = nodeById.get(getEdgeId(e.source));
      const tgt = nodeById.get(getEdgeId(e.target));
      return (
        getEdgeId(e.source).toLowerCase().includes(q) ||
        getEdgeId(e.target).toLowerCase().includes(q) ||
        (src?.name || '').toLowerCase().includes(q) ||
        (tgt?.name || '').toLowerCase().includes(q) ||
        (src?.location || '').toLowerCase().includes(q) ||
        (tgt?.location || '').toLowerCase().includes(q)
      );
    });
  }, [edges, relFilter, searchQuery, nodeById]);

  const cypherPreview = focusNode
    ? `MATCH (up)-[r1]->(n:SupplyNode {id: "${focusNode.id}"})-[r2]->(down) RETURN up, r1, n, r2, down`
    : 'MATCH (n:SupplyNode)-[r]->(m:SupplyNode) RETURN n, r, m LIMIT 50';

  return (
    <section className="bg-[#EAE8E1] border-t-2 border-[#111216] p-6 md:p-8">
      <div className="max-w-[1600px] mx-auto space-y-6">
        {/* Section Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-[#111216] pb-4">
          <div>
            <h2 className="text-xl md:text-2xl font-extrabold text-[#111216] tracking-tight flex items-center gap-2.5">
              <Database className="w-6 h-6 text-[#FF5722]" />
              Neo4j Property Graph & Linked Nodes
            </h2>
            <p className="text-xs font-medium text-neutral-700 mt-1">
              Inspect Cypher node labels, upstream/downstream relationships, and corridor edge weights
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            <span className="px-2.5 py-1 bg-[#7B5CFF] text-white border-2 border-[#111216]">
              :RawMaterialSupplier
            </span>
            <span className="px-2.5 py-1 bg-[#0EA5E9] text-white border-2 border-[#111216]">
              :Port
            </span>
            <span className="px-2.5 py-1 bg-[#111216] text-white border-2 border-[#111216]">
              :Manufacturer
            </span>
            <span className="px-2.5 py-1 bg-[#D4F542] text-[#111216] border-2 border-[#111216]">
              :DistributionCenter
            </span>
            <span className="px-2.5 py-1 bg-[#10B981] text-white border-2 border-[#111216]">
              :Retailer
            </span>
          </div>
        </div>

        {/* Cypher Query Bar + Node Selector */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-[#111216] text-white border-2 border-[#111216] px-4 py-3 flex items-center justify-between gap-3">
            <div className="text-xs font-semibold truncate">
              <span className="text-[#D4F542] font-extrabold mr-2">CYPHER&gt;</span>
              <span>{cypherPreview}</span>
            </div>
            <span className="shrink-0 px-2 py-0.5 bg-[#FF5722] text-white text-[10px] font-extrabold uppercase">
              {nodes.length} Nodes / {edges.length} Edges
            </span>
          </div>

          <div className="bg-white border-2 border-[#111216] px-3 py-2 flex items-center gap-2 shadow-[3px_3px_0px_0px_#111216]">
            <GitBranch className="w-4 h-4 text-[#FF5722] shrink-0" />
            <label className="text-[11px] font-extrabold uppercase text-[#111216] shrink-0">
              Focus Node:
            </label>
            <select
              value={focusNode?.id || ''}
              onChange={(e) => {
                const found = nodeById.get(e.target.value) || null;
                onSelectNode(found);
              }}
              className="w-full bg-white text-xs font-bold text-[#111216] focus:outline-none cursor-pointer"
            >
              {nodes.map(n => (
                <option key={n.id} value={n.id}>
                  {n.id} — {n.name} ({n.type})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Subgraph Visualizer + Linked Edges Table */}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          {/* Left 3 cols: Focused Neo4j Ego-Graph */}
          <div className="lg:col-span-3 bg-white border-2 border-[#111216] p-4 shadow-[4px_4px_0px_0px_#111216] flex flex-col">
            <div className="flex items-center justify-between border-b-2 border-[#111216] pb-2 mb-3">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#111216]">
                Linked Neighborhood Subgraph {focusNode ? `(${focusNode.name})` : ''}
              </span>
              <span className="text-[11px] font-bold text-neutral-600">
                Click any linked node to traverse
              </span>
            </div>

            <div
              className="flex-1 bg-[#FAF9F6] border border-[#111216] min-h-[340px]"
              style={{
                backgroundImage:
                  'linear-gradient(to right, #E6E4DC 1px, transparent 1px), linear-gradient(to bottom, #E6E4DC 1px, transparent 1px)',
                backgroundSize: '24px 24px'
              }}
            >
              <svg ref={svgRef} className="w-full h-[340px] block select-none" />
            </div>
          </div>

          {/* Right 2 cols: Linked Nodes & Relationship Triples */}
          <div className="lg:col-span-2 bg-white border-2 border-[#111216] p-4 shadow-[4px_4px_0px_0px_#111216] flex flex-col max-h-[430px]">
            <div className="flex items-center justify-between gap-2 border-b-2 border-[#111216] pb-2 mb-3">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#111216]">
                Linked Edges ({filteredEdges.length})
              </span>
              <div className="flex gap-1 text-[10px] font-bold">
                {['ALL', 'SUPPLIES_TO', 'SHIPS_THROUGH'].map(type => (
                  <button
                    key={type}
                    onClick={() => setRelFilter(type)}
                    className={`px-2 py-0.5 border border-[#111216] ${
                      relFilter === type
                        ? 'bg-[#111216] text-white'
                        : 'bg-[#FAF9F6] text-[#111216] hover:bg-[#D4F542]'
                    }`}
                  >
                    {type === 'ALL' ? 'ALL' : type === 'SUPPLIES_TO' ? 'SUPPLIES' : 'SHIPS'}
                  </button>
                ))}
              </div>
            </div>

            {/* Search bar */}
            <div className="flex items-center gap-2 border-2 border-[#111216] bg-[#FAF9F6] px-2.5 py-1.5 mb-3">
              <Search className="w-3.5 h-3.5 text-neutral-600 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by node ID, name, or city..."
                className="w-full bg-transparent text-xs font-semibold text-[#111216] placeholder:text-neutral-500 focus:outline-none"
              />
            </div>

            {/* Scrollable Neo4j Relationship Triples */}
            <div className="flex-1 overflow-y-auto custom-scrollbar space-y-2 pr-1">
              {filteredEdges.slice(0, 40).map(edge => {
                const srcId = getEdgeId(edge.source);
                const tgtId = getEdgeId(edge.target);
                const srcNode = nodeById.get(srcId);
                const tgtNode = nodeById.get(tgtId);
                const isRisk =
                  (srcNode?.current_risk_score || 0) >= 0.4 ||
                  (tgtNode?.current_risk_score || 0) >= 0.4;

                return (
                  <div
                    key={edge.id}
                    className={`p-2.5 border border-[#111216] text-[11px] transition-colors ${
                      isRisk ? 'bg-[#FFF5F2] border-[#FF5722]' : 'bg-[#FAF9F6]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 font-bold text-[#111216]">
                      <button
                        onClick={() => srcNode && onSelectNode(srcNode)}
                        className="text-left hover:text-[#FF5722] truncate max-w-[40%]"
                        title={srcNode?.name}
                      >
                        ({srcId}) {srcNode?.name || srcId}
                      </button>

                      <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 bg-white border border-[#111216] text-[9px] font-extrabold">
                        :{edge.type}
                        <ArrowRight className="w-2.5 h-2.5" />
                      </span>

                      <button
                        onClick={() => tgtNode && onSelectNode(tgtNode)}
                        className="text-right hover:text-[#FF5722] truncate max-w-[40%]"
                        title={tgtNode?.name}
                      >
                        ({tgtId}) {tgtNode?.name || tgtId}
                      </button>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[10px] font-semibold text-neutral-600">
                      <span>Lead Time: {edge.lead_time_days}d</span>
                      <span>Vol: {Math.round(edge.volume)}t</span>
                      <span>Rel: {(edge.reliability_score * 100).toFixed(0)}%</span>
                      <span
                        className={`px-1 border border-[#111216] text-[9px] font-bold ${
                          edge.criticality === 'CRITICAL'
                            ? 'bg-[#FF5722] text-white'
                            : 'bg-[#D4F542] text-[#111216]'
                        }`}
                      >
                        {edge.criticality}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
