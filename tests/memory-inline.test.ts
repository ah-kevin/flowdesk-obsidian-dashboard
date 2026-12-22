import assert from "node:assert/strict";
import test from "node:test";
import { renderMemoryPanel } from "../packages/dashboard-ui/src/memory-panel";
import type { MemoryPanelActions, MemoryPanelData, MemoryPanelEntry, MemoryPanelViewState } from "../packages/dashboard-ui/src/memory-panel";
import { TestElement } from "./support/dom";

function entry(id: string, overrides: Partial<MemoryPanelEntry> = {}): MemoryPanelEntry {
  return {
    ref: id.repeat(64), scope: "user", type: "feedback", title: "偏好" + id, source: "test",
    status: "confirmed", bytes: 216, policy: "core", ...overrides,
  };
}

const core = entry("a");
const constraint = entry("b", { scope: "project", type: "project", policy: "required", title: "Constraints" });
const selected = entry("c", { status: "selected", policy: "scenario" });
const catalog = entry("d", { status: "catalog" });
const data = (entries: MemoryPanelEntry[], view: MemoryPanelData["view"] = "memory"): MemoryPanelData => ({
  schema: "association-memory/1", state: "available", view, entries, diagnostics: [], observedAt: "",
});

function directory(source: MemoryPanelData, overrides: Partial<MemoryPanelActions> = {}) {
  const root = new TestElement();
  const reads: string[] = [], copies: string[] = [], opened: string[] = [];
  const dispose = renderMemoryPanel(root as unknown as HTMLElement, source, {
    open: ref => opened.push(ref),
    readInline: async ref => {
      reads.push(ref);
      return { ...source, entries: source.entries.filter(item => item.ref === ref), detail: { ref, content: "# " + ref[0] } };
    },
    copy: text => copies.push(text),
    renderMarkdown: async (text, target) => { target.textContent = text; },
    ...overrides,
  });
  const title = (item: MemoryPanelEntry) => root.findByClass("flowdesk-memory-entry-open")
    .find(node => node.getAttribute("data-memory-ref") === item.ref)!;
  const click = (label: string) => root.querySelectorAll("button").find(node => node.textContent === label)!.click();
  return { root, dispose, reads, opened, copies, title, click };
}

test("context prioritizes constraints and core, rejects unconfirmed or oversized defaults and respects manual collapse", async () => {
  const viewState: MemoryPanelViewState = {};
  const source = data([
    catalog, entry("e", { status: "prepared" }), entry("f", { status: "changed" }),
    entry("0", { bytes: 217 }), entry("1", { bytes: 0 }), entry("2", { bytes: undefined }),
    entry("3", { status: "unknown" }), entry("4", { status: "incomplete" }),
    selected, constraint, core,
  ], "context");
  const h = directory(source, { viewState });
  assert.deepEqual(h.reads.sort(), [core.ref, constraint.ref]);
  await h.title(core).click();
  assert.equal(h.title(core).getAttribute("aria-expanded"), "false");
  await h.title(catalog).click();
  assert.equal(h.reads.at(-1), catalog.ref);
  assert.equal(h.root.findByClass("inline-body").length, 2);
  assert.deepEqual(h.opened, []);
  h.dispose();
  const refreshed = directory(source, { viewState });
  assert.deepEqual(refreshed.reads, [constraint.ref]);
  await refreshed.click("全部收起");
  refreshed.dispose();
  assert.deepEqual(directory(source, { viewState }).reads, []);
});

test("directory preserves manual reads and filters across scopes, with separate copy and detail actions", async () => {
  const source = data([catalog, core, selected, constraint]);
  const h = directory(source);
  assert.deepEqual(h.reads, [core.ref, selected.ref]);
  await h.title(catalog).click();
  assert.equal(h.root.findByClass("inline-body").length, 3);
  const search = h.root.querySelectorAll("input")[0] as TestElement & { value: string };
  search.value = catalog.title;
  search.dispatchEvent(new Event("input"));
  assert.equal(h.root.findByClass("inline-body").length, 1);
  await h.click("复制正文");
  assert.deepEqual(h.copies, ["# d"]);
  await h.click("详情");
  assert.deepEqual(h.opened, [catalog.ref]);
  const [userTab, projectTab] = h.root.findByClass("flowdesk-memory-scope");
  await projectTab.click();
  assert.equal(search.value, "");
  assert.equal(h.title(constraint).getAttribute("aria-expanded"), "true");
  await h.click("全部收起");
  await userTab.click();
  assert.equal(search.value, catalog.title);
  await h.click("收起");
  assert.equal(h.root.ownerDocument.activeElement, h.title(catalog));
  await h.click("清除筛选");
  assert.equal(h.root.findByClass("inline-body").length, 2);
  await projectTab.click();
  assert.equal(h.title(constraint).getAttribute("aria-expanded"), "false");
  assert.deepEqual(h.reads, [core.ref, selected.ref, catalog.ref, constraint.ref]);
});

test("late, mismatched and failed inline responses do not paint stale content and can be retried", async () => {
  const source = data([catalog]);
  const pending: Array<(result: MemoryPanelData) => void> = [];
  const rendered: string[] = [];
  const h = directory(source, {
    readInline: () => new Promise(resolve => pending.push(resolve)),
    renderMarkdown: async text => { rendered.push(text); },
  });
  const reply = (content: string, ref = catalog.ref) => ({ ...source, detail: { ref, content } });
  const line = h.title(catalog);
  await line.click();
  await line.click();
  await line.click();
  pending[0](reply("stale"));
  pending[1](reply("mismatch", core.ref));
  await Promise.resolve();
  assert.match(h.root.textContent, /正文暂不可读/);
  await h.click("重试");
  pending[2]({ ...source, state: "unavailable" });
  await Promise.resolve();
  await h.click("重试");
  pending[3](reply("fresh"));
  await Promise.resolve();
  await line.click();
  await line.click();
  h.dispose();
  pending[4](reply("disposed"));
  await Promise.resolve();
  assert.deepEqual(rendered, ["fresh"]);
});

test("policy control switches filters with the keyboard, closes outside and degrades to a native select", async () => {
  const source = data([core, selected]);
  const fallback = directory(source);
  const select = fallback.root.querySelectorAll("select")[0] as TestElement & { value: string };
  select.value = "scenario";
  select.dispatchEvent(new Event("change"));
  assert.deepEqual(fallback.root.findByClass("flowdesk-memory-entry-title").map(item => item.text), [selected.title]);

  class PickerElement extends TestElement {
    constructor(tag: string) {
      super(tag);
      Object.assign(this.classList, { toggle: (name: string, force: boolean) => {
        if (force) this.classes.add(name);
        else this.classes.delete(name);
      } });
    }
    get id() { return this.attrs.id; }
    removeAttribute(key: string) { delete this.attrs[key]; }
    getBoundingClientRect() { return { top: 40, bottom: 76, right: 225 }; }
  }
  const root = new PickerElement("div");
  const doc = Object.assign(new EventTarget(), {
    defaultView: Object.assign(new EventTarget(), { AbortController }),
    documentElement: { clientWidth: 320, clientHeight: 480 },
    createElement: (tag: string) => new PickerElement(tag),
  });
  root.ownerDocument = doc;
  const dispose = renderMemoryPanel(root as unknown as HTMLElement, source, {
    readInline: async () => source, copy() {}, renderMarkdown: async () => {},
  });
  const trigger = root.findByClass("policy-trigger")[0];
  const key = (key: string) => trigger.dispatchEvent(Object.assign(new Event("keydown"), { key }));
  assert.equal(trigger.textContent, "全部策略");
  key("Enter");
  key("End");
  key("Enter");
  assert.equal(trigger.textContent, "场景偏好");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.deepEqual(root.findByClass("flowdesk-memory-entry-title").map(item => item.text), [selected.title]);
  await trigger.click();
  const options = root.findByClass("policy-option");
  assert.equal(options[2].getAttribute("aria-selected"), "true");
  assert.equal(trigger.getAttribute("aria-activedescendant"), options[2].getAttribute("id"));
  key("Home");
  key("Escape");
  assert.equal(trigger.textContent, "场景偏好");
  await trigger.click();
  doc.dispatchEvent(new Event("pointerdown"));
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  await trigger.click();
  dispose();
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
});
