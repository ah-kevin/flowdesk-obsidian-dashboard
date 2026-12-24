import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAtlasDoc, buildDoc, type Frontmatter } from '../src/doc-hub-data.ts';
import {
  knowledgeSpace,
  matchingDocs,
  page,
  readingEntries,
  readingGroups,
} from '../src/knowledge-navigation.ts';

function note(name: string, meta: Frontmatter = {}, mtime = 1, folder = 'Docs') {
  return buildDoc('Notes/' + folder + '/' + name + '.md', name, mtime, meta, '')!;
}
const warnings = new Map<string, string[]>();

test('导读限定 Docs 和显式标记，类型、布尔、嵌套路径及普通资料分别处理', () => {
  const tagged = note('a/b', { type: 'wiki-topic', tags: ['#one', 'two'] });
  const flag = note('flag', { wiki_topic: true });
  const legacy = note('legacy', { pinned: true, wiki_topic: 'true' }, 5);
  const plan = note('plan', { wiki_topic: true }, 10, 'Plans');
  const research = note('research', { type: 'wiki-topic' }, 15, 'Research');
  const past = note('Archive/old', { type: 'wiki-topic' }, 20);
  const docs = [past, research, plan, legacy, flag, tagged];
  const space = knowledgeSpace(docs, warnings);
  assert.deepEqual(space.guides, [tagged, flag]);
  assert.deepEqual(readingEntries(docs), [tagged, flag, legacy, research, plan]);
  assert.deepEqual([...readingGroups(docs).values()].flat(), [tagged, flag, legacy, research, plan]);
  assert.deepEqual(matchingDocs(docs, page('topics', { topic: 'two' }), warnings).visible, [tagged]);
});

test('跨项目按准确名称展示，历史、无项目、图集不挤占导读，项目资料及核对使用同一范围', () => {
  const shared = note('s', { projects: ['[[Notes/Projects/A|alias]]'], project: 'B', wiki_topic: true });
  const archived = note('gone', { project: 'A', status: 'superseded', wiki_topic: true });
  const other = note('other', { project: 'AA' });
  const solo = note('solo');
  const atlas = buildAtlasDoc({
    collection: 'collection',
    project: 'A',
    title: 'atlas',
    entryPath: 'index.html',
    pages: [],
    searchText: '',
    mtime: 3,
  });
  const docs = [shared, archived, other, solo, atlas];
  const issues = new Map([
    [shared.path, ['查证']],
    [other.path, ['查证']],
  ]);
  assert.deepEqual(
    knowledgeSpace(docs, issues).projects.map((group) => group.name),
    ['A', 'AA', 'B']
  );
  const scoped = matchingDocs(docs, page('space', { project: 'A' }), issues).visible;
  const space = knowledgeSpace(scoped, issues);
  assert.deepEqual(space.current, [atlas, shared]);
  assert.deepEqual(space.entries, [shared]);
  assert.deepEqual(space.pending, [shared]);
  assert.deepEqual(matchingDocs(docs, page('history', { project: 'A' }), issues).visible, [archived]);
  assert.deepEqual(matchingDocs(docs, page('recent', { project: 'A', sharedOnly: true }), issues).visible, [
    shared,
  ]);
  assert.deepEqual(matchingDocs(docs, page('recent', { project: '未关联项目' }), issues).visible, [solo]);
});

test('搜索待核对依据，状态和回看独立，组合筛选无结果时不退到全部项目', () => {
  const meta = {
    review_state: 'needs_review',
    review_reason: ['权限已变', '核对原文'],
    status: 'draft',
    reviewed: '2026-10-01',
    project: 'A',
  };
  const pending = note('pending', meta);
  const reviewed = note('done', { ...meta, review_state: 'ok' });
  assert.equal(pending.status, 'draft');
  assert.equal(pending.reviewReason, '权限已变 · 核对原文');
  assert.equal(reviewed.reviewReason, '');
  const docs = [pending, reviewed];
  const issues = new Map([[pending.path, [pending.reviewReason!]]]);
  assert.deepEqual(matchingDocs(docs, page('review', { query: '核对原文' }), issues).visible, [pending]);
  const results = matchingDocs(docs, page('recent', { project: 'missing', query: '权限已变' }), issues);
  assert.deepEqual(results.base, [pending]);
  assert.deepEqual(results.visible, []);
  assert.equal(results.projects.at(-1)?.name, 'missing');
});
