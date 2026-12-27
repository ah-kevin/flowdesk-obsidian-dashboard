const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const normalize = (text) =>
  String(text || '')
    .normalize('NFC')
    .toLowerCase();
const uniq = (values) => [...new Set(values)];
const split = (ref) => {
  const position = ref.indexOf('#');
  return position < 0
    ? { path: ref, heading: '' }
    : { path: ref.slice(0, position), heading: ref.slice(position + 1) };
};
const projectName = (note) => note.path.split('/').at(-1).slice(0, -3).normalize('NFC');
const label = (note) =>
  note.topic ? '主题导读' : { project: '项目卡', plan: '方案', doc: '文档', research: '调研' }[note.kind];
function buildLibrary(documents) {
  const records = new Map(documents.map((note) => [note.path, note]));
  const active = documents.filter((note) => !note.historical);
  const projects = new Map();
  const references = new Map();
  const getProject = (name) => {
    if (!projects.has(name))
      projects.set(name, { name, card: null, docs: [], topics: [], related: new Set() });
    return projects.get(name);
  };
  for (const note of active) {
    if (note.kind !== 'project') continue;
    const project = getProject(projectName(note));
    // A basename collision must not silently choose the first project note.
    if (project.card || project.ambiguous) {
      project.card = null;
      project.ambiguous = true;
    } else project.card = note;
  }
  for (const note of documents) {
    for (const ref of note.links) {
      const target = split(ref).path;
      if (!records.has(target) || target === note.path) continue;
      if (!references.has(target)) references.set(target, new Set());
      references.get(target).add(note);
    }
  }
  const memberships = new Map();
  for (const note of active) {
    const inbound = [...(references.get(note.path) || [])].filter(
      (x) => x.kind === 'project' && !x.historical
    );
    if (note.kind === 'project') {
      const space = projects.get(projectName(note));
      for (const ref of note.links) {
        const target = records.get(split(ref).path);
        if (target?.kind === 'project' && !target.historical && target.path !== note.path)
          space.related.add(target);
      }
      continue;
    }
    const names = note.projects.length
      ? note.projects
      : inbound.filter((project) => !projects.get(projectName(project))?.ambiguous).map(projectName);
    memberships.set(note.path, uniq(names));
    for (const name of memberships.get(note.path)) {
      const space = getProject(name);
      space.docs.push(note);
      if (note.topic) space.topics.push(note);
    }
  }
  const indexed = [...projects.values()].sort(
    (a, b) =>
      b.docs.length - a.docs.length ||
      (b.docs[0]?.mtime || 0) - (a.docs[0]?.mtime || 0) ||
      collator.compare(a.name, b.name)
  );
  const current = active.filter((n) => n.kind !== 'project');
  const topics = current.filter((n) => n.topic);
  const recommended = (rows) =>
    [...rows].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.topic) - Number(a.topic) || b.mtime - a.mtime
    );
  const pending = current
    .filter((n) => n.findings?.length || n.warnings.length)
    .sort((a, b) => Number(!!b.reviewReason) - Number(!!a.reviewReason) || b.mtime - a.mtime);
  const history = documents.filter((n) => n.historical);
  const refsOf = (note, includeHistory = false) => {
    const incoming = [...(references.get(note.path) || [])].filter((n) => includeHistory || !n.historical);
    const outgoing = uniq(
      note.links
        .map((ref) => records.get(split(ref).path))
        .filter((n) => n && n.path !== note.path && (includeHistory || !n.historical))
    );
    return { incoming, outgoing };
  };
  const members = (note) => memberships.get(note.path) || note.projects;
  const relatedTo = (note) => {
    const { incoming, outgoing } = refsOf(note);
    const explicit = uniq(
      note.related
        .map((ref) => records.get(split(ref).path))
        .filter((n) => n && !n.historical && n.path !== note.path)
    );
    const cited = note.sources.map((s) => split(s).path);
    const others = uniq([...incoming, ...outgoing]).filter(
      (n) => n.topic && !explicit.includes(n) && !cited.includes(n.path)
    );
    return [...explicit, ...others];
  };
  return {
    records,
    active,
    current,
    topics,
    pending,
    history,
    projects,
    indexed,
    refsOf,
    members,
    relatedTo,
    recommended,
  };
}
function filtered(records, terms) {
  const keys = normalize(terms).trim().split(/\s+/).filter(Boolean);
  if (!keys.length) return records;
  return records
    .filter((n) => {
      const s = normalize(
        [n.title, n.path, n.summary, n.reviewReason, ...(n.aliases || []), ...n.tags, ...n.projects].join(' ')
      );
      return keys.every((k) => s.includes(k));
    })
    .sort(
      (a, b) =>
        Number(normalize(b.title).includes(keys.join(' '))) -
          Number(normalize(a.title).includes(keys.join(' '))) || Number(b.topic) - Number(a.topic)
    );
}
function headingFor(headings, name) {
  const key = normalize(name).trim();
  if (!key) return null;
  const matches = headings.filter((h) =>
    [h.text, ...(h.aliases || [])].some((text) => normalize(text) === key)
  );
  if (matches.length) return matches.length === 1 ? matches[0] : null;
  const slugs = headings.filter(
    (h) =>
      normalize(h.text)
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s+/gu, '-') === key
  );
  return slugs.length === 1 ? slugs[0] : null;
}
function sectionText(doc, heading, extract) {
  const start = heading ? headingFor(doc.headings, heading) : null;
  if (heading && !start) return null;
  const container = extract(doc.html);
  if (start?.level === 0) {
    if (!/^knowledge-anchor-\d+$/u.test(start.id)) return null;
    const anchor = container.querySelector('#' + start.id);
    if (!anchor) return null;
    const row = anchor.closest('tr, li') || anchor.parentElement;
    const block = row?.textContent?.trim() ? row : row?.nextElementSibling;
    const text = (block?.innerText || block?.textContent || '').trim();
    return text.length > 1200 ? text.slice(0, 1200) + '…' : text;
  }
  const list = Array.from(container.children);
  const i = start ? list.findIndex((n) => n.id === start.id) : 0;
  if (i < 0) return null;
  let j = i + 1;
  while (
    j < list.length &&
    (!start || !/^H[1-6]$/u.test(list[j].tagName) || Number(list[j].tagName[1]) > start.level)
  )
    j++;
  const text = list
    .slice(i, j)
    .map((n) => n.innerText || n.textContent)
    .join('\n\n')
    .trim();
  return text.length > 1200 ? text.slice(0, 1200) + '…' : text;
}
const graphFields = ['mode', 'root', 'node', 'depth', 'flags', 'hide'];
function toURL(route) {
  const params = new URLSearchParams();
  if (route.path) params.set('path', route.path);
  else if (route.page !== 'home') params.set('view', route.page);
  for (const k of ['project', 'heading', 'category', 'query', 'tag']) {
    if (route[k]) params.set(k, route[k]);
  }
  if (route.page === 'space' && route.combined) params.set('scope', 'combined');
  if (route.page === 'graph') {
    for (const k of graphFields) if (route[k]) params.set(k, route[k]);
  }
  const qs = params.toString();
  return '/knowledge' + (qs ? '?' + qs : '');
}
function routeFrom(query) {
  const args = new URLSearchParams(query);
  const path = args.get('path') || '';
  const view = args.get('view');
  const page = path
    ? 'note'
    : ['topics', 'library', 'review', 'saved', 'projects', 'space', 'history', 'graph'].includes(view)
      ? view
      : 'home';
  return {
    page,
    path,
    ...(page === 'space' && args.get('scope') === 'combined' && { combined: true }),
    ...(page === 'graph' && Object.fromEntries(graphFields.map(k => [k, args.get(k) || '']))),
    ...Object.fromEntries(
      ['project', 'heading', 'category', 'query', 'tag'].map((k) => [k, args.get(k) || ''])
    ),
  };
}

export { buildLibrary, filtered, label, projectName, split, uniq, headingFor, sectionText, toURL, routeFrom };
