import type { App, TFile } from 'obsidian';

type Metadata = Record<string, unknown>;

export function values(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.flatMap(values);
  return typeof raw === 'string' && raw.trim() ? [raw.trim()] : [];
}

/** Only explicit local links can become reader destinations. */
export function localReference(value: string) {
  const wiki = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(value);
  const markdown = /^\[[^\]]*\]\(<?([^<>]+?)>?\)$/.exec(value);
  let text = wiki?.[1] ?? markdown?.[1];
  if (!text) return;
  if (markdown) {
    try { text = decodeURIComponent(text); }
    catch { return; }
  }
  const [path, ...parts] = text.split('#');
  const ref = path.trim();
  if (!ref || /^[\w+.-]+:|^\/\//.test(ref)) return;
  return {ref, anchor: parts.join('#').trim()};
}

export function isHistorical(path: string, meta: Metadata): boolean {
  const status = String(meta.status ?? '').trim().toLowerCase();
  return status === 'archived' || status === 'superseded' || /(?:^|\/)archive\//i.test(path)
    || String(meta.archived).trim().toLowerCase() === 'true'
    || values(meta.tags).some(tags => tags.split(/[\s,]+/).some(tag => /^#?archived$/i.test(tag)));
}

export function fileMetadata(app: App, file: TFile): Metadata | undefined {
  const cache = app.metadataCache.getFileCache(file);
  if (!cache) return;
  const meta: Metadata = cache.frontmatter ?? {};
  return cache.tags?.some(({tag}) => tag.toLowerCase() === '#archived') ? {...meta, archived: true} : meta;
}

/** Findings are navigation hints. Age, reviewed and file timestamps never establish validity. */
export function knowledgeWarnings(app: App, file: TFile): string[] {
  const meta = fileMetadata(app, file);
  if (!meta) return ['属性暂未解析'];
  if (isHistorical(file.path, meta)) return [];
  const issues = new Set<string>();
  if (meta.review_state === 'needs_review') {
    issues.add(values(meta.review_reason).join(' · ') || '已标记待核对');
  }
  const unresolved = Object.keys(app.metadataCache.unresolvedLinks?.[file.path] ?? {});
  if (unresolved.length) issues.add('有 ' + unresolved.length + ' 个未解析的链接');
  for (const key of ['sources', 'supersedes', 'superseded_by']) {
    for (const value of values(meta[key])) {
      const ref = localReference(value)?.ref;
      if (!ref) continue;
      const target = app.metadataCache.getFirstLinkpathDest(ref, file.path);
      if (!target) {
        issues.add(key === 'sources' ? '依据链接未解析' : '替代关系未解析');
        continue;
      }
      if (target.path === file.path) {
        issues.add('依据或替代关系指向自身');
        continue;
      }
      if (target.extension !== 'md') continue;
      const prior = fileMetadata(app, target);
      if (!prior) continue;
      const history = isHistorical(target.path, prior);
      if (key === 'sources' && history) issues.add('引用了历史依据');
      if (key === 'superseded_by' || (key === 'supersedes' && !history)) issues.add('被替代资料仍在普通视图中');
    }
  }
  return [...issues];
}
