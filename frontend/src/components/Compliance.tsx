import type { PanelProps } from "../types";
import { useState } from "react";
import { CheckCircle2, CircleDashed, Download, FileText } from "lucide-react";
import { checks, controls, today } from "../operations";

function download(rows: ReturnType<typeof controls>) {
  const items = rows.map(({asset,check,found,log,stale,overdue}) => ({
    asset:asset.id, check:checks[check], evidence_found:found, stale:!!stale, overdue,
    procedures:asset.procedures, documents:asset.files.map(d => d.filename), reviews:log,
  }));
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify({
    exported:new Date().toISOString(), scope:"Internal documentation review", items,
  },null,2)],{type:"application/json"}));
  link.download = "documentation-review-" + today() + ".json";
  link.click(); setTimeout(() => URL.revokeObjectURL(link.href),30000);
}

export default function Compliance({data,entries,save,busy,preview,focus,go}: PanelProps) {
  const [filter,setFilter] = useState("");
  const [query,setQuery] = useState(focus || "");
  const [selection,setSelection] = useState("");
  const [saved,setSaved] = useState("");
  const rows = controls(data.assets,entries);
  const key = (r: typeof rows[number]) => r.check + "/" + r.asset.id;
  const gaps = rows.filter(r => !r.found);
  const visible = rows.filter(r => [r.asset.id,checks[r.check],r.review?.owner].join(" ").toLowerCase().includes(query.trim().toLowerCase()) &&
    (!filter || (filter === "gap" ? !r.found : filter === "overdue" ? r.overdue : r.stale)));
  const row = visible.find(r => key(r) === selection) || visible[0];

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget)) as Record<"state" | "owner" | "due" | "note" | "source", string>;
    const result = await save({kind:"review",asset:row.asset.id,check:row.check,...form});
    if (result) setSaved("Review saved for " + result.asset + " · " + checks[result.check]);
  }

  return <>
    <p>Internal evidence checks only. A linked document does not certify regulatory compliance. Review status is tracked separately from evidence coverage.</p>
    <div className="ops-counts">
      {([["","All checks",rows.length],["gap","Evidence gaps",gaps.length],["overdue","Overdue",rows.filter(r=>r.overdue).length],
        ["stale","Changed evidence",rows.filter(r=>r.stale).length]] as const).map(([value,name,n]) =>
        <button key={name} aria-pressed={filter === value} onClick={() => {setFilter(value);setQuery("");}}><b>{n}</b>{name}</button>)}
    </div>
    <div className="nx-tools"><input type="search" aria-label="Search reviews" value={query} onChange={e => setQuery(e.target.value)} placeholder="Find equipment, owners or checks…"/>
      <button onClick={() => download(rows)}><Download size={15}/> Export full review log</button></div>
    {saved && <small role="status">{saved}</small>}
    {!row ? <p>No checks match this view.</p> : <div className="nx-grid ops-compliance">
      <div className="nx-picker">
        {visible.map(r => <button key={key(r)} aria-pressed={key(row) === key(r)} onClick={() => setSelection(key(r))}>
          {r.found ? <CheckCircle2 size={17}/> : <CircleDashed size={17}/>}
          <strong>{r.asset.id}<small>{checks[r.check]}</small></strong>
          <em className={r.found && !r.overdue && !r.stale ? "indexed" : ""}>
            {r.overdue ? "Overdue" : r.stale ? "Changed" : r.found ? "Present" : "Gap"}</em>
        </button>)}
      </div>
      <div className="nx-stack">
        <section className="nx-panel">
          <header><h3>{row.asset.id}</h3><em className={row.found ? "indexed" : ""}>{row.found ? "Evidence present" : "Evidence gap"}</em></header>
          <p>{checks[row.check]}</p>
          {row.check === "procedure" && <p>{row.asset.procedures.join(", ") || "No procedure references found."}</p>}
          {row.stale && <p role="alert">Prior evidence changed or was removed. Check the latest version.</p>}
          {row.asset.files.map(d => <button key={d.filename} className="nx-row" onClick={() => preview(d)}>
            <FileText size={15}/><strong>{d.filename}</strong><small>{d.category} · {d.status}</small></button>)}
          <button className="nx-link" onClick={() => go("documents")}>Manage supporting records</button>
        </section>
        {row.asset.archived ? <p>Archived equipment · Previous reviews are read-only.</p> : <form className="nx-panel ops-form" key={key(row) + "/" + row.review?.id} onSubmit={submit}>
          <h3>Record review</h3>
          <label>Owner<input name="owner" required maxLength={120} defaultValue={row.review?.owner}/></label>
          <label>Due date<input name="due" type="date" required defaultValue={row.review?.due || today()}/></label>
          <label>Review status<select name="state" defaultValue={row.review?.state || "open"}>
            <option value="open">Open</option><option value="assigned">Assigned</option><option value="reviewed">Reviewed with evidence</option>
          </select></label>
          <label>Linked evidence<select name="source" defaultValue={row.stale ? "" : row.review?.source || ""}>
            <option value="">None selected</option>{row.asset.files.map(d => <option key={d.filename}>{d.filename}</option>)}
          </select></label>
          <label>Review notes<textarea name="note" required maxLength={1600}/></label>
          <button className="nx-action" disabled={busy}>Save review</button>
        </form>}
        {!!row.log.length && <section className="nx-panel"><h3>Review history</h3>
          {row.log.map(r => <article className="ops-log" key={r.id}><strong>{r.owner} · {r.state}</strong>
            <p>{r.note}</p><small>Due {r.due} · Saved {r.created.slice(0,10)} by #{r.author} {r.source}</small></article>)}
        </section>}
      </div>
    </div>}
  </>;
}
