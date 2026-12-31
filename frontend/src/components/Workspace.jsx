import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { fetchDocuments, fetchGraph, fetchFlags, downloadRecord } from "../api";
import { workspace } from "../workspace";
import Overview from "./Overview";
import Assets from "./Assets";
import DocumentsView from "./DocumentsView";
import { Evidence } from "./Evidence";

const titles = {overview:"Plant overview", assets:"Asset intelligence", documents:"Document library"};

export default function Workspace({ view, focus, go, updateFlags, industryName }) {
  const [data,setData] = useState(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(true);
  const [file,setFile] = useState(null);
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setError("");
    try {
      const [graph, records, flags] = await Promise.all([fetchGraph(),fetchDocuments(),fetchFlags()]);
      if (id !== seq.current) return;
      setData(workspace(graph, records.documents, flags.flags));
      updateFlags(flags);
    } catch {
      if (id === seq.current) setError("Could not refresh workspace data. Try again.");
    } finally { if (id === seq.current) setLoading(false); }
  },[updateFlags]);
  useEffect(() => {
    refresh();
    return () => { seq.current++; };
  },[refresh]);
  function preview(doc) {
    if (doc.filename.toLowerCase().endsWith(".pdf")) setFile({ source:doc.filename });
    else downloadRecord(doc.filename).catch(err => setError(err.message));
  }
  const View = { overview:Overview, assets:Assets, documents:DocumentsView }[view];
  return <div className="nx-scroll">
    <div className="nx-page">
      <header className="nx-heading">
        <div><small>{industryName || "Industrial Nexus"} / Workspace</small><h1>{titles[view]}</h1></div>
        <button className="nx-link" aria-label="Refresh data" onClick={refresh} disabled={loading}><RefreshCw size={15}/>{loading ? "Loading…" : "Refresh"}</button>
      </header>
      {error && <p role="alert">{error}</p>}
      {data && <View {...{data,focus,go,refresh,preview}}/>}
      {file && <Evidence item={file} close={() => setFile(null)}/>}
    </div>
  </div>;
}
