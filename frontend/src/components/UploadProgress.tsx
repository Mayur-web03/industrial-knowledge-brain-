import type { UploadJob } from "../types";
import { useEffect, useState } from "react";
import { getUploads } from "../api";
import { pending, jobLabel } from "../upload";

export default function UploadProgress({ batch, refresh }: {batch: UploadJob[]; refresh: () => Promise<void>}) {
  const [snapshot, setSnapshot] = useState({ batch, jobs: batch });
  const [offline, setOffline] = useState(false);
  // Keep new receipts visible until this batch has a server snapshot.
  if (snapshot.batch !== batch) {
    const older = snapshot.jobs.filter(job => !batch.some(item => item.id === job.id));
    setSnapshot({ batch, jobs: [...batch, ...older] });
  }
  const { jobs } = snapshot;

  useEffect(() => {
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    let previous = batch;
    async function poll() {
      try {
        const next = await getUploads();
        if (stopped) return;
        setOffline(false);
        setSnapshot({ batch, jobs: next });
        const finished = next.some(j => !pending(j) &&
          previous.some(p => p.id === j.id && pending(p)));
        if (finished) void refresh();
        previous = next;
        if (next.some(pending)) timer = setTimeout(poll, 2500);
      } catch {
        if (stopped) return;
        setOffline(true);
        timer = setTimeout(poll, 8000);
      }
    }
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [batch, refresh]);

  const rows = jobs.length ? jobs : batch;
  if (!rows.length && !offline) return null;
  return <section className="nx-panel" aria-label="Recent uploads">
    <header><h3>Recent uploads</h3><small>Last hour</small></header>
    {offline && <p role="status">Reconnecting to check progress. No need to upload again.</p>}
    {rows.map(job => <div key={job.id} style={{marginBlock:12,overflowWrap:"anywhere"}}>
      <strong>{job.filename}</strong> · {jobLabel(job)}
      {pending(job) && <progress aria-label={job.filename} max="100" value={job.percent}
        style={{display:"block",width:"100%",height:8,marginTop:6,accentColor:"#0d9488"}}/>}
    </div>)}
  </section>;
}
