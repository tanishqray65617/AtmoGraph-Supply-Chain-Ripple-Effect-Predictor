import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft, ArrowUpRight, BarChart3, CircleHelp, Database, FlaskConical, LayoutDashboard, SatelliteDish
} from 'lucide-react';
import { SupplyNode, SupplyEdge, NewsIncident } from './types/graph';
import { NetworkGraph, NODE_TYPES } from './components/NetworkGraph';
import { RealtimeChart, TelemetryPoint } from './components/RealtimeChart';
import { Neo4jExplorer } from './components/Neo4jExplorer';

type NavSection = 'topology' | 'disruptions' | 'analytics' | 'explorer';

const sections = [
  { id: 'topology', name: 'Overview', shortName: 'Overview', icon: LayoutDashboard },
  { id: 'disruptions', name: 'Disruption lab', shortName: 'Lab', icon: FlaskConical },
  { id: 'analytics', name: 'Resilience', shortName: 'Resilience', icon: BarChart3 },
  { id: 'explorer', name: 'Graph explorer', shortName: 'Explorer', icon: Database }
] as const;

interface ModelMetrics {
  cross_validation?: {
    strategy: string;
    overall_mae_days: number;
    overall_rmse_days: number;
    overall_r2_score: number;
  };
  dataset_summary?: { total_node_samples: number };
}

interface AnalyticsData {
  spof_count: number;
  single_points_of_failure: Array<{
    id: string;
    name: string;
    type: string;
    location: string;
    criticality_level: string;
    risk_exposure: string;
  }>;
  top_bottlenecks: Array<{
    id: string;
    name: string;
    type: string;
    location: string;
    betweenness_centrality: number;
    is_critical_chokepoint: boolean;
  }>;
}

export const App = ({ demo = false }: { demo?: boolean }) => {
  const [nodes, setNodes] = useState<SupplyNode[]>([]);
  const [edges, setEdges] = useState<SupplyEdge[]>([]);
  const [news, setNews] = useState<NewsIncident[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const selectedNode = nodes.find(node => node.id === selectedNodeId) ?? null;
  const setSelectedNode = (node: SupplyNode | null) => setSelectedNodeId(node?.id ?? null);
  const [riskThreshold, setRiskThreshold] = useState<number>(0.3);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [activeSimulation, setActiveSimulation] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [activeNav, setActiveNav] = useState<NavSection>('topology');
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [gnnMetrics, setGnnMetrics] = useState<ModelMetrics | null>(null);
  const [horizonDays, setHorizonDays] = useState<number>(30);
  const [customNewsText, setCustomNewsText] = useState<string>('');
  const [nlpFeedback, setNlpFeedback] = useState<string | null>(null);
  const [telemetryHistory, setTelemetryHistory] = useState<TelemetryPoint[]>([]);

  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const preloader = document.getElementById('app-preloader');
    if (isLoading || !preloader) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const reveal = async () => {
      preloader.classList.add('is-leaving');
      await Promise.allSettled(preloader.getAnimations({ subtree: true }).map(animation => animation.finished));
      preloader.remove();
      document.getElementById('root')?.removeAttribute('inert');
    };

    const timer = window.setTimeout(reveal, reducedMotion ? 0 : 360);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  useEffect(() => {
    if (nodes.length === 0) return;
    const avgRiskPct =
      (nodes.reduce((acc, n) => acc + (n.current_risk_score || 0), 0) / nodes.length) * 100;
    const maxDelayDays = Math.max(0, ...nodes.map(n => n.predicted_delay_days || 0));
    const atRiskCount = nodes.filter(n => (n.current_risk_score || 0) >= 0.4).length;
    const sample = () => {
      const timestamp = new Date().toLocaleTimeString([], { hour12: false });
      const point = { timestamp, avgRiskPct, maxDelayDays, atRiskCount };
      setTelemetryHistory(previous => [...previous.slice(-23), point]);
    };
    sample();
    const interval = window.setInterval(sample, 3000);
    return () => window.clearInterval(interval);
  }, [nodes]);

  // Setup WebSocket & Initial Data Fetch
  useEffect(() => {
    const fetchData = async () => {
      try {
        // Hydrate immediately from local dataset so UI & graphs render instantaneously
        const fallbackData = await import('../../data/supply_chain_data.json');
        const initialNodes = (fallbackData.nodes as unknown as SupplyNode[]).map(n => ({
          ...n,
          current_risk_score: n.current_risk_score ?? n.base_risk_score ?? 0,
          predicted_delay_days: n.predicted_delay_days ?? 0
        }));
        setNodes(initialNodes);
        setEdges(fallbackData.edges as unknown as SupplyEdge[]);
        setNews((fallbackData.news as unknown as NewsIncident[]) || []);
        setIsLoading(false);

        // Sync with live backend graph state
        const res = await fetch('/api/v1/graph');
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.nodes) && data.nodes.length > 0) {
            setNodes(data.nodes);
            setEdges(data.edges || []);
          }
        }
      } catch (err) {
        console.warn('REST graph fetch failed, retaining local dataset', err);
      } finally {
        setIsLoading(false);
      }
    };

    const fetchAnalytics = async () => {
      try {
        const [resAnalytics, resMetrics] = await Promise.all([
          fetch('/api/v1/analytics/resilience'),
          fetch('/api/v1/predict/metrics')
        ]);
        if (resAnalytics.ok) {
          setAnalytics(await resAnalytics.json());
        }
        if (resMetrics.ok) {
          setGnnMetrics(await resMetrics.json());
        }
      } catch {
        // Ignore if backend is offline
      }
    };

    fetchData();
    fetchAnalytics();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/risk-stream`;
    try {
      const socket = new WebSocket(wsUrl);
      wsRef.current = socket;

      socket.onopen = () => setWsConnected(true);
      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'INITIAL_GRAPH_STATE' && msg.data) {
            setNodes(msg.data.nodes || []);
            setEdges(msg.data.edges || []);
          } else if (msg.type === 'GRAPH_RISK_UPDATED' && msg.updated_graph) {
            setNodes(msg.updated_graph.nodes || []);
            setEdges(msg.updated_graph.edges || []);
          }
        } catch (e) {
          console.error('WebSocket JSON parse error:', e);
        }
      };
      socket.onclose = () => setWsConnected(false);
      socket.onerror = () => setWsConnected(false);
    } catch (e) {
      console.warn('WebSocket connection not supported in this context:', e);
    }

    return () => {
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  const handleNavClick = (section: NavSection) => {
    setActiveNav(section);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleSimulateDisruption = async (incident: NewsIncident) => {
    setActiveSimulation(incident.headline);
    if (incident.target_node_id) setSelectedNodeId(incident.target_node_id);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && incident.target_node_id) {
      wsRef.current.send(JSON.stringify({
        action: 'TRIGGER_SHOCK',
        node_id: incident.target_node_id,
        severity: incident.severity_index,
        delay_days: incident.estimated_delay_days,
        horizon_days: horizonDays
      }));
      return;
    }

    try {
      const res = await fetch('/api/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          headline: incident.headline,
          content: incident.content,
          override_severity: incident.severity_index
        })
      });

      if (res.ok) {
        const graphRes = await fetch('/api/v1/graph');
        if (graphRes.ok) {
          const updated = await graphRes.json();
          setNodes(updated.nodes);
          setEdges(updated.edges);
        }
      } else {
        triggerLocalRipple(incident);
      }
    } catch {
      triggerLocalRipple(incident);
    }
  };

  const triggerLocalRipple = (incident: NewsIncident) => {
    setNodes(prev => prev.map(n => {
      if (n.id === incident.target_node_id || (incident.target_entity && n.name.toLowerCase().includes(incident.target_entity.toLowerCase()))) {
        return {
          ...n,
          current_risk_score: incident.severity_index,
          predicted_delay_days: incident.estimated_delay_days
        };
      }
      return n;
    }));
  };

  const handleManualShock = (nodeId: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        action: 'TRIGGER_SHOCK',
        node_id: nodeId,
        severity: 0.92,
        delay_days: 25.0,
        horizon_days: horizonDays
      }));
    } else {
      setNodes(prev => prev.map(n => n.id === nodeId ? { ...n, current_risk_score: 0.92, predicted_delay_days: 25.0 } : n));
    }
  };

  const handleHorizonChange = async (newHorizon: number) => {
    setHorizonDays(newHorizon);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        action: 'SET_HORIZON',
        horizon_days: newHorizon
      }));
      return;
    }

    try {
      const res = await fetch('/api/v1/predict/ripple', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          horizon_days: newHorizon,
          apply_to_graph: true
        })
      });
      if (res.ok) {
        const graphRes = await fetch('/api/v1/graph');
        if (graphRes.ok) {
          const updated = await graphRes.json();
          setNodes(updated.nodes || []);
          setEdges(updated.edges || []);
        }
      }
    } catch {
      // Fallback horizon scaling if offline
      const scale = newHorizon === 0 ? 0.75 : newHorizon === 30 ? 1.0 : newHorizon === 60 ? 0.85 : 0.65;
      setNodes(prev => prev.map(n => ({
        ...n,
        current_risk_score: n.current_risk_score > 0 ? Math.min(1, Number((n.current_risk_score * scale).toFixed(3))) : 0
      })));
    }
  };

  const handleCustomNewsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customNewsText.trim()) return;
    setActiveSimulation(customNewsText.trim());
    setNlpFeedback('Analyzing entities with NLP...');

    try {
      const res = await fetch('/api/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          headline: customNewsText.trim().slice(0, 90),
          content: customNewsText.trim()
        })
      });
      if (res.ok) {
        const result = await res.json();
        const count = result.matched_nodes?.length || 0;
        const downstream = result.propagation_summary?.downstream_impacted_nodes ?? 0;
        setNlpFeedback(
          count > 0
            ? `NLP matched ${count} ${count === 1 ? 'node' : 'nodes'} · ${result.propagation_summary?.disruption_type || 'Incident'} · ${downstream} impacted`
            : 'No known supply node matched in text. Try mentioning Rotterdam, Shanghai, Singapore, or Apex.'
        );
        const graphRes = await fetch('/api/v1/graph');
        if (graphRes.ok) {
          const updated = await graphRes.json();
          setNodes(updated.nodes || []);
          setEdges(updated.edges || []);
        }
      } else {
        setNlpFeedback('The report could not be analyzed. Try submitting it again.');
      }
    } catch {
      setNlpFeedback('API offline — unable to run NLP ingestion.');
    }
  };

  const handleReset = async () => {
    try {
      await fetch('/api/v1/graph/reset', { method: 'POST' });
    } catch {
      // ignore
    }
    setNodes(prev => prev.map(n => ({ ...n, current_risk_score: n.base_risk_score, predicted_delay_days: 0 })));
    setSelectedNode(null);
    setActiveSimulation(null);
    setNlpFeedback(null);
    setHorizonDays(30);
  };

  const highRiskCount = nodes.filter(node => node.current_risk_score >= 0.5).length;
  const vulnerableNodes = nodes.filter(node => node.current_risk_score > 0.35);
  const backlogHours = vulnerableNodes.reduce((sum, node) => sum + (node.predicted_delay_days || 0) * 24, 0);
  const averageRisk = nodes.length ? nodes.reduce((sum, node) => sum + (node.current_risk_score || 0), 0) / nodes.length * 100 : 0;
  const peakDelay = Math.max(0, ...nodes.map(node => node.predicted_delay_days || 0));
  const metrics = [
    { label: 'Active nodes', value: nodes.length, unit: '', detail: 'Across 5 supply chain tiers' },
    { label: 'Supply links', value: edges.length, unit: '', detail: 'Tracked dependencies' },
    { label: 'Average risk', value: averageRisk.toFixed(1), unit: '%', detail: `${highRiskCount} ${highRiskCount === 1 ? 'node' : 'nodes'} at high risk` },
    { label: 'Peak delay', value: peakDelay.toFixed(1), unit: 'days', detail: `${Math.round(backlogHours).toLocaleString()}h estimated backlog` }
  ];
  const sectionName = sections.find(section => section.id === activeNav)?.name;
  const headings = {
    topology: { title: demo ? 'Simulation demo' : 'Network overview', description: demo ? 'Run a disruption scenario and watch the impact move through the network.' : 'Monitor supply chain dependencies, disruptions, and forecasted delays.' },
    disruptions: { title: 'Disruption lab', description: 'Model a disruption using a preset incident or a report of your own.' },
    analytics: { title: 'Network resilience', description: 'Identify bottlenecks, single points of failure, and model performance.' },
    explorer: { title: 'Graph explorer', description: 'Follow upstream and downstream dependencies across the supply chain.' }
  };
  const { title, description } = headings[activeNav];
  const model = gnnMetrics?.cross_validation;

  const renderScenario = (incident: NewsIncident, expanded = false) => {
    const active = activeSimulation === incident.headline;
    return (
      <button key={incident.id} className={`scenario-row ${expanded ? 'scenario-expanded' : ''}`}
        aria-pressed={active} onClick={() => {
          handleSimulateDisruption(incident);
          if (expanded) handleNavClick('topology');
        }}>
        <span className="scenario-copy">
          <strong>{incident.headline}</strong>
          {expanded && <span>{incident.content}</span>}
          <span>{Math.round(incident.severity_index * 100)}% severity{expanded ? ` · ${incident.estimated_delay_days} days estimated delay` : ''}</span>
        </span>
        <span className="scenario-action" aria-hidden="true">Run</span>
      </button>
    );
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="AtmoGraph home">
          <img className="brand-mark" src="/atmograph.png" alt="" width="36" height="36" />
          <span>AtmoGraph<small>Supply chain intelligence</small></span>
        </a>
        <div className="sidebar-main">
          <div className="sidebar-label">Workspace</div>
          <nav className="side-nav" aria-label="Workspace">
            {sections.map(({ id, name, shortName, icon: Icon }) => (
              <button key={id} aria-label={name} title={name} aria-current={activeNav === id ? 'page' : undefined} onClick={() => handleNavClick(id)}>
                <Icon size={17} /> <span>{name}</span><span className="compact-nav-label" aria-hidden="true">{shortName}</span>
              </button>
            ))}
          </nav>
        </div>
        <div className="sidebar-bottom">
          <a className="sidebar-link" href={demo ? '/' : '/demo'} aria-label={demo ? 'Back to workspace' : 'Simulation demo'}>
            {demo ? <ArrowLeft size={16} /> : <CircleHelp size={16} />}
            <span>{demo ? 'Back to workspace' : 'Simulation demo'}</span>
            {!demo && <ArrowUpRight size={13} />}
          </a>
          <div className="sidebar-foot"><SatelliteDish size={15} /> <span>{wsConnected ? 'Telemetry connected' : 'Local snapshot'}</span></div>
        </div>
      </aside>

      <div className="app-body">
        <header className="topbar">
          <div className="breadcrumb"><span>{demo ? 'Simulation demo' : 'Workspace'}</span><span aria-hidden="true">/</span><strong>{sectionName}</strong></div>
          <div className="top-actions">
            <span className="connection" data-live={wsConnected}><i />{wsConnected ? 'Live feed' : 'Local data'}</span>
            <button className="button button-subtle" onClick={handleReset}>Reset simulation</button>
          </div>
        </header>

        <main className="workspace">
          <div className="page-heading">
            <div><h1>{title}</h1><p>{description}</p></div>
            {activeNav === 'topology' && <button className="button button-primary" onClick={() => handleNavClick('disruptions')}>Simulate disruption</button>}
            {activeNav === 'disruptions' && <button className="button button-subtle" onClick={() => handleNavClick('topology')}>Back to overview</button>}
          </div>

          <div key={activeNav} className="page-content">
            {activeNav === 'topology' && (
              <>
                <section className="metrics-grid" aria-label="Network summary">
                  {metrics.map(({ label, value, unit, detail }) => (
                    <article key={label} className="surface metric-card">
                      <h2>{label}</h2>
                      <div className="metric-value">{isLoading ? '—' : value}{unit && !isLoading && <span>{unit}</span>}</div>
                      <p>{detail}</p>
                    </article>
                  ))}
                </section>

                <div className="overview-bento">
                  <section className="surface topology-card" aria-labelledby="topology-title">
                    <header className="panel-heading graph-heading">
                      <div><h2 id="topology-title">Network topology</h2><p>{isLoading ? 'Loading the network' : `${vulnerableNodes.length} of ${nodes.length} nodes above 35% risk`}</p></div>
                      <div className="forecast-controls">
                        <span>Forecast</span>
                        <div className="segmented dark-segmented" role="group" aria-label="Forecast horizon">
                          {[0, 30, 60, 90].map(days => (
                            <button key={days} aria-pressed={days === horizonDays} onClick={() => handleHorizonChange(days)}>
                              {days === 0 ? 'Now' : `${days}D`}
                            </button>
                          ))}
                        </div>
                      </div>
                    </header>
                    {isLoading || nodes.length === 0 ? (
                      <div className="graph-canvas graph-message" role="status">{isLoading ? 'Loading topology…' : 'No network nodes available.'}</div>
                    ) : (
                      <NetworkGraph nodes={nodes} edges={edges} selectedNode={selectedNode}
                        onSelectNode={setSelectedNode} riskThreshold={riskThreshold} />
                    )}
                    <footer className="graph-footer">
                      <div className="graph-legend" aria-label="Node legend">
                        {Object.values(NODE_TYPES).map(type => (
                          <span key={type.label}><i style={{ backgroundColor: type.color }} />{type.label === 'Distribution center' ? 'Distribution' : type.label}</span>
                        ))}
                        <span><i className="risk-dot" />Elevated risk</span>
                      </div>
                      <label className="threshold"><span>Risk threshold</span>
                        <input aria-label="Risk threshold" type="range" min="0.1" max="0.9" step="0.05" value={riskThreshold}
                          onChange={event => setRiskThreshold(Number(event.target.value))} />
                        <output>{Math.round(riskThreshold * 100)}%</output>
                      </label>
                    </footer>
                  </section>

                  <div className="overview-aside">
                    <section className="surface inspector" aria-labelledby="inspector-title">
                      <header className="panel-heading">
                        <div><h2 id="inspector-title">Node inspector</h2><p>Risk, delay, and location</p></div>
                        {selectedNode && <button className="button button-subtle button-compact" aria-label="Clear selected node" onClick={() => setSelectedNode(null)}>Clear</button>}
                      </header>
                      {selectedNode ? (
                        <div className="inspector-detail reveal" key={selectedNode.id}>
                          <div className="node-identity"><span className="node-type">{NODE_TYPES[selectedNode.type].label} · {selectedNode.id}</span><h3>{selectedNode.name}</h3><p>{selectedNode.location}, {selectedNode.country}</p></div>
                          <dl className="node-data">
                            <div><dt>Risk score</dt><dd>{(selectedNode.current_risk_score * 100).toFixed(1)}%</dd></div>
                            <div><dt>Predicted delay</dt><dd>{(selectedNode.predicted_delay_days || 0).toFixed(1)} days</dd></div>
                            <div><dt>Criticality</dt><dd>Tier {selectedNode.criticality_tier ?? 2}</dd></div>
                          </dl>
                          <button className="button button-subtle full-button" onClick={() => handleManualShock(selectedNode.id)}>Simulate node shock</button>
                        </div>
                      ) : (
                        <div className="inspector-empty"><strong>No node selected</strong><p>Select a node on the graph to see its details.</p></div>
                      )}
                    </section>

                    <section className="surface scenario-panel" aria-labelledby="scenario-title">
                      <header className="panel-heading"><div><h2 id="scenario-title">Starter scenarios</h2><p>Run a preset disruption</p></div></header>
                      <div className="scenario-list">{news.slice(0, 3).map(incident => renderScenario(incident))}</div>
                      <button className="text-button" onClick={() => handleNavClick('disruptions')}>View all scenarios</button>
                    </section>
                  </div>
                </div>
                {activeSimulation && <p className="active-simulation" role="status">Last simulation <strong>{activeSimulation}</strong></p>}
                <RealtimeChart history={telemetryHistory} nodes={nodes} wsConnected={wsConnected} />
              </>
            )}

            {activeNav === 'disruptions' && (
              <div className="content-bento lab-bento">
                <section className="surface block">
                  <header className="panel-heading"><div><h2>Preset incidents</h2><p>Choose an incident to see its effect on the network.</p></div></header>
                  <div className="scenario-list">{news.map(incident => renderScenario(incident, true))}</div>
                </section>
                <section className="surface block custom-scenario">
                  <header className="panel-heading"><div><h2>Analyze a report</h2><p>Find named locations and organizations in an incident report.</p></div></header>
                  <form onSubmit={handleCustomNewsSubmit}>
                    <label htmlFor="incident-report">Incident report</label>
                    <textarea id="incident-report" placeholder="A labor strike at the Port of Rotterdam has halted cargo operations…" value={customNewsText} onChange={event => setCustomNewsText(event.target.value)} rows={6} required />
                    <button className="button button-primary" disabled={!customNewsText.trim() || nlpFeedback === 'Analyzing entities with NLP...'}>Analyze & simulate</button>
                    {nlpFeedback && <p className="form-feedback" role="status">{nlpFeedback}</p>}
                    {activeSimulation && <button type="button" className="text-button" onClick={() => handleNavClick('topology')}>View network</button>}
                  </form>
                </section>
              </div>
            )}

            {activeNav === 'analytics' && (
              <div className="content-bento">
                <section className="surface block wide">
                  <header className="panel-heading"><div><h2>Forecast model evaluation</h2><p>{model?.strategy ?? 'Cross-validation results'}</p></div></header>
                  {model ? <div className="evaluation-grid">
                    <div><span>Mean absolute error</span><strong>{model.overall_mae_days} <small>days</small></strong></div>
                    <div><span>Root mean square error</span><strong>{model.overall_rmse_days} <small>days</small></strong></div>
                    <div><span>R² score</span><strong>{model.overall_r2_score}</strong></div>
                    <div><span>Training samples</span><strong>{gnnMetrics?.dataset_summary?.total_node_samples?.toLocaleString() ?? '—'}</strong></div>
                  </div> : <p className="empty-copy">Model evaluation metrics are unavailable.</p>}
                </section>
                <section className="surface block">
                  <header className="panel-heading"><div><h2>Top bottlenecks</h2><p>Ranked by betweenness centrality</p></div></header>
                  {analytics?.top_bottlenecks.length ? <div className="data-list">{analytics.top_bottlenecks.slice(0, 6).map(item => (
                    <button key={item.id} onClick={() => { setSelectedNodeId(item.id); handleNavClick('topology'); }}>
                      <span><strong>{item.name}</strong><small>{NODE_TYPES[item.type as SupplyNode['type']]?.label ?? item.type} · {item.location}</small></span>
                      <span className="data-value">{item.betweenness_centrality.toFixed(3)}</span>
                    </button>
                  ))}</div> : <p className="empty-copy">{analytics ? 'No bottlenecks reported.' : 'Bottleneck data is unavailable.'}</p>}
                </section>
                <section className="surface block">
                  <header className="panel-heading"><div><h2>Single points of failure</h2><p>{analytics ? `${analytics.spof_count} identified` : 'Resilience assessment'}</p></div></header>
                  {analytics?.single_points_of_failure.length ? <div className="data-list">{analytics.single_points_of_failure.slice(0, 6).map(item => (
                    <button key={item.id} onClick={() => { setSelectedNodeId(item.id); handleNavClick('topology'); }}>
                      <span><strong>{item.name}</strong><small>{item.risk_exposure}</small></span><span className="data-value">{item.id}</span>
                    </button>
                  ))}</div> : <p className="empty-copy">{analytics ? 'No single points of failure were detected.' : 'Resilience data is unavailable.'}</p>}
                </section>
              </div>
            )}

            {activeNav === 'explorer' && (
              <Neo4jExplorer nodes={nodes} edges={edges} selectedNode={selectedNode} onSelectNode={setSelectedNode} />
            )}
          </div>

          <footer className="workspace-footer"><span>AtmoGraph</span><span className="footer-divider" /><span>Supply chain risk intelligence</span></footer>
        </main>
      </div>
    </div>
  );
};

export default App;
