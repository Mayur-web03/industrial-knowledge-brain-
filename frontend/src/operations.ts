import type { PlantDocument, Citation, Reading, Review, EntryMeta, JournalEntry, WorkspaceData } from "./types";
type Sample = Reading & Pick<EntryMeta, "id" | "asset">;
export interface TrendReport {
  samples: (Sample & {x: number})[];
  state: string;
  latest?: Sample;
  urgent?: boolean;
  crossing?: string;
  fit?: number;
  slope?: number;
  intercept?: number;
  horizon?: number;
}
type ControlAsset = Pick<WorkspaceData["assets"][number], "id" | "procedures" | "files"> & {archived?: boolean};

export const metrics: Record<string, [string,string]> = {
  vibration: ["Vibration", "mm/s"],
  temperature: ["Temperature", "°C"],
  pressure: ["Pressure", "bar"],
};

const DAY = 86400000;
export const today = () => new Date().toISOString().slice(0,10);

// At most one observation per UTC date. A newer entry corrects that day.
export function trend(entries: (JournalEntry | Sample)[], asset: string, metric: string, asOf = today()): TrendReport {
  const daily = new Map<string, Sample>();
  for (const row of entries) {
    if (row.kind !== "reading" || row.metric !== metric || row.asset !== asset || row.observed > asOf) continue;
    if (!daily.has(row.observed) || daily.get(row.observed)!.id < row.id) daily.set(row.observed, row);
  }
  const samples = [...daily.values()].sort((a,b) => a.observed.localeCompare(b.observed)).slice(-12);
  const latest = samples.at(-1);
  if (!latest) return {samples: samples as TrendReport["samples"], state:"No readings"};
  const points = samples.map(r => ({...r, x:(Date.parse(r.observed) - Date.parse(latest.observed)) / DAY}));
  const result = {samples:points, latest, state:"Collect readings"};
  const age = (Date.parse(asOf) - Date.parse(latest.observed)) / DAY;
  if (age > 30) return {...result, state:"Stale readings"};
  if (latest.value >= latest.threshold) return {...result, state:"At or above limit", urgent:true};
  if (points.length < 3) return result;
  const mean = (fn: (point: typeof points[number]) => number) => points.reduce((sum,p) => sum + fn(p),0) / points.length;
  const mx = mean(p => p.x), my = mean(p => p.value);
  const slope = mean(p => (p.x - mx) * (p.value - my)) / mean(p => (p.x - mx) ** 2);
  const intercept = my - slope * mx;
  const variance = mean(p => (p.value - my) ** 2);
  const fit = variance ? 1 - mean(p => (p.value - intercept - slope * p.x) ** 2) / variance : 1;
  const horizon = Math.min(30, -points[0].x);
  const projection = { ...result, slope, fit, horizon, intercept };
  if (age >= horizon) return {...projection,state:"Refresh readings"};
  if (fit < 0.6) return {...projection,state:"Uncertain trend"};
  const days = slope > 0 ? Math.ceil((latest.threshold - intercept) / slope) : Infinity;
  if (days <= age) return {...projection,state:"Refresh readings"};
  if (days > horizon) return {...projection,state:"No crossing in window"};
  const crossing = new Date(Date.parse(latest.observed) + days * DAY).toISOString().slice(0,10);
  return {...projection, crossing, state:"Review forecast", urgent:true};
}

export const checks = {
  procedure:"Procedure reference",
  service:"Service or inspection record",
  index:"Complete indexing",
};

export function controls(assets: ControlAsset[], entries: JournalEntry[]) {
  const register = new Map(assets.map(a => [a.id,a]));
  for (const entry of entries) {
    if (entry.kind === "review" && !register.has(entry.asset)) {
      register.set(entry.asset,{id:entry.asset,archived:true,files:[],procedures:[]});
    }
  }
  return [...register.values()].flatMap(asset => (Object.keys(checks) as (keyof typeof checks)[]).map(check => {
    const files = asset.files;
    const found = {
      procedure:asset.procedures.length > 0,
      service:files.some(d => ["Inspection","Maintenance"].includes(d.category)),
      index:files.length > 0 && files.every(d => d.status === "indexed"),
    }[check];
    const log = entries.filter((r): r is Review & EntryMeta => r.kind === "review" && r.asset === asset.id && r.check === check);
    const review = log[0];
    const stale = !!review?.source && !files.some(f =>
      f.filename === review.source && f.upload_date === review.source_date);
    return {asset,check,found,log,review,stale,overdue:!!review &&
      (review.state !== "reviewed" || !!stale) && review.due < today()};
  }).filter(row => !asset.archived || row.review));
}

export function relatedLessons(entries: JournalEntry[], asset: string, text: string) {
  const words = new Set(text.toLowerCase().match(/[a-z0-9-]{4,}/g) || []);
  return entries.filter(r => r.kind === "lesson").map(r => {
    const content = [r.title,r.finding,r.action].join(" ").toLowerCase();
    return {row:r, score:(r.asset === asset ? 5 : 0) + [...words].filter(w => content.includes(w)).length};
  }).filter(m => m.score > 0).sort((a,b) => b.score - a.score).slice(0,3).map(m => m.row);
}


export function sourceAvailable(item: Citation, docs: Pick<PlantDocument,"filename" | "upload_date">[]) {
  return item.source_date == null || docs.some(d =>
    d.filename === item.source && d.upload_date === item.source_date);
}
