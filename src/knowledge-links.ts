import type { App } from 'obsidian';
import { fileMetadata, isHistorical, localReference, values } from './knowledge-health';

export type KnowledgeKind = 'project' | 'doc' | 'plan' | 'research';
const fields = ['projects', 'project', 'related', 'sources', 'supersedes', 'superseded_by'] as const;
export interface Reference {
  path: string;
  anchor: string;
  field: (typeof fields)[number];
}
export interface KnowledgeNode {
  guide: boolean;
  references: Reference[];
  summary: string;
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
  Projects: 'project',
  Docs: 'doc',
  Plans: 'plan',
  Research: 'research',
};
export function knowledgeKind(path: string): KnowledgeKind | undefined {
  const parts = path.split('/');
  if (
    parts[0] !== 'Notes' ||
    parts.length < 3 ||
    parts.some((p) => !p || p.startsWith('.')) ||
    !path.endsWith('.md')
  )
    return;
  return Object.prototype.hasOwnProperty.call(folders, parts[1]) ? folders[parts[1]] : undefined;
}

/** Preserve actual directed Markdown links. Never infer edges from shared tags or filenames. */
export function knowledgeIndex(app: App, history: boolean): KnowledgeIndex {
  const documents = new Map<string, KnowledgeNode>();
  const incoming = new Map<string, Set<string>>();
  const outgoing = new Map<string, Set<string>>();
  let unparsed = 0;
  const files = app.vault.getMarkdownFiles();
  for (const file of files) {
    const kind = knowledgeKind(file.path);
    if (!kind) continue;
    const meta = fileMetadata(app, file);
    if (!meta) {
      unparsed++;
      continue;
    }
    const historical = isHistorical(file.path, meta);
    if (historical && !history) continue;
    const title = typeof meta.title === 'string' ? meta.title.trim() : '';
    documents.set(file.path, {
      path: file.path,
      label: title || file.basename,
      kind,
      historical,
      references: [],
      guide: kind === 'doc' && (meta.type === 'wiki-topic' || meta.wiki_topic === true),
      summary: values(meta.summary)[0] || values(meta.description)[0] || '',
    });
    incoming.set(file.path, new Set());
    outgoing.set(file.path, new Set());
  }
  for (const file of files) {
    const path = file.path;
    const node = documents.get(path);
    if (!node) continue;
    const meta = app.metadataCache.getFileCache(file)?.frontmatter;
    for (const field of fields) {
      for (const value of values(meta?.[field])) {
        const link = localReference(value);
        if (!link) continue;
        const target = app.metadataCache.getFirstLinkpathDest(link.ref, path)?.path;
        if (!target || path === target || !documents.has(target)) continue;
        const key = field === 'project' ? 'projects' : field;
        if (node.references.some((r) => r.field === key && r.path === target && r.anchor === link.anchor))
          continue;
        node.references.push({ path: target, anchor: link.anchor, field: key });
        incoming.get(target)!.add(path);
        outgoing.get(path)!.add(target);
      }
    }
    for (const target of Object.keys(app.metadataCache.resolvedLinks[path] ?? {})) {
      if (path === target || !documents.has(target)) continue;
      outgoing.get(path)!.add(target);
      incoming.get(target)!.add(path);
    }
  }
  return { documents, incoming, outgoing, unparsed };
}

/** Project-card links fill missing ownership only. They never create reverse links or override explicit projects. */
export function projectBacklinks(app: App) {
  const names = new Map<string, string | null>();
  for (const file of app.vault.getMarkdownFiles()) {
    if (knowledgeKind(file.path) !== 'project') continue;
    const metadata = fileMetadata(app, file);
    if (!metadata || isHistorical(file.path, metadata)) continue;
    const name = file.basename.normalize('NFC');
    names.set(name, names.has(name) ? null : file.path);
  }
  const byDocument = new Map<string, string[]>();
  for (const [name, path] of names) {
    if (!path) continue;
    for (const target of Object.keys(app.metadataCache.resolvedLinks[path] ?? {})) {
      const kind = knowledgeKind(target);
      if (!kind || kind === 'project') continue;
      const owners = byDocument.get(target) ?? [];
      owners.push(name);
      byDocument.set(target, owners);
    }
  }
  return byDocument;
}

export function neighbors(index: KnowledgeIndex, path: string): Set<string> {
  return new Set([...(index.incoming.get(path) ?? []), ...(index.outgoing.get(path) ?? [])]);
}

export function readingLinks(index: KnowledgeIndex, path: string, history: boolean) {
  const current = index.documents.get(path)!;
  const visible = (p: string) => history || !index.documents.get(p)?.historical;
  const incoming = [...index.incoming.get(path)!].filter(visible);
  const outgoing = [...index.outgoing.get(path)!].filter(visible);
  const direct = [...new Set([...incoming, ...outgoing])];
  const guides = direct.filter((p) => index.documents.get(p)?.guide);
  const related = current.references.filter((r) => r.field === 'related' && visible(r.path));
  for (const target of guides) {
    if (!related.some((r) => r.path === target)) related.push({ field: 'related', path: target, anchor: '' });
  }
  const replacements = current.references.filter((r) => r.field === 'superseded_by');
  const previous = current.references.filter((r) => r.field === 'supersedes');
  for (const source of index.incoming.get(path)!) {
    for (const ref of index.documents.get(source)!.references) {
      if (ref.path !== path || (ref.field !== 'supersedes' && ref.field !== 'superseded_by')) continue;
      const group = ref.field === 'supersedes' ? replacements : previous;
      if (!group.some((r) => r.path === source)) group.push({ field: ref.field, path: source, anchor: '' });
    }
  }
  return {
    incoming,
    outgoing,
    direct,
    related,
    replacements,
    previous,
    projects: current.references.filter(
      (r) => r.field === 'projects' && index.documents.get(r.path)?.kind === 'project'
    ),
    sources: current.references.filter((r) => r.field === 'sources'),
    secondLevel() {
      const seen = new Set([path, ...direct]);
      const result: string[] = [];
      for (const first of direct)
        for (const next of neighbors(index, first)) {
          if (!seen.has(next) && visible(next)) {
            seen.add(next);
            result.push(next);
          }
        }
      return result;
    },
  };
}
