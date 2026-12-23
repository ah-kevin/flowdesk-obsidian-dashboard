import { groupByProject, isHidden, UNLINKED_PROJECT, type DocHubDoc } from './doc-hub-data';

/** 首页只推荐当前 Markdown。图集仍由类型筛选、搜索、项目和常驻视图提供完整操作。 */
export function knowledgeHome(docs: DocHubDoc[]) {
  const current = docs.filter(doc => !doc.atlas && !isHidden(doc)).sort((a, b) => b.mtime - a.mtime);
  const projects = groupByProject(current).filter(group => group.name !== UNLINKED_PROJECT);
  const topics = new Map<string, number>();
  for (const doc of current) {
    for (const tag of doc.topics ?? []) topics.set(tag, (topics.get(tag) ?? 0) + 1);
  }
  const common = current.filter(doc => doc.pinned || doc.projects.length > 1)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.projects.length - a.projects.length || b.mtime - a.mtime);
  const shared = current.filter(doc => doc.projects.length > 1);
  return {
    projects: projects.slice(0, 4),
    topics: [...topics].filter(([, count]) => count > 1)
      .sort(([a, n], [b, m]) => m - n || a.localeCompare(b)).slice(0, 8),
    common: common.slice(0, 4),
    recent: current.slice(0, 5),
    shared: shared.length,
    sharedProjects: groupByProject(shared).slice(0, 6),
  };
}

/** 已回看只记个人阅读进度，不能消除来源核对提示。 */
export function reviewCandidates(docs: DocHubDoc[], warnings: (doc: DocHubDoc) => string[]) {
  const candidates = new Map<string, string[]>();
  for (const doc of docs) {
    if (doc.atlas || isHidden(doc)) continue;
    const reasons = warnings(doc);
    if (reasons.length) candidates.set(doc.path, reasons);
  }
  return candidates;
}
