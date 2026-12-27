import assert from 'node:assert/strict';
import test from 'node:test';
import { dragNetwork, layout } from '../public/knowledge-graph-layout.mjs';

function sample() {
  const points = [[0, 0], [-100, 0], [-200, 0], [0, 100], [-300, 0]].map(([x, y], i) =>
    ({ id: String(i), x, y, r: 8, neighbors: [] }));
  for (const [i, j] of [[0, 1], [1, 2], [0, 3], [2, 4]]) {
    points[i].neighbors.push(points[j]);
    points[j].neighbors.push(points[i]);
  }
  return points;
}
function advance(spring, frames, fps = 60) {
  let moving = false;
  for (let i = 0; i < frames; i++) moving = spring.step(1000 / fps);
  return moving;
}

test('the grabbed point stays under the pointer and successive neighbors trail the pull', () => {
  const [p, direct, next, side, far] = sample();
  const drag = dragNetwork(p, new Map(), 1);
  p.x = 140;
  advance(drag, 11);
  assert.equal(p.x, 140);
  assert(direct.x > -80 && direct.x < 0);
  assert(next.x > -200 && next.x + 200 < direct.x + 100);
  assert(side.x > 0 && side.x < direct.x + 100);
  assert.equal(far.x, -300);
  drag.release(100, 0, false);
  advance(drag, 6);
  const first = p.x;
  assert(first > 0 && first < 140);
  assert.equal(advance(drag, 45), false);
  assert(p.x < first && p.x > 50);
});

test('fixed nodes stay fixed and interrupt propagation, including after a fast release', () => {
  const [p, fixed, next] = sample();
  const drag = dragNetwork(p, new Map([[fixed.id, [fixed.x, fixed.y]]]), 2);
  p.x = 120;
  advance(drag, 18);
  drag.release(800, 90, true);
  advance(drag, 60);
  assert.equal(p.x, 120);
  assert.equal(p.y, 0);
  assert.equal(fixed.x, -100);
  assert.equal(next.x, -200);
});

test('reduced motion skips the spring and leaves the point at the release position', () => {
  const [p, other] = sample();
  const drag = dragNetwork(p, new Map(), 1, true);
  p.x = 50;
  assert.equal(drag.step(16), false);
  drag.release(1600, 800, false);
  assert.equal(drag.step(16), false);
  assert.equal(p.x, 50);
  assert.equal(other.x, -100);
});

test('the same release settles consistently at 60 and 120 Hz and survives a delayed frame', () => {
  const outcomes = [60, 120].map(fps => {
    const [p, other] = sample();
    const drag = dragNetwork(p, new Map(), 0.75);
    p.x = -91;
    drag.step(850);
    drag.release(-2300, 110, false);
    assert.equal(advance(drag, fps, fps), false);
    return [p.x, p.y, other.x, other.y];
  });
  outcomes[0].forEach((x, i) => assert(Math.abs(x - outcomes[1][i]) < 0.1));
});

test('cancel restores all moving points and makes pending steps inert', () => {
  const nodes = sample();
  const initial = nodes.map(n => [n.x, n.y]);
  const drag = dragNetwork(nodes[0], new Map(), 1, false, nodes);
  const before = [...drag.moving];
  nodes[0].x = 120;
  advance(drag, 14);
  assert(nodes[1].x > -100);
  drag.cancel();
  assert.equal(drag.step(16), false);
  assert.deepEqual(nodes.map(n => [n.x, n.y]), initial);
  assert.deepEqual([...drag.moving], before);
});

test('a stretched link pulls harder than one flipped at its rest length', () => {
  function result(x) {
    const [p, left] = sample();
    p.neighbors = [left];
    left.neighbors = [p];
    const drag = dragNetwork(p, new Map(), 1, false, [p, left]);
    p.x = x;
    advance(drag, 24);
    drag.release(0, 0, false);
    assert.equal(advance(drag, 60), false);
    return Math.abs(p.x);
  }
  assert(result(-200) > result(200) + 15);
});

test('a pulled neighbor avoids stationary and pinned obstacles without moving them', () => {
  for (const zoom of [0.5, 1, 2]) {
    const [p, other, , fixed] = sample();
    const obstacle = { id: 'wall', x: -60, y: 1, r: 8, neighbors: [] };
    fixed.x = -60;
    fixed.y = -13;
    const drag = dragNetwork(p, new Map([[fixed.id, [fixed.x, fixed.y]]]), zoom, false, [p, other, fixed, obstacle]);
    p.x = 110;
    advance(drag, 32);
    const clear = () => {
      for (const wall of [fixed, obstacle]) {
        assert(Math.hypot(other.x - wall.x, other.y - wall.y) * zoom >= 15.9);
      }
    };
    clear();
    drag.release(125, 0, false);
    assert.equal(advance(drag, 60), false);
    clear();
    assert.deepEqual([fixed.x, fixed.y, obstacle.x, obstacle.y], [-60, -13, -60, 1]);
  }
});

test('a large hub keeps a bounded body set and stops changing after settling', () => {
  const [p] = sample();
  const others = Array.from({ length: 3060 }, (_, i) => ({
    id: 'item-' + i, x: (i % 60) * 50 + 50, y: Math.floor(i / 60) * 50, r: 4, neighbors: [p],
  }));
  p.neighbors = others;
  const drag = dragNetwork(p, new Map(), 0.35, false, [p, ...others]);
  assert.equal(drag.moving.size, 100);
  p.x = 210;
  advance(drag, 12);
  drag.release(1400, 210, false);
  assert.equal(advance(drag, 50), false);
  const final = [...drag.moving].map(n => [n.x, n.y]);
  assert.equal(drag.step(16), false);
  assert.deepEqual([...drag.moving].map(n => [n.x, n.y]), final);
  assert.deepEqual([others.at(-1).x, others.at(-1).y], [3000, 2500]);
});

test('topic anchors reserve space around a highly connected project without moving the focus root', () => {
  const nodes = Array.from({ length: 90 }, (_, i) => ({
    id: String(i), degree: i ? 1 : 89, projects: ['A'], kind: !i ? 'project' : i <= 6 ? 'topic' : 'doc',
  }));
  const edges = nodes.slice(1).map(n => ({ source: '0', target: n.id, kind: 'link' }));
  const positions = layout({ nodes, edges });
  const topics = positions.slice(1, 7);
  for (const a of topics) {
    for (const b of [positions[0], ...topics]) {
      if (a !== b) assert(Math.hypot(a[0] - b[0], a[1] - b[1]) > 95);
    }
  }
  assert.deepEqual(layout({ nodes: nodes.map((n, i) => ({ ...n, distance: i ? 1 : 0 })), edges, root: '0' })[0], [0, 0]);
});

test('a second-hop hub does not entrain unrelated leaves', () => {
  const [p, hub] = sample();
  const docs = Array.from({ length: 90 }, (_, i) => ({ id: 'leaf' + i, x: 50 * i, y: 100, neighbors: [hub], r: 4 }));
  hub.neighbors = [p, ...docs];
  hub.degree = hub.neighbors.length;
  p.neighbors = [hub];
  const drag = dragNetwork(p, new Map(), 1);
  p.x = 100;
  advance(drag, 18);
  assert(hub.x > -100);
  assert.equal(drag.moving.size, 2);
});

test('a short slow drag keeps the useful displacement and gently settles', () => {
  const [p, direct] = sample();
  const drag = dragNetwork(p, new Map(), 1);
  for (let i = 1; i <= 30; i++) {
    p.x = i * 0.4;
    drag.step(1000 / 60);
  }
  assert(direct.x > -96);
  drag.release(0, 0, false);
  assert(drag.step(16));
  advance(drag, 60);
  assert(p.x > 10 && p.x < 12);
});
