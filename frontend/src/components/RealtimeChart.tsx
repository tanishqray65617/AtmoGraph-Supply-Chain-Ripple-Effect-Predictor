import { useEffect, useRef, useState } from 'react';
import * as d3 from 'd3';
import { SupplyNode } from '../types/graph';
import { NODE_TYPES } from './NetworkGraph';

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

const TIER_ORDER: SupplyNode['type'][] = ['RawMaterialSupplier', 'Port', 'Manufacturer', 'DistributionCenter', 'Retailer'];

export function RealtimeChart({ history, nodes, wsConnected }: RealtimeChartProps) {
  const chartRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(550);

  useEffect(() => {
    if (!chartRef.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(220, Math.round(entry.contentRect.width))));
    observer.observe(chartRef.current);
    return () => observer.disconnect();
  }, []);

  const tiers = TIER_ORDER.map(type => {
    const group = nodes.filter(node => node.type === type);
    return {
      type,
      total: group.length,
      impacted: group.filter(node => node.current_risk_score >= 0.4).length,
      risk: group.length ? group.reduce((sum, node) => sum + (node.current_risk_score || 0), 0) / group.length * 100 : 0
    };
  });
  const latest = history[history.length - 1];
  const height = 200;
  const bottom = height - 30;
  const left = 32;
  const right = width - 32;
  const x = d3.scaleLinear([0, Math.max(1, history.length - 1)], [left, right]);
  const yRisk = d3.scaleLinear([0, 100], [bottom, 16]);
  const delayMax = Math.max(30, Math.ceil(Math.max(0, ...history.map(point => point.maxDelayDays)) / 15) * 15);
  const yDelay = d3.scaleLinear([0, delayMax], [bottom, 16]);
  const area = d3.area<TelemetryPoint>().x((_, index) => x(index)).y0(bottom).y1(point => yRisk(point.avgRiskPct));
  const risk = d3.line<TelemetryPoint>().x((_, index) => x(index)).y(point => yRisk(point.avgRiskPct));
  const delay = d3.line<TelemetryPoint>().x((_, index) => x(index)).y(point => yDelay(point.maxDelayDays));
  const labelIndices = [...new Set([0, Math.floor((history.length - 1) / 2), history.length - 1])];

  return (
    <section className="telemetry-section" aria-labelledby="telemetry-title">
      <header className="panel-heading"><div><h2 id="telemetry-title">Risk telemetry</h2><p>Network exposure and predicted delays over time.</p></div>
        <span className="connection" data-live={wsConnected}><i />{wsConnected ? 'Live' : 'Local snapshot'}</span>
      </header>
      <div className="content-bento telemetry-grid">
        <div className="surface block">
          <div className="panel-heading"><div><h3>Risk and delay over time</h3><p>{latest ? `${latest.avgRiskPct.toFixed(1)}% average risk · ${latest.maxDelayDays.toFixed(1)} days peak delay` : 'Waiting for telemetry'}</p></div></div>
          <div className="chart-legend"><span><i />Average risk (%)</span><span><i />Peak delay (days)</span></div>
          <div ref={chartRef} className="telemetry-chart">
            {history.length > 0 && (
              <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Average risk and peak delay over the latest telemetry samples">
                {[0, 25, 50, 75, 100].map(value => (
                  <g key={value}>
                    <line x1={left} x2={right} y1={yRisk(value)} y2={yRisk(value)} className="chart-gridline" />
                    <text x={left - 7} y={yRisk(value) + 3} textAnchor="end">{value}%</text>
                    <text x={right + 7} y={yRisk(value) + 3}>{Number((delayMax * value / 100).toFixed(1))}</text>
                  </g>
                ))}
                <path d={area(history) ?? undefined} className="chart-area" />
                <path d={risk(history) ?? undefined} className="chart-risk" />
                <path d={delay(history) ?? undefined} className="chart-delay" />
                {latest && <circle cx={x(history.length - 1)} cy={yRisk(latest.avgRiskPct)} r="3" fill="#387d5c" />}
                {labelIndices.map(index => history[index] && <text key={index} x={x(index)} y={height - 10} textAnchor="middle">{history[index].timestamp}</text>)}
              </svg>
            )}
          </div>
        </div>
        <div className="surface block">
          <div className="panel-heading"><div><h3>Exposure by tier</h3><p>Nodes with a risk score of at least 40%.</p></div></div>
          <div className="tier-list">
            {tiers.map(tier => (
              <div className="tier-row" key={tier.type}>
                <div><strong>{NODE_TYPES[tier.type].label}</strong><span>{tier.impacted}/{tier.total} impacted · {tier.risk.toFixed(0)}% avg.</span></div>
                <div className="tier-meter"><i style={{ transform: `scaleX(${Math.min(1, tier.risk / 100)})` }} /></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
