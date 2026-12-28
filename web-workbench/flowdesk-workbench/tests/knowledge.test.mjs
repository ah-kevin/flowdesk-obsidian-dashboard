import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStore } from '../../flowdesk-review/store.mjs';
import { readKnowledgeIndex, readKnowledgeNote } from '../knowledge.mjs';

const main = 'Notes/Docs/Nested/Current.md';
const policy = 'Notes/Plans/Policy.md';
const archived = 'Notes/Research/Archive/Previous.md';

async function fixture(t) {
  const here = await mkdtemp(join(await realpath(tmpdir()), 'flowdesk-knowledge-'));
  t.after(() => rm(here, { recursive: true, force: true }));
  const vault = join(here, 'vault');
  for (const folder of ['Docs', 'Plans', 'Research', 'Projects']) {
    await mkdir(join(vault, 'Notes', folder), { recursive: true });
  }
  const note = async (path, body) => {
    const dest = join(vault, path);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, body);
    return dest;
  };
  return { here, vault, note };
}

test('only resolved card body links get graph provenance, without changing the general link index', async t => {
  const { vault, note } = await fixture(t);
  const owner = 'Notes/Projects/Owner.md';
  const other = 'Notes/Projects/Other.md';
  await note(owner, '---\ntype: project\n---\n[[Current#Guide]] [[Current#Guide]] [[Missing]]');
  await note(other, '---\ntype: project\n---\n# Scope');
  await note(main, "---\nproject: '[[Owner]]'\n---\n# Guide\n[[Other#Scope]] [[Other#Nonexistent]] [[Policy]]");
  await note(policy, 'Design');
  const { documents } = await readKnowledgeIndex(vault);
  const byPath = new Map(documents.map(doc => [doc.path, doc]));
  assert.deepEqual(byPath.get(owner).bodyLinks, [main + '#Guide']);
  assert.deepEqual(byPath.get(main).bodyLinks, [other + '#Scope']);
  assert.deepEqual(new Set(byPath.get(main).links), new Set([other + '#Scope', policy, owner]));
  assert.equal(byPath.get(other).bodyLinks, undefined);
});

test('indexes recursive knowledge and actual relations while keeping unavailable notes out', async (t) => {
  const { here, vault, note } = await fixture(t);
  await note(
    main,
    `---
title: 当前配置
project: '[[Notes/Projects/Alpha|旧别名]]'
projects: [Beta, Alpha]
type: wiki-topic
status: active
tags: [check, '#shared', check]
pinned: true
review_state: needs_review
review_reason: 核对当前策略
verified_at: 2026-12-28
sources: ['[[Notes/Research/Archive/Previous#旧记录|旧别名]]', '[[Missing]]']
related: ['[关联](../../Plans/Policy.md#Relevant)', '[[Duplicate]]']
supersedes: ['[[Notes/Research/Archive/Previous]]']
---
# 内部标题

用于排查当前配置。 #active

[[Notes/Plans/Policy#Second heading|显示名称]]
[缺失章节](../../Plans/Policy.md#Missing)

\`[[OnlyCode]]\`

~~~md
[[OnlyCode]]
~~~
`
  );
  await note(policy, '---\nwiki_topic: true\n---\n# Policy\n\n## Relevant\n\n## Second heading\n');
  await note(archived, '## 旧记录\n');
  await note('Notes/Projects/Alpha.md', '# Alpha');
  await note('Notes/Plans/Duplicate.md', '# First');
  await note('Notes/Research/Duplicate.md', '# Second');
  await note('Notes/Docs/Tagged.md', '---\nwiki_topic: true\n---\n正文 #archived');
  await note('Notes/Research/Flagged.md', '---\narchived: "true"\n---\n');
  await note('Notes/Plans/Replaced.md', '---\nstatus: superseded\n---\n');
  const outside = await note('Private/Outside.md', 'PRIVATE DATA');
  await note('Notes/Docs/.hidden.md', 'PRIVATE HIDDEN');
  await note('Notes/Docs/.folder/Nested.md', 'PRIVATE HIDDEN');
  await note('Notes/Docs/Unclosed.md', '---\ntitle: unclosed');
  await note('Notes/Research/Bad YAML.md', '---\nsources: [bad\n---\ninvalid');
  await note('Notes/Research/Cyclic YAML.md', '---\nsources: &items [*items]\n---\ninvalid');
  await note('Notes/Research/Invalid Encoding.md', Buffer.from([0xff]));
  await note('Notes/Docs/Other.txt', 'not a knowledge note');
  await writeFile(join(here, 'outside.md'), 'PRIVATE OUTSIDE VAULT');
  await symlink(outside, join(vault, 'Notes/Docs/Alias.md'));
  await symlink(join(vault, 'Private'), join(vault, 'Notes/Plans/Directory Alias'));

  const catalog = await readKnowledgeIndex(vault);
  assert.equal(catalog.source.status, 'degraded');
  assert.equal(catalog.documents.length, 9);
  const docs = new Map(catalog.documents.map((doc) => [doc.path, doc]));
  const document = docs.get(main);
  assert.deepEqual(document, {
    path: main,
    title: '当前配置',
    kind: 'doc',
    status: 'active',
    projects: ['Beta', 'Alpha'],
    tags: ['check', 'shared', 'active'],
    summary: '用于排查当前配置。 #active',
    mtime: document.mtime,
    revision: document.revision,
    pinned: true,
    historical: false,
    topic: true,
    sourceCount: 2,
    sources: [archived + '#旧记录'],
    related: [policy + '#Relevant'],
    supersedes: [archived],
    superseded_by: [],
    links: [
      archived + '#旧记录',
      policy + '#Relevant',
      archived,
      policy + '#Second heading',
      'Notes/Projects/Alpha.md',
    ],
    warnings: ['核对当前策略', '引用了历史依据', '目标文档中找不到对应章节或锚点'],
    findings: [
      { kind: 'review', reason: '核对当前策略' },
      { kind: 'reference', reason: '引用了历史依据', target: archived + '#旧记录' },
      { kind: 'unverified', reason: '短链接无法在知识目录中唯一定位', target: 'Missing.md' },
      { kind: 'unverified', reason: '短链接无法在知识目录中唯一定位', target: 'Duplicate.md' },
      { kind: 'reference', reason: '目标文档中找不到对应章节或锚点', target: policy + '#Missing' },
    ],
    reviewReason: '核对当前策略',
    verifiedAt: '2026-12-28',
  });
  assert.ok(document.mtime > 1000000000000);
  assert.equal(docs.get('Notes/Projects/Alpha.md').kind, 'project');
  assert.equal(docs.get(policy).topic, false);
  assert.equal(docs.get('Notes/Docs/Tagged.md').topic, true);
  for (const history of [
    archived,
    'Notes/Docs/Tagged.md',
    'Notes/Research/Flagged.md',
    'Notes/Plans/Replaced.md',
  ]) {
    assert.equal(docs.get(history).historical, true);
  }
  for (const rejected of [
    'Private/Outside.md',
    '../outside.md',
    outside,
    'Notes/Docs/.hidden.md',
    'Notes/Docs/.folder/Nested.md',
    'Notes/Docs/Other.txt',
    'Notes/Docs/Alias.md',
    'Notes/Plans/Directory Alias/Outside.md',
    'Notes/Docs/Unclosed.md',
    'Notes/Research/Bad YAML.md',
    'Notes/Research/Cyclic YAML.md',
    'Notes/Docs/Nested/../Missing.md',
  ]) {
    assert.equal(await readKnowledgeNote(vault, rejected, catalog), null, rejected);
  }
});

test('rereads indexed Markdown safely and exposes navigation with matching heading IDs', async (t) => {
  const { vault, note } = await fixture(t);
  await note(main, 'Original index contents.');
  await note(policy, '# Policy\n\n## 策略 章节\n\n## Repeated\n\n## Repeated\n');
  const catalog = await readKnowledgeIndex(vault);
  assert.deepEqual(catalog.source, { status: 'ok', at: catalog.source.at });
  assert.equal(catalog.documents.find((doc) => doc.path === main).summary, 'Original index contents.');
  await note(
    main,
    `# 主资料

[[Notes/Plans/Policy#策略 章节|<细节>]] [同页](#主资料) [缺失章节](../../Plans/Policy.md#Missing)
[重复章节](../../Plans/Policy.md#Repeated) [不安全链接](file:///fake/private) [外链](https://example.test)
![远程图](https://example.test/img.png) ![[secret.png]]

<script>window.probe()</script>
`
  );
  const detail = await readKnowledgeNote(vault, main, catalog);
  assert.notEqual(detail.revision, catalog.documents.find((doc) => doc.path === main).revision);
  assert.deepEqual(detail.headings, [{ id: 'knowledge-heading-1', text: '主资料', level: 1 }]);
  assert.match(detail.html, /<h1 id="knowledge-heading-1">主资料<\/h1>/u);
  assert.match(
    detail.html,
    /data-knowledge-path="Notes\/Plans\/Policy\.md" data-knowledge-heading="策略 章节" href="\/knowledge\?path=Notes%2FPlans%2FPolicy\.md&amp;heading=%E7%AD%96%E7%95%A5\+%E7%AB%A0%E8%8A%82">&lt;细节&gt;/u
  );
  assert.match(detail.html, /data-knowledge-heading="主资料"/u);
  assert.match(detail.html, /<a aria-disabled="true">缺失章节<\/a>/u);
  assert.match(detail.html, /<a aria-disabled="true">重复章节<\/a>/u);
  assert.match(detail.html, /\[不安全链接\]\(file:\/\/\/fake\/private\)/u);
  assert.match(detail.html, /href="https:\/\/example.test" target="_blank" rel="noopener noreferrer"/u);
  assert.doesNotMatch(detail.html, /<script|<img|src=|href="file:\/\//u);
  const target = await readKnowledgeNote(vault, policy, catalog);
  assert.ok(
    target.headings.some(
      (heading) => heading.text === '策略 章节' && target.html.includes('id="' + heading.id + '"')
    )
  );
  const outside = await note('Private/Replacement.md', 'PRIVATE');
  await rm(join(vault, main));
  await symlink(outside, join(vault, main));
  assert.equal(await readKnowledgeNote(vault, main, catalog), null);
  await rm(join(vault, 'Notes'), { recursive: true });
  const missing = await readKnowledgeIndex(vault);
  assert.equal(missing.source.status, 'unavailable');
  assert.deepEqual(missing.documents, []);
});

test(
  'the local workbench keeps knowledge under author pairing and forbids cross-origin access',
  { timeout: 10000 },
  async (t) => {
    const { here, vault, note } = await fixture(t);
    await note(main, '# 可读研究');
    const sharedNote = 'Notes/Docs/Shared.md';
    await note(sharedNote, '# 仅这份资料参加评审');
    const dataDir = join(here, 'reviews');
    const store = await createStore({ vaultDir: vault, dataDir });
    const round = await store.create({ title: '受控的访客轮次', paths: [sharedNote], mode: 'snapshot' });
    const invite = await store.issueInvite(round.id, { reviewer: '访客', expiresInHours: 1 });
    const key = 'isolated-fixture-pairing-key';
    const service = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: {
        ...process.env,
        FLOWDESK_STATE_HOME: join(here, 'state'),
        FLOWDESK_WORKBENCH_VAULT: vault,
        FLOWDESK_WORKBENCH_REVIEW_DATA: dataDir,
        FLOWDESK_WORKBENCH_PORT: '0',
        FLOWDESK_WORKBENCH_LAN_HOST: '',
        FLOWDESK_WORKBENCH_REQUIRE_PAIRING: '1',
        FLOWDESK_WORKBENCH_PAIRING_KEY: key,
      },
    });
    t.after(async () => {
      if (service.exitCode !== null || service.signalCode !== null) return;
      const exit = once(service, 'exit');
      service.kill();
      await exit;
    });
    const [ready] = await once(service, 'message', { signal: AbortSignal.timeout(5000) });
    assert.equal(ready.type, 'flowdesk-workbench-ready');
    assert.equal(ready.lanHost, '');
    const origin = 'http://127.0.0.1:' + ready.port;
    const get = (path, options) => fetch(origin + path, options);
    const post = (path, input) =>
      get(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify(input),
      });
    const deepLink = '/knowledge?path=' + encodeURIComponent(main) + '&heading=Example';
    const redirect = await get(deepLink, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/pair?return=' + encodeURIComponent(deepLink));
    assert.equal((await get('/api/knowledge')).status, 401);
    const guest = await post('/api/review/' + round.id + '/session', { token: invite.token });
    assert.equal(guest.status, 200);
    const guestCookie = guest.headers.get('set-cookie').split(';', 1)[0];
    const detailRoute = '/api/knowledge/note?path=' + encodeURIComponent(main);
    for (const path of [
      '/api/knowledge',
      '/api/knowledge/review',
      '/knowledge-review.mjs',
      detailRoute,
      '/knowledge.css',
      '/knowledge.js',
      '/knowledge-model.mjs',
      '/knowledge-icons.mjs',
      '/knowledge-panel.mjs',
      '/knowledge-graph.mjs',
      '/knowledge-graph-model.mjs',
      '/knowledge-graph-scene.mjs',
      '/knowledge-graph-layout.mjs',
      '/knowledge-graph-labels.mjs',
      '/knowledge-graph-labels.css',
      '/knowledge-graph.css',
    ]) {
      assert.equal((await get(path, { headers: { cookie: guestCookie } })).status, 401);
    }
    const pair = await post('/api/author-pairing', { key });
    assert.equal(pair.status, 200);
    const cookie = pair.headers.get('set-cookie').split(';', 1)[0];
    const headers = { cookie, 'sec-fetch-site': 'same-origin' };
    for (const asset of ['knowledge-graph.mjs', 'knowledge-graph-layout.mjs', 'knowledge-graph-scene.mjs',
      'knowledge-graph-labels.mjs', 'knowledge-graph-labels.css',
      'knowledge-graph-model.mjs', 'knowledge-graph.css']) {
      const result = await get('/' + asset, { headers });
      assert.equal(result.status, 200);
      assert.match(result.headers.get('content-type'), asset.endsWith('.css') ? /text\/css/ : /javascript/);
      assert.equal((await get('/' + asset, { headers: { ...headers, 'sec-fetch-site': 'cross-site' } })).status, 403);
    }
    for (const path of ['/api/knowledge?refresh=1', '/api/knowledge/review', detailRoute, '/knowledge']) {
      assert.equal(
        (await get(path, { headers: { ...headers, 'sec-fetch-site': 'cross-site' } })).status,
        403
      );
      assert.equal(
        (await get(path, { headers: { ...headers, Origin: 'http://localhost:' + ready.port } })).status,
        403
      );
    }
    const review = '/api/knowledge/review';
    assert.deepEqual(await (await get(review, { headers })).json(), { status: 'missing', items: [] });
    assert.equal((await get(review + '?vault=outside', { headers })).status, 400);
    assert.equal((await get(review, { headers, method: 'POST' })).status, 405);
    assert.equal((await get(review, { headers: { ...headers, 'sec-fetch-site': 'same-site' } })).status, 403);
    const response = await get('/api/knowledge?refresh=1', { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.deepEqual(Object.keys(result).sort(), ['documents', 'source']);
    assert.ok(result.documents.some((doc) => doc.path === main && !('html' in doc)));
    assert.equal((await get('/api/knowledge?refresh=1&refresh=1', { headers })).status, 400);
    assert.equal((await get(detailRoute + '&path=foo', { headers })).status, 400);
    assert.equal((await get(detailRoute, { headers, method: 'POST' })).status, 405);
    assert.equal(await (await get(detailRoute, { headers, method: 'HEAD' })).text(), '');
    const detail = await (await get(detailRoute, { headers })).json();
    assert.match(detail.html, /可读研究/u);
    const rejected = await get('/api/knowledge/note?path=' + encodeURIComponent('Notes/Docs/.hidden.md'), {
      headers,
    });
    assert.equal(rejected.status, 404);
  }
);

test('knowledge views use declared scope before active project backlinks and keep later evidence distinct', async (t) => {
  const { vault, note } = await fixture(t);
  await note('Notes/Projects/A.md', '# A\n\n[[Current]] [[Policy]] [[Tasks/Out]] [[Notes/Sessions/Case]]');
  await note('Notes/Projects/B.md', '# B');
  await note(
    main,
    `---
type: wiki-topic
summary: 阅读入口
aliases: [权限研判]
sources: ['[[Policy#scope]]']
projects: [B]
reviewed: 2026-12-01
review_reason: 旧提示
---
# 权限核验

[依据](../../Plans/Policy.md#scope)
`
  );
  await note(
    policy,
    `---
wiki_topic: true
status: draft
---
<a id="scope"></a>
## 适用范围

正文
`
  );
  await note(archived, "---\nsuperseded_by: '[[Current]]'\n---\n历史");
  const { buildLibrary, filtered, headingFor, routeFrom, toURL } =
    await import('../public/knowledge-model.mjs');
  const { panel, row } = await import('../public/knowledge-panel.mjs');
  const catalog = await readKnowledgeIndex(vault);
  const lib = buildLibrary(catalog.documents);
  const guide = lib.records.get(main);
  const source = lib.records.get(policy);
  assert.equal(guide.reviewReason, undefined);
  assert.equal(guide.reviewed, '2026-12-01');
  assert.equal(lib.pending.length, 0);
  assert.equal(lib.topics.length, 1);
  assert.equal(source.topic, false);
  assert.deepEqual(lib.projects.get('A').docs, [source]);
  assert.deepEqual(lib.projects.get('B').docs, [guide]);
  assert.deepEqual(guide.sources, [policy + '#scope']);
  assert.deepEqual(lib.history[0].superseded_by, [main]);
  assert.deepEqual(
    lib.refsOf(guide).incoming.map((n) => n.title),
    ['A']
  );
  assert.equal(lib.refsOf(guide, true).incoming.length, 2);
  assert.deepEqual(filtered(lib.current, '权限研判 阅读'), [guide]);
  const detail = await readKnowledgeNote(vault, policy, catalog);
  assert.equal(headingFor(detail.headings, 'scope')?.text, '适用范围');
  assert.equal(headingFor([...detail.headings, ...detail.headings], 'scope'), null);
  const markup = panel(lib, guide, { headingList: [], edgeMode: 'in' });
  assert.match(markup, /本页替代的资料/);
  assert.match(markup, /上次回看/);
  assert.doesNotMatch(row({ ...guide, title: '<script>bad()</script>' }), /<script>/);
  const url = new URL(toURL({ path: main, category: 'review', heading: '标题 & 子项' }), 'http://localhost');
  assert.equal(routeFrom(url.search).heading, '标题 & 子项');
  assert.equal(routeFrom(url.search).category, 'review');
  assert.equal(routeFrom(url.search).path, main);
});

test('empty libraries, renamed notes, repeated card basenames and unresolved source anchors do not invent results', async (t) => {
  const { vault, note } = await fixture(t);
  const { buildLibrary } = await import('../public/knowledge-model.mjs');
  assert.deepEqual(buildLibrary([]).current, []);
  await note('Notes/Projects/A.md', '[[Current]]');
  await note('Notes/Projects/Other/A.md', '[[Current]]');
  await note(main, "---\nsources: ['[[Policy#Missing]]']\n---\n正文");
  await note(policy, '# Policy');
  let catalog = await readKnowledgeIndex(vault);
  const lib = buildLibrary(catalog.documents);
  assert.equal(lib.projects.get('A').ambiguous, true);
  assert.deepEqual(lib.projects.get('A').docs, []);
  assert.equal(lib.pending.length, 1);
  assert.deepEqual(lib.pending[0].sources, []);
  await rm(join(vault, main));
  assert.equal(await readKnowledgeNote(vault, main, catalog), null);
  catalog = await readKnowledgeIndex(vault);
  assert.equal(buildLibrary(catalog.documents).pending.length, 0);
});

test('coverage counts declarations separately from navigable references on both hosts', async t => {
  const { vault, note } = await fixture(t);
  const { createKnowledgeHealthReader } = await import('../knowledge.mjs');
  const native = createKnowledgeHealthReader();
  for (const [field, expected] of [
    ['', 0], ['sources: []', 0], ['sources: "[[Missing]]"', 1],
    ['sources: ["https://example.org", "[[Missing]]"]', 2], ['sources: [false]', null],
  ]) {
    await note(main, '---\ntype: wiki-topic\n' + field + '\n---\n正文');
    const web = (await readKnowledgeIndex(vault)).documents.find(doc => doc.path === main);
    assert.deepEqual(web.sources, []);
    assert.equal(web.sourceCount, expected);
    assert.equal((await native(vault)).documents.find(doc => doc.path === main).sourceCount, expected);
  }
});

test('the native and Web readers agree on review buckets and do not promote unavailable evidence', async t => {
  const {vault, note} = await fixture(t);
  const {createKnowledgeHealthReader} = await import('../knowledge.mjs');
  const {buildLibrary} = await import('../public/knowledge-model.mjs');
  const {reviewCounts} = await import('../public/knowledge-review.mjs');
  const native = createKnowledgeHealthReader();
  await note('Notes/Projects/Alpha.md', '[[Manual]]');
  await note('Notes/Projects/Beta.md', '# Beta');
  await note(policy, '## 标题\n\n<a id="ops-024"></a>权限要求。');
  const manual = 'Notes/Docs/Manual.md';
  await note(manual, '---\nreview_state: needs_review\n---\n[[Notes/Docs/Missing]]');
  const broken = 'Notes/Docs/Broken.md';
  await note(broken, '---\nprojects: [Alpha, Beta]\n---\n[[Notes/Plans/Policy#不存在]] [[Notes/Plans/Policy#不存在]]\n[新文](NotThere.md)');
  const external = 'Notes/Docs/Local.md';
  await note(external, '---\nproject: Alpha\n---\n[用户文件](/Users/PRIVATE_NAME/private/note.md)');
  await note('Notes/Docs/Case.md', `---
related: ['[[Notes/Sessions/Case]]', '[[Tasks/One]]', '[[Notes/Dashboards/Weekly]]']
---
[[Tasks/Two]] [案卷](../Sessions/Case.md) [任务](../../Tasks/Task.md)
[[Claude-Sessions/abc]] [[Codex-Sessions/example]] [[Notes/Plans/Policy#ops-024]]`);
  await note('Notes/Docs/Scope.md', "---\nsources: ['[[Tasks/Source]]']\n---\n");
  await note('Notes/Docs/History.md', "---\nstatus: superseded\nreview_state: needs_review\n---\n[[Notes/Plans/Gone]]");
  await note('Tasks/Source.md', 'PRIVATE_TASK_BODY');
  const items = [{ id: 'A' }, { id: 'B' }];
  async function verifyCounts(expected) {
    const web = await readKnowledgeIndex(vault);
    const desktop = await native(vault);
    const library = buildLibrary(web.documents);
    const fromWeb = library.pending.map(n => ({ path: n.path, findings: n.findings, projects: library.members(n), sourceCount: n.sourceCount }));
    assert.deepEqual(desktop.documents.filter(d => d.findings.length), fromWeb);
    assert.deepEqual(reviewCounts(items, fromWeb), expected);
    assert.doesNotMatch(JSON.stringify(fromWeb), /PRIVATE_NAME|PRIVATE_TASK_BODY|Tasks\/Source/);
    return fromWeb;
  }
  const initial = await verifyCounts({review:3, reference:1, unverified:2, total:4});
  assert.deepEqual(initial.find(d => d.path === manual).projects, ['Alpha']);
  assert.equal(initial.find(d => d.path === broken).findings.length, 2);
  assert.match(initial.find(d => d.path === external).findings[0].reason, /第 4 行/);
  assert.deepEqual(reviewCounts([], initial.filter(d => d.projects.includes('Beta'))),
    {review:0, reference:1, unverified:0, total:1});
  // Only targets change. Both readers must clear the cached source warning.
  await note(policy, '## 标题\n\n<a id="ops-024"></a>权限要求。\n\n## 不存在');
  await note('Notes/Docs/NotThere.md', '已补入');
  await verifyCounts({review:3, reference:0, unverified:2, total:3});
  await rm(join(vault, policy));
  await verifyCounts({review:3, reference:2, unverified:2, total:5});
});

test('unreadable directories, ambiguous headings and block pointers stay outside the actionable total', async t => {
  const {vault, note} = await fixture(t);
  await note('Notes/Docs/Bad.md', '---\nbroken: [');
  await note(policy, '# 重名\n\n# 重名\n');
  await note(main, '[[Notes/Docs/Bad]] [[Notes/Plans/Policy#重名]] [[Notes/Plans/Policy#^block]]');
  const data = await readKnowledgeIndex(vault);
  assert.equal(data.source.status, 'degraded');
  const current = data.documents.find(n => n.path === main);
  assert.deepEqual(current.warnings, []);
  assert.deepEqual(current.findings.map(f => f.kind), ['unverified','unverified','unverified']);
});

test('direct portfolios separate references, verify rule headings and count shared evidence once', async t => {
  const { vault, note } = await fixture(t);
  const { createKnowledgeHealthReader } = await import('../knowledge.mjs');
  const { portfolioLabel, portfolioView, reviewCounts } = await import('../public/knowledge-review.mjs');
  const { toURL, routeFrom } = await import('../public/knowledge-model.mjs');
  const card = (name, fields = '', body = '') =>
    note('Notes/Projects/' + name + '.md', '---\ntype: project\n' + fields + '\n---\n' + body);
  await card('Root', `roles: [product]
components: ["[[Notes/Projects/A]]", "[[Notes/Projects/B]]", "[[Notes/Projects/Conflict]]", "[[Notes/Projects/Gone]]", "[[Notes/Projects/Paused]]", "[[Notes/Projects/Dup]]"]
reference_projects: ["[[Notes/Projects/Ref]]", "[[Notes/Projects/Conflict]]"]
shared_rules: ["[[Notes/Projects/Ref#共同约定]]", "[[Notes/Projects/Ref#外部]]", "[[Notes/Projects/Ref#空白]]", "[[Notes/Projects/B#Constraints]]", "[[Notes/Projects/Ref#重复]]"]`);
  await card('A', 'components: ["[[Notes/Projects/C]]"]');
  await card('B', '', '## Constraints\n## Constraints\n');
  await card('Conflict');
  await card('C');
  await card('Paused', 'status: paused');
  await card('Dup');
  await card('Other/Dup');
  await card('Ref', '', '## Constraints\n### 共同约定\n有效正文\n### 空白\n### 重复\n### 重复\n## 外部\n');
  await card('Old');
  await note(main, '---\nprojects: [A, B]\nreview_state: needs_review\n---\n文档');
  await note(policy, '---\nprojects: [C, Ref]\n---\n参考');
  const catalog = await readKnowledgeIndex(vault);
  const health = await createKnowledgeHealthReader()(vault);
  const root = catalog.documents.find(doc => doc.path === 'Notes/Projects/Root.md').portfolio;
  assert.deepEqual(health.portfolios.find(scope => scope.name === 'Root'), root);
  assert.equal(catalog.documents.find(doc => doc.path === 'Notes/Projects/Old.md').portfolio, undefined);
  assert.deepEqual(root.members, ['A', 'B']);
  assert.deepEqual(root.references, ['Ref']);
  assert.deepEqual(root.rules, ['Notes/Projects/Ref.md#共同约定']);
  assert.equal(root.warnings.length, 8);
  assert.equal(portfolioLabel(root), '产品');
  const report = { items: [{id: '1', subjects: ['A', 'B']}, {id: '2', project: 'Ref'}] };
  assert.equal(portfolioView(root, false, health.documents, report).docs.length, 0);
  const { docs, items } = portfolioView(root, true, health.documents, report);
  assert.deepEqual(docs.map(doc => doc.path), [main]);
  assert.deepEqual(items.map(item => item.id), ['1']);
  assert.equal(reviewCounts(items, docs).total, 2);
  assert.equal(routeFrom(new URL(toURL({page: 'space', project: 'Root', combined: true}), 'http://localhost').search).combined, true);
});
