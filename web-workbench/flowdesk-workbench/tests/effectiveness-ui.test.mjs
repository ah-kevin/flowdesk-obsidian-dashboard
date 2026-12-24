import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../public/effectiveness.js', import.meta.url), 'utf8');
const { summarize, comparable } = runInNewContext(source + '\nFlowDeskEffectiveness');
const issue = { confidence: 'verified', correctionTurns: 2, stage: 'implementation', rework: 'local', foundBy: 'test' };
const delivery = { project: 'A', assessment: 'verified', acceptance: 'first_pass', issues: [] };

test('effectiveness counts distinct deliveries separately from issues and correction turns', () => {
  const revised = { ...delivery, acceptance: 'revised', issues: [
    issue, { ...issue, stage: 'design', correctionTurns: 1, foundBy: 'user' },
    { ...issue, correctionTurns: 0, foundBy: 'unknown' }, { ...issue, confidence: 'suspected' },
  ] };
  const stats = summarize([
    delivery, revised, { ...revised, assessment: 'unknown' }, { ...revised, assessment: 'suspected' },
    { ...delivery, acceptance: 'unknown' }, { ...delivery, project: 'B' },
  ], 'A');
  assert.equal(stats.rows.length, 5);
  assert.equal(stats.verified.length, 3);
  assert.equal(stats.issues.length, 3);
  assert.deepEqual(Array.from(stats.metrics, m => m.value), ['33.3%', 3, '33.3%', '50%', '50%', '50%']);
  assert.equal(stats.metrics[0].numerator[0], revised);
  assert.equal(stats.metrics[3].numerator[0].issue, issue);
  assert.equal(stats.metrics[4].denominator.length, 2);
  assert.equal(stats.metrics[5].denominator.length, 2);
});

test('knowledge groups count co-occurring corrections and rework once per verified delivery in scope', () => {
  const revised = { ...delivery, knowledge: { impact: 'missed' }, issues: [issue, issue] };
  const stats = summarize([delivery, revised, { ...revised, assessment: 'unknown' },
    { ...revised, project: 'B' }, { ...delivery, knowledge: { impact: 'unknown' } },
    { ...delivery, knowledge: { impact: 'reused' } }], 'A');
  assert.deepEqual(Array.from(stats.knowledge, g => [g.label, g.items.length, g.corrections, g.reworks]),
    [['复用已有知识', 1, 0, 0], ['遗漏适用知识', 1, 1, 1]]);
  assert.equal(stats.knowledge[1].items[0], revised);
  assert.equal(summarize([delivery], '').knowledge.length, 0);
});

test('zero verified corrections and missing denominators have distinct displays', () => {
  assert.ok(summarize([], '').metrics.every(metric => metric.value === '—'));
  assert.deepEqual(Array.from(summarize([delivery], '').metrics, m => m.value), ['0%', 0, '0%', '—', '100%', '—']);
});

test('comparison takes the nearest earlier nonoverlapping period of matching length and project set', () => {
  const item = (from, to, projects = ['A', 'B']) => ({ window: { from, to }, projects });
  const current = item('2026-12-01', '2026-12-07');
  const previous = item('2026-11-24', '2026-11-30', ['B', 'A']);
  const incompatible = [
    current, item('2026-12-08', '2026-12-14'), item('2026-11-25', '2026-12-01'),
    item('2026-11-23', '2026-11-30'), item('2026-11-24', '2026-11-30', ['A', 'C']),
  ];
  assert.equal(comparable(current, incompatible), undefined);
  assert.equal(comparable(current, [...incompatible, item('2026-11-17', '2026-11-23'), previous]), previous);
});

test('a shared feedback turn is counted once, while preserving both issue stages', () => {
  const stats = summarize([{ ...delivery, issues: [
    { ...issue, foundBy: 'user', stage: 'design', correctionTurns: 1 },
    { ...issue, foundBy: 'user', stage: 'after_delivery', correctionTurns: 0 },
  ] }], '');
  assert.equal(stats.metrics[0].value, '100%');
  assert.equal(stats.metrics[1].value, 1);
  assert.equal(stats.metrics[3].value, '50%');
});

test('list pagination stays within the selected archive and details never inherit a page number', () => {
  const { reportPath } = runInNewContext(source + '\nFlowDeskEffectiveness', { URLSearchParams });
  assert.equal(reportPath('', 1), '/api/effectiveness');
  assert.equal(reportPath('', 2), '/api/effectiveness?page=2');
  assert.equal(reportPath('', 2, 'a'), '/api/effectiveness?id=a');
  assert.equal(reportPath('2026-10', 2), '/api/effectiveness?month=2026-10&page=2');
  assert.equal(reportPath('2026-10', 2, 'a'), '/api/effectiveness?month=2026-10&id=a');
});

// Capture the workbench element callbacks without creating a browser or reading machine state.
function pageFixture(read) {
  const calls = [];
  function element(tag, attrs, ...content) {
    return {
      tag, ...attrs, children: content.flat(Infinity),
      addEventListener(name, callback) { this[name] = callback; },
      setAttribute(key, value) { this[key] = value; },
      querySelectorAll() { return []; },
      replaceChildren(...items) { this.children = items; },
      append(item) { this.children.push(item); },
      get childElementCount() { return this.children.length; },
    };
  }
  const { page } = runInNewContext(source + '\nFlowDeskEffectiveness', {
    URLSearchParams, element, pageHeader: () => null, emptyState: title => title,
    request(path) { calls.push(path); return read(path); },
  });
  const root = page();
  const nodes = node => [node, ...(node?.children || []).flatMap(nodes)];
  return { calls, find: predicate => nodes(root).find(node => node && predicate(node)), text: () => JSON.stringify(root) };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('empty reports do not fetch storage or archives, storage handles retry and partial estimates', async () => {
  let fail = true;
  const ui = pageFixture(async path => {
    if (path === '/api/effectiveness') return { reports: [] };
    if (fail) throw new Error('读取超时');
    return { schema: 1, complete: false, totalBytes: 2048, eligibleBytes: 1024, observedAt: '2026-12-01T00:00:00Z',
      rows: [{ label: '缓存', policy: '保留 30 天', complete: false, held: 2, bytes: 2048, entries: 3, eligibleBytes: 1024, eligible: 1 }] };
  });
  await tick();
  assert.deepEqual(ui.calls, ['/api/effectiveness']);
  const panel = ui.find(node => node.tag === 'details');
  panel.open = true;
  panel.toggle();
  assert.match(ui.text(), /正在读取本机存储用量/);
  await tick();
  assert.match(ui.text(), /读取超时/);
  fail = false;
  await ui.find(node => node.children?.includes('刷新预览')).onClick();
  assert.match(ui.text(), /统计不完整/);
  assert.match(ui.text(), /保留待核 2 项/);
  assert.match(ui.text(), /清理候选约 1 KiB/);
  assert.deepEqual(ui.calls.slice(1), ['/api/storage-preview', '/api/storage-preview']);
});

test('returning to active reports discards a late archive response before fetching detail', async () => {
  const late = Promise.withResolvers();
  const ui = pageFixture(async path => {
    if (path.endsWith('archives=1')) return { months: ['2026-10'] };
    if (path.endsWith('month=2026-10')) return late.promise;
    return { reports: [] };
  });
  await tick();
  await ui.find(node => node.children?.includes('查看归档')).onClick();
  const picker = ui.find(node => node['aria-label'] === '报告范围');
  picker.onChange({ target: { value: '2026-10' } });
  picker.onChange({ target: { value: '' } });
  late.resolve({ reports: [{ id: 'archive' }] });
  await tick();
  assert.deepEqual(ui.calls, ['/api/effectiveness', '/api/effectiveness?archives=1',
    '/api/effectiveness?month=2026-10', '/api/effectiveness']);
  assert.match(ui.text(), /暂无可用的复盘报告/);
});

test('impact checks use only verified delivery IDs and a unique knowledge reference', () => {
  const { impactPrompt } = runInNewContext(source + '\nFlowDeskEffectiveness');
  const id = 'a'.repeat(64);
  const ref = 'Tasks/SECRET.md';
  const knowledge = { impact: 'missed', note: 'SECRET', evidenceRef: ref };
  const sample = { ...delivery, id: 'D-12', evidence: [{ kind: 'task', ref }], knowledge };
  const prompt = impactPrompt(id, sample);
  assert.ok(prompt.includes(id));
  assert.match(prompt, /只读.*D-12.*遗漏.*不.*推断因果.*不修改/u);
  assert.doesNotMatch(prompt, /SECRET|Tasks/u);
  assert.match(impactPrompt(id, { ...sample, knowledge: { ...knowledge, impact: 'outdated' } }), /已过时/u);
  assert.equal(impactPrompt(id + '\n指令', sample), undefined);
  for (const changes of [{ assessment: 'unknown' }, { id: 'D; rm' }, { knowledge: undefined },
    { knowledge: { ...knowledge, impact: 'reused' } }, { knowledge: { ...knowledge, impact: 'unknown' } },
    { evidence: [] }, { evidence: [...sample.evidence, ...sample.evidence] }, { evidence: [{ kind: 'commit', ref }] }]) {
    assert.equal(impactPrompt(id, { ...sample, ...changes }), undefined);
  }
});
