import type { UploadJob } from "../types";
import { useEffect, useRef, useState } from "react";
import { getUploads } from "../api";
import { pending, jobLabel } from "../upload";

export default function UploadProgress({ batch, refresh }: {batch: UploadJob[]; refresh: () => Promise<void>}) {
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const [offline, setOffline] = useState(false);
  const reload = useRef(refresh);
  reload.current = refresh;

  useEffect(() => {
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    let previous = batch;
    if (batch.length) setJobs(old => [...batch, ...old.filter(j => !batch.some(b => b.id === j.id))]);
    async function poll() {
      try {
        const next = await getUploads();
        if (stopped) return;
        setOffline(false);
        setJobs(next);
        const finished = next.some(j => !pending(j) &&
          previous.some(p => p.id === j.id && pending(p)));
        if (finished) void reload.current();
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
  }, [batch]);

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
