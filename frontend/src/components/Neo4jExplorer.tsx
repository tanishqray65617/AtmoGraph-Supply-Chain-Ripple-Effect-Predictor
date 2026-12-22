import { useId, useMemo, useState } from 'react';
import { SupplyNode, SupplyEdge } from '../types/graph';
import { NODE_TYPES } from './NetworkGraph';

interface Neo4jExplorerProps {
  nodes: SupplyNode[];
  edges: SupplyEdge[];
  selectedNode: SupplyNode | null;
  onSelectNode: (node: SupplyNode | null) => void;
}

const getEdgeId = (endpoint: string | SupplyNode) => typeof endpoint === 'string' ? endpoint : endpoint.id;
const formatRelation = (relation: string) => relation.toLowerCase().replace(/_/g, ' ');
const shorten = (name: string) => name.length > 23 ? `${name.slice(0, 22)}…` : name;

export function Neo4jExplorer({ nodes, edges, selectedNode, onSelectNode }: Neo4jExplorerProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('ALL');
  const markerId = useId().replace(/:/g, '');
  const byId = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);
  const focusNode = selectedNode ?? nodes.find(node => node.type === 'Port') ?? nodes[0];
  const relations = useMemo(() => edges.map(edge => ({
    edge, source: byId.get(getEdgeId(edge.source)), target: byId.get(getEdgeId(edge.target))
  })), [byId, edges]);
  const relationTypes = ['ALL', ...new Set(edges.map(edge => edge.type))];
  const query = search.trim().toLowerCase();
  const results = relations.filter(({ edge, source, target }) =>
    (filter === 'ALL' || edge.type === filter) &&
    (!query || [source, target].some(node => node && [node.id, node.name, node.location].some(value => value.toLowerCase().includes(query))))
  );

  const incoming = relations.filter(({ target, source }) => target?.id === focusNode?.id && source);
  const outgoing = relations.filter(({ source, target }) => source?.id === focusNode?.id && target);
  const width = 620;
  const mid = 180;
  const position = (index: number, total: number) => total <= 1 ? mid : 62 + index * 243 / (total - 1);

  const nodeBox = (node: SupplyNode, x: number, y: number, focused = false) => (
    <g className="explorer-node" data-focused={focused} data-risk={node.current_risk_score >= 0.4}
      transform={`translate(${x} ${y})`} tabIndex={0} role="button" aria-label={node.name}
      onClick={() => onSelectNode(node)} onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelectNode(node);
        }
      }}>
      <rect x="-76" y="-19" width="152" height="38" rx="8" />
      <text textAnchor="middle" y="-2">{shorten(node.name)}</text>
      <text textAnchor="middle" y="11" className="explorer-node-id">{node.id} · {NODE_TYPES[node.type].label}</text>
      <title>{node.name}</title>
    </g>
  );

  return (
    <div className="explorer-layout">
      <div className="surface block explorer-tools">
        <div className="panel-heading"><div><h2>Query preview</h2><p>{nodes.length} nodes · {edges.length} supply links</p></div></div>
        <div className="explorer-fields">
          <code>{focusNode ? `MATCH (up)-[r1]->(n:SupplyNode {id: "${focusNode.id}"})-[r2]->(down) RETURN up, r1, n, r2, down` : 'MATCH (n:SupplyNode)-[r]->(m:SupplyNode) RETURN n, r, m LIMIT 50'}</code>
          <label>Focus node<select className="field" value={focusNode?.id ?? ''} onChange={event => onSelectNode(byId.get(event.target.value) ?? null)}>
            {nodes.length === 0 && <option value="">No nodes available</option>}
            {nodes.map(node => <option key={node.id} value={node.id}>{node.name} · {node.id}</option>)}
          </select></label>
        </div>
      </div>
      <div className="content-bento explorer-grid">
        <section className="surface block">
          <header className="panel-heading"><div><h2>Linked neighborhood</h2><p>{focusNode?.name ?? 'Select a node to see its links.'}</p></div></header>
          <div className="explorer-canvas">
            <svg viewBox={`0 0 ${width} 340`} aria-label="Upstream and downstream neighborhood">
              <defs><marker id={markerId} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#799687" /></marker></defs>
              <text x="86" y="23" textAnchor="middle" className="explorer-axis">Upstream ({incoming.length})</text>
              <text x="310" y="23" textAnchor="middle" className="explorer-axis">Focus node</text>
              <text x="534" y="23" textAnchor="middle" className="explorer-axis">Downstream ({outgoing.length})</text>
              {incoming.slice(0, 6).map(({ edge, source }, index, items) => {
                const y = position(index, items.length);
                return <g key={edge.id}><path className="explorer-edge" d={`M162,${y} C198,${y} 199,${mid} 232,${mid}`} markerEnd={`url(#${markerId})`}><title>{edge.type} · {edge.lead_time_days} days</title></path>{source && nodeBox(source, 86, y)}</g>;
              })}
              {outgoing.slice(0, 6).map(({ edge, target }, index, items) => {
                const y = position(index, items.length);
                return <g key={edge.id}><path className="explorer-edge" d={`M386,${mid} C423,${mid} 422,${y} 456,${y}`} markerEnd={`url(#${markerId})`}><title>{edge.type} · {edge.lead_time_days} days</title></path>{target && nodeBox(target, 534, y)}</g>;
              })}
              {focusNode && nodeBox(focusNode, 310, mid, true)}
            </svg>
          </div>
          {(incoming.length > 6 || outgoing.length > 6) && <p className="explorer-note">Showing up to six nodes in each direction. Search the relationship list to find more.</p>}
        </section>
        <section className="surface block relations-card">
          <header className="panel-heading"><div><h2>Relationships</h2><p>{results.length} matches</p></div></header>
          <div className="relation-filters">
            <input className="field" type="search" aria-label="Search relationships" placeholder="Search name, ID, or city" value={search} onChange={event => setSearch(event.target.value)} />
            <select className="field" aria-label="Relationship type" value={filter} onChange={event => setFilter(event.target.value)}>
              {relationTypes.map(type => <option key={type} value={type}>{type === 'ALL' ? 'All types' : formatRelation(type)}</option>)}
            </select>
          </div>
          <div className="relationship-list" tabIndex={0} aria-label="Relationship results">
            {results.length === 0 && <p className="empty-copy">No relationships match this filter.</p>}
            {results.map(({ edge, source, target }) => (
              <article className="relationship" key={edge.id}>
                <div className="relationship-top">
                  <button disabled={!source} onClick={() => source && onSelectNode(source)}>{source?.name ?? getEdgeId(edge.source)}</button>
                  <span className="relationship-direction">to</span>
                  <button disabled={!target} onClick={() => target && onSelectNode(target)}>{target?.name ?? getEdgeId(edge.target)}</button>
                </div>
                <div className="relationship-meta">
                  <span>{formatRelation(edge.type)}</span><span>{edge.lead_time_days}d lead</span><span>{Math.round(edge.volume)}t</span>
                  <span>{Math.round(edge.reliability_score * 100)}% reliable</span><strong data-critical={edge.criticality === 'CRITICAL'}>{edge.criticality.toLowerCase()}</strong>
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
