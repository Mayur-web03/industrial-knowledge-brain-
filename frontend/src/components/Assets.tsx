import type { PanelProps } from "../types";
import { useState } from "react";
import { Boxes, FileText, MessagesSquare, Network, ChevronRight } from "lucide-react";

export default function Assets({ data, focus, go, preview }: PanelProps) {
  const [query,setQuery] = useState("");
  const [filter,setFilter] = useState("");
  const [selected,setSelected] = useState(focus);
  const list = data.assets.filter(a => a.id.toLowerCase().includes(query.trim().toLowerCase()) &&
    (!filter || (filter === "flags" ? a.alerts.length : !a.procedures.length)));
  const asset = list.find(a => a.id === selected) || list[0];
  function select(id: string) {
    setQuery(""); setFilter(""); setSelected(id);
  }
  if (!data.assets.length) return <section className="nx-panel"><h3>No equipment extracted yet</h3>
    <p>Upload maintenance reports or inspections to build your asset register.</p>
    <button className="nx-action" onClick={() => go("documents")}>Open documents</button></section>;
  return <>
    <div className="nx-tools">
      <input type="search" aria-label="Find equipment" placeholder="Find equipment…" value={query} onChange={e => setQuery(e.target.value)}/>
      <select aria-label="Asset filter" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">All equipment</option><option value="flags">Flagged for review</option>
        <option value="missing">No linked procedure</option>
      </select>
      <small>{list.length} results</small>
    </div>
    {!asset ? <p>No matching equipment.</p> : <div className="nx-assets">
      <div className="nx-picker">
        {list.map(a => <button key={a.id} aria-pressed={a === asset} onClick={() => setSelected(a.id)}>
          <Boxes size={17}/><strong>{a.id}</strong>{a.alerts.length > 0 && <em>{a.alerts.length}</em>}<ChevronRight size={15}/>
        </button>)}
      </div>
      <div className="nx-stack">
        <section className="nx-panel nx-asset">
          <small>Equipment profile</small><h2>{asset.id}</h2>
          <p>Records {asset.files.length} · Procedures {asset.procedures.length} · Review flags {asset.alerts.length}</p>
          <div className="nx-tools">
            <button className="nx-action" onClick={() => go("chat", "Summarize the recorded maintenance history for " + asset.id + " with sources.")}><MessagesSquare size={16}/> Ask Copilot</button>
            <button className="nx-link" onClick={() => go("graph",asset.id)}><Network size={16}/> Explore graph</button>
          </div>
        </section>
        <div className="nx-tools">
          <button onClick={() => go("maintenance",asset.id)}>Condition trends</button>
          <button onClick={() => go("analysis",asset.id)}>Investigate</button>
          <button onClick={() => go("compliance",asset.id)}>Review records</button>
        </div>
        {!!asset.alerts.length && <section className="nx-panel">
          <h3>Incident links to review</h3><p>Shared records suggest a connection. Check the evidence before drawing conclusions.</p>
          {asset.alerts.map((f,i) => <button key={i} className="nx-row" onClick={() => go("graph",f.related_incident)}>
            <strong>{f.related_incident}</strong><small>{[f.shared_context].flat().join(", ")}</small>
          </button>)}
        </section>}
        <section className="nx-panel"><h3>Linked records</h3><p>Newest uploads first</p>
          {!asset.files.length && <p>No source files available.</p>}
          {asset.files.map(d => <button key={d.filename} className="nx-row" onClick={() => preview(d)}>
            <FileText size={16}/><strong>{d.filename}</strong><small>{d.category} · {d.upload_date?.slice(0,10)}</small>
          </button>)}
        </section>
        <section className="nx-panel"><h3>Referenced procedures</h3>
          <div className="nx-tags">{asset.procedures.length ? asset.procedures.map(id => <button key={id} onClick={() => go("graph",id)}>{id}</button>) : <p>No procedures linked.</p>}</div>
          <h3>Equipment mentioned together</h3>
          <div className="nx-tags">{asset.peers.length ? asset.peers.map(id => <button key={id} onClick={() => select(id)}>{id}</button>) : <p>No other equipment linked.</p>}</div>
        </section>
      </div>
    </div>}
  </>;
}
