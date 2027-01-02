import type { Citation } from "../types";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { FileText, X, ExternalLink } from "lucide-react";
import { fetchPdf } from "../api";

const PdfPage = lazy(() => import("./PdfPage"));

export function citedText(text: string, citations: Citation[], open: (item: Citation) => void) {
  return text.split(/(\[\d+\])/g).map((part, index) => {
    if (index % 2 === 0) return part;
    const item = citations.find(c => c.number === Number(part.slice(1, -1)));
    return item ? <button className="ref-number" key={index} title={item.source}
      onClick={() => open(item)}>{part}</button> : part;
  });
}

export function Evidence({ item, close }: {item: Citation; close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const pdf = !item.unavailable && /\.pdf$/i.test(item.source);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const controller = new AbortController();
    let objectUrl: string | undefined;
    if (pdf) {
      fetchPdf(item.source, controller.signal).then(blob => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl + (item.page ? "#page=" + item.page : ""));
      }).catch(err => {
        if (!controller.signal.aborted) setError(err.message);
      });
    }
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      element.close();
    };
  }, [item, pdf]);

  return <dialog className="evidence" ref={dialog} onCancel={close} aria-label="Source document">
    <header><FileText size={18}/><strong>{item.source}</strong>
      {item.page && <span>Page {item.page}</span>}
      {url && <a href={url} target="_blank" rel="noopener noreferrer" title="Open PDF in new tab"><ExternalLink size={18}/></a>}
      <button onClick={close} aria-label="Close document"><X size={20}/></button>
    </header>
    {item.unavailable && <p role="alert">This source changed or was removed. Only the original excerpt is shown.</p>}
    {item.excerpt && <blockquote>{item.excerpt}</blockquote>}
    {pdf && (url ? <Suspense fallback={<p>Opening page…</p>}><PdfPage url={url} initialPage={item.page}/></Suspense> : <p role="status">{error || "Loading document…"}</p>)}
    {!pdf && !item.unavailable && !item.excerpt && <p>Open this file in Documents to read it.</p>}
  </dialog>;
}
