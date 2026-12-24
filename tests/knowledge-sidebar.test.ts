import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test, { type TestContext } from 'node:test';
import { TestElement } from './support/dom';
import { compilePlugin, ownedEnvironment } from './support/owned-environment';

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

// Run the registered views, including the host open() hook. getActiveFile()
// deliberately reports the previous note while the custom view is active.
async function setup(t: TestContext) {
  const fixture = await ownedEnvironment(t);
  const bundle = fixture.path('plugin.cjs');
  compilePlugin(bundle);
  const Plugin = createRequire(import.meta.url)(bundle).default;
  const plugin = new Plugin();
  const rootSplit = {},
    rightSplit = { collapsed: false },
    group = {};
  const events = new Map<string, Set<(...values: unknown[]) => void>>();
  const on = (key: string, fn: (...values: unknown[]) => void) => {
    if (!events.has(key)) events.set(key, new Set());
    events.get(key)!.add(fn);
  };
  const emit = (key: string, ...values: unknown[]) => events.get(key)?.forEach((fn) => fn(...values));
  const card = { path: 'Notes/Projects/Studio.md', basename: 'Studio', extension: 'md' };
  const previous = { path: 'Notes/Docs/Previous.md', basename: 'Previous', extension: 'md' };
  const files = [card, previous];
  const outline = {
    type: 'outline',
    parent: group,
    pinned: false,
    getRoot: () => rightSplit,
    getViewState: () => ({ type: 'outline', pinned: outline.pinned }),
    view: { containerEl: { getClientRects: () => (side === outline ? [{}] : []) } },
  };
  const markdown = { getRoot: () => rootSplit, view: { getViewType: () => 'markdown' } };
  const main = { getRoot: () => rootSplit, view: undefined as unknown };
  let side: unknown = outline;
  const transitions: unknown[] = [];
  let beforeMount: Promise<void> | undefined;
  const content = Object.assign(new TestElement(), { getClientRects: () => (side === panel ? [{}] : []) });
  const panel = {
    contentEl: content,
    containerEl: new TestElement(),
    parent: group,
    getRoot: () => rightSplit,
    getViewState: () => ({ type: 'flowdesk-knowledge-relations' }),
    view: undefined as { open: () => Promise<void> } | undefined,
    async setViewState({ type }: { type: string }) {
      await beforeMount;
      const view = plugin.views.get(type)(panel);
      panel.view = view;
      await view.open();
    },
    get app() {
      return plugin.app;
    },
  };
  const workspace = {
    on,
    rootSplit,
    rightSplit,
    activeLeaf: markdown as unknown,
    getActiveFile: () => previous,
    getLeavesOfType: (type: string) =>
      type === 'outline' ? [outline] : type === 'flowdesk-knowledge-relations' && panel.view ? [panel] : [],
    iterateAllLeaves: (fn: (item: unknown) => void) => {
      fn(outline);
      if (panel.view) fn(panel);
    },
    getRightLeaf: () => panel,
    revealLeaf: async (leaf: unknown) => {
      transitions.push(leaf);
      side = leaf;
      emit('layout-change');
    },
  };
  plugin.app = {
    workspace,
    vault: {
      on,
      getMarkdownFiles: () => files,
      getAbstractFileByPath: (path: string) => files.find((f) => f.path === path),
    },
    metadataCache: { on, resolvedLinks: {}, getFileCache: () => ({ frontmatter: { summary: 'Details' } }) },
  };
  await plugin.onload();
  const hub = plugin.views.get('flowdesk-doc-hub')({
    app: plugin.app,
    contentEl: new TestElement(),
    getRoot: main.getRoot,
  });
  main.view = hub;
  const activate = async (leaf: unknown) => {
    workspace.activeLeaf = leaf;
    emit('active-leaf-change', leaf);
    emit('layout-change');
    await nextTurn();
  };
  return {
    content,
    outline,
    panel,
    rightSplit,
    transitions,
    hub,
    workspace,
    main,
    card,
    enter: () => activate(main),
    graph: () => activate({ getRoot: () => rootSplit, view: { getViewType: () => 'graph' } }),
    leave: () => activate(markdown),
    async project(name: string) {
      hub.onProject(name);
      hub.onContextChange();
      await nextTurn();
    },
    async select(leaf: unknown) {
      side = leaf;
      emit('layout-change');
      await nextTurn();
    },
    delayMount(p: Promise<void>) {
      beforeMount = p;
    },
    selected: () => side,
  };
}

test('Hub replaces stale Outline once, follows its project and returns to the same Outline', async (t) => {
  const f = await setup(t);
  await f.enter();
  assert.equal(f.selected(), f.panel);
  assert.match(f.content.textContent, /全部知识资料/);
  assert.equal(f.content.findByClass('fd-rel-focus').length, 0);
  const search = f.content.querySelector('input');
  await f.enter();
  assert.equal(f.content.querySelector('input'), search, 'layout noise must not replace the search field');
  await f.project('Studio');
  assert.match(f.content.findByClass('fd-rel-focus')[0].textContent, /Studio/);
  await f.project('No card');
  assert.match(f.content.textContent, /No card/);
  assert.doesNotMatch(f.content.textContent, /Previous|Studio/);
  await f.leave();
  assert.deepEqual(f.transitions, [f.panel, f.outline]);
});

test('Choosing a tab or a note by hand cancels restoration without stopping project following', async (t) => {
  const f = await setup(t);
  await f.enter();
  await f.select(f.outline);
  await f.project('Studio');
  assert.equal(f.selected(), f.outline);
  await f.leave();
  await f.enter();
  f.hub.onRelations(f.card);
  await nextTurn();
  await f.project('No card');
  assert.match(f.content.textContent, /No card/);
  await f.leave();
  assert.equal(f.selected(), f.panel);
});

test('A pinned Outline, a collapsed sidebar and a pinned association remain user-controlled', async (t) => {
  const f = await setup(t);
  f.outline.pinned = true;
  await f.enter();
  await f.leave();
  f.outline.pinned = false;
  f.rightSplit.collapsed = true;
  await f.enter();
  await f.leave();
  assert.equal(f.transitions.length, 0);
  f.rightSplit.collapsed = false;
  await f.enter();
  await f.project('Studio');
  const pin = f.content.querySelectorAll('button').find((b) => b.attrs['aria-label'] === '固定这份资料');
  assert.ok(pin);
  await pin.click();
  await f.project('No card');
  await f.leave();
  assert.equal(f.selected(), f.panel);
  assert.match(f.content.textContent, /Studio/);
});

test('An asynchronous sidebar open cannot take over after returning to Markdown', async (t) => {
  const f = await setup(t);
  let release!: () => void;
  f.delayMount(
    new Promise<void>((r) => {
      release = r;
    })
  );
  await f.enter();
  await f.leave();
  release();
  await nextTurn();
  assert.equal(f.selected(), f.outline);
  assert.equal(f.transitions.length, 0);
});

test('A graph round trip preserves the project and restores the same outline unless the user changed tabs', async (t) => {
  const f = await setup(t);
  await f.enter();
  await f.project('Studio');
  await f.graph();
  await f.enter();
  assert.match(f.content.textContent, /Studio/);
  await f.leave();
  assert.deepEqual(f.transitions, [f.panel, f.outline]);

  await f.enter();
  await f.graph();
  const custom = {};
  await f.select(custom);
  await f.enter();
  await f.leave();
  assert.equal(f.selected(), custom);
});

test('Graph shortcut coalesces clicks and reuses native filters without setting new view state', async (t) => {
  const f = await setup(t);
  const button = new TestElement('button');
  const query = 'file:NiuSaaS tag:#wiki-topic';
  const search = {
    value: query,
    getClientRects: () => [{}],
    focus: () => {
      focusCount++;
    },
  };
  let focusCount = 0,
    creations = 0,
    reveals = 0;
  const states: unknown[] = [];
  const graph = {
    getRoot: f.main.getRoot,
    view: {
      getViewType: () => 'graph',
      containerEl: {
        ownerDocument: { defaultView: { requestAnimationFrame: (callback: () => void) => callback() } },
        isConnected: true,
        querySelector: () => search,
      },
    },
    setViewState: async (state: unknown) => {
      states.push(state);
    },
  };
  Object.assign(f.workspace, {
    getLeavesOfType: (type: string) => (type === 'graph' && states.length ? [graph] : []),
    getLeaf: (type: string) => {
      assert.equal(type, 'tab');
      creations++;
      return graph;
    },
    revealLeaf: async (leaf: unknown) => {
      assert.equal(leaf, graph);
      f.workspace.activeLeaf = leaf;
      reveals++;
    },
  });
  await Promise.all([f.hub.openGraph(button), f.hub.openGraph(button)]);
  assert.equal(reveals, 1);
  f.workspace.activeLeaf = f.main;
  await f.hub.openGraph(button);
  assert.equal(creations, 1);
  assert.equal(reveals, 2);
  assert.deepEqual(states, [{ type: 'graph', active: true }]);
  assert.equal(focusCount, 2);
  assert.equal(search.value, query);
  assert.equal(button.disabled, false);
});

test('If Graph is disabled, only the new empty tab is closed and the button stays usable', async (t) => {
  const f = await setup(t);
  const button = new TestElement('button');
  let closed = 0;
  Object.assign(f.workspace, {
    getLeaf: () => ({
      getViewState: () => ({ type: 'empty', pinned: false }),
      view: { getViewType: () => 'empty' },
      setViewState: async () => {
        throw Error('unavailable');
      },
      detach: () => {
        closed++;
      },
    }),
  });
  await f.hub.openGraph(button);
  assert.equal(closed, 1);
  assert.equal(button.disabled, false);
});
