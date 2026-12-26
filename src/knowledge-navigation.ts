import {
  filterDocs,
  groupByProject,
  isHidden,
  UNLINKED_PROJECT,
  type DocHubDoc,
  type DocHubFilter,
  type DocHubTab,
} from './doc-hub-data';

export type ProjectSection = 'topics' | 'docs' | 'review';
export interface KnowledgePage {
  tab: DocHubTab;
  filter: DocHubFilter;
  section: ProjectSection;
  combined?: boolean;
  scroll: number;
  reviewBucket?: 'review' | 'reference' | 'unverified';
}

export function page(
  tab: DocHubTab,
  filter: Partial<DocHubFilter> = {},
  section: ProjectSection = 'topics'
): KnowledgePage {
  return {
    tab,
    filter: { kind: 'all', query: '', showSuperseded: tab === 'history', ...filter },
    section,
    scroll: 0,
  };
}

/** A tag or pinned note can be a reading entry without claiming to be a curated guide. */
export function readingEntries(docs: DocHubDoc[]): DocHubDoc[] {
  return docs
    .filter((doc) => !doc.atlas && !isHidden(doc))
    .sort(
      (a, b) =>
        Number(!!b.guide) - Number(!!a.guide) ||
        Number(b.pinned) - Number(a.pinned) ||
        Number(b.kind === 'doc') - Number(a.kind === 'doc') ||
        b.mtime - a.mtime ||
        a.title.localeCompare(b.title)
    );
}

export function knowledgeSpace(docs: DocHubDoc[], warnings: ReadonlyMap<string, unknown>) {
  const current = docs.filter((doc) => !isHidden(doc)).sort((a, b) => b.mtime - a.mtime);
  const entries = readingEntries(current);
  const guides = entries.filter((doc) => doc.guide);
  const pending = current.filter((doc) => warnings.has(doc.path));
  const projects = groupByProject(current).filter((group) => group.name !== UNLINKED_PROJECT);
  return { current, entries, guides, pending, projects };
}

export function matchingDocs(
  docs: DocHubDoc[],
  { tab, filter }: KnowledgePage,
  warnings: ReadonlyMap<string, unknown>
) {
  const scope = docs.filter((doc) => {
    if (tab === 'history') return isHidden(doc);
    if (tab === 'review') return warnings.has(doc.path) && !isHidden(doc);
    if (tab === 'pinned') return doc.pinned;
    if (tab === 'topics') return !doc.atlas && !isHidden(doc);
    return true;
  });
  const base = filterDocs(scope, { ...filter, project: undefined });
  const projects = groupByProject(base);
  if (filter.project && !projects.some((group) => group.name === filter.project)) {
    projects.push({ name: filter.project, docs: [], latest: 0 });
  }
  const visible = filter.project ? projects.find((group) => group.name === filter.project)!.docs : base;
  return { base, projects, visible };
}

/** One row per source, even for multi-tag guides. All tags remain available through filtering. */
export function readingGroups(docs: DocHubDoc[]) {
  const groups = new Map<string, DocHubDoc[]>();
  for (const doc of readingEntries(docs)) {
    const title = doc.topics?.[0] ? '#' + doc.topics[0] : doc.guide ? '主题导读' : '延伸阅读';
    const items = groups.get(title) ?? [];
    items.push(doc);
    groups.set(title, items);
  }
  return groups;
}
