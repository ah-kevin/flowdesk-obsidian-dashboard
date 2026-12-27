import assert from 'node:assert/strict';
import test from 'node:test';
import { mountGraph } from '../public/knowledge-graph.mjs';
import { buildLibrary, routeFrom, toURL } from '../public/knowledge-model.mjs';

// Exercise the mounted controller and real camera. No server, browser or vault is needed.
function navigation(t) {
  const entry = { seq: 0 };
  const stack = [entry];
  let index = 0, controller;
  function element() {
    const children = new Map();
    return Object.assign(new EventTarget(), {
      classList: { contains: () => false, remove() {}, add() {}, toggle() {} },
      getBoundingClientRect: () => ({ top: 0 }), dataset: {}, style: {}, clientWidth: 960, clientHeight: 720,
      querySelector(key) {
        if (!children.has(key)) children.set(key, element());
        return children.get(key);
      },
      querySelectorAll() { return []; }, remove() {}, append() {}, prepend() {}, setAttribute() {}, replaceChildren() {},
      insertAdjacentHTML(where, html) { this.innerHTML = html + this.innerHTML; },
      getContext: () => new Proxy({ measureText: text => ({ width: text.length * 8 }) }, {
        get: (target, key) => target[key] ?? (() => {}),
      }),
    });
  }
  const main = element(), right = element(), desk = element();
  const history = {
    get state() { return stack[index]; },
    replaceState(state, _, url) { stack[index] = structuredClone({ ...state, url: url || this.state.url }); },
    back() { index--; render(); },
    forward() { index++; render(); },
  };
  const frames = new Map();
  let tick = 0;
  function step() {
    let now = performance.now();
    for (let i = 0; i < 20; i++) {
      now += 1000 / 60;
      const callbacks = [...frames.values()];
      frames.clear();
      for (const frame of callbacks) frame(now);
    }
  }
  const globals = {
    history, location: { get href() { return history.state.url || '/knowledge?view=graph'; } }, innerWidth: 1200, devicePixelRatio: 1,
    document: Object.assign(element(), { createElement: element }), matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ getPropertyValue: () => '#123' }),
    requestAnimationFrame(fn) { frames.set(++tick, fn); return tick; }, cancelAnimationFrame(id) { frames.delete(id); },
    ResizeObserver: class { observe() {} disconnect() {} },
    Worker: class {
      postMessage(request) { this.onmessage({ data: request.nodes.map((_, i) => [i * 25, 0]) }); }
      terminate() {}
    },
  };
  t.after(() => controller?.destroy());
  for (const [name, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => prior ? Object.defineProperty(globalThis, name, prior) : delete globalThis[name]);
  }
  const note = (title, fields) => ({
    title, path: title + '.md', projects: [], warnings: [], findings: [], kind: 'doc', links: [],
    sources: [], related: [], supersedes: [], superseded_by: [], revision: 'v1', ...fields,
  });
  const library = buildLibrary([
    note('巡检主题', { topic: true, sources: ['系统总览.md#巡检'], summary: '长简介' }),
    note('系统总览', { links: ['线索.md'] }), note('线索'),
  ]);
  function render() {
    controller?.destroy();
    controller = mountGraph({
      main, right, desk, library, sourceBadge: '', review: { status: 'available', items: [] },
      state: routeFrom(new URL(history.state.url || location.href, 'https://example.test').search),
      pushGraph(route, graph) {
        const seq = ++index;
        stack.splice(index, Infinity, structuredClone({ seq, graph, url: toURL(route) }));
      },
    });
  }
  render();
  function click(kg, ref = '') {
    const event = new Event('click');
    Object.defineProperty(event, 'target', { value: { closest: () => ({ dataset: { kg, ref } }) } });
    main.dispatchEvent(event);
  }
  return { main, right, click, history, stack, step };
}

test('a single step returns to the previous focus and forward reopens impact', t => {
  const { main, right, click, history, stack, step } = navigation(t);
  click('focus', '巡检主题.md');
  assert.match(right.innerHTML, /data-action="preview"/);
  assert(!right.innerHTML.includes('原文章节 · 1'));
  assert(right.innerHTML.indexOf('引用依据') < right.innerHTML.indexOf('长简介'));
  click('locate', '系统总览.md');
  click('pin', '系统总览.md');
  const initial = history.state.graph.view;
  click('plus');
  step();
  assert.equal(stack.length, 2);
  right.querySelector('.kg-info').scrollTop = 173;
  click('impact', '系统总览.md');
  const camera = stack[1].graph.view;
  assert(camera && camera[2] > (initial?.[2] ?? 0));
  assert.match(main.querySelector('.kg-scope').innerHTML, /返回.*巡检主题/);
  assert.equal(stack.length, 3);
  click('previous');
  const route = routeFrom(new URL(history.state.url, 'https://example.test').search);
  assert.equal(route.root, '巡检主题.md');
  assert.equal(route.node, '系统总览.md');
  assert.equal(route.mode, 'knowledge');
  assert.equal(right.querySelector('.kg-info').scrollTop, 173);
  assert.deepEqual(history.state.graph.view, camera);
  assert.equal(history.state.graph.pins[0][0], '系统总览.md');
  history.forward();
  assert.equal(routeFrom(new URL(history.state.url, 'https://example.test').search).mode, 'impact');
  click('global');
  assert.equal(routeFrom(new URL(history.state.url, 'https://example.test').search).root, '');
});

test('returning to a single section previews it once without an extra history entry', t => {
  const { click, right, stack } = navigation(t);
  click('focus', '巡检主题.md');
  const rail = right.querySelector('.kg-info');
  const button = { dataset: { value: '系统总览.md#巡检' },
    closest: key => key === '[data-edge]' ? single : { querySelector: () => ({ scrollTop: 41 }) },
    click() {
    assert.equal(this.dataset.restoring, 'true');
    assert.equal(this.dataset.previewTop, '41');
    previews++;
  } };
  let previews = 0;
  const single = {
    dataset: { edge: 'one' }, matches: () => false, querySelectorAll: () => [button],
    replaceWith() {},
  };
  rail.querySelectorAll = selector => {
    if (selector === '[data-edge]') return [single, { ...single, dataset: { edge: 'other' } }];
    if (selector.includes('aria-expanded')) return [button];
    return [];
  };
  rail.scrollTop = 92;
  click('impact', '巡检主题.md');
  assert.deepEqual(stack[1].graph.reading.previews, [{ edge: 'one', ref: '系统总览.md#巡检', top: 41 }]);
  click('previous');
  assert.equal(previews, 1);
  assert.equal(rail.scrollTop, 92);
  assert.equal(stack.length, 3);
  assert.equal(button.dataset.restoring, undefined);
});
