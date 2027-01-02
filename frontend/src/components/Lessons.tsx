import type { Citation, Investigation, LessonFocus, PanelProps } from "../types";
import { sourceAvailable } from "../operations";
import { useState } from "react";
import { BookOpen, FileText, Plus } from "lucide-react";
import { Evidence, citedText } from "./Evidence";

export default function Lessons({data,entries,focus,save,busy,go,preview}: PanelProps<LessonFocus>) {
  const [query,setQuery] = useState("");
  const [filter,setFilter] = useState("");
  const [open,setOpen] = useState(!!focus?.analysis);
  const [pdf,setPdf] = useState<Citation | null>(null);
  const show = (item: Citation) => setPdf({...item, unavailable: !sourceAvailable(item,data.docs)});
  const [selected,setSelected] = useState<number | null | undefined>(focus?.lesson);
  const [linked,setLinked] = useState<number | null | undefined>(focus?.analysis);
  const draft = entries.find((r): r is Investigation => r.kind === "analysis" && r.id === linked);
  const lessons = entries.filter(r => r.kind === "lesson");
  const visible = lessons.filter(r => (!filter || r.asset === filter) &&
    [r.title,r.finding,r.action,r.asset,r.source].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget)) as Record<"asset" | "title" | "finding" | "action" | "source", string>;
    const saved = await save({...fields,kind:"lesson",verified:true,analysis_id:draft?.id});
    if (saved) {
      setSelected(saved.id); setQuery(""); setFilter(""); setOpen(false); setLinked(null);
    }
  }
  return <>
    <div className="nx-tools">
      <input type="search" placeholder="Search lessons, equipment or actions…" aria-label="Search lessons" value={query} onChange={e => setQuery(e.target.value)}/>
      <select aria-label="Filter lessons" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">All equipment</option>{[...new Set(lessons.map(l => l.asset))].map(id => <option key={id}>{id}</option>)}
      </select>
      <button className="nx-action" disabled={!data.assets.length || !data.docs.length} onClick={() => {setOpen(!open);setLinked(null);}}><Plus size={16}/>{open ? "Cancel" : "New lesson"}</button>
    </div>
    {open && <div className="nx-grid">
      <form className="nx-panel ops-form" onSubmit={submit}>
        <h3>{draft ? "Review investigation #" + draft.id : "Capture a lesson"}</h3>
        <label>Equipment<select name="asset" required defaultValue={draft?.asset || focus?.asset}>
          {data.assets.filter(a => !draft || draft.asset === a.id).map(a => <option key={a.id}>{a.id}</option>)}</select></label>
        <label>Title<input name="title" defaultValue={draft?.symptom.slice(0,160)} required maxLength={160}/></label>
        <label>Verified finding<textarea name="finding" required maxLength={3000} placeholder="What did the investigation establish?"/></label>
        <label>Action and outcome<textarea name="action" required maxLength={2000} placeholder="What changed and how was the outcome checked?"/></label>
        <label>Evidence<select required name="source" defaultValue="">
          <option value="">Choose a supporting record</option>{data.docs.map(d => <option key={d.filename}>{d.filename}</option>)}</select></label>
        <label className="ops-check"><input type="checkbox" required/>I checked the finding and action against the source.</label>
        <button className="nx-action" disabled={busy}><BookOpen size={16}/> Save reviewed lesson</button>
      </form>
      <section className="nx-panel"><h3>{draft ? "AI draft for review" : "Review guidance"}</h3>
        {draft ? <div className="ops-answer">{citedText(draft.answer,draft.citations,show)}</div> :
          <p>Record what was observed separately from the action taken. Include the outcome, dates and any unresolved questions.</p>}
        {draft?.citations.map(c => <button className="nx-row" key={c.number} onClick={() => show(c)}><FileText size={15}/><strong>{c.source}</strong></button>)}
      </section>
    </div>}
    {!data.docs.length && <button className="nx-link" onClick={() => go("documents")}>Upload supporting records</button>}
    {!visible.length && !open && <section className="nx-panel ops-empty"><BookOpen size={30}/><h3>{lessons.length ? "No matching lessons" : "No reviewed lessons yet"}</h3><p>Save a verified finding here or start with an investigation.</p></section>}
    {visible.map(r => {
      const doc = data.docs.find(d => d.filename === r.source);
      return <details key={r.id} className="nx-panel ops-lesson" open={selected === r.id}
        onToggle={e => {if (e.currentTarget.open) setSelected(r.id); else if (selected === r.id) setSelected(null);}}>
        <summary>{r.title} <small>{r.asset} · {r.created.slice(0,10)}</small></summary>
        <h4>Finding</h4><p>{r.finding}</p><h4>Action and outcome</h4><p>{r.action}</p>
        <small>Reviewed by user #{r.author}{r.analysis_id ? " · Investigation #" + r.analysis_id : ""}</small>
        {doc && doc.upload_date === r.source_date ? <button className="nx-link" onClick={() => preview(doc)}><FileText size={15}/>{r.source}</button> :
          <p>Original evidence replaced or missing · {r.source}</p>}
      </details>;
    })}
    {pdf && <Evidence item={pdf} close={() => setPdf(null)}/>}
  </>;
}
