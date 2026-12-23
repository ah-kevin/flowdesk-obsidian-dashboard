import type {App} from 'obsidian';
import {fileMetadata, isHistorical} from './knowledge-health';

export type KnowledgeKind = 'project' | 'doc' | 'plan' | 'research';
export interface KnowledgeNode {
  path: string;
  label: string;
  kind: KnowledgeKind;
  historical: boolean;
}
export interface KnowledgeIndex {
  documents: Map<string, KnowledgeNode>;
  incoming: Map<string, Set<string>>;
  outgoing: Map<string, Set<string>>;
  unparsed: number;
}

const folders: Record<string, KnowledgeKind> = {
  Projects: 'project', Docs: 'doc', Plans: 'plan', Research: 'research',
};
export function knowledgeKind(path: string): KnowledgeKind | undefined {
  const parts = path.split('/');
  if (parts[0] !== 'Notes' || parts.length < 3 || parts.some(p => !p || p.startsWith('.')) || !path.endsWith('.md')) return;
  return Object.prototype.hasOwnProperty.call(folders, parts[1]) ? folders[parts[1]] : undefined;
}

/** Preserve actual directed Markdown links. Never infer edges from shared tags or filenames. */
export function knowledgeIndex(app: App, history: boolean): KnowledgeIndex {
  const documents = new Map<string,KnowledgeNode>();
  const incoming = new Map<string,Set<string>>();
  const outgoing = new Map<string,Set<string>>();
  let unparsed = 0;
  for (const file of app.vault.getMarkdownFiles()) {
    const kind = knowledgeKind(file.path);
    if (!kind) continue;
    const meta = fileMetadata(app, file);
    if (!meta) { unparsed++; continue; }
    const historical = isHistorical(file.path, meta);
    if (historical && !history) continue;
    const title = typeof meta.title === 'string' ? meta.title.trim() : '';
    documents.set(file.path, {path: file.path, label: title || file.basename, kind, historical});
    incoming.set(file.path, new Set());
    outgoing.set(file.path, new Set());
  }
  for (const path of documents.keys()) {
    for (const target of Object.keys(app.metadataCache.resolvedLinks[path] ?? {})) {
      if (path === target || !documents.has(target)) continue;
      outgoing.get(path)!.add(target);
      incoming.get(target)!.add(path);
    }
  }
  return {documents, incoming, outgoing, unparsed};
}

export function neighbors(index: KnowledgeIndex, path: string): Set<string> {
  return new Set([...(index.incoming.get(path) ?? []), ...(index.outgoing.get(path) ?? [])]);
}

export function knowledgeSlice(index: KnowledgeIndex, center: string | null, depth: 1 | 2) {
  const links = new Map<string, Set<string>>();
  const degree = (p: string) => {
    if (!links.has(p)) links.set(p, neighbors(index, p));
    return links.get(p)!.size;
  };
  const order = (a: string, b: string) => degree(b) - degree(a) || a.localeCompare(b, 'zh-CN');
  let paths: string[];
  if (center === null) {
    paths = [...index.documents.keys()].sort(order);
  } else {
    if (!index.documents.has(center)) return {nodes: [], edges: []};
    const first = [...neighbors(index, center)].sort(order);
    const seen = new Set([center, ...first]);
    if (depth === 2) for (const path of first) for (const next of neighbors(index, path)) seen.add(next);
    paths = [...seen];
  }
  const nodes = paths.map(p => index.documents.get(p)!);
  const keys = new Set(paths);
  const edges: {from:string;to:string}[] = [];
  for (const from of paths) for (const to of index.outgoing.get(from) ?? []) {
    if (keys.has(to)) edges.push({from, to});
  }
  return {nodes, edges};
}
