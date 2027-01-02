import type { PanelProps } from "../types";
import { useState } from "react";
import { Activity, ArrowUpRight, Plus } from "lucide-react";
import { metrics, trend, today } from "../operations";

function TrendPlot({ report }: {report: ReturnType<typeof trend>}) {
  const {samples,latest,slope,intercept,fit,horizon} = report;
  const project = slope != null && fit! >= 0.6 && !["Refresh readings","Uncertain trend"].includes(report.state);
  const future = project ? intercept! + slope * horizon! : latest!.value;
  const values = [...samples.map(p => p.value), latest!.threshold, future];
  const base = Math.min(...values), top = Math.max(...values);
  const x = (day: number) => 18 + 484 * (day - samples[0].x) / ((project ? horizon! : 0) - samples[0].x || 1);
  const y = (value: number) => 142 - 116 * (value - base) / (top - base || 1);
  return <div className="ops-plot">
    <svg viewBox="0 0 520 164" role="img" aria-label="Measured values over time and the latest review limit">
      {[26,55,84,113,142].map(n => <path key={n} stroke="var(--border)" d={"M10 "+n+"h500"}/>)}
      <path stroke="var(--accent)" strokeDasharray="4 4" d={"M10 "+y(latest!.threshold)+"h500"}/>
      <polyline fill="none" stroke="var(--signal)" strokeWidth="2.6" points={samples.map(p => [x(p.x), y(p.value)].join(",")).join(" ")}/>
      {project && <line stroke="var(--signal)" strokeDasharray="7 5" strokeWidth="2"
        x1={x(0)} y1={y(intercept!)} x2={x(horizon!)} y2={y(future)}/>}
      {samples.map(p => <circle key={p.id} cx={x(p.x)} cy={y(p.value)} r="4.5" stroke="var(--bg)" fill="var(--signal)">
        <title>{p.observed} · {p.value}</title></circle>)}
    </svg>
    <div className="nx-between"><small>{samples[0].observed}</small><small>{project ? "+" + horizon + " days from last sample" : latest!.observed}</small></div>
    <p>● Observed {project && " · – – Projection"} <span> · Review limit {latest!.threshold}</span></p>
  </div>;
}

export default function Maintenance({data,entries,save,busy,go,focus}: PanelProps) {
  const [metric,setMetric] = useState("vibration");
  const [id,setId] = useState(focus || data.assets[0].id);
  const [message,setMessage] = useState("");
  const rows = data.assets.map(a => ({...a,report:trend(entries,a.id,metric)}))
    .sort((a,b) => Number(!!b.report.urgent) - Number(!!a.report.urgent));
  const asset = rows.find(a => a.id === id) || rows[0];
  const {latest,samples,state,crossing,fit,slope} = asset.report;
  const [label,unit] = metrics[metric];
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = Object.fromEntries(new FormData(form)) as Record<"observed" | "value" | "threshold", string>;
    if (samples.some(r => r.observed === fields.observed) && !window.confirm("Use this reading instead of the previous value for that date?")) return;
    const saved = await save({kind:"reading",asset:asset.id,metric,...fields});
    if (saved) {
      (form.elements as HTMLFormControlsCollection & {value: HTMLInputElement}).value.value = "";
      setMessage("Reading saved for " + fields.observed);
    }
  }
  return <>
    <div className="nx-tools ops-segments">{Object.entries(metrics).map(([key,[name]]) =>
      <button key={key} aria-pressed={metric === key} onClick={() => {setMetric(key); setMessage("");}}>{name}</button>)}
      <small>{rows.filter(r => r.report.urgent).length} for review · {rows.length} assets</small>
    </div>
    <div className="nx-grid">
      <section className="nx-panel">
        <header><h3>{asset.id}</h3><em className={asset.report.urgent ? "" : "indexed"}>{state}</em></header>
        <div className="ops-big">{latest ? latest!.value : "—"} <small>{unit} · {latest?.observed || "No samples"}</small></div>
        {latest ? <TrendPlot report={asset.report}/> : <div className="ops-empty"><Activity size={36}/><p>Log readings on three different days to start a trend.</p></div>}
        {crossing && <h3>Estimated limit crossing · {crossing}</h3>}
        {fit != null && <p>{slope!.toFixed(3)} {unit}/day · R² {fit.toFixed(2)} · {samples.length} observations</p>}
        <details><summary>How this projection works</summary>
          <p>Linear fit on the last 12 distinct UTC dates. The horizon is the observed span, capped at 30 days. A fit below 0.60, stale readings or an elapsed window suppresses crossing dates. Use for planning only. Limits are entered by your team.</p>
        </details>
        <button className="nx-link" onClick={() => go("analysis",asset.id)}>Investigate this asset <ArrowUpRight size={15}/></button>
      </section>
      <form className="nx-panel ops-form" onSubmit={submit} key={asset.id + metric}>
        <h3>Log a reading</h3>
        <label>Equipment<select value={asset.id} onChange={e => {setId(e.target.value);setMessage("");}}>
          {rows.map(r => <option key={r.id}>{r.id}</option>)}</select></label>
        <label>Observation date · UTC<input name="observed" type="date" defaultValue={today()} max={today()} required/></label>
        <label>{label} ({unit})<input type="number" name="value" min={metric === "temperature" ? -273.15 : 0} max="1000000" step="any" required/></label>
        <label>Upper review limit ({unit})<input type="number" name="threshold" min="0.000001" max="1000000" step="any" defaultValue={latest?.threshold} required/></label>
        <button className="nx-action" disabled={busy}><Plus size={16}/> Save reading</button>
        {message && <small role="status">{message}</small>}
      </form>
    </div>
    <section className="nx-panel"><h3>Equipment watchlist</h3>
      {rows.map(r => <button className="nx-row" key={r.id} onClick={() => {setId(r.id);setMessage("");}}>
        <Activity size={16}/><strong>{r.id}</strong><small>{r.report.latest ? r.report.latest!.value + " " + unit : "—"}</small>
        <em className={r.report.urgent ? "" : "indexed"}>{r.report.state}</em></button>)}
    </section>
    {!!samples.length && <details className="nx-panel"><summary>Reading history · {label}</summary>
      {[...samples].reverse().map(r => <div className="nx-row" key={r.id}><strong>{r.observed}</strong><span>{r.value} {unit}</span><small>Limit {r.threshold}</small></div>)}
    </details>}
  </>;
}
