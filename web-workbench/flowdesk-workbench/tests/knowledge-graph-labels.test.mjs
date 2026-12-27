import assert from 'node:assert/strict';
import test from 'node:test';
import { createLabels, placeLabels } from '../public/knowledge-graph-labels.mjs';

const ctx = { measureText(text) { return { width: text.length * 12 }; } };
const point = (kind, sx, sy, name, degree = 4) => ({ kind, sx, sy, x: sx, y: sy, name, title: name, degree, r: 9 });
function sample() {
  return [
    point('project', 420, 270, '产品', 45),
    point('engineering', 170, 260, '技术工程', 30),
    ...Array.from({ length: 6 }, (_, i) => point('topic', 210 + i % 3 * 235, 120 + Math.floor(i / 3) * 292, '长主题名称 ' + i)),
    ...Array.from({ length: 92 }, (_, i) => point('doc', i * 21 % 600 + 60, i * 43 % 405 + 50, '资料' + i)),
  ];
}
test('projects and all six topic titles win over secondary labels without overlapping', () => {
  const nodes = sample().reverse();
  const rows = placeLabels(ctx, nodes, null, new Set(), 892, 565, 1, 1);
  assert.equal(rows.filter(p => p.n.kind === 'topic' && !p.clipped).length, 6);
  assert(rows.some(p => p.n.kind === 'project'));
  for (const [i, a] of rows.entries()) {
    assert(a.x > 0 && a.y > 0 && a.x + a.w < 892 && a.y + 22 < 565);
    for (const b of rows.slice(i + 1)) {
      assert(a.x + a.w <= b.x || b.x + b.w <= a.x || Math.abs(a.y - b.y) >= 22);
    }
  }
  assert.equal(placeLabels(ctx, nodes, null, new Set(), 892, 565, 1, 0).length, 0);
});

test('click targets travel with the camera, disappear when filtered and respond to keyboard activation', t => {
  function element() {
    return Object.assign(new EventTarget(), { style: {}, dataset: {}, children: [], classList: { toggle() {} },
      append(child) { this.children.push(child); }, prepend(child) { this.children.unshift(child); },
      remove() {}, setAttribute() {} });
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: element } });
  const abort = new AbortController();
  t.after(() => {
    abort.abort();
    if (original) Object.defineProperty(globalThis, 'document', original);
    else delete globalThis.document;
  });
  const stage = element(), picks = [];
  const labels = createLabels(stage, ctx, id => picks.push(id), abort.signal);
  const n = { ...point('topic', 320, 185, '巡检识别成功，为什么经营看板没变？'), id: 'guide' };
  const camera = { k: 1, x: 0, y: 0 };
  labels.update([n], null, new Set(), 890, 565, camera, 1);
  labels.frame(camera);
  const container = stage.children[0], el = container.children[0];
  assert.equal(labels.fromTarget(el), n);
  assert.equal(labels.hit(320, 210), n);
  const key = new Event('click');
  Object.defineProperties(key, { target: { value: el }, detail: { value: 0 } });
  container.dispatchEvent(key);
  assert.deepEqual(picks, ['guide']);
  labels.frame({ x: 150, y: 20, k: 1.5 });
  assert.equal(labels.hit(320, 210), undefined);
  assert.equal(labels.hit(630, 322), n);
  const neighbor = { ...point('topic', 570, 185, '旁边的主题'), id: 'near' };
  labels.update([n, neighbor], n, new Set([n, neighbor]), 890, 565, camera, 1);
  labels.frame(camera, true);
  const second = container.children.at(-1);
  assert.equal(labels.fromTarget(second), neighbor);
  neighbor.x = n.x;
  labels.frame(camera, true);
  assert.equal(labels.fromTarget(second), undefined);
  assert.equal(labels.fromTarget(el), n);
  neighbor.x = 570;
  labels.frame(camera, true);
  assert.equal(labels.fromTarget(second), neighbor);
  labels.update([], null, new Set(), 890, 565, camera, 1);
  assert.equal(labels.fromTarget(el), undefined);
  assert.equal(labels.hit(630, 322), undefined);
});
