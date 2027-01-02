import type { workspace } from "./workspace";

export interface Profile {
  user_id: number;
  email: string;
  industry_name: string;
  industry_code: string;
  role: string;
}

export interface RiskFlag {
  equipment: string;
  related_incident: string;
  shared_context?: string[] | string;
  reason?: string;
  severity?: string;
}
export type FlagResponse = { flags: RiskFlag[] };
export interface PlantNode {
  id: string;
  type?: string;
  node_type?: string;
  category?: string;
  label_type?: string;
  kind?: string;
}
export interface PlantEdge {
  source: string;
  target: string;
  relation?: string;
  type?: string;
  source_doc?: string;
}
export interface PlantGraph { nodes: PlantNode[]; links?: PlantEdge[]; edges?: PlantEdge[] }
export interface CascadeResult {
  root: string;
  found: boolean;
  total_affected: number;
  levels: string[][];
  explanation: { from: string; to: string; depth: number; reason: string }[];
}
export interface PlantDocument {
  filename: string;
  size: number;
  category: string;
  status: string;
  upload_date: string;
}
export interface UploadJob {
  id?: string;
  filename: string;
  status: string;
  message?: string;
  percent?: number;
}
export type UploadResult = { results: UploadJob[] };
export type ProgressHandler = (percent: number | null) => void;
export type CheckAuth = (response: {status: number}) => void;

export interface Citation {
  source: string;
  number?: number;
  page?: number;
  excerpt?: string;
  unavailable?: boolean;
  source_date?: string;
}
export interface ComplianceGap { procedure: string; equipment: string; requirement: string; gap: string }
export interface ChatMessage {
  role: string;
  text: string;
  error?: boolean;
  sources?: string[];
  citations?: Citation[];
  confidence?: number;
  confidenceReason?: string;
  compliance_gaps?: ComplianceGap[];
}
export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}
export interface ChatDraft { sessionId: string; text: string; checking?: boolean }
export interface AnswerResult {
  type: "done";
  answer: string;
  sources?: string[];
  citations?: Citation[];
  confidence?: number;
  confidence_reason?: string;
  compliance_gaps?: ComplianceGap[];
  entry?: Investigation;
}
export type StreamUpdate = (event: { type: string; text?: string }) => void;

export interface Reading {
  kind: "reading";
  metric: string;
  value: number;
  threshold: number;
  observed: string;
}
export interface Review {
  kind: "review";
  check: "procedure" | "service" | "index";
  state: string;
  owner: string;
  due: string;
  note: string;
  source: string;
}
export interface Lesson {
  kind: "lesson";
  title: string;
  finding: string;
  action: string;
  source: string;
  analysis_id?: number | null;
  verified: boolean;
}
// HTML number controls submit strings. The API normalizes them on save.
type ReadingInput = Omit<Reading, "value" | "threshold"> & {
  value: string | number;
  threshold: string | number;
};
export type JournalInput = { asset: string } & (ReadingInput | Review | Lesson);
export type SavedRecord<T extends JournalInput> = Extract<JournalEntry, {kind: T["kind"]}>;
export interface EntryMeta { id: number; created: string; author: number; asset: string; source_date?: string }
export interface Investigation extends EntryMeta {
  kind: "analysis";
  symptom: string;
  answer: string;
  citations: Citation[];
}
export type JournalEntry = ((Reading | Review | Lesson) & EntryMeta) | Investigation;
export type WorkspaceData = ReturnType<typeof workspace>;
export type LessonFocus = { analysis?: number; lesson?: number; asset?: string };
export type WorkspaceView = "overview" | "documents" | "assets" | "maintenance" | "analysis" | "compliance" | "lessons";
export type AppView = WorkspaceView | "chat" | "graph" | "flagged";
export interface NavigateView {
  (view: AppView): void;
  (view: "lessons", focus: LessonFocus): void;
  (view: Exclude<AppView, "lessons">, focus: string): void;
}
export interface PanelProps<F = string> {
  data: WorkspaceData;
  entries: JournalEntry[];
  focus: F;
  go: NavigateView;
  preview: (doc: Pick<PlantDocument, "filename">) => void;
  refresh: () => Promise<void>;
  busy: boolean;
  add: (entry: JournalEntry) => void;
  save: <T extends JournalInput>(record: T) => Promise<SavedRecord<T> | undefined>;
}
