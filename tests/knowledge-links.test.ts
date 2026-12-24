import test from 'node:test';
import assert from 'node:assert/strict';
import type { App, TFile } from 'obsidian';
import { knowledgeIndex, readingLinks, neighbors, projectBacklinks } from '../src/knowledge-links';
import { isHistorical, knowledgeWarnings } from '../src/knowledge-health';

const p = 'Notes/Projects/Studio.md',
  d = 'Notes/Docs/Foo/Guide.md',
  a = 'Notes/Plans/New.md',
  w = 'Notes/Research/Source.md',
  old = 'Notes/Docs/Previous.md',
  unknown = 'Notes/Docs/Waiting.md',
  task = 'Tasks/Task.md',
  log = 'Codex-Sessions/Conversation.md';
function host() {
  const files = [p, d, a, w, old, task, log, unknown].map((path) => ({
    path,
    basename: path.split('/').pop()!.slice(0, -3),
    extension: 'md',
  }));
  const meta: Record<string, Record<string, unknown>> = {
    [d]: {
      projects: ['[[Studio]]'],
      review_state: 'needs_review',
      reviewed: '2026-12-21',
      sources: ['[[Previous]]', '[[Missing]]'],
    },
    [a]: { status: 'draft', supersedes: ['[[Guide]]'] },
    [old]: { status: 'superseded' },
    [p]: {},
    [w]: { reviewed: '2005-01-01' },
  };
  const app = {
    vault: { getMarkdownFiles: () => files },
    metadataCache: {
      resolvedLinks: {
        [p]: { [d]: 1, [p]: 1, [task]: 1 },
        [d]: { [p]: 2, [a]: 1, [old]: 1, [log]: 2 },
        [w]: { [a]: 1 },
        [old]: { [a]: 1 },
      },
      unresolvedLinks: { [d]: { Missing: 1 } },
      getFileCache: (f: TFile) => (meta[f.path] ? { frontmatter: meta[f.path] } : null),
      getFirstLinkpathDest: (s: string) => files.find((x) => x.basename === s) ?? null,
    },
  } as unknown as App;
  return { app, meta, file: (path: string) => files.find((f) => f.path === path) as TFile };
}

test('Knowledge separates direction, distinct notes, depth and historical scope', () => {
  const { app } = host(),
    index = knowledgeIndex(app, false);
  assert.equal(index.unparsed, 1);
  assert.deepEqual([...index.documents.keys()], [p, d, a, w]);
  assert.deepEqual(neighbors(index, d), new Set([p, a]));
  const one = readingLinks(index, d, false);
  assert.deepEqual(one.incoming, [p, a]);
  assert.deepEqual(one.outgoing, [p, a]);
  assert.deepEqual(one.secondLevel(), [w]);
  assert.equal(index.documents.has(old), false);
  const all = knowledgeIndex(app, true);
  assert.equal(all.documents.size, 5);
  assert.deepEqual(readingLinks(all, d, false).direct, [p, a]);
  assert.deepEqual(readingLinks(all, d, true).direct, [p, a, old]);
});
test('Metadata signals identify review candidates, with no time-based verdicts', () => {
  const { app, file } = host();
  assert.deepEqual(knowledgeWarnings(app, file(w)), []);
  assert.deepEqual(knowledgeWarnings(app, file(old)), []);
  assert.deepEqual(knowledgeWarnings(app, file(d)), [
    '已标记待核对',
    '有 1 个未解析的链接',
    '引用了历史依据',
    '依据链接未解析',
  ]);
  assert.deepEqual(knowledgeWarnings(app, file(a)), ['被替代资料仍在普通视图中']);
  for (const meta of [
    { archived: true },
    { tags: ['#archived'] },
    { status: 'ARCHIVED' },
    { status: 'superseded' },
  ])
    assert.ok(isHistorical(d, meta));
  assert.ok(isHistorical('Notes/Research/Archive/old.md', {}));
  assert.equal(
    isHistorical('Notes/Plans/archive-rules.md', { status: 'implemented', tags: ['archive-guide'] }),
    false
  );
});

test('Typed links keep distinct anchors, legacy projects and replacement direction, never infer shared tags', () => {
  const { app, file, meta } = host();
  Object.assign(meta[d], {
    type: 'wiki-topic',
    project: '[[Studio|团队]]',
    review_reason: '内容冲突',
    verified_at: '2026-02-09',
    sources: [
      '[[Source#章节甲|标题]]',
      '[章节乙](Source#章节乙)',
      '[[Source#章节甲]]',
      '[[Task]]',
      'https://example.com',
    ],
    related: ['[[New]]'],
    tags: ['shared'],
  });
  meta[old].superseded_by = '[[Guide]]';
  meta[w].tags = ['shared'];
  meta[a].wiki_topic = true;
  const all = knowledgeIndex(app, true);
  const relations = readingLinks(all, d, false);
  assert.equal(all.documents.get(a)?.guide, false, 'Plans remain proposals even with a topic flag');
  assert.equal(all.documents.get(d)?.guide, true);
  assert.equal(relations.projects.length, 1);
  assert.equal(relations.projects[0].path, p);
  assert.deepEqual(
    relations.sources.map((r) => [r.path, r.anchor]),
    [
      [w, '章节甲'],
      [w, '章节乙'],
    ]
  );
  assert.deepEqual(
    relations.related.map((r) => r.path),
    [a]
  );
  assert.deepEqual(
    relations.previous.map((r) => r.path),
    [old]
  );
  assert.deepEqual(
    relations.replacements.map((r) => r.path),
    [a]
  );
  assert.deepEqual(readingLinks(all, w, false).incoming, [d]);
  assert.equal(knowledgeWarnings(app, file(d))[0], '内容冲突');
  delete meta[d].review_state;
  delete meta[d].sources;
  assert.ok(!knowledgeWarnings(app, file(d)).includes('内容冲突'));
  assert.ok(!neighbors(knowledgeIndex(app, true), d).has(w));
});

test('Project fallback only uses resolved, active and unique project cards', () => {
  const { app, meta } = host();
  assert.deepEqual([...projectBacklinks(app)], [[d, ['Studio']]]);
  meta[p].status = 'archived';
  assert.equal(projectBacklinks(app).size, 0);
  delete meta[p].status;
  const duplicate = 'Notes/Projects/Other/Studio.md';
  meta[duplicate] = {};
  const files = app.vault.getMarkdownFiles();
  files.push({ path: duplicate, basename: 'Studio' } as TFile);
  assert.equal(projectBacklinks(app).size, 0);
});
