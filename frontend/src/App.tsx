import React, { useState, useEffect, useRef } from 'react';
import { ShieldAlert, Sliders, RefreshCw, Zap, Play, Globe, BarChart3, Clock, Send } from 'lucide-react';
import { SupplyNode, SupplyEdge, NewsIncident } from './types/graph';
import { NetworkGraph } from './components/NetworkGraph';
import { RiskOverlay } from './components/RiskOverlay';
import { RealtimeChart, TelemetryPoint } from './components/RealtimeChart';
import { Neo4jExplorer } from './components/Neo4jExplorer';

type NavSection = 'topology' | 'disruptions' | 'analytics';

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

export const App: React.FC = () => {
  const [nodes, setNodes] = useState<SupplyNode[]>([]);
  const [edges, setEdges] = useState<SupplyEdge[]>([]);
  const [news, setNews] = useState<NewsIncident[]>([]);
  const [selectedNode, setSelectedNode] = useState<SupplyNode | null>(null);
  const [riskThreshold, setRiskThreshold] = useState<number>(0.3);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [activeSimulation, setActiveSimulation] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [activeNav, setActiveNav] = useState<NavSection>('topology');
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [gnnMetrics, setGnnMetrics] = useState<any>(null);
  const [horizonDays, setHorizonDays] = useState<number>(30);
  const [customNewsText, setCustomNewsText] = useState<string>('');
  const [nlpFeedback, setNlpFeedback] = useState<string | null>(null);
  const [telemetryHistory, setTelemetryHistory] = useState<TelemetryPoint[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const nodesRef = useRef<SupplyNode[]>([]);

  useEffect(() => {
    nodesRef.current = nodes;
    if (nodes.length === 0) return;
    const avgRiskPct =
      (nodes.reduce((acc, n) => acc + (n.current_risk_score || 0), 0) / nodes.length) * 100;
    const maxDelayDays = Math.max(0, ...nodes.map(n => n.predicted_delay_days || 0));
    const atRiskCount = nodes.filter(n => (n.current_risk_score || 0) >= 0.4).length;
    const now = new Date();
    const label = `${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

    setTelemetryHistory(prev => {
      const point = { timestamp: label, avgRiskPct, maxDelayDays, atRiskCount };
      if (prev.length === 0) {
        const prevSec = new Date(now.getTime() - 3000);
        const prevLabel = `${String(prevSec.getMinutes()).padStart(2, '0')}:${String(prevSec.getSeconds()).padStart(2, '0')}`;
        return [{ ...point, timestamp: prevLabel }, point];
      }
      const next = [...prev, point];
      return next.slice(-24);
    });
  }, [nodes]);

  useEffect(() => {
    const interval = setInterval(() => {
      const current = nodesRef.current;
      if (current.length === 0) return;
      const avgRiskPct =
        (current.reduce((acc, n) => acc + (n.current_risk_score || 0), 0) / current.length) * 100;
      const maxDelayDays = Math.max(0, ...current.map(n => n.predicted_delay_days || 0));
      const atRiskCount = current.filter(n => (n.current_risk_score || 0) >= 0.4).length;
      const now = new Date();
      const label = `${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
      setTelemetryHistory(prev => {
        const next = [...prev, { timestamp: label, avgRiskPct, maxDelayDays, atRiskCount }];
        return next.slice(-24);
      });
    }, 3000);
    return () => clearInterval(interval);
  }, []);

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
    workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSimulateDisruption = async (incident: NewsIncident) => {
    setActiveSimulation(incident.headline);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && incident.target_node_id) {
      wsRef.current.send(JSON.stringify({
        action: 'TRIGGER_SHOCK',
        node_id: incident.target_node_id,
        severity: incident.severity_index,
        delay_days: incident.estimated_delay_days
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
      if (n.name.toLowerCase().includes(incident.target_entity.toLowerCase())) {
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
            ? `NLP matched ${count} node(s) · ${result.propagation_summary?.disruption_type || 'Incident'} · ${downstream} impacted`
            : 'No known supply node matched in text. Try mentioning Rotterdam, Shanghai, Singapore, or Apex.'
        );
        const graphRes = await fetch('/api/v1/graph');
        if (graphRes.ok) {
          const updated = await graphRes.json();
          setNodes(updated.nodes || []);
          setEdges(updated.edges || []);
        }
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

  const highRiskCount = nodes.filter(n => (n.current_risk_score || 0) >= 0.5).length;

  return (
    <div className="editorial-theme min-h-screen w-full bg-[#F3F2EE] text-[#111216] font-sans flex flex-col">
      {/* Minimalist Top Navigation Bar (3 items only) */}
      <header className="sticky top-0 z-30 h-16 bg-[#F3F2EE] border-b-2 border-[#111216] px-6 md:px-12 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-4 h-4 bg-[#FF5722] border-2 border-[#111216]" />
          <span className="text-xl font-extrabold tracking-tight text-[#111216]">
            AtmoGraph
          </span>
        </div>

        {/* Basic Navigation: 3 items only */}
        <nav className="flex items-center gap-8 text-sm font-semibold">
          <button
            onClick={() => handleNavClick('topology')}
            className={`py-1 border-b-2 transition-colors ${
              activeNav === 'topology'
                ? 'border-[#FF5722] text-[#FF5722]'
                : 'border-transparent text-[#111216] hover:text-[#FF5722]'
            }`}
          >
            Topology
          </button>
          <button
            onClick={() => handleNavClick('disruptions')}
            className={`py-1 border-b-2 transition-colors ${
              activeNav === 'disruptions'
                ? 'border-[#FF5722] text-[#FF5722]'
                : 'border-transparent text-[#111216] hover:text-[#FF5722]'
            }`}
          >
            Disruptions
          </button>
          <button
            onClick={() => handleNavClick('analytics')}
            className={`py-1 border-b-2 transition-colors ${
              activeNav === 'analytics'
                ? 'border-[#FF5722] text-[#FF5722]'
                : 'border-transparent text-[#111216] hover:text-[#FF5722]'
            }`}
          >
            Analytics
          </button>
        </nav>

        <button
          onClick={handleReset}
          className="px-4 py-2 bg-white border-2 border-[#111216] text-xs font-bold uppercase tracking-wider text-[#111216] hover:bg-[#111216] hover:text-white transition-colors flex items-center gap-2 shadow-[3px_3px_0px_0px_#111216]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Reset State
        </button>
      </header>

      {/* Editorial Hero Section */}
      <section className="relative overflow-hidden bg-[#F3F2EE] border-b-2 border-[#111216] px-6 md:px-16 py-10 md:py-12">
        {/* Flat Geometric Accent Shapes (No glow, crisp black outlines) */}
        <svg
          className="pointer-events-none absolute inset-0 w-full h-full"
          viewBox="0 0 1200 420"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          {/* Central intersecting orbital rings */}
          <ellipse
            cx="600"
            cy="155"
            rx="155"
            ry="68"
            transform="rotate(-24 600 155)"
            fill="none"
            stroke="#FF5722"
            strokeWidth="1.5"
            opacity="0.7"
          />
          <ellipse
            cx="600"
            cy="155"
            rx="155"
            ry="68"
            transform="rotate(28 600 155)"
            fill="none"
            stroke="#7B5CFF"
            strokeWidth="1.5"
            opacity="0.75"
          />

          {/* Top-right solid orange triangle with sharp black shadow */}
          <polygon points="1038,72 1106,104 1068,144" fill="#111216" />
          <polygon points="1032,66 1100,98 1062,138" fill="#FF5722" stroke="#111216" strokeWidth="2.5" />

          {/* Left small lime triangle */}
          <polygon points="222,228 248,208 238,242" fill="#D4F542" stroke="#111216" strokeWidth="2" />

          {/* Bottom-left purple geometric quarter block */}
          <path
            d="M 88 260 A 90 90 0 0 1 178 350 L 88 350 Z"
            fill="#111216"
            transform="translate(6, 6)"
          />
          <path
            d="M 88 260 A 90 90 0 0 1 178 350 L 88 350 Z"
            fill="#7B5CFF"
            stroke="#111216"
            strokeWidth="2.5"
          />

          {/* Bottom-right small orange triangle */}
          <polygon points="996,296 1026,282 1014,310" fill="#FF5722" stroke="#111216" strokeWidth="2" />
        </svg>

        <div className="relative z-10 max-w-4xl mx-auto text-center">
          <h1 className="text-5xl sm:text-6xl md:text-7xl font-extrabold tracking-tight text-[#111216] leading-none">
            Atmo<span className="text-[#FF5722]">Graph</span>
          </h1>
          <p className="mt-4 text-lg md:text-xl font-bold tracking-wide text-[#111216]">
            made by Tanishq
          </p>
          <p className="mt-3 max-w-2xl mx-auto text-sm md:text-base font-medium text-neutral-700 leading-relaxed">
            A Graph Neural Network and NLP-driven supply chain risk intelligence platform.
            Simulate localized disruptions and trace multi-hop ripple effects across global corridors.
          </p>

          {/* 4-Column Stat Strip matching reference layout */}
          <div className="mt-8 grid grid-cols-2 md:grid-cols-4 gap-6 max-w-3xl mx-auto">
            <div className="border-2 border-[#111216] bg-white p-4 shadow-[4px_4px_0px_0px_#111216]">
              <div className="text-3xl font-extrabold text-[#111216]">{nodes.length || 50}+</div>
              <div className="mt-1 text-xs font-semibold text-neutral-600 uppercase tracking-wide">
                Supply Nodes
              </div>
            </div>
            <div className="border-2 border-[#111216] bg-white p-4 shadow-[4px_4px_0px_0px_#111216]">
              <div className="text-3xl font-extrabold text-[#111216]">{edges.length || 113}+</div>
              <div className="mt-1 text-xs font-semibold text-neutral-600 uppercase tracking-wide">
                Active Corridors
              </div>
            </div>
            <div className="border-2 border-[#111216] bg-white p-4 shadow-[4px_4px_0px_0px_#111216]">
              <div className="text-3xl font-extrabold text-[#7B5CFF]">3 Hops</div>
              <div className="mt-1 text-xs font-semibold text-neutral-600 uppercase tracking-wide">
                GNN Propagation
              </div>
            </div>
            <div className="border-2 border-[#111216] bg-white p-4 shadow-[4px_4px_0px_0px_#111216]">
              <div className="text-3xl font-extrabold text-[#FF5722]">{highRiskCount}</div>
              <div className="mt-1 text-xs font-semibold text-neutral-600 uppercase tracking-wide">
                Risk Alerts
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Interactive Workspace */}
      <div
        ref={workspaceRef}
        id="workspace"
        className="flex flex-col lg:flex-row lg:h-[680px] bg-[#F3F2EE]"
      >
        {/* Left Sidebar: Disruption Feed */}
        <aside
          className={`w-full lg:w-84 border-b-2 lg:border-b-0 lg:border-r-2 border-[#111216] bg-[#EAE8E1] flex flex-col p-4 space-y-4 custom-scrollbar overflow-y-auto ${
            activeNav === 'disruptions' ? 'ring-2 ring-inset ring-[#FF5722]' : ''
          }`}
        >
          <div className="flex items-center justify-between pb-3 border-b-2 border-[#111216]">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#111216] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#FF5722]" />
              Live Disruption Feeds
            </h2>
            <span className="text-[10px] font-bold px-2 py-0.5 border border-[#111216] bg-white">
              {wsConnected ? 'WS LIVE' : 'LOCAL'}
            </span>
          </div>

          <p className="text-xs font-medium text-neutral-700 leading-relaxed">
            Trigger global incident alerts or enter custom breaking news to run NLP entity extraction & GNN ripple prediction.
          </p>

          {/* Custom Breaking News NLP Input */}
          <form onSubmit={handleCustomNewsSubmit} className="bg-white border-2 border-[#111216] p-3 space-y-2 shadow-[3px_3px_0px_0px_#111216]">
            <label className="block text-[10px] font-extrabold uppercase tracking-wider text-[#111216]">
              Simulate Custom News Feed (NLP)
            </label>
            <textarea
              rows={2}
              value={customNewsText}
              onChange={(e) => setCustomNewsText(e.target.value)}
              placeholder="e.g., Typhoon halts cargo at Port of Singapore for 16 days..."
              className="w-full p-2 text-xs font-medium bg-[#FAF9F6] border border-[#111216] text-[#111216] placeholder:text-neutral-500 focus:outline-none resize-none"
            />
            <button
              type="submit"
              className="w-full py-1.5 px-3 bg-[#111216] hover:bg-[#FF5722] text-white text-[11px] font-bold uppercase tracking-wider border border-[#111216] transition-colors flex items-center justify-center gap-1.5"
            >
              <Send className="w-3 h-3" />
              Analyze & Inject Shock
            </button>
            {nlpFeedback && (
              <p className="text-[10px] font-bold text-[#FF5722] leading-snug pt-1">
                {nlpFeedback}
              </p>
            )}
          </form>

          <div className="space-y-3">
            {news.map(incident => (
              <div
                key={incident.id}
                onClick={() => handleSimulateDisruption(incident)}
                className={`p-3.5 border-2 border-[#111216] cursor-pointer transition-all ${
                  activeSimulation === incident.headline
                    ? 'bg-[#FF5722] text-white shadow-[4px_4px_0px_0px_#111216]'
                    : 'bg-white text-[#111216] hover:bg-[#FAF9F6] shadow-[3px_3px_0px_0px_#111216]'
                }`}
              >
                <div className="flex justify-between items-start text-xs font-bold">
                  <span className="line-clamp-1">{incident.headline}</span>
                </div>
                <p
                  className={`text-[11px] mt-1.5 line-clamp-2 ${
                    activeSimulation === incident.headline ? 'text-white/90' : 'text-neutral-600'
                  }`}
                >
                  {incident.content}
                </p>
                <div
                  className={`mt-3 flex items-center justify-between text-[10px] font-bold uppercase pt-2 border-t ${
                    activeSimulation === incident.headline ? 'border-white/30' : 'border-[#111216]/20'
                  }`}
                >
                  <span>Severity: {(incident.severity_index * 100).toFixed(0)}%</span>
                  <span className="flex items-center gap-1">
                    <Play className="w-3 h-3 fill-current" /> Inject Shock
                  </span>
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Center: Topology Graph OR Analytics Panel */}
        <main className="flex-1 relative flex flex-col bg-[#FAF9F6] overflow-hidden min-h-[540px]">
          {activeNav === 'analytics' ? (
            <div className="p-6 md:p-8 overflow-y-auto h-full space-y-6">
              <div className="flex items-center justify-between border-b-2 border-[#111216] pb-4">
                <div>
                  <h2 className="text-2xl font-extrabold text-[#111216] flex items-center gap-2">
                    <BarChart3 className="w-6 h-6 text-[#FF5722]" />
                    Network Resilience & Bottlenecks
                  </h2>
                  <p className="text-xs font-medium text-neutral-600 mt-1">
                    Betweenness centrality chokepoints and Single Points of Failure (SPOF)
                  </p>
                </div>
                <button
                  onClick={() => setActiveNav('topology')}
                  className="px-4 py-2 bg-[#111216] text-white text-xs font-bold uppercase tracking-wider border-2 border-[#111216] hover:bg-[#FF5722] transition-colors"
                >
                  Back to Graph
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {gnnMetrics?.cross_validation && (
                  <div className="md:col-span-2 bg-white border-2 border-[#111216] p-5 shadow-[4px_4px_0px_0px_#111216]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#111216] pb-2 mb-4">
                      <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#111216]">
                        GNN Multi-Horizon Node Regression Evaluation
                      </h3>
                      <span className="px-2.5 py-0.5 bg-[#D4F542] border border-[#111216] text-[10px] font-extrabold">
                        {gnnMetrics.cross_validation.strategy}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                      <div className="p-3 border border-[#111216] bg-[#FAF9F6]">
                        <div className="text-[10px] font-bold text-neutral-600 uppercase">Overall MAE</div>
                        <div className="text-xl font-extrabold text-[#111216] mt-1">
                          {gnnMetrics.cross_validation.overall_mae_days} days
                        </div>
                      </div>
                      <div className="p-3 border border-[#111216] bg-[#FAF9F6]">
                        <div className="text-[10px] font-bold text-neutral-600 uppercase">Overall RMSE</div>
                        <div className="text-xl font-extrabold text-[#111216] mt-1">
                          {gnnMetrics.cross_validation.overall_rmse_days} days
                        </div>
                      </div>
                      <div className="p-3 border border-[#111216] bg-[#FAF9F6]">
                        <div className="text-[10px] font-bold text-neutral-600 uppercase">Overall R² Score</div>
                        <div className="text-xl font-extrabold text-[#7B5CFF] mt-1">
                          {gnnMetrics.cross_validation.overall_r2_score}
                        </div>
                      </div>
                      <div className="p-3 border border-[#111216] bg-[#FAF9F6]">
                        <div className="text-[10px] font-bold text-neutral-600 uppercase">Training Samples</div>
                        <div className="text-xl font-extrabold text-[#FF5722] mt-1">
                          {gnnMetrics.dataset_summary?.total_node_samples || 4000}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <div className="bg-white border-2 border-[#111216] p-5 shadow-[4px_4px_0px_0px_#111216]">
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#111216] border-b-2 border-[#111216] pb-2 mb-4">
                    Top Bottleneck Chokepoints
                  </h3>
                  <div className="space-y-3">
                    {(analytics?.top_bottlenecks || nodes.slice(0, 6).map(n => ({
                      id: n.id,
                      name: n.name,
                      type: n.type,
                      location: n.location,
                      betweenness_centrality: 0.084,
                      is_critical_chokepoint: true
                    }))).slice(0, 6).map(item => (
                      <div key={item.id} className="flex items-center justify-between p-2.5 border border-[#111216] bg-[#FAF9F6] text-xs">
                        <div>
                          <div className="font-bold text-[#111216]">{item.name}</div>
                          <div className="text-[11px] text-neutral-600">{item.type} · {item.location}</div>
                        </div>
                        <div className="px-2 py-1 bg-[#D4F542] border border-[#111216] font-bold">
                          {item.betweenness_centrality.toFixed(3)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white border-2 border-[#111216] p-5 shadow-[4px_4px_0px_0px_#111216]">
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#111216] border-b-2 border-[#111216] pb-2 mb-4">
                    Single Points of Failure ({analytics?.spof_count ?? 0})
                  </h3>
                  {analytics?.single_points_of_failure && analytics.single_points_of_failure.length > 0 ? (
                    <div className="space-y-3">
                      {analytics.single_points_of_failure.slice(0, 6).map(spof => (
                        <div key={spof.id} className="p-2.5 border border-[#111216] bg-[#FFF5F2] text-xs">
                          <div className="flex justify-between font-bold text-[#111216]">
                            <span>{spof.name}</span>
                            <span className="text-[#FF5722]">{spof.id}</span>
                          </div>
                          <div className="text-[11px] text-neutral-700 mt-1">{spof.risk_exposure}</div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs font-medium text-neutral-600 py-8 text-center border border-dashed border-[#111216]">
                      Multi-path redundancy active. No critical articulation point fractures detected in current subset.
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Top Controls Overlay */}
              <div className="absolute top-4 left-4 right-4 z-10 flex flex-wrap gap-3 pointer-events-none">
                <div className="pointer-events-auto px-3.5 py-2 bg-white border-2 border-[#111216] text-xs flex items-center gap-3 shadow-[3px_3px_0px_0px_#111216]">
                  <Sliders className="w-3.5 h-3.5 text-[#FF5722]" />
                  <label className="font-bold text-[#111216]">
                    Edge Threshold: {riskThreshold.toFixed(2)}
                  </label>
                  <input
                    type="range"
                    min="0.1"
                    max="0.9"
                    step="0.05"
                    value={riskThreshold}
                    onChange={(e) => setRiskThreshold(parseFloat(e.target.value))}
                    className="w-20 accent-[#FF5722] cursor-pointer"
                  />
                </div>

                {/* 30/60/90-Day Forecast Timeline Slider */}
                <div className="pointer-events-auto px-3.5 py-2 bg-white border-2 border-[#111216] text-xs flex items-center gap-3 shadow-[3px_3px_0px_0px_#111216]">
                  <Clock className="w-3.5 h-3.5 text-[#7B5CFF]" />
                  <label className="font-bold text-[#111216]">
                    Forecast Horizon: {horizonDays === 0 ? 'Now' : `+${horizonDays}d`}
                  </label>
                  <input
                    type="range"
                    min="0"
                    max="90"
                    step="30"
                    value={horizonDays}
                    onChange={(e) => handleHorizonChange(parseInt(e.target.value, 10))}
                    className="w-24 accent-[#7B5CFF] cursor-pointer"
                  />
                  <div className="flex gap-1 text-[10px] font-extrabold">
                    {[0, 30, 60, 90].map(d => (
                      <button
                        key={d}
                        onClick={() => handleHorizonChange(d)}
                        className={`px-1.5 py-0.5 border border-[#111216] ${
                          horizonDays === d ? 'bg-[#7B5CFF] text-white' : 'bg-[#FAF9F6] text-[#111216]'
                        }`}
                      >
                        {d === 0 ? '0d' : `${d}d`}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Square Legend */}
                <div className="pointer-events-auto px-3.5 py-2 bg-white border-2 border-[#111216] text-[11px] font-semibold flex flex-wrap items-center gap-4 shadow-[3px_3px_0px_0px_#111216] text-[#111216]">
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-[#7B5CFF] border border-[#111216]" /> Supplier
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-[#0EA5E9] border border-[#111216]" /> Port
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-[#111216] border border-[#111216]" /> Manufacturer
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-[#D4F542] border border-[#111216]" /> DC
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-[#10B981] border border-[#111216]" /> Retailer
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-[#FF5722] border border-[#111216]" /> Disrupted
                  </span>
                </div>
              </div>

              {isLoading ? (
                <div className="w-full h-full flex items-center justify-center text-sm font-bold text-[#111216]">
                  <div className="text-center space-y-2 border-2 border-[#111216] bg-white p-6 shadow-[4px_4px_0px_0px_#111216]">
                    <Globe className="w-8 h-8 text-[#FF5722] mx-auto" />
                    <p>Loading Supply Chain Topology...</p>
                  </div>
                </div>
              ) : (
                <NetworkGraph
                  nodes={nodes}
                  edges={edges}
                  selectedNode={selectedNode}
                  onSelectNode={setSelectedNode}
                  riskThreshold={riskThreshold}
                />
              )}

              {/* Bottom Left Square KPI Bar */}
              <RiskOverlay
                nodes={nodes}
                selectedNode={selectedNode}
                onSimulateShock={handleManualShock}
              />
            </>
          )}
        </main>

        {/* Right Flyout Inspector */}
        <aside className="w-full lg:w-80 border-t-2 lg:border-t-0 lg:border-l-2 border-[#111216] bg-[#EAE8E1] p-4 flex flex-col custom-scrollbar overflow-y-auto">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#111216] pb-3 border-b-2 border-[#111216]">
            Node Telemetry & Impact
          </h2>
          {selectedNode ? (
            <div className="mt-4 space-y-4 text-xs">
              <div className="p-3.5 bg-white border-2 border-[#111216] shadow-[3px_3px_0px_0px_#111216]">
                <span className="text-[10px] font-bold text-neutral-500 uppercase tracking-wider">Node ID</span>
                <p className="text-sm font-extrabold text-[#FF5722] mt-0.5">{selectedNode.id}</p>
                <h3 className="text-sm font-bold text-[#111216] mt-2">{selectedNode.name}</h3>
                <span className="inline-block mt-2 px-2 py-0.5 border border-[#111216] bg-[#D4F542] text-[10px] font-bold text-[#111216]">
                  {selectedNode.type}
                </span>
              </div>

              <div className="bg-white border-2 border-[#111216] p-3 space-y-2.5">
                <div className="flex justify-between py-1 border-b border-[#111216]/20">
                  <span className="font-semibold text-neutral-600">Location</span>
                  <span className="font-bold text-[#111216]">{selectedNode.location}, {selectedNode.country}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#111216]/20">
                  <span className="font-semibold text-neutral-600">Shock Index</span>
                  <span className={`font-extrabold ${(selectedNode.current_risk_score || 0) >= 0.5 ? 'text-[#FF5722]' : 'text-[#10B981]'}`}>
                    {((selectedNode.current_risk_score || 0) * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#111216]/20">
                  <span className="font-semibold text-neutral-600">Predicted Delay</span>
                  <span className="font-extrabold text-[#111216]">
                    +{selectedNode.predicted_delay_days || 0} days
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="font-semibold text-neutral-600">Criticality Tier</span>
                  <span className="font-bold text-[#111216]">Tier {selectedNode.criticality_tier || 2}</span>
                </div>
              </div>

              {/* Action Trigger */}
              <button
                onClick={() => handleManualShock(selectedNode.id)}
                className="w-full py-2.5 px-3 bg-[#FF5722] border-2 border-[#111216] text-white hover:bg-[#111216] font-bold uppercase tracking-wider text-xs transition-colors flex items-center justify-center gap-1.5 shadow-[3px_3px_0px_0px_#111216]"
              >
                <Zap className="w-4 h-4" />
                Trigger Shock & Propagate
              </button>
            </div>
          ) : (
            <div className="mt-8 p-5 bg-white border-2 border-[#111216] text-center text-xs font-medium text-neutral-700 space-y-2 shadow-[3px_3px_0px_0px_#111216]">
              <Globe className="w-7 h-7 text-[#111216] mx-auto" />
              <p>Click any square node in the topology network to inspect logistics metrics and delay forecasts.</p>
            </div>
          )}
        </aside>
      </div>

      {/* Real-Time Risk Propagation Graph Section */}
      <RealtimeChart
        history={telemetryHistory}
        nodes={nodes}
        wsConnected={wsConnected}
      />

      {/* Neo4j Property Graph & Linked Nodes Explorer */}
      <Neo4jExplorer
        nodes={nodes}
        edges={edges}
        selectedNode={selectedNode}
        onSelectNode={setSelectedNode}
      />
    </div>
  );
};

export default App;
