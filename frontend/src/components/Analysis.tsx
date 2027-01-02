import type { Citation, Reading, EntryMeta, Investigation, PanelProps } from "../types";
import { useEffect, useRef, useState } from "react";
import { Sparkles, Square, BookOpen, FileText } from "lucide-react";
import { analyzeIncident } from "../api";
import { Evidence, citedText } from "./Evidence";
import { relatedLessons, metrics, sourceAvailable } from "../operations";

export default function Analysis({data,entries,focus,go,add}: PanelProps) {
  const [id,setId] = useState(focus || data.assets[0].id);
  const asset = data.assets.find(a => a.id === id) || data.assets[0];
  const [symptom,setSymptom] = useState("");
  const [draft,setDraft] = useState("");
  const [status,setStatus] = useState("");
  const [result,setResult] = useState<Pick<Investigation, "answer" | "citations" | "symptom"> & {id?: number} | null>(null);
  const [error,setError] = useState("");
  const [pdf,setPdf] = useState<Citation | null>(null);
  const show = (item: Citation) => setPdf({...item, unavailable: !sourceAvailable(item,data.docs)});
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const analyses = entries.filter((r): r is Investigation => r.kind === "analysis" && r.asset === asset.id);
  const related = relatedLessons(entries,asset.id,symptom);
  const latest = entries.find((r): r is Reading & EntryMeta => r.kind === "reading" && r.asset === asset.id);
  async function investigate(e: React.FormEvent) {
    e.preventDefault();
    if (controller.current) return;
    controller.current = new AbortController();
    setStatus("Retrieving records…"); setError(""); setDraft(""); setResult(null);
    try {
      const response = await analyzeIncident(asset.id,symptom,controller.current.signal,event => {
        if (event.type === "delta") {
          setDraft(text => text + event.text); setStatus("Drafting analysis…");
        } else setStatus("Checking evidence…");
      });
      if (response.entry) add(response.entry);
      setResult(response.entry || {answer:response.answer,citations:[],symptom});
    } catch (err) {
      setError((err as Error).name === "AbortError" ? "Analysis stopped." : (err as Error).message);
    } finally { setDraft(""); setStatus(""); controller.current = null; }
  }
  return <div className="nx-grid">
    <div className="nx-stack">
      <form className="nx-panel ops-form" onSubmit={investigate}>
        <h3>Investigate an observation</h3>
        <label>Equipment<select disabled={!!status} value={asset.id} onChange={e => {
          setId(e.target.value); setResult(null); setSymptom(""); setError("");
        }}>{data.assets.map(a => <option key={a.id}>{a.id}</option>)}</select></label>
        <label>What happened?<textarea required minLength={3} maxLength={1200} disabled={!!status}
          placeholder="Describe the symptom, timing and operating conditions…" value={symptom} onChange={e => setSymptom(e.target.value)}/></label>
        {latest && <button className="nx-link" type="button" disabled={!!status} onClick={() =>
          setSymptom(t => (t + " " + latest.observed + " · " + metrics[latest.metric][0] + " " + latest.value + " " + metrics[latest.metric][1] + ".").trim().slice(0,1200))}>Include last logged reading</button>}
        {status ? <button type="button" className="nx-action" onClick={() => controller.current!.abort()}><Square size={14}/> Stop</button> :
          <button className="nx-action" disabled={symptom.trim().length < 3}><Sparkles size={16}/> Analyze records</button>}
        <small>Analyses with sources are saved to this workspace as AI drafts. Verify findings before use.</small>
        {error && <p role="alert">{error}</p>}
      </form>
      {(status || result) && <section className="nx-panel ops-result">
        <header><h3 role="status">{status || (result!.id ? "AI draft · #" + result!.id : "Evidence needed")}</h3></header>
        {result && <p>{result.symptom}</p>}
        <div className="ops-answer">{result ? citedText(result.answer,result.citations,show) : draft}</div>
        {result?.citations.map(c => <button key={c.number} className="nx-row" onClick={() => show(c)}>
          <FileText size={16}/><strong>[{c.number}] {c.source}</strong>{c.page && <small>Page {c.page}</small>}
        </button>)}
        {result?.id && <button className="nx-link" onClick={() => go("lessons", {asset:asset.id,analysis:result.id})}><BookOpen size={16}/> Review for lessons learned</button>}
      </section>}
    </div>
    <div className="nx-stack">
      <section className="nx-panel"><h3>Past investigations</h3>
        {!analyses.length && <p>No saved drafts for {asset.id}.</p>}
        {analyses.map(r => <button key={r.id} className="nx-row" disabled={!!status} onClick={() => {setResult(r);setSymptom(r.symptom);setError("");}}>
          <strong>{r.symptom.slice(0,95)}</strong><small>{r.created.slice(0,10)}</small></button>)}
      </section>
      <section className="nx-panel"><h3>Related lessons</h3>
        {!related.length && <p>Reviewed lessons will appear here by asset or matching words.</p>}
        {related.map(r => <button className="nx-row" key={r.id} onClick={() => go("lessons",{lesson:r.id})}>
          <strong>{r.title}</strong><small>{r.asset}</small></button>)}
      </section>
      <section className="nx-panel"><h3>Asset context</h3><p>Linked files {asset.files.length} · Review flags {asset.alerts.length}</p>
        <button className="nx-link" onClick={() => go("graph",asset.id)}>See connections</button>
      </section>
    </div>
    {pdf && <Evidence item={pdf} close={() => setPdf(null)}/>}
  </div>;
}
