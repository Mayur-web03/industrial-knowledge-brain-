import type { UploadJob, PanelProps } from "../types";
import UploadProgress from "./UploadProgress";
import { useRef, useState } from "react";
import { FileText, UploadCloud, Trash2, Download, Network, RotateCw } from "lucide-react";
import { uploadFiles, deleteDocument, downloadRecord, reindexDocument } from "../api";

export default function DocumentsView({ data, focus, refresh, go, preview }: PanelProps) {
  const [query,setQuery] = useState("");
  const [category,setCategory] = useState(focus || "");
  const [status,setStatus] = useState("");
  const [sort,setSort] = useState("recent");
  const [busy,setBusy] = useState("");
  const [drag,setDrag] = useState(false);
  const [notice,setNotice] = useState<string[]>([]);
  const [retry,setRetry] = useState<File[]>([]);
  const [batch,setBatch] = useState<UploadJob[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const docs = data.docs.filter(d => (!category || d.category === category) &&
    (!status || d.status === status) &&
    [d.filename,...d.assets,...d.procedures].join(" ").toLowerCase().includes(query.toLowerCase().trim()));
  if (sort === "name") docs.sort((a,b) => a.filename.localeCompare(b.filename));
  if (sort === "size") docs.sort((a,b) => b.size - a.size);

  async function upload(input: FileList | File[]) {
    const files = Array.from(input);
    if (busy || !files.length) return;
    if (files.length > 10 || files.reduce((n,f) => n + f.size,0) > 25*1024*1024) {
      setNotice(["Choose up to 10 files totaling 25 MiB or less."]); return;
    }
    const collisions = files.filter(f => data.docs.some(d => d.filename === f.name));
    if (collisions.length && !window.confirm("Replace the existing files if their content changed? " + collisions.map(f => f.name).join(", "))) return;
    setNotice([]); setBusy("Uploading…"); setRetry([]);
    try {
      const {results} = await uploadFiles(files, n =>
        setBusy(n === null ? "Uploading and indexing…" : n === 100 ? "Saving files…" : "Uploading " + n + "%"));
      if (results[0].id) setBatch(results);
      else {
        setNotice(results.map(r => r.filename + " · " + (r.message || r.status)));
        setRetry(files.filter(f => results.some(r => r.filename === f.name && ["partial","error"].includes(r.status))));
        void refresh();
      }
    } catch (err) {
      setBatch([]);
      setNotice([(err as Error).message]); setRetry(files);
    } finally { setBusy(""); }
  }
  async function reindex(name: string) {
    setBusy("Refreshing the index…"); setNotice([]); setRetry([]);
    try {
      const result = await reindexDocument(name);
      setNotice([name + (result.status === "indexed" ? " · Index refreshed" : " · Searchable, graph incomplete")]);
      void refresh();
    } catch (err) { setNotice([(err as Error).message]); }
    finally { setBusy(""); }
  }
  async function remove(name: string) {
    if (!window.confirm("Delete " + name + " and its index entries and graph links?")) return;
    setBusy("Removing file…"); setNotice([]); setRetry([]);
    try { await deleteDocument(name); await refresh(); }
    catch (err) { setNotice([(err as Error).message]); }
    finally { setBusy(""); }
  }
  return <>
    <button className={"nx-drop" + (drag ? " drag" : "")} disabled={!!busy}
      onDragOver={e => {e.preventDefault();setDrag(true);}} onDragLeave={() => setDrag(false)}
      onDrop={e => {e.preventDefault();setDrag(false);upload(e.dataTransfer.files);}}
      onClick={() => picker.current!.click()}>
      <UploadCloud size={26}/><strong>{busy || "Choose files or drop them here"}</strong>
      <span>PDF, DOCX or TXT · 10 files · 25 MiB per batch</span>
    </button>
    <input hidden multiple ref={picker} type="file" accept=".pdf,.docx,.txt" onChange={e => {upload(e.target.files!); e.target.value="";}}/>
    {!!notice.length && <div className="nx-panel" role="status">
      {notice.map((text,i) => <p key={i}>{text}</p>)}
      {!!retry.length && <button className="nx-link" disabled={!!busy} onClick={() => upload(retry)}><RotateCw size={14}/>Retry incomplete files</button>}
    </div>}
    <UploadProgress batch={batch} refresh={refresh}/>
    <div className="nx-tools">
      <input type="search" placeholder="Search files, assets or procedures" aria-label="Search documents" value={query} onChange={e => setQuery(e.target.value)}/>
      <select aria-label="Category" value={category} onChange={e => setCategory(e.target.value)}>
        <option value="">All categories</option>
        {[...new Set(data.docs.map(d => d.category))].sort().map(c => <option key={c}>{c}</option>)}
      </select>
      <select aria-label="Index status" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">All statuses</option><option value="indexed">Indexed</option>
        <option value="partial">Partial</option><option value="unverified">Unverified</option>
      </select>
      <select aria-label="Sort documents" value={sort} onChange={e => setSort(e.target.value)}>
        <option value="recent">Newest</option><option value="name">Name</option><option value="size">Largest</option>
      </select>
    </div>
    <section className="nx-panel">
      <header><h3>Library</h3><small>{docs.length} of {data.docs.length} files</small></header>
      {!docs.length && <p>{data.docs.length ? "No matching records. Adjust your filters." : "Upload a document to start your library."}</p>}
      {docs.map(d => <article className="nx-file" key={d.filename}>
        <FileText size={20}/><div>
          <button className="nx-name" onClick={() => preview(d)}>{d.filename}</button>
          <small>{d.category} · {Math.ceil(d.size / 1024)} KiB · {d.upload_date?.slice(0,10)}</small>
          <div className="nx-tags">{d.assets.map(id => <button key={id} onClick={() => go("assets",id)}>{id}</button>)}</div>
        </div>
        <em className={d.status}>{d.status}</em>
        <div className="nx-tools">
          {data.nodes.has(d.filename) && <button aria-label={"Explore " + d.filename} onClick={() => go("graph",d.filename)}><Network size={16}/></button>}
          <button aria-label={"Reindex " + d.filename} title="Reindex saved file" disabled={!!busy} onClick={() => reindex(d.filename)}><RotateCw size={16}/></button>
          <button aria-label={"Download " + d.filename} onClick={() => downloadRecord(d.filename).catch(err => setNotice([(err as Error).message]))}><Download size={16}/></button>
          <button aria-label={"Delete " + d.filename} disabled={!!busy} onClick={() => remove(d.filename)}><Trash2 size={16}/></button>
        </div>
      </article>)}
    </section>
  </>;
}
