import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { link, mkdir, mkdtemp, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createEffectivenessReader } from '../effectiveness.mjs';
import { createStore } from '../../flowdesk-review/store.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const firstDay = '2026-12-01';
const lastDay = '2026-12-30';

function fixtureReport(vault, options = {}) {
  const { projects = ['项目甲'], from = firstDay, to = lastDay, generatedAt = '2026-12-31T09:30:55.123Z' } = options;
  const vaultKey = digest(vault);
  return {
    schema: 'flowdesk.effectiveness/1',
    id: digest(JSON.stringify([vaultKey, from, to, projects])),
    vaultKey,
    generatedAt,
    window: { from, to, timezone: 'Asia/Shanghai', extra: 'window internal' },
    projects,
    sources: [{ source: 'git', status: 'partial', note: '仅核对受控样本', extra: 'source internal' }],
    deliveries: [{
      id: 'delivery-1', date: to, project: projects[0], title: '<样本>交付', assessment: 'verified',
      acceptance: 'revised', summary: '先定位证据，再复验', evidence: [
        { kind: 'task', ref: 'Tasks/受控目录/测试卡.md', label: '测试卡', extra: 'evidence internal' },
        { kind: 'case', ref: 'Notes/Sessions/测试案卷.md', label: '测试案卷' },
        { kind: 'session', ref: 'codex:12345678-aaaa-7000-8aaa-123456789012', label: '测试会话' },
        { kind: 'commit', ref: '1234abcd', label: '测试提交' },
        { kind: 'review', ref: 'review:fixture-review', label: '测试评审' },
      ],
      issues: [{
        id: 'issue-1', confidence: 'verified', category: 'requirements', stage: 'design', foundBy: 'user',
        correctionTurns: 1, rework: 'minor', baseline: '原合同', deviation: '先后次序有误', resolution: '更换顺序',
        verification: '已有受控检查', extra: 'issue internal',
      }],
      extra: 'delivery internal',
    }],
    hooks: {
      from, to, hosts: [
        { host: 'codex-cli', observedDays: 2, unreadableDays: 0, counts: { assistant_stop: 2, working: 7 }, extra: 'host internal' },
        { host: 'claude-cli', observedDays: 0, unreadableDays: 0, counts: {} },
      ], extra: 'hooks internal',
    },
    recommendations: [{ text: '重复验证合同', deliveryIds: ['delivery-1'], extra: 'recommendation internal' }],
    extra: 'root internal',
  };
}

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'flowdesk-effectiveness-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vault = join(root, 'vault');
  const state = join(root, 'state');
  const directory = join(state, 'effectiveness', 'reports');
  await mkdir(vault);
  const makeReports = () => mkdir(directory, { recursive: true, mode: 0o700 });
  const path = id => join(directory, id + '.json');
  const save = (report, raw = JSON.stringify(report)) => writeFile(path(report.id), raw, { mode: 0o600 });
  const reader = createEffectivenessReader(vault, state);
  const read = (query = '') => reader(new URLSearchParams(query));
  return { root, state, vault, directory, makeReports, path, read, save };
}

test('a missing store reads as empty without creating it', async t => {
  const { state, read } = await fixture(t);
  assert.deepEqual(await read(), { status: 200, body: { reports: [], skipped: 0 } });
  assert.equal((await read('id=' + 'a'.repeat(64))).status, 404);
  await assert.rejects(realpath(state), { code: 'ENOENT' });
});

test('valid reports keep only their public fields and valid cross-vault reports remain invisible', async t => {
  const { vault, root, makeReports, read, save } = await fixture(t);
  await makeReports();
  const report = fixtureReport(vault, { projects: ['甲', '\uE000', '😀'] });
  await save(report);
  const otherReport = fixtureReport(join(root, 'different-vault'));
  await save(otherReport);
  assert.deepEqual((await read()).body, {
    reports: [{ id: report.id, generatedAt: report.generatedAt,
      window: { from: firstDay, to: lastDay, timezone: 'Asia/Shanghai' }, projects: report.projects }],
    skipped: 0,
  });
  assert.equal((await read('id=' + otherReport.id)).status, 404);
  const detail = await read('id=' + report.id);
  assert.equal(detail.status, 200);
  assert.match(detail.body.deliveries[0].title, /<样本>/u);
  assert.deepEqual(detail.body.hooks.hosts[0].counts, { assistant_stop: 2, working: 7 });
  assert.equal(detail.body.sources[0].note, '仅核对受控样本');
  assert.equal(detail.body.recommendations[0].deliveryIds[0], 'delivery-1');
  assert.doesNotMatch(JSON.stringify(detail.body), /vaultKey|internal|extra/u);
});

test('knowledge claims require a single matching non-commit source and verified delivery', async t => {
  const { vault, makeReports, read, save } = await fixture(t);
  await makeReports();
  const report = fixtureReport(vault);
  const d = report.deliveries[0];
  const detail = () => read('id=' + report.id);
  const observation = { impact: 'reused', note: '采用已核方案', evidenceRef: d.evidence[0].ref };
  d.knowledge = { ...observation, extra: 'private' };
  await save(report);
  assert.deepEqual((await detail()).body.deliveries[0].knowledge, observation);
  for (const invalid of [null, { ...observation, impact: 'other' }, { ...observation, evidenceRef: '1234abcd' },
    { ...observation, evidenceRef: 'Tasks/其他.md' }, { ...observation, note: '' }]) {
    d.knowledge = invalid;
    await save(report);
    assert.equal((await detail()).status, 404);
  }
  d.knowledge = observation;
  d.evidence.push({ kind: 'review', ref: observation.evidenceRef, label: '同名' });
  await save(report);
  assert.equal((await detail()).status, 404);
  d.evidence.pop();
  d.assessment = d.acceptance = 'unknown';
  await save(report);
  assert.equal((await detail()).status, 404);
  d.knowledge = { impact: 'unknown', note: '有目录无正文' };
  await save(report);
  assert.deepEqual((await detail()).body.deliveries[0].knowledge, d.knowledge);
});

test('the index ranks by full generation time before taking up to 100 entries', async t => {
  const { vault, makeReports, read, save } = await fixture(t);
  await makeReports();
  const reports = Array.from({ length: 102 }, (_, index) => fixtureReport(vault, {
    projects: ['项目 ' + index],
    generatedAt: '2026-12-31T09:30:55.' + String(index).padStart(6, '0') + 'Z',
  }));
  await Promise.all(reports.map(report => save(report)));
  const { body } = await read();
  assert.deepEqual(body.reports.map(report => report.id), reports.slice(2).reverse().map(report => report.id));
  assert.equal(body.skipped, 0);
  assert.equal(body.nextPage, 2);
  assert.deepEqual((await read('page=2')).body, {
    reports: [reports[1], reports[0]].map(({ id, generatedAt, window, projects }) => ({
      id, generatedAt, window: { from: window.from, to: window.to, timezone: window.timezone }, projects,
    })),
    skipped: 0,
  });
  assert.equal((await read('id=' + reports[0].id)).status, 200);
});

test('archive discovery includes only valid current-vault months and month pages never leak other vaults', async t => {
  const { root, vault, directory, makeReports, read, save } = await fixture(t);
  const archive = join(dirname(directory), 'archive');
  const writeArchived = async (month, report) => {
    const folder = join(archive, month);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(join(folder, report.id + '.json'), JSON.stringify(report), { mode: 0o600 });
  };
  const active = fixtureReport(vault);
  await makeReports();
  await save(active);
  const september = fixtureReport(vault, { from: '2026-09-01', to: '2026-09-30' });
  const october = fixtureReport(vault, { from: '2026-10-01', to: '2026-10-30' });
  const other = fixtureReport(join(root, 'other-vault'), { from: '2026-11-01', to: '2026-11-30' });
  await writeArchived('2026-09', september);
  await writeArchived('2026-10', october);
  await writeArchived('2026-11', other);
  await writeArchived('2026-12', september);
  await symlink(join(archive, '2026-10'), join(archive, '2027-01'));
  const activePage = await read();
  assert.deepEqual(activePage.body.reports.map(report => report.id), [active.id]);
  assert.deepEqual((await read('archives=1')).body, { months: ['2026-10', '2026-09'] });
  assert.deepEqual((await read('month=2026-10')).body.reports.map(report => report.id), [october.id]);
  for (const month of ['2026-11', '2026-12', '2028-01']) {
    assert.deepEqual((await read('month=' + month)).body, { reports: [], skipped: 0 });
  }
  assert.equal((await read('month=2027-01')).status, 503);
  assert.equal((await read('id=' + october.id)).status, 404);
  assert.equal((await read('month=2026-11&id=' + other.id)).status, 404);
  assert.equal((await read('month=2026-12&id=' + september.id)).status, 404);
  const detail = await read('month=2026-10&id=' + october.id);
  assert.equal(detail.status, 200);
  assert.doesNotMatch(JSON.stringify(detail.body), /vaultKey/u);
  for (const query of ['archives=1&month=2026-10', 'archives=yes', 'month=../2026-10', 'month=2026-13', 'month=2026-10&month=2026-09',
    'page=0', 'page=2&page=2', 'page=2&id=' + october.id]) {
    assert.equal((await read(query)).status, 400, query);
  }
});

test('an archive-wide scan limit does not affect the active list or direct-month pagination', async t => {
  const { vault, directory, read } = await fixture(t);
  const archive = join(dirname(directory), 'archive');
  const month = join(archive, '2026-12');
  await mkdir(month, { recursive: true, mode: 0o700 });
  const reports = Array.from({ length: 101 }, (_, index) => fixtureReport(vault, {
    projects: ['项目 ' + index], generatedAt: '2026-12-31T09:30:55.' + String(index).padStart(3, '0') + 'Z',
  }));
  await Promise.all(reports.map(report => writeFile(join(month, report.id + '.json'), JSON.stringify(report), { mode: 0o600 })));
  const unrelated = Array.from({ length: 1024 }, (_, index) => join(archive, '.unrelated-' + index));
  for (let start = 0; start < unrelated.length; start += 32) {
    await Promise.all(unrelated.slice(start, start + 32).map(path => writeFile(path, '')));
  }
  const discovery = await read('archives=1');
  assert.equal(discovery.status, 503);
  assert.equal(discovery.body.code, 'scan_limit');
  assert.deepEqual((await read()).body, { reports: [], skipped: 0 });
  const first = await read('month=2026-12');
  assert.equal(first.body.reports.length, 100);
  assert.equal(first.body.nextPage, 2);
  const second = await read('page=2&month=2026-12');
  assert.equal(second.status, 200);
  assert.equal(second.body.reports[0].id, reports[0].id);
  assert.equal(second.body.nextPage, undefined);
});

test('corrupt, incomplete, duplicate, out-of-scope, and invalid field values are not read', async t => {
  const { vault, makeReports, read, save } = await fixture(t);
  await makeReports();
  const mutations = [
    report => JSON.stringify(report).slice(0, -10),
    report => JSON.stringify(report).replace('"schema":', '"\\u0073chema":"ignored","schema":'),
    report => JSON.stringify(report).replace('"foundBy":', '"foundBy":"unknown","foundBy":'),
    report => { report.generatedAt = '2026-02-31T09:30:55Z'; },
    report => { report.generatedAt = '2026-12-01T09:30:55+08:00'; },
    report => { report.window.to = '2026-12-29'; },
    report => { report.deliveries.push(report.deliveries[0]); },
    report => { report.deliveries[0].issues.push(report.deliveries[0].issues[0]); },
    report => { report.deliveries[0].evidence = []; },
    report => { report.deliveries[0].evidence[0].ref = 'Tasks/../敏感.md'; },
    report => { report.deliveries[0].evidence.at(-1).ref = 'https://example.invalid'; },
    report => { report.deliveries[0].evidence.at(-1).ref = 'javascript:alert(1)'; },
    report => { report.deliveries[0].evidence.push(report.deliveries[0].evidence[0]); },
    report => { report.deliveries[0].assessment = 'unknown'; },
    report => { report.deliveries[0].issues[0].confidence = 'suspected'; },
    report => { report.deliveries[0].issues[0].correctionTurns = 0; },
    report => { report.deliveries[0].evidence = report.deliveries[0].evidence.filter(item => item.kind === 'commit'); },
    report => { Object.assign(report.deliveries[0], { assessment: 'unknown', acceptance: 'unknown', evidence: [] }); },
    report => { report.deliveries[0].issues[0].correctionTurns = 1000; },
    report => { report.deliveries[0].summary = '字'.repeat(501); },
    report => { report.sources[0].note = '两\u2028行'; },
    report => { report.hooks.hosts[0].counts.not_an_event = 3; },
    report => { report.hooks.from = '2026-10-31'; },
    report => { report.hooks.hosts[0].unreadableDays = -1; },
    report => { report.hooks.hosts[0].unreadableDays = 30; },
    report => { report.recommendations[0].deliveryIds.push('nonexistent'); },
  ];
  for (const [index, mutate] of mutations.entries()) {
    const report = fixtureReport(vault, { projects: ['项目 ' + index] });
    await save(report, mutate(report));
    assert.equal((await read('id=' + report.id)).status, 404, String(mutate));
  }
  assert.deepEqual((await read()).body, { reports: [], skipped: mutations.length });
});

test('directory and file isolation excludes links, nonprivate files, and oversized content', async t => {
  const { root, vault, directory, makeReports, path, read, save } = await fixture(t);
  const unsafe = join(root, 'outside');
  await mkdir(unsafe, { mode: 0o700 });
  await mkdir(dirname(directory), { recursive: true, mode: 0o700 });
  await symlink(unsafe, directory);
  assert.equal((await read()).status, 503);
  await rm(directory);
  await makeReports();
  const reports = Array.from({ length: 4 }, (_, index) => fixtureReport(vault, { projects: ['项目 ' + index] }));
  const source = join(unsafe, 'outside.json');
  await writeFile(source, JSON.stringify(reports[0]), { mode: 0o600 });
  await symlink(source, path(reports[0].id));
  const hardSource = join(unsafe, 'hardlink.json');
  await writeFile(hardSource, JSON.stringify(reports[1]), { mode: 0o600 });
  await link(hardSource, path(reports[1].id));
  await save(reports[2]);
  await truncate(path(reports[2].id), 1024 * 1024 + 1);
  await writeFile(path(reports[3].id), JSON.stringify(reports[3]), { mode: 0o644 });
  for (const report of reports) assert.equal((await read('id=' + report.id)).status, 404);
  await writeFile(join(directory, '.writer.pending'), 'incomplete');
  assert.deepEqual((await read()).body, { reports: [], skipped: reports.length });
  await rm(dirname(directory), { recursive: true });
  await symlink(unsafe, dirname(directory));
  assert.equal((await read()).status, 503);
});

test('an overfull directory fails explicitly, and a valid direct ID never requires scanning it', async t => {
  const { vault, directory, makeReports, read, save } = await fixture(t);
  await makeReports();
  const report = fixtureReport(vault);
  await save(report);
  const fixtures = Array.from({ length: 1024 }, (_, index) => join(directory, '.unrelated-' + index));
  for (let start = 0; start < fixtures.length; start += 32) {
    await Promise.all(fixtures.slice(start, start + 32).map(path => writeFile(path, '')));
  }
  assert.equal((await read()).status, 503);
  assert.equal((await read('id=' + report.id)).status, 200);
});

test('listing also bounds total file bytes when the number of entries is small', async t => {
  const { makeReports, path, read } = await fixture(t);
  await makeReports();
  for (let index = 0; index < 64; index++) {
    const file = path(String(index).padStart(64, '0'));
    await writeFile(file, 'incomplete', { mode: 0o600 });
    await truncate(file, 1024 * 1024);
  }
  assert.equal((await read()).status, 503);
});

test('the localhost workbench gates effect reports independently of its guest review and existing workspace', { timeout: 10000 }, async t => {
  const { root, state, vault, directory, makeReports, save } = await fixture(t);
  const dataDir = join(root, 'review-data');
  const document = 'Notes/Docs/访客可见.md';
  await mkdir(dirname(join(vault, document)), { recursive: true });
  await writeFile(join(vault, document), '# 访客可见\n\n仅共享当前正文。\n');
  const store = await createStore({ vaultDir: vault, dataDir });
  const round = await store.create({ title: '受控作业', paths: [document], mode: 'snapshot' });
  const invite = await store.issueInvite(round.id, { reviewer: '访客', expiresInHours: 1 });

  // An unsafe store does not affect startup, guest pages, or regular workspace reads.
  await mkdir(dirname(directory), { recursive: true, mode: 0o700 });
  await symlink(root, directory);
  const service = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: {
      HOME: root, FLOWDESK_WORKBENCH_VAULT: vault, FLOWDESK_WORKBENCH_REVIEW_DATA: dataDir,
      FLOWDESK_STATE_HOME: state, FLOWDESK_WORKBENCH_PORT: '0', FLOWDESK_WORKBENCH_REQUIRE_PAIRING: '1',
      FLOWDESK_WORKBENCH_PAIRING_KEY: 'fixture-author-key', TASKNOTES_API_URL: 'http://127.0.0.1:1',
    },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let stderr = '';
  service.stderr.on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    if (service.exitCode === null && service.signalCode === null) {
      const exited = once(service, 'exit');
      service.kill();
      await exited;
    }
  });
  const [ready] = await once(service, 'message', { signal: AbortSignal.timeout(5000) });
  assert.equal(ready.type, 'flowdesk-workbench-ready', stderr);
  assert.equal(ready.lanHost, '');
  const origin = 'http://127.0.0.1:' + ready.port;
  const get = (path, options) => fetch(origin + path, options);
  const guestPath = '/api/review/' + round.id;
  const api = '/api/effectiveness';
  const post = (path, body) => get(path, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await get(api)).status, 401);
  const guest = await post(guestPath + '/session', { token: invite.token });
  assert.equal(guest.status, 200);
  const guestCookie = guest.headers.get('set-cookie').split(';', 1)[0];
  const guestOptions = { headers: { Cookie: guestCookie } };
  assert.equal((await get(guestPath, guestOptions)).status, 200);
  for (const path of [api, api + '?archives=1', '/api/storage-preview', '/effectiveness.js', '/effectiveness.css']) {
    assert.equal((await get(path, guestOptions)).status, 401);
  }
  const pair = await post('/api/author-pairing', { key: 'fixture-author-key' });
  assert.equal(pair.status, 200);
  const authorCookie = pair.headers.get('set-cookie').split(';', 1)[0];
  const author = { headers: { Cookie: authorCookie } };
  for (const path of ['/', '/api/workbench?refresh=1', '/api/doc-hub?refresh=1', '/effectiveness.js', '/effectiveness.css']) {
    assert.equal((await get(path, author)).status, 200);
  }
  assert.equal((await get(api, author)).status, 503);
  for (const headers of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'http://localhost:1' }]) {
    assert.equal((await get(api, { headers: { ...author.headers, ...headers } })).status, 403);
  }
  const differentHost = await new Promise((resolve, reject) => {
    httpRequest(origin + api, { headers: { Host: '192.168.0.10:' + ready.port, Cookie: authorCookie } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject).end();
  });
  assert.equal(differentHost, 403);
  const wrongMethod = await get(api, { ...author, method: 'POST' });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'GET, HEAD');
  for (const query of ['?id=', '?id=../../anything', '?path=/tmp/report.json', '?id=%00', '?id=a&id=b']) {
    assert.equal((await get(api + query, author)).status, 400, query);
  }
  await rm(directory);
  await makeReports();
  const report = fixtureReport(vault);
  await save(report);
  const recent = await get(api, author);
  assert.equal(recent.status, 200);
  assert.equal(recent.headers.get('cache-control'), 'no-store');
  assert.equal((await recent.json()).reports[0].id, report.id);
  const detail = await get(api + '?id=' + report.id, author);
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).id, report.id);
  const missing = await get(api + '?id=' + 'a'.repeat(64), author);
  assert.equal(missing.status, 404);
  assert.doesNotMatch(JSON.stringify(await missing.json()), /\/tmp\/|vaultKey/u);
});
