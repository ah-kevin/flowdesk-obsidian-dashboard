import assert from "node:assert/strict";
import test from "node:test";
import { mountKnowledgePlot } from "../src/knowledge-plot.ts";
import { TestElement } from "./support/dom.ts";

function fixture() {
  const labels = new Map<string, [number, number]>();
  const arcs: number[][] = [];
  const lines: number[][] = [];
  const ctx = {
    clearRect() { labels.clear(); arcs.length = lines.length = 0; },
    beginPath() {}, stroke() {}, fill() {}, fillRect() {}, setTransform() {}, moveTo() {},
    arc(...args: number[]) { arcs.push(args); },
    lineTo(...args: number[]) { lines.push(args); },
    measureText(text: string) { return { width: Array.from(text).length * 12 }; },
    fillText(text: string, x: number, y: number) { labels.set(text, [x, y]); },
  };
  const container = Object.assign(new TestElement(), { clientWidth: 260, clientHeight: 240 });
  const canvas = Object.assign(new TestElement("canvas"), {
    getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0 }),
  });
  container.ownerDocument.createElement = (tag: string) => tag === "canvas" ? canvas : new TestElement(tag);
  const selected: string[] = [];
  function pointer(type: "down" | "up" | "move", clientX: number, clientY: number) {
    const handlers = canvas as unknown as HTMLCanvasElement;
    handlers[`onpointer${type}`]?.call(handlers, { clientX, clientY, pointerId: 1, button: 0 } as PointerEvent);
  }
  return {
    container, canvas, labels, arcs, lines, pointer, selected,
    mount: (nodes: Parameters<typeof mountKnowledgePlot>[1]["nodes"], edges: { from: string; to: string }[] = []) =>
      mountKnowledgePlot(container as unknown as HTMLElement, {
        nodes, edges, center: "home", selected: "home", onSelect: path => selected.push(path),
      }),
  };
}

const home = { path: "home", label: "项目总览", kind: "project" } as const;
const leaf = { path: "leaf", label: "桥梁设计", kind: "doc" } as const;

test("窄图保留中文标签，双向链接分别画箭头，标签点选与拖动、外部选择互不混淆", () => {
  const f = fixture();
  const plot = f.mount([leaf, home], [
    { from: "home", to: "leaf" }, { from: "leaf", to: "home" }, { from: "leaf", to: "home" },
    { from: "leaf", to: "absent" }, { from: "home", to: "home" },
  ]);
  assert.equal(f.lines.length, 6);
  assert.equal(f.labels.size, 2);
  const label = f.labels.get(leaf.label)!;
  f.pointer("move", ...label);
  assert.equal(f.container.children[1].textContent, leaf.label);
  f.pointer("down", ...label);
  f.pointer("up", ...label);
  assert.deepEqual(f.selected, ["leaf"]);
  plot.select("home");
  f.pointer("down", 130, 120);
  f.pointer("move", 145, 120);
  f.pointer("up", 145, 120);
  assert.deepEqual(f.selected, ["leaf"]);
  assert.notDeepEqual(f.labels.get(leaf.label), label);
  plot.zoom(2);
  assert.equal(f.labels.has(leaf.label), false);
  plot.reset();
  assert.deepEqual(f.labels.get(leaf.label), label);
  plot.destroy();
  f.pointer("down", 130, 120);
  f.pointer("up", 130, 120);
  assert.deepEqual(f.selected, ["leaf"]);
  assert.equal(f.container.children.length, 0);
});

test("空图可销毁，大图保留末尾指定中心并提示节点和边截断", () => {
  const f = fixture();
  const empty = f.mount([]);
  assert.equal(f.container.textContent, "暂无关联资料");
  empty.destroy();
  const nodes = Array.from({ length: 200 }, (_, i) => ({ ...leaf, path: String(i) }));
  const edges = nodes.slice(0, 6).flatMap(a => nodes.map(b => ({ from: a.path, to: b.path })));
  const plot = f.mount([...nodes, home], edges);
  assert.ok(f.labels.has("仅显示 120 个节点 · 480 条链接"));
  assert.ok(f.arcs.length <= 122);
  f.pointer("down", 130, 120);
  f.pointer("up", 130, 120);
  assert.deepEqual(f.selected, ["home"]);
  plot.destroy();
});
