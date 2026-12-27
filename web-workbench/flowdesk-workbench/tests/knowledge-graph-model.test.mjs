import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLibrary, routeFrom, toURL } from '../public/knowledge-model.mjs';
import { layout } from '../public/knowledge-graph-layout.mjs';
import { buildGraph } from '../public/knowledge-graph-model.mjs';

const card = name => 'Notes/Projects/' + name + '.md';
const page = name => 'Notes/Docs/' + name + '.md';
const doc = (name, fields = {}) => ({
  path: page(name), title: name, kind: 'doc', projects: ['Web'], findings: [], warnings: [],
  links: [], sources: [], related: [], supersedes: [], superseded_by: [], ...fields,
});
const project = (name, roles = [], overrides = {}) => doc(name, {
  kind: 'project', path: card(name), projects: [],
  portfolio: { name, roles, members: [], references: [], rules: [], ...overrides },
});
const ids = graph => graph.nodes.map(node => node.id).sort();
const kinds = graph => graph.edges.map(edge => edge.kind).sort();
const lookup = (graph, id) => graph.nodes.find(node => node.id === id);
const review = { items: [{ project: 'Web', target: page('Guide') }, { project: 'Other' }] };

test('deep links preserve graph scope and focus without changing the reader URL contract', () => {
  const route = { page: 'graph', mode: 'impact', root: page('方向 & 关系'), project: 'Product',
    depth: '0', node: page('A+B'), flags: 'history,pendingOnly', hide: 'research' };
  const parsed = routeFrom(new URL(toURL(route), 'http://localhost').search);
  for (const key of Object.keys(route)) assert.equal(parsed[key], route[key]);
  assert.equal(toURL({ ...route, page: 'home', project: '' }), '/knowledge');
  assert.equal(routeFrom('?view=graph&path=example.md&root=private').page, 'note');
  assert.equal(routeFrom('?view=graph&path=example.md&root=private').root, undefined);
});

test('layout is repeatable, keeps focus centered and handles isolated or empty views', () => {
  const data = buildGraph(fixture(), review, { root: page('Guide'), depth: 1 });
  const before = structuredClone(data);
  const coords = layout(data);
  assert.deepEqual(coords, layout(data));
  assert.deepEqual(before, data);
  assert.deepEqual(coords[data.nodes.findIndex(n => n.id === data.root)], [0, 0]);
  assert(coords.flat().every(Number.isFinite));
  assert.equal(new Set(coords.map(p => p.join(','))).size, data.nodes.length);
  assert.deepEqual(layout({ nodes: [], edges: [] }), []);
  for (const orphans of [false, true]) {
    const graph = buildGraph(fixture(), review, { orphans });
    const result = layout(graph);
    assert.equal(result.length, graph.nodes.length);
    assert(result.flat().every(Number.isFinite));
  }
});

function fixture() {
  return buildLibrary([
    project('Product', ['product', 'engineering'], { members: ['Web'], references: ['Other'], rules: [card('Other') + '#规则'] }),
    project('Web', [], { members: ['API'] }),
    project('API', ['engineering']), project('Other'),
    doc('Guide', { topic: true, sources: [page('Input') + '#A', page('Input') + '#B', page('Input') + '#A'],
      links: [page('Input') + '#A', page('Input') + '#B', card('Web'), page('Guide'), page('Unavailable')] }),
    doc('Input', { findings: [{ kind: 'unverified' }], sources: [page('Decision')] }),
    doc('Decision', { sources: [page('Guide')] }),
    doc('Mention', { related: [page('Input')], links: [page('Input')] }),
    doc('Unrelated', { links: [page('Mention')] }),
    doc('Clue', { links: [page('Input') + '#A'] }),
    doc('Standalone', { projects: [], findings: [{ kind: 'reference' }] }),
    doc('Historic', { historical: true, superseded_by: [page('Guide')] }),
    doc('External', { projects: ['Other'], links: [page('Input')] }),
    doc('Indirect', { projects: ['API'] }),
  ]);
}

test('product scope includes direct engineering notes and terminal rule and reference cards', () => {
  const library = fixture();
  const graph = buildGraph(library, review, { mode: 'project', project: 'Product' });
  assert.deepEqual(kinds(graph), ['component', ...Array(6).fill('membership'), 'reference', 'rule']);
  assert.equal(lookup(graph, card('Web')).kind, 'engineering');
  assert.deepEqual(lookup(graph, card('Product')).roles, ['product', 'engineering']);
  assert.equal(lookup(graph, card('Product')).kind, 'project');
  assert.equal(lookup(graph, page('Guide')).kind, 'topic');
  assert.deepEqual(lookup(graph, page('Guide')).projects, ['Web']);
  assert.deepEqual(graph.edges.find(edge => edge.kind === 'rule').refs, [card('Other') + '#规则']);
  assert(!lookup(graph, page('External')) && !lookup(graph, card('API')));
  assert(!lookup(graph, page('Indirect')) && !lookup(graph, page('Standalone')));
  assert.equal(graph.edges.reduce((n, edge) => n + 2, 0), graph.nodes.reduce((n, node) => n + node.degree, 0));
  assert.deepEqual(buildGraph(library, review, { project: 'Missing' }).nodes, []);
});

test('resolved references keep sections, direction and type without generic duplicates', () => {
  const library = fixture();
  const graph = buildGraph(library, review, { mode: 'knowledge', project: 'Product' });
  const sources = graph.edges.filter(edge => edge.source === page('Guide') && edge.target === page('Input'));
  assert.deepEqual(sources, [{ source: page('Guide'), target: page('Input'), kind: 'source',
    refs: [page('Input') + '#A', page('Input') + '#B'] }]);
  assert(!graph.edges.some(edge => edge.source === edge.target || edge.target === page('Unavailable')));
  assert(!lookup(graph, card('Other')) && !lookup(graph, page('External')));
  const root = page('Historic');
  const hidden = buildGraph(library, review, { root });
  assert(hidden.rootHistorical && hidden.rootMissing && !hidden.nodes.length);
  const history = buildGraph(library, review, { root, history: true, depth: 1 });
  assert.deepEqual(ids(history), [page('Guide'), root, card('Web')]);
  const revision = history.edges.find(edge => edge.kind === 'supersedes');
  assert.equal(revision.source, page('Guide'));
  assert.equal(revision.target, root);
  assert(buildGraph(library, review, { root: page('Missing') }).rootMissing);
});

test('reverse impact follows sources only, with bounded ordinary clues and no membership propagation', () => {
  const library = fixture();
  const options = { mode: 'impact', project: 'Product', root: page('Input') };
  const all = buildGraph(library, review, options);
  assert.deepEqual(ids(all), ['Clue', 'Decision', 'Guide', 'Input', 'Mention'].map(page));
  assert.equal(lookup(all, page('Guide')).relation, 'dependency');
  assert.equal(lookup(all, page('Decision')).distance, 2);
  assert.equal(lookup(all, page('Mention')).relation, 'clue');
  assert.equal(lookup(all, page('Clue')).relation, 'clue');
  assert.deepEqual(kinds(all), ['link', 'related', 'source', 'source', 'source']);
  const one = buildGraph(library, review, { ...options, depth: 1 });
  assert(!lookup(one, page('Decision')));
  const clues = buildGraph(library, review, { ...options, root: page('Mention') });
  assert.deepEqual(ids(clues), [page('Mention'), page('Unrelated')]);
  const global = buildGraph(library, review, { mode: 'impact' });
  assert.deepEqual(kinds(global), ['source', 'source', 'source']);
  assert(global.availableRoots.includes(page('Mention')));
  assert(global.availableRoots.includes(page('Standalone')));
  assert(lookup(global, page('Standalone')).pending);
  assert(!lookup(global, page('Clue')));
});

test('filters count verified issues and candidate targets only, recomputing visible degrees', () => {
  const library = fixture();
  const pending = buildGraph(library, review, { pendingOnly: true });
  assert.deepEqual(ids(pending), [page('Guide'), page('Standalone')]);
  assert(pending.nodes.every(node => node.degree === 0));
  assert(!lookup(buildGraph(library, review), page('Input')).pending);
  const filtered = buildGraph(library, review, { types: ['topic', 'doc'], orphans: true });
  assert(lookup(filtered, page('Standalone')));
  assert(!lookup(filtered, page('Guide')));
  assert(!buildGraph(library, review, { types: [] }).nodes.length);
  assert(!buildGraph(library, review, { root: page('Guide'), types: ['project'] }).nodes.length);
});

test('card body clues retain anchors but metadata does not become a dependency or widen the scope', () => {
  const anchor = page('Shared') + '#A';
  const library = buildLibrary([
    { ...project('Root', ['product'], { members: ['Web'] }),
      links: [card('Web'), anchor, page('External')], bodyLinks: [card('Web'), anchor, anchor, page('External')] },
    project('Web'), project('Other'),
    doc('Shared', { links: [card('Web'), card('Root')], bodyLinks: [card('Root')] }),
    doc('External', { projects: ['Other'] }),
    doc('Observer', { sources: [card('Root')], links: [card('Root')] }),
  ]);
  const graph = buildGraph(library, {}, { project: 'Root' });
  assert(!lookup(graph, page('External')));
  assert.deepEqual(graph.edges.filter(e => e.kind === 'link').map(e => e.refs), [[anchor], [card('Root')]]);
  const impact = buildGraph(library, {}, { project: 'Root', mode: 'impact', root: page('Shared') });
  assert.equal(lookup(impact, card('Root')).relation, 'clue');
  assert(!lookup(impact, page('Observer')));
  assert.deepEqual(kinds(impact), ['link']);
  assert(!lookup(buildGraph(library, {}, { mode: 'impact', root: card('Web') }), page('Shared')));
});

test('ordinary card links used as fallback ownership are not counted twice in knowledge mode', () => {
  const base = { ...project('Web'), links: [page('Legacy')], bodyLinks: [page('Legacy')] };
  const legacy = doc('Legacy', { projects: [] });
  for (const records of [[base, legacy], [legacy, base]]) {
    const library = buildLibrary(records);
    assert.deepEqual(kinds(buildGraph(library, {})), ['membership']);
    assert.deepEqual(kinds(buildGraph(library, {}, { mode: 'impact', root: page('Legacy') })), ['link']);
  }
});

test('same-layer registered sources and cyclic citations keep their original direction', () => {
  const library = buildLibrary([doc('Origin', { sources: [page('A')] }),
    doc('A', { sources: [page('Origin'), page('B') + '#Rule'] }), doc('B', { sources: [page('Origin')] })]);
  const graph = buildGraph(library, {}, { mode: 'impact', root: page('Origin'), depth: 1 });
  assert.equal(graph.edges.length, 4);
  assert.deepEqual(graph.edges.find(e => e.source === page('A') && e.target === page('B')).refs, [page('B') + '#Rule']);
  assert.equal(lookup(graph, page('Origin')).relation, 'root');
  assert.equal(lookup(graph, page('A')).distance, 1);
});

test('pending focus retains one shortest path per affected note, including terminal clues', () => {
  const library = buildLibrary([doc('Origin'), doc('Bridge', { sources: [page('Origin')] }),
    doc('Parallel', { sources: [page('Origin')] }), doc('Unused', { links: [page('Origin')] }),
    doc('Guide', { sources: [page('Bridge'), page('Parallel')] }),
    doc('Check', { links: [page('Bridge')], findings: [{ kind: 'reference' }] })]);
  const options = { mode: 'impact', root: page('Origin'), pendingOnly: true };
  const graph = buildGraph(library, review, options);
  assert.deepEqual(ids(graph), ['Bridge', 'Check', 'Guide', 'Origin'].map(page));
  assert.deepEqual(kinds(graph), ['link', 'source', 'source']);
  assert.deepEqual(graph.nodes.filter(n => n.contextOnly).map(n => n.id).sort(), [page('Bridge'), page('Origin')]);
  assert.equal(graph.nodes.filter(n => n.pending).length, 2);
  assert.equal(lookup(graph, page('Check')).relation, 'clue');
  assert.equal(lookup(graph, page('Guide')).distance, 2);
  assert.deepEqual(ids(buildGraph(library, review, { ...options, depth: 1 })), [page('Origin')]);
});

test('ambiguous cards and nonexistent portfolio targets cannot manufacture an edge', () => {
  const library = buildLibrary([
    project('A', [], { members: ['Duplicate', 'Unknown'] }),
    project('Duplicate'), { ...project('Duplicate'), path: 'Notes/Projects/sub/Duplicate.md' },
    doc('Orphan', { projects: ['Duplicate'] }),
  ]);
  assert.deepEqual(buildGraph(library, {}, { mode: 'project' }).edges, []);
});
