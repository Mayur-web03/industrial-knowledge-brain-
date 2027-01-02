import type { AppView, PanelProps } from "../types";
import { useState } from "react";
import { ArrowUpRight, Boxes, Files, Network, TriangleAlert } from "lucide-react";
import { activity } from "../workspace";

export default function Overview({ data, go, preview }: PanelProps) {
  const [days,setDays] = useState(7);
  const { docs, assets, edges, flags } = data;
  const bars = activity(docs, days);
  const peak = Math.max(1, ...bars.map(b => b.count));
  const categories = [...new Set(docs.map(d => d.category))].map(name => ({
    name, count: docs.filter(d => d.category === name).length,
  })).sort((a,b) => b.count - a.count);
  const indexed = docs.filter(d => d.status === "indexed").length;
  const metrics: [string,number,import("lucide-react").LucideIcon,AppView][] = [
    ["Assets", assets.length, Boxes, "assets"],
    ["Documents", docs.length, Files, "documents"],
    ["Connections", edges.length, Network, "graph"],
    ["Review flags", flags.length, TriangleAlert, "flagged"],
  ];
  return <>
    <div className="nx-metrics">
      {metrics.map(([label,count,Icon,view]) => <button key={view} onClick={() => go(view)}>
        <Icon size={19}/><ArrowUpRight size={15}/><b>{count.toLocaleString()}</b>{label}
      </button>)}
    </div>
    <div className="nx-grid">
      <section className="nx-panel">
        <header><h3>Document activity</h3>
          <select aria-label="Activity period" value={days} onChange={e => setDays(Number(e.target.value))}>
            {[7,30,90].map(n => <option key={n} value={n}>Last {n} days</option>)}
          </select>
        </header>
        <p>{bars.reduce((sum,b) => sum + b.count,0)} current files by upload date · UTC</p>
        <div className="nx-chart" style={{gap:days > 30 ? 1 : 5}}>
          {bars.map(b => <div key={b.date} title={b.date + " · " + b.count + " files"}
            style={{height: Math.max(1,b.count / peak * 85) + "%", opacity:b.count ? 1 : .25}}>
            {days === 7 && <span>{b.count}</span>}
          </div>)}
        </div>
        <div className="nx-between"><small>{bars[0].date}</small><small>Today</small></div>
      </section>
      <section className="nx-panel">
        <header><h3>Index coverage</h3><Files size={18}/></header>
        <div className="nx-coverage">
          <div style={{"--percent": docs.length ? indexed / docs.length * 100 + "%" : "0%"} as React.CSSProperties}>
            <b>{docs.length ? Math.round(indexed / docs.length * 100) + "%" : "—"}</b>
          </div>
          <div><strong>{indexed} indexed</strong><p>{docs.length - indexed} to verify</p></div>
        </div>
        <button className="nx-link" onClick={() => go("documents")}>Manage files <ArrowUpRight size={15}/></button>
      </section>
      <section className="nx-panel">
        <header><h3>Asset register</h3><button className="nx-link" onClick={() => go("assets")}>View all</button></header>
        {!assets.length && <p>Equipment will appear here after extraction.</p>}
        {assets.slice(0,5).map(a => <button key={a.id} className="nx-row" onClick={() => go("assets",a.id)}>
          <Boxes size={17}/><strong>{a.id}</strong><small>{a.files.length} files</small>
          {a.alerts.length > 0 && <em>{a.alerts.length} flagged</em>}<ArrowUpRight size={14}/>
        </button>)}
      </section>
      <section className="nx-panel">
        <header><h3>Document mix</h3></header>
        {!docs.length && <button className="nx-link" onClick={() => go("documents")}>Add your first document</button>}
        {categories.map(c => <button key={c.name} className="nx-bar" onClick={() => go("documents",c.name)}>
          <span>{c.name}</span><strong>{c.count}</strong><i style={{width:c.count/docs.length*100+"%"}}/>
        </button>)}
      </section>
    </div>
    {!!docs.length && <section className="nx-panel"><h3>Recent files</h3>
      {docs.slice(0,4).map(d => <button key={d.filename} className="nx-row" onClick={() => preview(d)}>
        <Files size={16}/><strong>{d.filename}</strong><small>{d.category}</small><ArrowUpRight size={15}/>
      </button>)}
    </section>}
  </>;
}
