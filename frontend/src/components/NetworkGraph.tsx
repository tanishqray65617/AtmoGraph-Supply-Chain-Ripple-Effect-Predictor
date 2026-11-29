import React, { useEffect, useRef } from 'react';
import * as d3 from 'd3';
import { SupplyNode, SupplyEdge } from '../types/graph';

interface NetworkGraphProps {
  nodes: SupplyNode[];
  edges: SupplyEdge[];
  selectedNode: SupplyNode | null;
  onSelectNode: (node: SupplyNode | null) => void;
  riskThreshold: number;
}

const TYPE_COLORS: Record<string, string> = {
  RawMaterialSupplier: '#7B5CFF', // Electric Purple
  Manufacturer: '#111216',        // Solid Ink Black
  Port: '#0EA5E9',                // Crisp Sky Blue
  DistributionCenter: '#D4F542',  // Acid Lime
  Retailer: '#10B981'             // Emerald
};

export const NetworkGraph: React.FC<NetworkGraphProps> = ({
  nodes,
  edges,
  selectedNode,
  onSelectNode,
  riskThreshold
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomTransformRef = useRef<d3.ZoomTransform>(d3.zoomIdentity);

  useEffect(() => {
    if (!svgRef.current || nodes.length === 0) return;

    const svg = d3.select(svgRef.current);
    const width = svgRef.current.clientWidth || 800;
    const height = svgRef.current.clientHeight || 600;

    svg.selectAll('*').remove();

    // Crisp flat arrowheads (no glow filters)
    const defs = svg.append('defs');

    defs.append('marker')
      .attr('id', 'arrow')
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 20)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-5L10,0L0,5')
      .attr('fill', '#111216');

    defs.append('marker')
      .attr('id', 'arrow-risk')
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 20)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-5L10,0L0,5')
      .attr('fill', '#FF5722');

    const container = svg.append('g').attr('class', 'graph-container');

    // Zoom behavior
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.2, 4])
      .on('zoom', (event) => {
        zoomTransformRef.current = event.transform;
        container.attr('transform', event.transform);
      });

    svg.call(zoom).call(zoom.transform, zoomTransformRef.current);

    // Deep copy graph data for D3 force simulation
    const simulationNodes = nodes.map(d => ({ ...d }));
    const nodeMap = new Map(simulationNodes.map(d => [d.id, d]));

    const simulationLinks = edges
      .filter(e => {
        const src = typeof e.source === 'object' ? e.source.id : e.source;
        const tgt = typeof e.target === 'object' ? e.target.id : e.target;
        return nodeMap.has(src) && nodeMap.has(tgt);
      })
      .map(e => ({
        ...e,
        source: nodeMap.get(typeof e.source === 'object' ? e.source.id : e.source)!,
        target: nodeMap.get(typeof e.target === 'object' ? e.target.id : e.target)!
      }));

    // Setup Force Simulation
    const simulation = d3.forceSimulation<any>(simulationNodes)
      .force('link', d3.forceLink<any, any>(simulationLinks).id(d => d.id).distance(115))
      .force('charge', d3.forceManyBody().strength(-340))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collision', d3.forceCollide().radius(30));

    // Render Edges
    const link = container.append('g')
      .attr('class', 'links')
      .selectAll('line')
      .data(simulationLinks)
      .enter()
      .append('line')
      .attr('stroke', (d) => {
        const srcRisk = d.source.current_risk_score || 0;
        const tgtRisk = d.target.current_risk_score || 0;
        return (srcRisk > riskThreshold || tgtRisk > riskThreshold) ? '#FF5722' : '#9CA3AF';
      })
      .attr('stroke-opacity', (d) => {
        const srcRisk = d.source.current_risk_score || 0;
        const tgtRisk = d.target.current_risk_score || 0;
        return (srcRisk > riskThreshold || tgtRisk > riskThreshold) ? 0.95 : 0.65;
      })
      .attr('stroke-width', (d) => {
        const srcRisk = d.source.current_risk_score || 0;
        const tgtRisk = d.target.current_risk_score || 0;
        if (srcRisk > riskThreshold || tgtRisk > riskThreshold) return 2.5;
        return d.criticality === 'CRITICAL' ? 2 : 1.25;
      })
      .attr('marker-end', (d) => {
        const srcRisk = d.source.current_risk_score || 0;
        const tgtRisk = d.target.current_risk_score || 0;
        return (srcRisk > riskThreshold || tgtRisk > riskThreshold) ? 'url(#arrow-risk)' : 'url(#arrow)';
      });

    // Render Node Groups
    const node = container.append('g')
      .attr('class', 'nodes')
      .selectAll('g')
      .data(simulationNodes)
      .enter()
      .append('g')
      .attr('cursor', 'pointer')
      .on('click', (_, d) => {
        onSelectNode(d);
      })
      .call(
        d3.drag<any, any>()
          .on('start', (event, d) => {
            if (!event.active) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
          })
          .on('drag', (event, d) => {
            d.fx = event.x;
            d.fy = event.y;
          })
          .on('end', (event, d) => {
            if (!event.active) simulation.alphaTarget(0);
            d.fx = null;
            d.fy = null;
          })
      );

    // Solid outer square frame for disrupted nodes (no glow, no ping)
    node.each(function(d) {
      const g = d3.select(this);
      const isHighRisk = (d.current_risk_score || 0) >= 0.7;
      if (isHighRisk) {
        g.append('rect')
          .attr('x', -16)
          .attr('y', -16)
          .attr('width', 32)
          .attr('height', 32)
          .attr('fill', 'none')
          .attr('stroke', '#FF5722')
          .attr('stroke-width', 2)
          .attr('stroke-dasharray', '4,2');
      }
    });

    // Crisp Square Node Shape with Solid Black Border
    node.append('rect')
      .attr('x', d => (selectedNode?.id === d.id ? -13 : -10))
      .attr('y', d => (selectedNode?.id === d.id ? -13 : -10))
      .attr('width', d => (selectedNode?.id === d.id ? 26 : 20))
      .attr('height', d => (selectedNode?.id === d.id ? 26 : 20))
      .attr('fill', (d) => {
        const risk = d.current_risk_score || 0;
        if (risk >= 0.75) return '#FF5722'; // Vivid Orange-Red
        if (risk >= 0.40) return '#F59E0B'; // Amber
        return TYPE_COLORS[d.type] || '#6B7280';
      })
      .attr('stroke', '#111216')
      .attr('stroke-width', d => (selectedNode?.id === d.id ? 3 : 2));

    // High-contrast Montserrat Node Label
    node.append('text')
      .text(d => d.name)
      .attr('x', 15)
      .attr('y', 4)
      .attr('font-family', 'Montserrat, sans-serif')
      .attr('font-size', '10px')
      .attr('fill', '#111216')
      .attr('font-weight', d => ((d.current_risk_score || 0) >= 0.5 || selectedNode?.id === d.id ? '700' : '600'))
      .attr('pointer-events', 'none');

    // Simulation Tick Updates
    simulation.on('tick', () => {
      link
        .attr('x1', d => d.source.x ?? 0)
        .attr('y1', d => d.source.y ?? 0)
        .attr('x2', d => d.target.x ?? 0)
        .attr('y2', d => d.target.y ?? 0);

      node.attr('transform', d => `translate(${d.x ?? 0},${d.y ?? 0})`);
    });

    return () => {
      simulation.stop();
    };
  }, [nodes, edges, selectedNode, riskThreshold]);

  return (
    <div
      className="w-full flex-1 h-[620px] min-h-[620px] relative overflow-hidden bg-[#FAF9F6]"
      style={{
        backgroundImage:
          'linear-gradient(to right, #E6E4DC 1px, transparent 1px), linear-gradient(to bottom, #E6E4DC 1px, transparent 1px)',
        backgroundSize: '32px 32px'
      }}
    >
      <svg ref={svgRef} className="w-full h-full min-h-[620px] block select-none" />
    </div>
  );
};
