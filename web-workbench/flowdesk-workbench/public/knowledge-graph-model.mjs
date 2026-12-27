import { projectName, split } from './knowledge-model.mjs';

function graphNode(note, library, pending, components) {
  const roles = note.portfolio?.roles ?? [];
  const engineering = !roles.includes('product') &&
    (roles.includes('engineering') || components.has(note.path));
  const kind = note.kind === 'project'
    ? (engineering ? 'engineering' : 'project')
    : note.topic ? 'topic' : note.kind;
  return {
    id: note.path, title: note.title, kind, degree: 0, historical: !!note.historical,
    pending: pending.has(note.path) || !!note.findings?.some(f => f.kind === 'review' || f.kind === 'reference'),
    projects: note.kind === 'project' ? [projectName(note)] : [...library.members(note)],
    ...(roles.length && { roles: [...roles] }),
  };
}

// References are already resolved by the index. Never resolve a short name or a free-text link here.
function relationships(library, nodes, mode) {
  const edges = new Map();
  function connect(source, target, kind, ref) {
    if (source === target || !nodes.has(source) || !nodes.has(target)) return;
    const key = JSON.stringify([source, target, kind]);
    if (!edges.has(key)) edges.set(key, { source, target, kind, refs: new Set() });
    edges.get(key).refs.add(ref);
  }
  const card = name => library.projects.get(name)?.card?.path;
  // Register inherited membership before processing card references, regardless of file order.
  if (mode !== 'impact') {
    for (const node of nodes.values()) {
      if (library.records.get(node.id).kind === 'project') continue;
      for (const name of node.projects) connect(card(name), node.id, 'membership', node.id);
    }
  }
  for (const node of nodes.values()) {
    const doc = library.records.get(node.id);
    const scope = doc.portfolio;
    if (mode !== 'impact' && doc.kind === 'project' && scope && card(projectName(doc)) === doc.path) {
      for (const member of scope.members) connect(doc.path, card(member), 'component', card(member));
      for (const name of scope.references) connect(doc.path, card(name), 'reference', card(name));
      for (const ref of scope.rules) connect(doc.path, split(ref).path, 'rule', ref);
    }
    if (mode === 'project') continue;
    const explicit = new Set();
    const cardLinks = new Set(doc.bodyLinks ?? []);
    if (scope) {
      for (const name of [...scope.members, ...scope.references]) explicit.add(card(name));
      for (const ref of scope.rules) explicit.add(ref);
    }
    for (const [field, kind] of [['sources', 'source'], ['related', 'related'],
      ['supersedes', 'supersedes'], ['superseded_by', 'supersedes']]) {
      for (const ref of doc[field] ?? []) {
        const target = split(ref).path;
        if (field === 'superseded_by') connect(target, doc.path, kind, ref);
        else connect(doc.path, target, kind, ref);
        explicit.add(ref);
      }
    }
    for (const ref of doc.links ?? []) {
      const target = split(ref).path;
      if (explicit.has(ref)) continue;
      if (doc.kind === 'project' || library.records.get(target)?.kind === 'project') {
        if (!cardLinks.has(ref)) continue;
        // A card backlink can already be the sole evidence of inferred membership.
        const destination = library.records.get(target);
        if (mode !== 'impact' && !destination?.projects.length &&
          edges.has(JSON.stringify([doc.path, target, 'membership']))) continue;
      }
      connect(doc.path, target, 'link', ref);
    }
  }
  return [...edges.values()].map(edge => ({ ...edge, refs: [...edge.refs] }));
}

function focus(nodes, edges, root, depth, impact) {
  const adjacent = new Map();
  function add(path, neighbor, edge) {
    if (!adjacent.has(path)) adjacent.set(path, []);
    adjacent.get(path).push({ neighbor, edge });
  }
  for (const edge of edges) {
    add(edge.target, edge.source, edge);
    if (!impact) add(edge.source, edge.target, edge);
  }
  // Walk the registered dependency chain first. Ordinary links can indicate
  // something to inspect, but a clue must never become a propagation step.
  const queue = [root];
  const reached = new Set(queue);
  nodes.get(root).distance = 0;
  if (impact) nodes.get(root).relation = 'root';
  const clues = [];
  for (let i = 0; i < queue.length; i++) {
    const path = queue[i];
    const next = nodes.get(path).distance + 1;
    if (depth > 0 && next > depth) continue;
    for (const { neighbor, edge } of adjacent.get(path) ?? []) {
      if (impact && edge.kind !== 'source') {
        clues.push({ neighbor, next, edge });
        continue;
      }
      if (reached.has(neighbor)) continue;
      reached.add(neighbor);
      nodes.get(neighbor).distance = next;
      if (impact) nodes.get(neighbor).relation = 'dependency';
      queue.push(neighbor);
    }
  }
  if (!impact) return edges.filter(edge => reached.has(edge.source) && reached.has(edge.target));
  // The traversal bounds nodes, not citations. Include cross-links and cycles
  // between reached documents without changing their shortest distance.
  const selected = edges.filter(edge => edge.kind === 'source' &&
    reached.has(edge.source) && reached.has(edge.target));
  for (const { neighbor, next, edge } of clues) {
    if (reached.has(neighbor)) continue;
    const node = nodes.get(neighbor);
    node.distance = Math.min(node.distance ?? Infinity, next);
    node.relation = 'clue';
    selected.push(edge);
  }
  return selected;
}

function retainPaths(nodes, edges, visible) {
  const parent = new Map();
  for (const edge of edges) {
    const from = nodes.get(edge.source);
    const to = nodes.get(edge.target);
    if (from.distance !== to.distance + 1 || parent.has(from.id)) continue;
    if (from.relation === 'clue' || edge.kind === 'source') parent.set(from.id, to.id);
  }
  for (const path of visible) {
    let previous = parent.get(path);
    while (previous && !visible.has(previous)) {
      visible.add(previous);
      previous = parent.get(previous);
    }
  }
  for (const path of visible) {
    const node = nodes.get(path);
    if (!node.pending) node.contextOnly = true;
  }
}

export function candidatesByPath(library, review, project) {
  const names = new Set([project, ...(library.projects.get(project)?.card?.portfolio?.members ?? [])]);
  const result = new Map();
  for (const item of review?.items ?? []) {
    if (!item.target || (project && !(item.subjects ?? [item.project]).some(name => names.has(name)))) continue;
    const path = split(item.target).path;
    if (!result.has(path)) result.set(path, []);
    result.get(path).push(item);
  }
  return result;
}

export function buildGraph(library, review, options = {}) {
  const { mode = 'knowledge', project = '', history = false, types, root = '', depth = 0,
    pendingOnly = false, orphans = false } = options;
  const selectedCard = library.projects.get(project)?.card;
  const components = new Set();
  for (const { card } of library.projects.values()) {
    for (const name of card?.portfolio?.members ?? []) {
      const path = library.projects.get(name)?.card?.path;
      if (path) components.add(path);
    }
  }
  const names = new Set([project, ...(selectedCard?.portfolio?.members ?? [])]);
  const endpoints = new Set();
  if (project && mode === 'project') {
    for (const name of names) {
      const scope = library.projects.get(name)?.card?.portfolio;
      for (const ref of scope?.rules ?? []) endpoints.add(split(ref).path);
      for (const reference of scope?.references ?? []) endpoints.add(library.projects.get(reference)?.card?.path);
    }
  }
  const pending = candidatesByPath(library, review, project);
  const nodes = new Map();
  const included = new Set(types);
  for (const note of library.records.values()) {
    if (note.historical && !history) continue;
    if (project && !endpoints.has(note.path)) {
      if (note.kind === 'project') {
        if (!names.has(projectName(note)) || library.projects.get(projectName(note))?.card !== note) continue;
      } else if (!library.members(note).some(name => names.has(name))) continue;
    }
    const node = graphNode(note, library, pending, components);
    if (types && !included.has(node.kind)) continue;
    nodes.set(node.id, node);
  }
  const impact = mode === 'impact';
  const rootMissing = !!root && !nodes.has(root);
  const rootHistorical = !!library.records.get(root)?.historical;
  const empty = { root, rootMissing, rootHistorical };
  const availableRoots = [...nodes.keys()];
  if (rootMissing) return { ...empty, nodes: [], edges: [], availableRoots };
  let edges = relationships(library, nodes, mode);
  if (root) edges = focus(nodes, edges, root, depth, impact);
  else if (impact) edges = edges.filter(edge => edge.kind === 'source');
  for (const edge of edges) {
    nodes.get(edge.source).degree++;
    nodes.get(edge.target).degree++;
  }
  const visible = new Set();
  for (const node of nodes.values()) {
    if (root && node.distance === undefined) continue;
    if (!root && impact && !node.degree && !node.pending) continue;
    if (orphans && node.degree) continue;
    if (pendingOnly && !node.pending && node.id !== root) continue;
    visible.add(node.id);
  }
  if (impact && root && pendingOnly) retainPaths(nodes, edges, visible);
  edges = edges.filter(edge => visible.has(edge.source) && visible.has(edge.target));
  for (const path of visible) nodes.get(path).degree = 0;
  for (const edge of edges) {
    nodes.get(edge.source).degree++;
    nodes.get(edge.target).degree++;
  }
  return { ...empty, nodes: [...visible].map(path => nodes.get(path)), edges, availableRoots };
}
