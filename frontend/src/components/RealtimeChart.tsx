import React, { useEffect, useRef } from 'react';
import * as d3 from 'd3';
import { SupplyNode } from '../types/graph';

export interface TelemetryPoint {
  timestamp: string;
  avgRiskPct: number;
  maxDelayDays: number;
  atRiskCount: number;
}

interface RealtimeChartProps {
  history: TelemetryPoint[];
  nodes: SupplyNode[];
  wsConnected: boolean;
}

const TIER_ORDER: Array<SupplyNode['type']> = [
  'RawMaterialSupplier',
  'Port',
  'Manufacturer',
  'DistributionCenter',
  'Retailer'
];

const TIER_LABELS: Record<string, string> = {
  RawMaterialSupplier: 'Suppliers',
  Port: 'Ports',
  Manufacturer: 'Manufacturers',
  DistributionCenter: 'Dist. Centers',
  Retailer: 'Retailers'
};

const TIER_COLORS: Record<string, string> = {
  RawMaterialSupplier: '#7B5CFF',
  Port: '#0EA5E9',
  Manufacturer: '#111216',
  DistributionCenter: '#D4F542',
  Retailer: '#10B981'
};

export const RealtimeChart: React.FC<RealtimeChartProps> = ({
  history,
  nodes,
  wsConnected
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || history.length === 0) return;

    const svg = d3.select(svgRef.current);
    const width = svgRef.current.clientWidth || 700;
    const height = 220;
    const margin = { top: 20, right: 24, bottom: 32, left: 44 };
    const innerW = Math.max(200, width - margin.left - margin.right);
    const innerH = height - margin.top - margin.bottom;

    svg.selectAll('*').remove();

    const g = svg
      .attr('viewBox', `0 0 ${width} ${height}`)
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3
      .scaleLinear()
      .domain([0, Math.max(1, history.length - 1)])
      .range([0, innerW]);

    const y = d3.scaleLinear().domain([0, 100]).range([innerH, 0]);

    // Horizontal grid lines
    g.append('g')
      .selectAll('line')
      .data([0, 25, 50, 75, 100])
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', d => y(d))
      .attr('y2', d => y(d))
      .attr('stroke', '#E5E3DC')
      .attr('stroke-width', 1);

    // Axes
    const xAxis = d3
      .axisBottom(x)
      .ticks(Math.min(history.length, 8))
      .tickFormat((d) => history[Number(d)]?.timestamp ?? '');

    const yAxis = d3.axisLeft(y).ticks(4).tickFormat(d => `${d}%`);

    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(xAxis)
      .call(axis => axis.select('.domain').attr('stroke', '#111216').attr('stroke-width', 2))
      .call(axis => axis.selectAll('line').attr('stroke', '#111216'))
      .call(axis =>
        axis
          .selectAll('text')
          .attr('font-family', 'Montserrat, sans-serif')
          .attr('font-size', '10px')
          .attr('font-weight', '600')
          .attr('fill', '#111216')
      );

    g.append('g')
      .call(yAxis)
      .call(axis => axis.select('.domain').attr('stroke', '#111216').attr('stroke-width', 2))
      .call(axis => axis.selectAll('line').attr('stroke', '#111216'))
      .call(axis =>
        axis
          .selectAll('text')
          .attr('font-family', 'Montserrat, sans-serif')
          .attr('font-size', '10px')
          .attr('font-weight', '600')
          .attr('fill', '#111216')
      );

    // Area fill under risk line (flat sharp tint, no gradient glow)
    const area = d3
      .area<TelemetryPoint>()
      .x((_, i) => x(i))
      .y0(innerH)
      .y1(d => y(d.avgRiskPct));

    g.append('path')
      .datum(history)
      .attr('fill', '#FF5722')
      .attr('fill-opacity', 0.14)
      .attr('d', area);

    // Sharp Risk Line
    const riskLine = d3
      .line<TelemetryPoint>()
      .x((_, i) => x(i))
      .y(d => y(d.avgRiskPct));

    g.append('path')
      .datum(history)
      .attr('fill', 'none')
      .attr('stroke', '#FF5722')
      .attr('stroke-width', 2.5)
      .attr('d', riskLine);

    // Delay Line (scaled 0-30 days -> 0-100%)
    const delayLine = d3
      .line<TelemetryPoint>()
      .x((_, i) => x(i))
      .y(d => y(Math.min(100, (d.maxDelayDays / 30) * 100)));

    g.append('path')
      .datum(history)
      .attr('fill', 'none')
      .attr('stroke', '#7B5CFF')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '5,3')
      .attr('d', delayLine);

    // Square data points
    g.selectAll('.risk-point')
      .data(history)
      .enter()
      .append('rect')
      .attr('x', (_, i) => x(i) - 3.5)
      .attr('y', d => y(d.avgRiskPct) - 3.5)
      .attr('width', 7)
      .attr('height', 7)
      .attr('fill', '#FF5722')
      .attr('stroke', '#111216')
      .attr('stroke-width', 1.5);
  }, [history]);

  // Aggregate per-tier average risk
  const tierStats = TIER_ORDER.map(type => {
    const group = nodes.filter(n => n.type === type);
    const avgRisk =
      group.length > 0
        ? (group.reduce((acc, n) => acc + (n.current_risk_score || 0), 0) / group.length) * 100
        : 0;
    const impacted = group.filter(n => (n.current_risk_score || 0) >= 0.4).length;
    return {
      type,
      label: TIER_LABELS[type],
      color: TIER_COLORS[type],
      avgRisk,
      impacted,
      total: group.length
    };
  });

  const latest = history[history.length - 1];

  return (
    <section className="bg-[#F3F2EE] border-t-2 border-[#111216] p-6 md:p-8">
      <div className="max-w-[1600px] mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-[#111216] pb-4">
          <div>
            <h2 className="text-xl md:text-2xl font-extrabold text-[#111216] tracking-tight">
              Real-Time Risk Propagation Graph
            </h2>
            <p className="text-xs font-medium text-neutral-700 mt-1">
              Live streaming shock index and multi-hop delay cascade across supply chain tiers
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-bold">
            <span className="px-3 py-1.5 bg-white border-2 border-[#111216] flex items-center gap-2">
              <span className={`w-2.5 h-2.5 border border-[#111216] ${wsConnected ? 'bg-[#10B981]' : 'bg-[#D4F542]'}`} />
              {wsConnected ? 'WEBSOCKET STREAMING' : 'LIVE TELEMETRY TICK'}
            </span>
            {latest && (
              <span className="px-3 py-1.5 bg-[#111216] text-white border-2 border-[#111216]">
                AVG RISK: {latest.avgRiskPct.toFixed(1)}% · MAX DELAY: {latest.maxDelayDays.toFixed(1)}d
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Live D3 Time-Series Graph */}
          <div className="lg:col-span-2 bg-white border-2 border-[#111216] p-4 shadow-[4px_4px_0px_0px_#111216]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#111216]">
                Shock Wave Timeline
              </span>
              <div className="flex items-center gap-4 text-[11px] font-bold text-[#111216]">
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-3 bg-[#FF5722] border border-[#111216]" /> Network Risk %
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-[#7B5CFF] border-t-2 border-dashed border-[#7B5CFF]" /> Peak Delay (30d Scale)
                </span>
              </div>
            </div>
            <svg ref={svgRef} className="w-full h-[220px] block" />
          </div>

          {/* Tier-by-Tier Real-Time Impact Bars */}
          <div className="bg-white border-2 border-[#111216] p-4 shadow-[4px_4px_0px_0px_#111216] flex flex-col justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#111216] border-b-2 border-[#111216] pb-2 mb-3">
              Tier Impact Breakdown
            </span>
            <div className="space-y-3 flex-1 flex flex-col justify-center">
              {tierStats.map(tier => (
                <div key={tier.type} className="space-y-1">
                  <div className="flex justify-between text-xs font-bold text-[#111216]">
                    <span>{tier.label}</span>
                    <span>
                      {tier.impacted}/{tier.total} impacted ({tier.avgRisk.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="w-full h-4 bg-[#EAE8E1] border border-[#111216]">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, Math.max(tier.avgRisk > 0 ? 4 : 0, tier.avgRisk))}%`,
                        backgroundColor: tier.avgRisk >= 40 ? '#FF5722' : tier.color
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
