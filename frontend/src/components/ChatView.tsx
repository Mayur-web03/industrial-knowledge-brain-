import type { RiskFlag, UploadJob, Citation, ComplianceGap, ChatMessage, ChatDraft, NavigateView } from "../types";
import { useEffect, useRef, useState } from "react";
import { jobLabel, pending } from "../upload";
import Truncate from "./Truncate";
import { getUploads, uploadFiles } from "../api";

import { Activity, ArrowUpRight, ArrowUp, Network, BookOpen, FileText, Square, Sparkles } from "lucide-react";
import { Evidence, citedText } from "./Evidence";
import Impeller from "./Impeller";

interface VoiceInput {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: () => void;
  onend: () => void;
  onerror: () => void;
  onresult: (event: { results: ArrayLike<ArrayLike<{transcript: string}>> }) => void;
  start(): void;
  stop(): void;
}
declare global {
  interface Window {
    SpeechRecognition?: new () => VoiceInput;
    webkitSpeechRecognition?: new () => VoiceInput;
  }
}

const SUGGESTIONS: [import("lucide-react").LucideIcon, string, string][] = [
  [Activity, "Troubleshoot", "Why did Pump-101 show elevated vibration?"],
  [BookOpen, "Check a procedure", "What are the warning thresholds in SP-45?"],
  [Network, "Trace an incident", "How is Pump-104 linked to the Boiler-3 incident?"],
];

const RCA_LABELS = ["SYMPTOM", "CONTRIBUTING FACTOR", "ROOT CAUSE", "RECOMMENDATION"];
const CONNECTION_LABELS = ["CURRENT FINDING", "HISTORICAL CONTEXT"];

function parseStructuredAnswer(text: string) {
  if (!text) return null;

  for (const labelSet of [RCA_LABELS, CONNECTION_LABELS]) {
    const pattern = new RegExp(`(${labelSet.join("|")}):`, "g");
    const matches = [...text.matchAll(pattern)];
    if (matches.length < 2) continue;

    const sections = [];
    for (let i = 0; i < matches.length; i++) {
      const label = matches[i][1];
      const start = matches[i].index + matches[i][0].length;
      const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
      const content = text.slice(start, end).trim();
      if (content) sections.push({ label, content });
    }
    if (sections.length > 0) {
      return { sections, kind: labelSet === RCA_LABELS ? "rca" : "connection" };
    }
  }
  return null;
}

function confidenceTier(score: number) {
  if (score >= 75) return "high";
  if (score >= 45) return "medium";
  return "low";
}

function resolveAgentLabel(message: ChatMessage, structured: ReturnType<typeof parseStructuredAnswer>) {
  if (message.compliance_gaps && message.compliance_gaps.length > 0) {
    return { name: "Compliance Agent", icon: "⚖" };
  }
  if (structured?.kind === "rca") {
    return { name: "RCA Agent", icon: "🔎" };
  }
  if (structured?.kind === "connection") {
    return { name: "Cross-Reference Agent", icon: "🔗" };
  }
  return { name: "Maintenance Intelligence Agent", icon: "🛠" };
}

function formatSharedContext(context: RiskFlag["shared_context"]) {
  const items = Array.isArray(context) ? context : context ? [context] : [];
  return items.join(", ");
}

function escapeHtml(str?: string) {
  if (!str) return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function StructuredBlock({ sections, render }: {sections: {label:string; content:string}[]; render: (s:string) => React.ReactNode}) {
  return (
    <div className="rca-block">
      {sections.map((s, i) => (
        <div className="rca-section" key={i}>
          <div className={`rca-label rca-label-${s.label.toLowerCase().replace(/\s+/g, "-")}`}>
            {s.label}
          </div>
          <div className="rca-content">{render(s.content)}</div>
        </div>
      ))}
    </div>
  );
}

function ComplianceGapCard({ gaps }: {gaps: ComplianceGap[]}) {
  return (
    <div className="compliance-card hazard-corner">
      <div className="compliance-card-header">⚠ Compliance Gap Detected</div>
      {gaps.map((g, i) => (
        <div className="compliance-item" key={i}>
          <div className="compliance-req">
            <span className="compliance-tag">{g.procedure}</span>
            <span className="compliance-arrow">→</span>
            <span className="compliance-tag">{g.equipment}</span>
          </div>
          <div className="compliance-requirement">{g.requirement}</div>
          <div className="compliance-gap">{g.gap}</div>
        </div>
      ))}
    </div>
  );
}

function ConfidenceBadge({ score }: {score?: number}) {
  if (score === undefined || score === null) return null;
  const tier = confidenceTier(score);
  return (
    <span className={`confidence-badge confidence-${tier}`} title="Estimated from retrieval and AI grounding checks. This is not a calibrated probability.">
      {score}% confidence
    </span>
  );
}

export default function ChatView({
  messages, input, setInput, loading, draft, onStop, flags, flagsExpanded, setFlagsExpanded,
  onDismissFlags, streamRef, handleSend, handleSubmit, setView: _setView, sessionTitle,
}: {
  messages: ChatMessage[]; input: string; setInput: React.Dispatch<React.SetStateAction<string>>;
  loading: boolean; draft: ChatDraft | null; onStop: () => void; flags: RiskFlag[];
  flagsExpanded: boolean; setFlagsExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  onDismissFlags: () => void; streamRef: React.RefObject<HTMLDivElement>;
  handleSend: (query: string) => void; handleSubmit: React.FormEventHandler<HTMLFormElement>;
  setView: NavigateView; sessionTitle?: string;
}) {
  const [evidence, setEvidence] = useState<Citation | null>(null);
  useEffect(() => setEvidence(null), [sessionTitle]);
  const inputRef = useRef<HTMLInputElement>(null);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<VoiceInput | null>(null);
  const [micSupported, setMicSupported] = useState(true);

  const [attachOpen, setAttachOpen] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<UploadJob | null>(null);
  const uploadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(uploadTimer.current!); };
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);

  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  // ---- Type-to-focus ----
  useEffect(() => {
    function handleGlobalKeydown(e: KeyboardEvent) {
      const active = document.activeElement;
      const isTypingElsewhere =
        active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || (active as HTMLElement).isContentEditable);

      if (isTypingElsewhere || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key.length === 1) {
        inputRef.current?.focus();
      }
    }

    window.addEventListener("keydown", handleGlobalKeydown);
    return () => window.removeEventListener("keydown", handleGlobalKeydown);
  }, []);

  useEffect(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    setMicSupported(!!SpeechRecognition);
  }, []);

  // ---- Close attach menu on outside click ----
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setAttachOpen(false);
      }
    }
    if (attachOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [attachOpen]);

  function toggleMic() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("Voice input isn't supported in this browser. Try Chrome or Edge.");
      return;
    }

    if (listening) {
      recognitionRef.current?.stop();
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);

    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      setInput((prev) => (prev ? prev + " " + transcript : transcript));
      inputRef.current?.focus();
    };

    recognitionRef.current = recognition;
    recognition.start();
  }

  async function handleAttachFiles(fileList: FileList | null) {
    const files = Array.from(fileList!);
    if (!files.length || uploadStatus?.status === "uploading") return;
    clearTimeout(uploadTimer.current!);
    setAttachOpen(false);

    setUploadStatus({ filename: files[0].name, status: "uploading" });
    try {
      const { results } = await uploadFiles(files, n =>
        setUploadStatus({filename: files[0].name, status:"uploading",
          message:n === null ? "Uploading and indexing…" : n === 100 ? "Saving…" : "Uploading " + n + "%"}));
      const ids = new Set(results.map(job => job.id));
      let jobs = results;
      while (mounted.current && jobs.some(pending)) {
        const job = jobs.find(j => j.status === "running") || jobs.find(pending)!;
        setUploadStatus({filename:job.filename, status:"uploading", message:jobLabel(job)});
        await new Promise(resolve => setTimeout(resolve, 2500));
        if (!mounted.current) return;
        jobs = (await getUploads()).filter(j => ids.has(j.id));
        if (jobs.length !== ids.size) throw new Error("Check Documents for the latest status.");
      }
      if (!mounted.current) return;
      const result = jobs.find(j => j.status === "error") || jobs.find(j => j.status === "partial") || jobs[0];
      setUploadStatus({filename:result.filename, status:result.status === "error" ? "error" : "success",
        message:jobLabel(result) + (jobs.length > 1 ? " · See all results in Documents" : "")});
    } catch (err) {
      if (!mounted.current) return;
      setUploadStatus({ filename: files[0].name, status: "error", message: (err as Error).message });
    }
    uploadTimer.current = setTimeout(() => setUploadStatus(null), 9000);
  }

  function handleCopy(text: string, idx: number) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1800);
    });
  }

  // ---- Report generation ----
  function handleExportReport() {
    if (messages.length === 0) return;

    const reportWindow = window.open("", "_blank");
    if (!reportWindow) {
      alert("Please allow pop-ups for this site to export the report.");
      return;
    }

    const dateStr = new Date().toLocaleString("en-IN", {
      day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
    });

    const qaBlocks = [];
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.role === "user") {
        const next = messages[i + 1];
        const answer = next && next.role === "assistant" ? next : null;
        qaBlocks.push({ question: m.text, answer });
      }
    }

    const bodyHtml = qaBlocks.map((block, idx) => {
      const sources = block.answer?.sources ? [...new Set(block.answer.sources.filter(Boolean))] : [];
      const gaps = block.answer?.compliance_gaps || [];
      return `
        <div class="qa-block">
          <div class="qa-question"><span class="qa-label">Q${idx + 1}.</span> ${escapeHtml(block.question)}</div>
          ${block.answer ? `
            <div class="qa-answer">${escapeHtml(block.answer.text || "").replace(/\n/g, "<br/>")}</div>
            ${block.answer.confidence !== undefined && block.answer.confidence !== null
              ? `<div class="qa-meta">Confidence: ${block.answer.confidence}%</div>` : ""}
            ${sources.length > 0
              ? `<div class="qa-sources">Sources: ${sources.map(escapeHtml).join(", ")}</div>` : ""}
            ${gaps.length > 0 ? `
              <div class="qa-gaps">
                <strong>Compliance Gaps</strong>
                ${gaps.map(g => `<div class="gap-item">${escapeHtml(g.procedure)} → ${escapeHtml(g.equipment)}: ${escapeHtml(g.gap)}</div>`).join("")}
              </div>
            ` : ""}
          ` : `<div class="qa-answer qa-pending">No response recorded.</div>`}
        </div>
      `;
    }).join("");

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <title>${escapeHtml(sessionTitle || "Investigation Report")}</title>
        <style>
          * { box-sizing: border-box; }
          body {
            font-family: Georgia, "Times New Roman", serif;
            color: #1a1a1a;
            max-width: 780px;
            margin: 0 auto;
            padding: 50px 40px;
            line-height: 1.6;
          }
          .report-header {
            border-bottom: 3px solid #FF6A1A;
            padding-bottom: 18px;
            margin-bottom: 30px;
          }
          .report-brand {
            font-family: Arial, sans-serif;
            font-size: 12px;
            letter-spacing: 0.1em;
            text-transform: uppercase;
            color: #FF6A1A;
            font-weight: 700;
            margin-bottom: 6px;
          }
          .report-title { font-size: 24px; font-weight: 700; margin: 0 0 8px; }
          .report-meta { font-family: Arial, sans-serif; font-size: 12px; color: #555; }
          .qa-block {
            margin-bottom: 26px;
            padding-bottom: 20px;
            border-bottom: 1px solid #ddd;
            page-break-inside: avoid;
          }
          .qa-label { color: #FF6A1A; font-weight: 700; }
          .qa-question { font-size: 15px; font-weight: 700; margin-bottom: 10px; }
          .qa-answer { font-size: 14px; color: #222; margin-bottom: 8px; white-space: pre-wrap; }
          .qa-meta, .qa-sources { font-family: Arial, sans-serif; font-size: 11px; color: #666; margin-bottom: 4px; }
          .qa-gaps {
            margin-top: 8px;
            padding: 10px 12px;
            background: #fdf2f2;
            border-left: 3px solid #C9302C;
            font-family: Arial, sans-serif;
            font-size: 12px;
          }
          .gap-item { margin-top: 4px; }
          .report-footer {
            margin-top: 40px;
            font-family: Arial, sans-serif;
            font-size: 10.5px;
            color: #999;
            text-align: center;
          }
          @media print { body { padding: 20px; } }
        </style>
      </head>
      <body>
        <div class="report-header">
          <div class="report-brand">Industrial Nexus</div>
          <h1 class="report-title">${escapeHtml(sessionTitle || "Investigation Report")}</h1>
          <div class="report-meta">Generated on ${dateStr} · ${qaBlocks.length} question${qaBlocks.length !== 1 ? "s" : ""}</div>
        </div>
        ${bodyHtml || '<p style="color:#888;">No conversation recorded in this session.</p>'}
        <div class="report-footer">Generated by Industrial Nexus — Confidential</div>
      </body>
      </html>
    `;

    reportWindow.document.write(html);
    reportWindow.document.close();
    reportWindow.focus();
    setTimeout(() => reportWindow.print(), 400);
  }

  return (
    <div className="view chat-view">
      {evidence && <Evidence item={evidence} close={() => setEvidence(null)}/>}
      <div className="copilot-head">
        <Sparkles size={17}/> <strong>Copilot</strong>
        <span>{sessionTitle || "New Chat"}</span>
      </div>
      {flags.length > 0 && (
        <div className="flag-card">
          <div className="flag-card-header">
            <div className="flag-card-header-clickable" onClick={() => setFlagsExpanded((v) => !v)}>
              <span>⚠ Flagged Equipment</span>
              <span className="flag-count">{flags.length}</span>
            </div>
            <button
              className="flag-dismiss-btn"
              onClick={onDismissFlags}
              aria-label="Dismiss flagged equipment"
              title="Dismiss"
            >
              ×
            </button>
          </div>
          <div className={`flag-list ${flagsExpanded ? "" : "collapsed"}`}>
            {flags.map((f, i) => (
              <div className={`flag-item ${f.severity === "critical" ? "critical" : ""}`} key={i}>
                <span className="flag-equipment">{f.equipment}</span>
                <span className="flag-arrow">→</span>
                <span className="flag-incident">{f.related_incident}</span>
                <Truncate
                  text={formatSharedContext(f.shared_context)}
                  maxLength={38}
                  className="flag-context"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {messages.length > 0 && (
        <div className="chat-toolbar">
          <button className="export-report-btn" onClick={handleExportReport}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="16" y1="13" x2="8" y2="13" />
              <line x1="16" y1="17" x2="8" y2="17" />
            </svg>
            Export Report
          </button>
        </div>
      )}

      <div className="chat-window" ref={streamRef}>
        {messages.length === 0 && (
          <div className="welcome">
            <section className="blueprint">
              <Impeller/>
              <small>Industrial Nexus / Copilot</small>
              <h1>Ask about<br/>your plant<span>.</span></h1>
              <p>Explore maintenance records, procedures and incidents with links to the original documents.</p>
            </section>
            <div className="suggestions">
              {SUGGESTIONS.map(([Icon, label, prompt]) => (
                <button key={label} className="suggestion" onClick={() => handleSend(prompt)} disabled={loading}>
                  <Icon size={21}/><ArrowUpRight size={16}/>
                  <strong>{label}</strong>{prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="messages">
          {messages.map((m, i) => {
            const uniqueSources = m.sources
              ? [...new Set(m.sources.filter(Boolean))]
              : [];

            const refs: Citation[] = m.citations ?? uniqueSources.map((source, index) => ({ source, number: index + 1 }));
            const render = (text: string) => citedText(text, refs, setEvidence);
            const isAssistant = m.role === "assistant" && !m.error;
            const structured = isAssistant ? parseStructuredAnswer(m.text) : null;
            const hasComplianceGaps = isAssistant && m.compliance_gaps && m.compliance_gaps.length > 0;
            const agent = isAssistant ? resolveAgentLabel(m, structured) : null;

            return (
              <div className={`message ${m.role}`} key={i}>
                {agent && (
                  <div className="agent-badge">
                    <span className="agent-icon"><Sparkles size={13}/></span>
                    {agent.name}
                  </div>
                )}
                <div className={`bubble ${m.error ? "error" : ""}`}>
                  {structured ? <StructuredBlock sections={structured.sections} render={render}/> : isAssistant ? render(m.text) : m.text}
                </div>
                {hasComplianceGaps && <ComplianceGapCard gaps={m.compliance_gaps!} />}
                {isAssistant && m.confidence !== undefined && (
                  <ConfidenceBadge score={m.confidence} />
                )}
                {isAssistant && m.confidenceReason && (
                  <details>
                    <summary>Why this confidence score?</summary>
                    <p>{m.confidenceReason}</p>
                    <small>35% retrieval score and 65% AI grounding check. Verify the cited documents before acting.</small>
                  </details>
                )}
                {refs.length > 0 && (
                  <div className="sources">
                    <small>Retrieved sources</small>
                    {refs.map(item => (
                      <button className="ref-chip" key={item.number} onClick={() => setEvidence(item)}>
                        <FileText size={14}/> [{item.number}] {item.source}{item.page ? " · p. " + item.page : ""}
                      </button>
                    ))}
                  </div>
                )}
                {isAssistant && (
                  <button
                    className="copy-msg-btn"
                    onClick={() => handleCopy(m.text, i)}
                    aria-label="Copy answer"
                    title="Copy answer"
                  >
                    {copiedIdx === i ? (
                      <>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        Copied
                      </>
                    ) : (
                      <>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="9" y="9" width="13" height="13" rx="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                        Copy
                      </>
                    )}
                  </button>
                )}
              </div>
            );
          })}

          {draft && (
            <div className="message assistant">
              <div className="agent-badge" role="status"><Sparkles size={14}/>
                {draft.checking ? "Checking sources" : draft.text ? "Writing answer" : "Searching documents"}
              </div>
              <div className="bubble streaming">{draft.text}</div>
            </div>
          )}
        </div>
      </div>

      {uploadStatus && (
        <div className={`upload-toast upload-toast-${uploadStatus.status}`}>
          {uploadStatus.status === "uploading" && <span className="upload-spinner" />}
          {uploadStatus.status === "success" && <span>✓</span>}
          {uploadStatus.status === "error" && <span>✕</span>}
          <span className="upload-toast-text">
            {uploadStatus.status === "uploading" && `${uploadStatus.filename} · ${uploadStatus.message || "Uploading…"}`}
            {uploadStatus.status === "success" && `${uploadStatus.filename} · ${uploadStatus.message}`}
            {uploadStatus.status === "error" && `${uploadStatus.filename} · ${uploadStatus.message || "Upload failed"}`}
          </span>
        </div>
      )}

      <form className="input-bar" onSubmit={handleSubmit}>
        <div className="attach-wrap" ref={attachMenuRef}>
          <button
            type="button"
            className="attach-btn"
            onClick={() => setAttachOpen((v) => !v)}
            disabled={loading || uploadStatus?.status === "uploading"}
            aria-label="Attach document"
            title="Attach document"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>

          {attachOpen && (
            <div className="attach-menu">
              <button
                type="button"
                className="attach-menu-item"
                onClick={() => fileInputRef.current?.click()}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                Upload document
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.txt"
            style={{ display: "none" }}
            onChange={(e) => {
              handleAttachFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        <div className="input-field-wrap">
          <input
            ref={inputRef}
            type="text"
            aria-label="Ask Copilot"
            maxLength={4000}
            placeholder={listening ? "Listening..." : messages.length ? "Ask a follow-up…" : "Ask about your documents…"}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading}
            autoFocus
          />
          {micSupported && (
            <button
              type="button"
              className={`mic-btn-inline ${listening ? "listening" : ""}`}
              onClick={toggleMic}
              disabled={loading}
              aria-label={listening ? "Stop listening" : "Start voice input"}
              title={listening ? "Listening… click to stop" : "Voice input"}
            >
              {listening ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="5" y="5" width="14" height="14" rx="2" />
                </svg>
              ) : (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" y1="19" x2="12" y2="23" />
                  <line x1="8" y1="23" x2="16" y2="23" />
                </svg>
              )}
            </button>
          )}
        </div>
        {loading ? <button type="button" onClick={onStop} aria-label="Stop response"><Square size={15} fill="currentColor"/></button> :
          <button type="submit" disabled={!input.trim()} aria-label="Send"><ArrowUp size={20}/></button>}
      </form>
      <div className="context-note">{loading && !draft ? "Answer in progress in another chat" :
        "Uses up to 4 previous exchanges in this chat. Verify important details in the sources."}</div>
    </div>
  );
}
