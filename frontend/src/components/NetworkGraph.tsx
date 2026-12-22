import { useEffect, useId, useMemo, useRef } from 'react';
import * as d3 from 'd3';
import { SupplyNode, SupplyEdge } from '../types/graph';

interface NetworkGraphProps {
  nodes: SupplyNode[];
  edges: SupplyEdge[];
  selectedNode: SupplyNode | null;
  onSelectNode: (node: SupplyNode | null) => void;
  riskThreshold: number;
}

export const NODE_TYPES = {
  RawMaterialSupplier: { label: 'Supplier', color: '#89cbb2', radius: 5 },
  Port: { label: 'Port', color: '#d2f0db', radius: 8 },
  Manufacturer: { label: 'Manufacturer', color: '#75ac9d', radius: 6.8 },
  DistributionCenter: { label: 'Distribution center', color: '#a5bbb6', radius: 5.6 },
  Retailer: { label: 'Retailer', color: '#617e78', radius: 4.4 }
};

type GraphPoint = d3.SimulationNodeDatum & Pick<SupplyNode, 'id' | 'type'>;
type GraphLink = { source: GraphPoint; target: GraphPoint };
const endpointId = (endpoint: string | SupplyNode) => typeof endpoint === 'string' ? endpoint : endpoint.id;
const WIDTH = 760;
const HEIGHT = 396;

export function NetworkGraph({ nodes, edges, selectedNode, onSelectNode, riskThreshold }: NetworkGraphProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomControls = useRef<(scale?: number) => void>();
  const dataRef = useRef({ nodes, onSelectNode });
  const markerId = useId().replace(/:/g, '');
  dataRef.current = { nodes, onSelectNode };

  // Keep geometry independent of telemetry, selection and risk threshold.
  const topology = useMemo(() => JSON.stringify({
    points: nodes.map(({ id, type }) => ({ id, type })),
    edges: edges.map(({ source, target }) => [endpointId(source), endpointId(target)])
  }), [nodes, edges]);

  useEffect(() => {
    if (!svgRef.current) return;
    const svg = d3.select(svgRef.current);
    const { points, edges: pairs } = JSON.parse(topology) as { points: GraphPoint[]; edges: [string, string][] };
    const byId = new Map(points.map(point => [point.id, point]));
    const links: GraphLink[] = [];
    for (const [sourceId, targetId] of pairs) {
      const source = byId.get(sourceId);
      const target = byId.get(targetId);
      if (source && target) links.push({ source, target });
    }

    const layer = svg.append('g');
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .extent([[0, 0], [WIDTH, HEIGHT]])
      .scaleExtent([0.55, 3.5])
      .on('zoom', event => layer.attr('transform', event.transform));
    svg.call(zoom).call(zoom.transform, d3.zoomIdentity);
    zoomControls.current = scale => {
      const change = (target: typeof svg | d3.Transition<SVGSVGElement, unknown, null, undefined>) => {
        if (scale) zoom.scaleBy(target, scale);
        else zoom.transform(target, d3.zoomIdentity);
      };
      svg.interrupt();
      change(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? svg : svg.transition().duration(220));
    };

    const simulation = d3.forceSimulation(points)
      .force('link', d3.forceLink<GraphPoint, GraphLink>(links).distance(58).strength(0.45))
      .force('charge', d3.forceManyBody().strength(-79))
      .force('collision', d3.forceCollide<GraphPoint>().radius(point => NODE_TYPES[point.type].radius + 9))
      .force('x', d3.forceX<GraphPoint>(WIDTH / 2).strength(0.045))
      .force('y', d3.forceY<GraphPoint>(HEIGHT / 2).strength(0.18))
      .stop();
    simulation.tick(210);

    const initialScale = d3.scaleLinear()
      .domain(d3.extent(points, point => point.x) as [number, number])
      .range([86, WIDTH - 86]);
    points.forEach(point => { point.x = initialScale(point.x ?? WIDTH / 2); });

    const edge = layer.append('g').attr('aria-hidden', 'true')
      .selectAll('line').data(links).join('line').attr('class', 'topology-edge');
    const pick = (point: GraphPoint) => {
      const item = dataRef.current.nodes.find(node => node.id === point.id);
      if (item) dataRef.current.onSelectNode(item);
    };
    const point = layer.append('g').selectAll<SVGGElement, GraphPoint>('g').data(points).join('g')
      .attr('class', 'topology-node').attr('role', 'button').attr('tabindex', 0)
      .on('click', (event, item) => { if (!event.defaultPrevented) pick(item); })
      .on('keydown', (event, item) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        pick(item);
      })
      .call(d3.drag<SVGGElement, GraphPoint>()
        .on('drag', (event, item) => {
          item.x = event.x;
          item.y = event.y;
          draw();
        }));

    point.append('circle').attr('r', 13).attr('fill', 'transparent');
    point.append('circle').attr('class', 'node-ring').attr('r', item => NODE_TYPES[item.type].radius + 4);
    point.append('circle').attr('class', 'node-dot')
      .attr('r', item => NODE_TYPES[item.type].radius)
      .style('--node-color', item => NODE_TYPES[item.type].color);
    point.append('title');
    point.append('text').attr('class', 'node-label').attr('x', 13).attr('dy', '0.34em');

    function draw() {
      edge.attr('x1', d => d.source.x ?? 0).attr('y1', d => d.source.y ?? 0)
        .attr('x2', d => d.target.x ?? 0).attr('y2', d => d.target.y ?? 0);
      point.attr('transform', d => `translate(${d.x ?? 0},${d.y ?? 0})`);
    }

    draw();
    return () => {
      svg.interrupt().on('.zoom', null);
      layer.remove();
      zoomControls.current = undefined;
    };
  }, [topology]);

  useEffect(() => {
    const svg = d3.select(svgRef.current);
    const byId = new Map(nodes.map(node => [node.id, node]));
    const isRisk = (id: string) => (byId.get(id)?.current_risk_score ?? 0) >= riskThreshold;
    const points = svg.selectAll<SVGGElement, GraphPoint>('.topology-node')
      .classed('at-risk', point => isRisk(point.id))
      .classed('is-selected', point => point.id === selectedNode?.id)
      .attr('aria-pressed', point => String(point.id === selectedNode?.id))
      .attr('aria-label', point => byId.get(point.id)?.name ?? point.id);
    points.select('title').text(point => byId.get(point.id)?.name ?? point.id);
    points.select('text').text(point => byId.get(point.id)?.name ?? point.id);
    svg.selectAll<SVGLineElement, GraphLink>('.topology-edge')
      .classed('at-risk', edge => isRisk(edge.source.id) || isRisk(edge.target.id))
      .classed('is-linked', edge => edge.source.id === selectedNode?.id || edge.target.id === selectedNode?.id)
      .attr('marker-end', edge => edge.source.id === selectedNode?.id || edge.target.id === selectedNode?.id
        ? `url(#${markerId})` : null);
  }, [topology, nodes, selectedNode, riskThreshold, markerId]);

  return (
    <div className="graph-canvas">
      <svg ref={svgRef} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="network-svg" aria-label="Interactive supply chain network">
        <defs>
          <marker id={markerId} viewBox="0 0 8 8" refX="14" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0L8 4L0 8Z" fill="#a4dfbe" />
          </marker>
        </defs>
      </svg>
      <div className="graph-zoom" role="group" aria-label="Graph zoom controls">
        <button type="button" aria-label="Zoom in" onClick={() => zoomControls.current?.(1.26)}>+</button>
        <button type="button" aria-label="Zoom out" onClick={() => zoomControls.current?.(1 / 1.26)}>−</button>
        <button type="button" aria-label="Reset graph view" onClick={() => zoomControls.current?.()}>Fit</button>
      </div>
    </div>
  );
}
