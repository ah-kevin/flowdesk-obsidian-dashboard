import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAtlasDoc, buildDoc, filterDocs, resolveKey, type Frontmatter } from '../src/doc-hub-data.ts';
import { knowledgeHome, reviewCandidates } from '../src/knowledge-home.ts';

const note = (name: string, meta: Frontmatter = {}, mtime = 1) => buildDoc(`Notes/Docs/${name}.md`, name, mtime, meta, '')!;
const filter = { kind: 'all', query: '', showSuperseded: false } as const;

test('多种历史标记均可查，非历史草稿和无项目资料照常显示', () => {
  const history = [
    note('group/Archive/h'), note('a', { archived: true }), note('s', { status: 'SUPERSEDED' }),
    note('b', { tags: ['#archived'] }), note('c', { tags: 'x, archived' }), note('d', { status: 'Archived' }),
  ];
  const current = [note('draft', { status: 'draft' }), note('loose'), note('ArchiveLog/a', { tags: ['unarchived'] })];
  const docs = [...history, ...current];
  assert.deepEqual(filterDocs(docs, filter), current);
  assert.deepEqual(filterDocs(docs, { ...filter, showSuperseded: true }), docs);
  assert.deepEqual(knowledgeHome(docs).recent, current);
});

test('主题按篇计数，点入精确筛选，常用文档按置顶和跨项目排序', () => {
  const shared = note('a', { project: '[[Notes/Projects/A#x|Alias]]', projects: ['A', 'B'], tags: ['#db', 'db', 'x'] }, 5);
  const pinned = note('b', { project: 'A', pinned: true, tags: 'db, test' });
  const recent = note('c', { tags: 'db2' }, 8);
  const hidden = note('d', { archived: true, pinned: true, tags: 'test' }, 20);
  const docs = [recent, shared, pinned, hidden];
  const home = knowledgeHome(docs);
  assert.deepEqual(home.projects.map(group => group.name), ['A', 'B']);
  assert.deepEqual(home.topics, [['db', 2]]);
  assert.deepEqual(home.common, [pinned, shared]);
  assert.deepEqual(home.recent, [recent, shared, pinned]);
  assert.equal(home.shared, 1);
  assert.deepEqual(home.sharedProjects.map(group => group.name), ['A', 'B']);
  assert.deepEqual(filterDocs(docs, { ...filter, topic: 'db' }), [shared, pinned]);
  for (const project of ['A', 'B']) {
    assert.deepEqual(filterDocs(docs, { ...filter, sharedOnly: true, project }), [shared]);
  }
});

test('核对只读当前 Markdown，已回看不消除提示，未回看不产生提示', () => {
  const reviewed = note('r', { reviewed: '2026-12-20', pinned: true });
  const pending = note('p');
  const historic = note('h', { status: 'archived' });
  const atlas = buildAtlasDoc({ collection: 'a', title: 'A', project: 'X', entryPath: 'a.html', pages: [], searchText: '', mtime: 5 });
  const calls: string[] = [];
  const result = reviewCandidates([reviewed, pending, historic, atlas], doc => {
    calls.push(doc.path);
    return doc === reviewed ? ['依据链接未解析', '已标记待核对'] : [];
  });
  assert.deepEqual(calls, [reviewed.path, pending.path]);
  assert.deepEqual([...result], [[reviewed.path, ['依据链接未解析', '已标记待核对']]]);
  assert.deepEqual(resolveKey('0', false, false), { type: 'tab', tab: 'home' });
  assert.deepEqual(resolveKey('4', false, false), { type: 'tab', tab: 'review' });
  assert.equal(resolveKey('4', true, false), null);
});

test('图集跟随清单主文档归档，缺少主文档的图集仍可从默认视图访问', () => {
  const collection = { collection: 'images', project: 'A', title: 'Illustrations', entryPath: 'i.html', pages: [], searchText: '', mtime: 1 };
  const free = buildAtlasDoc(collection);
  const archived = buildAtlasDoc({ ...collection, documentPath: 'Notes/Docs/Archive/x.md' });
  const replaced = buildAtlasDoc({ ...collection, documentPath: 'Notes/Plans/v1.md', sourceMeta: { status: 'superseded' } });
  const docs = [free, archived, replaced];
  assert.deepEqual(filterDocs(docs, filter), [free]);
  assert.deepEqual(filterDocs(docs, { ...filter, showSuperseded: true }), docs);
});
