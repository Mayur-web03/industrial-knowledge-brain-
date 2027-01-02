import { useEffect, useRef, useState } from "react";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { ChevronLeft, ChevronRight } from "lucide-react";

GlobalWorkerOptions.workerSrc = worker;

export default function PdfPage({ url, initialPage }: {url: string; initialPage?: number}) {
  const [pdf, setPdf] = useState<import("pdfjs-dist").PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(initialPage || 1);
  const [error, setError] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const task = getDocument({ url: url.split("#")[0], maxImageSize: 16000000 });
    let closed = false;
    task.promise.then(doc => {
      if (!closed) setPdf(doc);
    }).catch(() => { if (!closed) setError(true); });
    return () => { closed = true; task.destroy(); };
  }, [url]);
  useEffect(() => {
    if (!pdf) return;
    const target = holder.current!;
    let closed = false;
    let render: import("pdfjs-dist").RenderTask | undefined;
    async function draw() {
      const sheet = await pdf!.getPage(page);
      if (closed) return;
      const base = sheet.getViewport({ scale: 1 });
      const viewport = sheet.getViewport({ scale: Math.min(1800 / base.width, 3000 / base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute("aria-label", "Document page " + page);
      canvas.style.cssText = "display:block;width:100%;height:auto";
      render = sheet.render({ canvas, viewport });
      await render.promise;
      if (!closed) {
        target.replaceChildren(canvas);
        target.scrollTop = 0;
      }
    }
    draw().catch(() => { if (!closed) setError(true); });
    return () => { closed = true; render?.cancel(); target.replaceChildren(); };
  }, [pdf, page]);

  if (error) return <p role="alert">Preview unavailable. Use the open button to view the original PDF.</p>;
  return <>
    <nav aria-label="PDF pages" style={{display:"flex", gap:14, alignItems:"center", justifyContent:"center", padding:10}}>
      <button disabled={!pdf || page <= 1} aria-label="Previous page" onClick={() => setPage(page - 1)}><ChevronLeft size={18}/></button>
      <span>{pdf ? page + " / " + pdf.numPages : "Loading…"}</span>
      <button disabled={!pdf || page >= pdf.numPages} aria-label="Next page" onClick={() => setPage(page + 1)}><ChevronRight size={18}/></button>
    </nav>
    <div ref={holder} style={{overflow:"auto", height:"65dvh", background:"var(--bg)"}}/>
  </>;
}
