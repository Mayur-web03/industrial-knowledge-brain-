import type { WorkspaceView, SavedRecord, FlagResponse, PlantDocument, Citation, JournalInput, JournalEntry, WorkspaceData, LessonFocus, NavigateView, PanelProps } from "../types";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { fetchDocuments, fetchGraph, fetchFlags, downloadRecord } from "../api";
import { workspace } from "../workspace";
import { fetchJournal, saveRecord } from "../api";
import Maintenance from "./Maintenance";
import Analysis from "./Analysis";
import Compliance from "./Compliance";
import Lessons from "./Lessons";
import "../styles/operations.css";
import Overview from "./Overview";
import Assets from "./Assets";
import DocumentsView from "./DocumentsView";
import { Evidence } from "./Evidence";

const views = {overview:Overview, assets:Assets, documents:DocumentsView, maintenance:Maintenance,
  analysis:Analysis, compliance:Compliance, lessons:Lessons};
const titles = {maintenance:"Predictive maintenance", analysis:"Root cause analysis",
  compliance:"Compliance center", lessons:"Lessons learned",overview:"Plant overview", assets:"Asset intelligence", documents:"Document library"};

export default function Workspace({ view, focus, go, updateFlags, industryName }: {view: WorkspaceView; focus: string | LessonFocus; go: NavigateView; updateFlags: (response: FlagResponse) => void; industryName: string}) {
  const [data,setData] = useState<WorkspaceData | null>(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(true);
  const [file,setFile] = useState<Citation | null>(null);
  const latestRequest = useRef<symbol | null>(null);
  const operations = ["maintenance","analysis","compliance","lessons"].includes(view);
  const [entries,setEntries] = useState<JournalEntry[]>([]);
  const [busy,setBusy] = useState(false);
  const add = (entry: JournalEntry) => setEntries(prev => [entry,...prev.filter(r => r.id !== entry.id)]);
  async function save<T extends JournalInput>(record: T): Promise<SavedRecord<T> | undefined> {
    setBusy(true); setError("");
    try {
      const saved = await saveRecord(record);
      add(saved);
      return saved;
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  const load = useCallback(() => {
    const id = Symbol();
    latestRequest.current = id;
    return Promise.all([
      fetchGraph(), fetchDocuments(), fetchFlags(), operations ? fetchJournal() : [],
    ]).then(([graph, records, flags, journal]) => {
      if (id !== latestRequest.current) return;
      setEntries(journal);
      setData(workspace(graph, records.documents, flags.flags));
      updateFlags(flags);
    }).catch(() => {
      if (id === latestRequest.current) setError("Could not refresh workspace data. Try again.");
    }).finally(() => {
      if (id === latestRequest.current) setLoading(false);
    });
  }, [updateFlags, operations]);

  const refresh = useCallback(() => {
    setLoading(true);
    setError("");
    return load();
  }, [load]);

  useEffect(() => {
    // Each view mounts with loading=true. Only manual refreshes need to reset it.
    void load();
    return () => { latestRequest.current = null; };
  }, [load]);
  function preview(doc: Pick<PlantDocument,"filename">) {
    if (doc.filename.toLowerCase().endsWith(".pdf")) setFile({ source:doc.filename });
    else downloadRecord(doc.filename).catch(err => setError((err as Error).message));
  }
  const View = views[view] as React.ComponentType<PanelProps<string | LessonFocus>>;
  return <div className="nx-scroll">
    <div className="nx-page">
      <header className="nx-heading">
        <div><small>{industryName || "Industrial Nexus"} / Workspace</small><h1>{titles[view]}</h1></div>
        <button className="nx-link" aria-label="Refresh data" onClick={refresh} disabled={loading || busy}><RefreshCw size={15}/>{loading ? "Loading…" : "Refresh"}</button>
      </header>
      {error && <p role="alert">{error}</p>}
      {data && (operations && !data.assets.length && view !== "lessons" && !(view === "compliance" && entries.some(r => r.kind === "review")) ?
        <section className="nx-panel ops-empty">
          <h3>No linked equipment yet</h3>
          <p>Upload a report that names equipment or reindex an existing document to build the asset register.</p>
          <button className="nx-action" onClick={() => go("documents")}>Open documents</button>
        </section> : <View {...{data,focus,go,refresh,preview,entries,add,save,busy}}/>)}
      {file && <Evidence item={file} close={() => setFile(null)}/>}
    </div>
  </div>;
}
