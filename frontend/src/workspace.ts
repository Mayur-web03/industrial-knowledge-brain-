import type { RiskFlag, PlantGraph, PlantDocument } from "./types";
export function workspace(graph: PlantGraph, records: PlantDocument[], flags: RiskFlag[]) {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const neighbors = new Map(graph.nodes.map(n => [n.id, new Set<string>()]));
  const edges = (graph.edges ?? graph.links ?? []).filter(e =>
    nodes.has(e.source) && nodes.has(e.target));
  for (const { source, target } of edges) {
    neighbors.get(source)!.add(target);
    neighbors.get(target)!.add(source);
  }
  const related = (id: string, type: string) => [...(neighbors.get(id) ?? [])]
    .filter(other => nodes.get(other)!.type?.toLowerCase() === type).sort();
  const docs = records.map(d => ({
    ...d, category: d.category || "General",
    assets: related(d.filename, "equipment"),
    procedures: related(d.filename, "procedure"),
  })).sort((a,b) => (b.upload_date || "").localeCompare(a.upload_date || ""));
  const byName = new Map(docs.map(d => [d.filename, d]));
  const assets = [...nodes.values()].filter(n => n.type?.toLowerCase() === "equipment").map(n => {
    const files = (related(n.id, "document").map(id => byName.get(id)).filter(Boolean) as typeof docs)
      .sort((a,b) => (b.upload_date || "").localeCompare(a.upload_date || ""));
    const procedures = [...new Set([...related(n.id, "procedure"), ...files.flatMap(d => d.procedures)])];
    const peers = new Set([...related(n.id, "equipment"), ...files.flatMap(d => d.assets)]);
    peers.delete(n.id);
    return { id: n.id, files, procedures, peers: [...peers].sort(),
      alerts: flags.filter(f => f.equipment === n.id) };
  }).sort((a,b) => b.alerts.length - a.alerts.length || b.files.length - a.files.length || a.id.localeCompare(b.id));
  return { docs, assets, flags, nodes, edges, neighbors };
}

export function activity(docs: Pick<PlantDocument, "upload_date">[], days: number, now = new Date()) {
  const day = 86400000;
  const end = Math.floor(now.getTime() / day);
  const values = Array.from({length: days}, (_, i) => ({
    date: new Date((end - days + 1 + i) * day).toISOString().slice(0,10), count: 0,
  }));
  for (const d of docs) {
    const i = days - 1 + Math.floor(Date.parse(d.upload_date) / day) - end;
    if (values[i]) values[i].count++;
  }
  return values;
}

export function pathBetween(neighbors: ReadonlyMap<string | null, Set<string>>, start: string | null, end: string): string[] {
  if (!neighbors.has(start) || !neighbors.has(end)) return [];
  const parent = new Map<string | null, string | null>([[start, null]]);
  const queue = [start];
  for (const id of queue) {
    if (id === end) {
      const path = [];
      for (let n: string | null = id; n !== null; n = parent.get(n)!) path.push(n);
      return path.reverse();
    }
    for (const next of neighbors.get(id)!) {
      if (parent.has(next)) continue;
      parent.set(next, id);
      queue.push(next);
    }
  }
  return [];
}
