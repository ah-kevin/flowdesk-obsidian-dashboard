import test from 'node:test';
import assert from 'node:assert/strict';
import { createScene } from '../public/knowledge-graph-scene.mjs';

// Use the actual pointer handlers with a deterministic frame clock. No DOM
// dependencies or installation are required for the workbench test suite.
function fixture(t) {
  const frames = new Map();
  let id = 0, now = performance.now();
  const canvas = () => ({
    style: {}, remove() {}, addEventListener() {}, append() {}, prepend() {},
    dataset: {}, setAttribute() {}, classList: { toggle() {} },
    getContext: () => new Proxy({ measureText: () => ({ width: 16 }) },
      { get: (obj, key) => obj[key] ?? (() => {}) }),
  });
  const tip = { style: {}, offsetWidth: 40, offsetHeight: 20 };
  const stage = Object.assign(new EventTarget(), {
    clientWidth: 1000, clientHeight: 800, classList: { add() {}, remove() {}, toggle() {} },
    querySelector: key => key === 'canvas' ? canvas() : tip, closest: () => null, append() {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {},
  });
  const env = {
    devicePixelRatio: 1, document: { createElement: canvas },
    getComputedStyle: () => ({ getPropertyValue: () => '#234' }),
    matchMedia: () => ({ matches: false }), ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(key) { frames.delete(key); },
  };
  const abort = new AbortController();
  const originals = new Map();
  for (const [key, value] of Object.entries(env)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  t.after(() => {
    abort.abort();
    for (const [key, previous] of originals) {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    }
  });
  const picks = [];
  const scene = createScene(stage, {
    scale() {}, pick(key) { picks.push(key); }, focus() {}, pin() {}, save() {},
  }, abort.signal);
  const points = [-100, 0, 100].map((x, i) => ({ id: String(i), kind: 'doc', title: String(x), degree: 2 }));
  const edges = [0, 2].map(i => ({ source: '1', target: String(i), kind: 'link' }));
  scene.set({ nodes: points, edges }, [[-100, 0], [0, 0], [100, 0]], 'knowledge', '');
  function step(n = 1) {
    while (n--) {
      now += 1000 / 60;
      const callbacks = [...frames.values()];
      frames.clear();
      for (const fn of callbacks) fn(now);
    }
  }
  function send(kind, x, pointerId = 1, pointerType = 'touch') {
    const event = new Event('pointer' + kind);
    Object.assign(event, { pointerId, pointerType, clientX: x, clientY: 400, button: 0 });
    Object.defineProperty(event, 'timeStamp', { value: now });
    stage.dispatchEvent(event);
    step();
  }
  step();
  return { step, send, scene, tip, picks };
}

test('a second touch takes over the entire pose and the remaining finger can pan', t => {
  const { send, scene, step, picks } = fixture(t);
  send('down', 500);
  for (let i = 1; i <= 22; i++) send('move', 500 + i * 6);
  const previous = scene.snapshot().moved;
  assert.equal(previous.length, 3);
  send('down', 220, 2);
  assert.deepEqual(scene.snapshot().moved, previous);
  send('move', 150, 2);
  send('up', 150, 2);
  const before = scene.snapshot().view;
  send('move', 712);
  assert(Math.abs(scene.snapshot().view[0] - before[0] - 80) < 0.01);
  send('up', 712);
  step(60);
  assert.deepEqual(picks, []);
  assert.deepEqual(scene.snapshot().moved, previous);
});

test('OS pointer cancellation restores the whole moving group without pinning or clicking', t => {
  const { send, scene, step, picks } = fixture(t);
  send('down', 500);
  send('move', 605);
  step(8);
  assert(scene.snapshot().moved.length > 1);
  send('cancel', 605);
  step(60);
  assert.deepEqual(scene.snapshot().moved, []);
  assert.deepEqual(scene.snapshot().pins, []);
  assert.deepEqual(picks, []);
});

test('hover coordinates use the current composited pan before the next rasterization', t => {
  const { send, scene, step, tip } = fixture(t);
  send('down', 100);
  send('move', 180);
  step(30);
  send('up', 180);
  send('move', 580, 1, 'mouse');
  assert.equal(tip.hidden, false);
  assert.equal(parseFloat(tip.style.left), 580);
  assert.equal(scene.snapshot().view[0], 80);
});
