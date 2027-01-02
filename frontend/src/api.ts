import type { SavedRecord, FlagResponse, PlantGraph, CascadeResult, PlantDocument, UploadJob, ProgressHandler, ChatMessage, AnswerResult, StreamUpdate, JournalInput, JournalEntry } from "./types";
import { postFiles, transfer } from "./upload";
import { historyFor, readAnswer } from "./stream";
import { API_BASE_URL, apiFetch, requestHeaders } from "./session";

function handleAuthFailure(res: {status: number}) {
  if (res.status === 401) {
    window.location.href = "/auth";
  }
}

// ---- Data / Graph / Chat Endpoints (Use standard API_BASE_URL) ----

export async function fetchCascade(nodeId: string, depth = 2): Promise<CascadeResult> {
  const res = await apiFetch(`${API_BASE_URL}/cascade/${encodeURIComponent(nodeId)}?depth=${depth}`);
  handleAuthFailure(res);
  if (!res.ok) throw new Error(`/cascade failed: ${res.status}`);
  return res.json();
}

export async function askBrain(query: string, { n_results = 5, graph_depth = 1 } = {}): Promise<AnswerResult> {
  const res = await apiFetch(`${API_BASE_URL}/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, n_results, graph_depth }),
  });
  handleAuthFailure(res);
  if (!res.ok) throw new Error(`/ask failed: ${res.status}`);
  return res.json();
}

export async function checkHealth(): Promise<{status: string; release: string}> {
  const res = await apiFetch(API_BASE_URL);
  if (!res.ok) throw new Error(`health check failed: ${res.status}`);
  return res.json();
}

export async function fetchFlags(): Promise<FlagResponse> {
  const res = await apiFetch(`${API_BASE_URL}/flags`, {
    signal: AbortSignal.timeout(45000),
  });
  handleAuthFailure(res);
  if (!res.ok) throw new Error(`/flags failed: ${res.status}`);
  return res.json();
}

export async function uploadFiles(files: File[], onProgress: ProgressHandler = () => {}) {
  // During staggered releases, probe before sending bytes. Never replay a POST.
  const probe = await apiFetch(API_BASE_URL + "/uploads", {
    cache: "no-store", signal: AbortSignal.timeout(15000)
  });
  handleAuthFailure(probe);
  if (probe.status === 404) {
    onProgress(null);
    return postFiles(API_BASE_URL + "/upload", files, requestHeaders, handleAuthFailure, 900000);
  }
  if (!probe.ok) throw new Error("Unable to reach the upload service. Please retry.");
  return transfer(API_BASE_URL + "/uploads", files, requestHeaders, handleAuthFailure, onProgress);
}

export async function getUploads(): Promise<UploadJob[]> {
  const res = await apiFetch(API_BASE_URL + "/uploads", {
    cache: "no-store", signal: AbortSignal.timeout(15000)
  });
  handleAuthFailure(res);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error("Unable to check uploads");
  return (await res.json()).results;
}

export async function deleteDocument(filename: string): Promise<unknown> {
  const res = await apiFetch(`${API_BASE_URL}/documents/${encodeURIComponent(filename)}`, {
    method: "DELETE",
  });
  handleAuthFailure(res);
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.detail || `delete failed: ${res.status}`);
  }
  return res.json();
}

export async function fetchGraph(): Promise<PlantGraph> {
  const res = await apiFetch(`${API_BASE_URL}/graph`, {
    signal: AbortSignal.timeout(45000),
  });
  handleAuthFailure(res);
  if (!res.ok) throw new Error(`/graph failed: ${res.status}`);
  return res.json();
}

export async function fetchDocuments(): Promise<{documents: PlantDocument[]}> {
  const res = await apiFetch(`${API_BASE_URL}/documents`, {
    signal: AbortSignal.timeout(45000),
  });
  handleAuthFailure(res);
  if (!res.ok) throw new Error(`/documents failed: ${res.status}`);
  return res.json();
}

export async function streamBrain(query: string, messages: ChatMessage[], signal: AbortSignal, update: StreamUpdate) {
  const response = await apiFetch(API_BASE_URL + "/ask/stream", {
    method: "POST", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, history: historyFor(messages) }),
  });
  handleAuthFailure(response);
  if (response.status === 429) throw new Error("Please retry in " + response.headers.get("Retry-After") + " seconds.");
  if (!response.ok) throw new Error("Unable to start an answer. Please try again.");
  return readAnswer(response.body, update);
}

export async function fetchPdf(name: string, signal: AbortSignal) {
  const response = await apiFetch(API_BASE_URL + "/files/" + encodeURIComponent(name),
    { signal });
  handleAuthFailure(response);
  if (!response.ok || !response.headers.get("Content-Type")?.startsWith("application/pdf")) {
    throw new Error("This PDF is unavailable. It may have been removed.");
  }
  return response.blob();
}

export async function downloadRecord(name: string) {
  const res = await apiFetch(API_BASE_URL + "/files/" + encodeURIComponent(name));
  handleAuthFailure(res);
  if (!res.ok) throw new Error("Document unavailable");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await res.blob());
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export async function reindexDocument(name: string): Promise<{status: string}> {
  const response = await apiFetch(API_BASE_URL + "/documents/" + encodeURIComponent(name) + "/reindex",
    {method:"POST", signal:AbortSignal.timeout(120000)});
  handleAuthFailure(response);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.detail || "Reindex failed. Please retry.");
  }
  return response.json();
}

async function operationsRequest(path: string, payload?: JournalInput | {asset:string; symptom:string}, signal?: AbortSignal) {
  const response = await apiFetch(API_BASE_URL + "/operations" + path, {
    method: payload ? "POST" : "GET", signal,
    headers: { "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  handleAuthFailure(response);
  if (response.status === 429) throw new Error("Retry in " + response.headers.get("Retry-After") + " seconds.");
  if (!response.ok) {
    const { detail } = await response.json().catch(() => ({}));
    const message = Array.isArray(detail) ? detail[0]?.msg : detail;
    throw new Error(message || "Could not access operations records.");
  }
  return response;
}

export async function fetchJournal(): Promise<JournalEntry[]> {
  return (await (await operationsRequest("", undefined, AbortSignal.timeout(45000))).json()).entries;
}

export async function saveRecord<T extends JournalInput>(record: T): Promise<SavedRecord<T>> {
  return (await operationsRequest("", record)).json();
}

export async function analyzeIncident(asset: string, symptom: string, signal: AbortSignal, update: StreamUpdate) {
  const response = await operationsRequest("/analysis", { asset, symptom }, signal);
  return readAnswer(response.body, update);
}
