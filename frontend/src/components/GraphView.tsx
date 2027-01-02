import type { PlantNode, PlantGraph, CascadeResult, Citation, NavigateView } from "../types";
import { useEffect, useRef, useState } from "react";
import { Minus, Plus, Maximize, Boxes, FileText } from "lucide-react";
import { Evidence } from "./Evidence";
import { pathBetween, workspace } from "../workspace";
import * as d3 from "d3";
import { fetchGraph, fetchFlags, fetchCascade } from "../api";

type PositionedNode = PlantNode & d3.SimulationNodeDatum & {x: number; y: number};
type GraphLink = {
  source: string | PositionedNode;
  target: string | PositionedNode;
  relation: string;
  evidence?: string;
};
interface GraphLayout {
  nodes: PositionedNode[];
  links: GraphLink[];
  neighbors: Map<string, Set<string>>;
  viewBox: string;
}

const TYPE_COLORS: Record<string,string> = {
  EQUIPMENT: "#34C3D9",
  DOCUMENT: "#868D93",
  PROCEDURE: "#9C86D9",
  PERSONNEL: "#35B07A",
  OTHER: "#F0B429",
};

const CASCADE_STEP_MS = 550;

function resolveType(n: PlantNode) {
  const raw = n.type || n.node_type || n.category || n.label_type || n.kind || "";
  const upper = String(raw).toUpperCase().trim();
  return TYPE_COLORS[upper] ? upper : "OTHER";
}

function nodeColor(n: PlantNode) {
  return TYPE_COLORS[resolveType(n)];
}

function displayLabel(id: string) {
  return id.length > 16 ? id.slice(0, 14) + "…" : id;
}

function estimateLabelHalfWidth(id: string) {
  const shown = displayLabel(id);
  return (shown.length * 5.6) / 2;
}

export default function GraphView({ focus, go }: {focus: string; go: NavigateView}) {
  const [filter,setFilter] = useState("");
  const [type,setType] = useState("");
  const [target,setTarget] = useState("");
  const [pdf,setPdf] = useState<Citation | null>(null);
  const zoomRef = useRef<d3.ZoomBehavior<SVGSVGElement,unknown> | null>(null);
  const request = useRef(0);
  const [graph, setGraph] = useState<PlantGraph | null>(null);
  const [flaggedIds, setFlaggedIds] = useState(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  const [layout, setLayout] = useState<GraphLayout | null>(null);
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState(focus || null);
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomGroupRef = useRef<SVGGElement>(null);

  // --- Cascading Risk Simulator state ---
  const [cascadeData, setCascadeData] = useState<CascadeResult | null>(null);   // raw response from /cascade
  const [cascadeLoading, setCascadeLoading] = useState(false);
  const [cascadeError, setCascadeError] = useState<string | null>(null);
  const [revealedDepth, setRevealedDepth] = useState(0);  // how many hops animated in so far
  const cascadeTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    fetchGraph()
      .then(setGraph)
      .catch((e) => setError(e.message));

    fetchFlags()
      .then((data) => {
        const targetFlags = data.flags || data;
        const ids = new Set<string>();
        if (Array.isArray(targetFlags)) {
          targetFlags.forEach((f) => {
            if (f.equipment) ids.add(f.equipment);
            if (f.related_incident) ids.add(f.related_incident);
          });
        }
        setFlaggedIds(ids);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!graph) return;

    const nodes = (graph.nodes || []).map((n) => ({ ...n })) as PositionedNode[];
    const { edges: rawEdges, neighbors } = workspace(graph, [], []);
    const links: GraphLink[] = rawEdges.map((e) => ({
      source: e.source,
      target: e.target,
      relation: e.relation || e.type || "related",
      evidence: e.source_doc,
    }));

    const simWidth = 1200;
    const simHeight = 1200;

    const simulation = d3
      .forceSimulation(nodes)
      .force("link", d3.forceLink<PositionedNode, GraphLink>(links).id((d) => d.id).distance(115).strength(0.5))
      .force("charge", d3.forceManyBody().strength(-320))
      .force("center", d3.forceCenter(simWidth / 2, simHeight / 2))
      .force("collide", d3.forceCollide(52))
      .stop();

    for (let i = 0; i < 400; i++) simulation.tick();

    // Orient the longer axis horizontally to use the available landscape canvas.
    const xs = d3.extent(nodes, n => n.x);
    const ys = d3.extent(nodes, n => n.y);
    if (ys[1]! - ys[0]! > xs[1]! - xs[0]!) {
      for (const n of nodes) [n.x,n.y] = [n.y,n.x];
    }
    const pad = 36;
    const NODE_MAX_RADIUS = 22;
    const LABEL_Y_OFFSET = 28;
    const LABEL_HEIGHT = 14;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

    nodes.forEach((n) => {
      const halfLabel = estimateLabelHalfWidth(n.id);
      const left = n.x - Math.max(NODE_MAX_RADIUS, halfLabel);
      const right = n.x + Math.max(NODE_MAX_RADIUS, halfLabel);
      const top = n.y - NODE_MAX_RADIUS;
      const bottom = n.y + LABEL_Y_OFFSET + LABEL_HEIGHT;

      if (left < minX) minX = left;
      if (right > maxX) maxX = right;
      if (top < minY) minY = top;
      if (bottom > maxY) maxY = bottom;
    });

    minX -= pad; maxX += pad; minY -= pad; maxY += pad;

    setLayout({
      nodes,
      neighbors,
      links,
      viewBox: `${minX} ${minY} ${maxX - minX} ${maxY - minY}`,
    });
  }, [graph]);

  useEffect(() => {
    if (!layout || !svgRef.current || !zoomGroupRef.current) return;

    const element = svgRef.current;
    const svg = d3.select(element);
    const sizing = new ResizeObserver(() => {
      const box = element.viewBox.baseVal;
      const scale = Math.min(element.clientWidth / box.width, element.clientHeight / box.height);
      element.style.setProperty("--node-label", Math.min(21,Math.max(9,12 / scale)) + "px");
    });
    sizing.observe(element);
    const group = d3.select(zoomGroupRef.current);

    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 4])
      .on("zoom", (event) => {
        group.attr("transform", event.transform);
      });

    zoomRef.current = zoom;
    svg.call(zoom);

    return () => { sizing.disconnect(); svg.on(".zoom", null); };
  }, [layout]);

  // Clean up any pending reveal timers on unmount
  useEffect(() => {
    return () => cascadeTimersRef.current.forEach(clearTimeout);
  }, []);

  function clearCascadeTimers() {
    cascadeTimersRef.current.forEach(clearTimeout);
    cascadeTimersRef.current = [];
  }

  function runCascadeSimulation(nodeId: string) {
    clearCascadeTimers();
    setCascadeError(null);
    setCascadeData(null);
    setRevealedDepth(0);
    setCascadeLoading(true);

    setTarget("");
    const run = ++request.current;
    fetchCascade(nodeId, 2)
      .then((data) => {
        if (request.current !== run) return;
        setCascadeLoading(false);
        if (!data.found || data.levels.length === 0) {
          setCascadeData(data);
          setRevealedDepth(0);
          return;
        }
        setCascadeData(data);
        // reveal one hop at a time so the traversal is visibly "animated"
        data.levels.forEach((_, i) => {
          const timer = setTimeout(() => {
            setRevealedDepth(i + 1);
          }, (i + 1) * CASCADE_STEP_MS);
          cascadeTimersRef.current.push(timer);
        });
      })
      .catch((e) => {
        if (request.current !== run) return;
        setCascadeLoading(false);
        setCascadeError(e.message);
      });
  }

  function clearCascade() {
    request.current++;
    setCascadeLoading(false);
    clearCascadeTimers();
    setCascadeData(null);
    setCascadeError(null);
    setRevealedDepth(0);
  }

  function handleSelectNode(id: string) {
    setTarget("");
    if (selectedNode === id) {
      setSelectedNode(null);
      clearCascade();
    } else {
      setSelectedNode(id);
      clearCascade();
    }
  }

  if (error) {
    return (
      <div className="view graph-view">
        <div className="view-header"><h2>Knowledge Graph</h2></div>
        <div className="graph-error">Couldn't load graph data clusters: {error}</div>
      </div>
    );
  }

  if (!graph || !layout) {
    return (
      <div className="view graph-view">
        <div className="view-header"><h2>Knowledge Graph</h2></div>
        <p className="view-subtitle">Analyzing and rendering clusters…</p>
      </div>
    );
  }

  const { nodes, links, viewBox, neighbors } = layout;
  if (!nodes.length) return <div className="nx-page">
    <h1>Knowledge graph</h1><p>No relationships yet. Add a source file to extract equipment and procedures.</p>
    <button className="nx-action" onClick={() => go("documents")}>Open documents</button>
  </div>;
  const matches = nodes.filter(n => (!type || resolveType(n) === type) &&
    n.id.toLowerCase().includes(filter.trim().toLowerCase()));
  const matched = new Set(matches.map(n => n.id));
  const path = pathBetween(neighbors, selectedNode, target);
  const inPath = new Set(path);
  const pathIndex = new Map(path.map((id,i) => [id,i]));
  const pathEdge = (s: string,t: string) => Math.abs(pathIndex.get(s)! - pathIndex.get(t)!) === 1;
  const zoomBy = (factor: number) => {
    const svg = d3.select(svgRef.current!);
    if (factor) svg.call(zoomRef.current!.scaleBy, factor);
    else svg.call(zoomRef.current!.transform, d3.zoomIdentity);
  };
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const connectedToSelected = new Set<string>();
  if (selectedNode) {
    connectedToSelected.add(selectedNode);
    links.forEach((l) => {
      const s = typeof l.source === "object" ? l.source.id : l.source;
      const t = typeof l.target === "object" ? l.target.id : l.target;
      if (s === selectedNode) connectedToSelected.add(t);
      if (t === selectedNode) connectedToSelected.add(s);
    });
  }

  // --- Nodes/edges revealed so far in the cascade animation ---
  const cascadeNodeIds = new Set<string>();
  const cascadeEdgeReasons = new Map<string, string>(); // "from|to" -> reason
  if (cascadeData && cascadeData.found) {
    cascadeNodeIds.add(cascadeData.root);
    for (let d = 0; d < revealedDepth; d++) {
      (cascadeData.levels[d] || []).forEach((id) => cascadeNodeIds.add(id));
    }
    cascadeData.explanation
      .filter((e) => e.depth <= revealedDepth)
      .forEach((e) => {
        cascadeEdgeReasons.set(`${e.from}|${e.to}`, e.reason);
        cascadeEdgeReasons.set(`${e.to}|${e.from}`, e.reason);
      });
  }
  const cascadeActive = !!cascadeData && cascadeData.found;

  const selected = selectedNode ? nodeById.get(selectedNode) : null;

  return (
    <div className="view graph-view">
      <div className="view-header">
        <h2>Knowledge Graph</h2>
        <p className="view-subtitle">
          {nodes.length} nodes · {links.length} links · Paths show record associations, not confirmed physical dependencies.
        </p>
      </div>

      {pdf && <Evidence item={pdf} close={() => setPdf(null)}/>}
      <div className="nx-tools nx-graph-tools">
        <input type="search" aria-label="Search nodes" placeholder="Search nodes…" value={filter}
          onChange={e => setFilter(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && matches.length) handleSelectNode(matches[0].id); }}/>
        <select value={type} aria-label="Node type" onChange={e => setType(e.target.value)}>
          <option value="">All types</option>{Object.keys(TYPE_COLORS).map(t => <option key={t}>{t}</option>)}
        </select>
        <select aria-label="Select node" value={matched.has(selectedNode!) ? selectedNode! : ""} onChange={e => handleSelectNode(e.target.value)}>
          <option value="">{matches.length} matches</option>{matches.map(n => <option key={n.id}>{n.id}</option>)}
        </select>
        <button aria-label="Zoom in" onClick={() => zoomBy(1.35)}><Plus size={16}/></button>
        <button aria-label="Zoom out" onClick={() => zoomBy(0.75)}><Minus size={16}/></button>
        <button aria-label="Fit graph" onClick={() => zoomBy(0)}><Maximize size={16}/></button>
      </div>
      <div className="graph-legend">
        {Object.entries(TYPE_COLORS).map(([type, color]) => (
          <span className="legend-item" key={type}>
            <span className="legend-dot" style={{ background: color }} />
            {type}
          </span>
        ))}
        <span className="legend-item">
          <span className="legend-dot legend-dot-flag" />
          REVIEW FLAG
        </span>
        <span className="legend-item">
          <span className="legend-dot legend-dot-cascade" />
          CASCADE PATH
        </span>
      </div>

      {/* graph-body wraps canvas + side panel so they sit side-by-side
          instead of stacking vertically — keeps the graph visible while
          the (potentially long) cascade result scrolls independently. */}
      <div className="graph-body">
        <div className="graph-canvas-wrap">
          <svg ref={svgRef} viewBox={viewBox} className="graph-svg">
            <g ref={zoomGroupRef}>
              <g>
                {links.map((l, i) => {
                  const s = typeof l.source === "object" ? l.source : nodeById.get(l.source)!;
                  const t = typeof l.target === "object" ? l.target : nodeById.get(l.target)!;
                  if (!s || !t) return null;

                  const inCascade = cascadeActive && cascadeNodeIds.has(s.id) && cascadeNodeIds.has(t.id);
                  const dimmed = path.length ? !pathEdge(s.id,t.id) : selectedNode && !cascadeActive &&
                    s.id !== selectedNode && t.id !== selectedNode;
                  const cascadeDimmed = cascadeActive && !inCascade;

                  return (
                    <line
                      key={i}
                      style={pathEdge(s.id,t.id) ? {stroke:"var(--accent)",strokeWidth:3} : undefined}
                      x1={s.x} y1={s.y} x2={t.x} y2={t.y}
                      className={`graph-edge ${dimmed ? "dimmed" : ""} ${cascadeDimmed ? "dimmed" : ""} ${inCascade ? "cascade-edge" : ""}`}
                    />
                  );
                })}
              </g>

              <g>
                {nodes.map((n) => {
                  const isFlagged = flaggedIds.has(n.id);
                  const isHovered = hoveredNode === n.id;
                  const inCascade = cascadeActive && cascadeNodeIds.has(n.id);
                  const isCascadeRoot = cascadeActive && cascadeData.root === n.id;
                  const dimmed = path.length ? !inPath.has(n.id) : !cascadeActive &&
                    ((filter || type) ? !matched.has(n.id) : selectedNode && !connectedToSelected.has(n.id));
                  const cascadeDimmed = cascadeActive && !inCascade;

                  return (
                    <g
                      key={n.id}
                      role="button" tabIndex={0} aria-label={n.id}
                      onKeyDown={e => { if (e.key === "Enter") handleSelectNode(n.id); }}
                      transform={`translate(${n.x},${n.y})`}
                      onMouseEnter={() => setHoveredNode(n.id)}
                      onMouseLeave={() => setHoveredNode(null)}
                      onClick={() => handleSelectNode(n.id)}
                      className={`graph-node-group ${dimmed ? "dimmed" : ""} ${cascadeDimmed ? "dimmed" : ""}`}
                    >
                      <title>{n.id}</title>

                      {(inPath.has(n.id) || n.id === selectedNode) && <circle r={23} fill="none" stroke="var(--accent)" strokeWidth={2}/>}
                      {isFlagged && <circle r={20} className="node-flag-ring" />}
                      {inCascade && !isCascadeRoot && <circle r={19} className="node-cascade-ring" />}
                      {isCascadeRoot && <circle r={22} className="node-cascade-root-ring" />}

                      <circle
                        r={14}
                        fill={nodeColor(n)}
                        className={`graph-node-circle ${isHovered ? "hovered" : ""}`}
                      />
                      <text y={28} textAnchor="middle" className="graph-node-label">
                        {displayLabel(n.id)}
                      </text>
                    </g>
                  );
                })}
              </g>
            </g>
          </svg>
        </div>

        {selected && (
          <div className="graph-detail-panel">
            <div className="graph-detail-title">{selected.id}</div>
            <div className="graph-detail-type" style={{ color: nodeColor(selected) }}>
              {resolveType(selected)}
            </div>
            {flaggedIds.has(selected.id) && (
              <div className="graph-detail-flag">Linked to an incident for review</div>
            )}

            <div className="nx-stack">
              {resolveType(selected) === "EQUIPMENT" && <button className="nx-link" onClick={() => go("assets",selected.id)}><Boxes size={16}/>Asset profile</button>}
              {selected.id.toLowerCase().endsWith(".pdf") && <button className="nx-link" onClick={() => setPdf({source:selected.id})}><FileText size={16}/>Open PDF</button>}
              <select aria-label="Trace shortest path to" value={target} onChange={e => {clearCascade();setTarget(e.target.value);}}>
                <option value="">Trace shortest path to…</option>
                {nodes.filter(n => n !== selected).map(n => <option key={n.id}>{n.id}</option>)}
              </select>
              {target && <p className="nx-path">{path.length ? path.join(" → ") : "No connecting path"}</p>}
              <details open><summary>Relationships · {neighbors.get(selected.id)!.size} neighbors</summary>
              {links.filter(l => l.source === selected || l.target === selected).map((l,i) => {
                const other = l.source === selected ? (l.target as PositionedNode).id : (l.source as PositionedNode).id;
                return <div className="nx-relation" key={i}>
                  <button className="nx-link" onClick={() => handleSelectNode(other)}>{other}</button>
                  <small>{l.relation.replaceAll("_"," ")}{l.evidence ? " · " + l.evidence : ""}</small>
                </div>;
              })}</details>
            </div>
            {!cascadeActive && !cascadeLoading && (
              <button
                className="cascade-run-btn"
                onClick={() => runCascadeSimulation(selected.id)}
              >
                Trace two-hop connections
              </button>
            )}

            {cascadeLoading && (
              <div className="cascade-loading">Tracing records…</div>
            )}

            {cascadeError && (
              <div className="graph-detail-flag">Cascade failed: {cascadeError}</div>
            )}

            {cascadeActive && (
              <div className="cascade-panel">
                <div className="cascade-panel-title">
                  Connected records
                  {cascadeData.total_affected > 0 && (
                    <span className="cascade-count">{cascadeData.total_affected} linked</span>
                  )}
                </div>
                <p className="cascade-summary">
                  Connections to <strong>{cascadeData.root}</strong> through shared records and references.
                </p>

                {cascadeData.levels.length === 0 && (
                  <p className="cascade-empty">No connected entities found for this node.</p>
                )}

                {cascadeData.levels.map((levelIds, depthIdx) => {
                  const depth = depthIdx + 1;
                  if (depth > revealedDepth) return null;
                  return (
                    <div className="cascade-level" key={depth}>
                      <div className="cascade-level-label">Hop {depth}</div>
                      {levelIds.map((id) => {
                        const entry = cascadeData.explanation.find(
                          (e) => e.to === id && e.depth === depth
                        );
                        return (
                          <div className="cascade-item" key={id}>
                            <span className="cascade-item-name">{id}</span>
                            <span className="cascade-item-reason">
                              {entry ? entry.reason : ""}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}

                <button className="cascade-run-btn cascade-reset-btn" onClick={clearCascade}>
                  Clear trace
                </button>
              </div>
            )}

            <button className="graph-detail-close" onClick={() => handleSelectNode(selectedNode!)}>
              Clear selection
            </button>
          </div>
        )}
      </div>
    </div>
  );
}