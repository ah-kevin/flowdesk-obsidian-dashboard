import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { TestElement } from './support/dom';
import { compilePlugin, ownedEnvironment } from './support/owned-environment';

test('Opening knowledge relations mounts the sidebar before listing notes and opening their originals', async (t) => {
  const fixture = await ownedEnvironment(t);
  const bundle = fixture.path('plugin.cjs');
  compilePlugin(bundle);
  const Plugin = createRequire(import.meta.url)(bundle).default;
  const plugin = new Plugin();
  const guide = { path: 'Notes/Docs/Guide.md', extension: 'md', basename: 'Guide' };
  const opened: string[] = [];
  const commands = new Map<string, () => void>();
  const on = () => undefined;
  const panel = new TestElement();
  const content = new TestElement();
  const rightSplit = {};
  const outline = { getRoot: () => rightSplit, view: { containerEl: { getClientRects: () => [{}] } } };
  const app = {
    vault: {
      on,
      getMarkdownFiles: () => [guide],
      getAbstractFileByPath: (path: string) => (path === guide.path ? guide : null),
    },
    metadataCache: {
      on,
      resolvedLinks: {},
      getFileCache: () => ({ frontmatter: { summary: 'Scope' } }),
    },
    workspace: {
      on,
      onLayoutReady: on,
      rightSplit,
      rootSplit: {},
      iterateAllLeaves: (visit: (leaf: unknown) => void) => visit(outline),
      getActiveFile: () => null,
      getLeavesOfType: (type: string) => (view && view.getViewType() === type ? [leaf] : []),
      getRightLeaf: () => leaf,
      revealLeaf: async () => undefined,
      getLeaf: () => ({
        openFile: async (file: typeof guide) => {
          opened.push(file.path);
        },
      }),
    },
  };
  let view: { open(): Promise<void>; getViewType(): string } | undefined;
  const leaf = {
    app,
    contentEl: content,
    containerEl: panel,
    getRoot: () => rightSplit,
    get view() {
      return view;
    },
    async setViewState({ type }: { type: string }) {
      const created = plugin.views.get(type)(leaf);
      view = created;
      await created.open();
    },
  };
  plugin.app = app;
  plugin.addCommand = (command: { id: string; callback: () => void }) =>
    commands.set(command.id, command.callback);
  await plugin.onload();
  const hub = plugin.views.get('flowdesk-doc-hub')({ app, contentEl: new TestElement() });
  hub.onRelations(guide, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(view, undefined, 'automatic reading must not replace a visible Outline');

  const show = commands.get('open-knowledge-relations');
  assert.ok(show);
  show();
  await new Promise((resolve) => setImmediate(resolve));
  // Detached content can already contain results. Assert against the mounted pane.
  assert.ok(panel.contains(content), 'the host must attach the view before rendering');
  assert.ok(content.classes.has('fd-relations'));
  assert.match(panel.textContent, /全部知识资料/);
  assert.deepEqual(opened, []);
  await panel.findByClass('fd-rel-row')[0].click();
  assert.match(panel.textContent, /笔记引用/);
  await panel.findByClass('fd-rel-open')[0].click();
  assert.deepEqual(opened, [guide.path]);
  show();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(panel.children.length, 1);
  assert.match(panel.textContent, /全部知识资料/);
  hub.onRelations(guide);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(panel.textContent, /笔记引用/, 'explicit requests can switch away from Outline');
});

test('Unchanged scans preserve the knowledge list and changed sources or project summaries refresh it', async (t) => {
  const fixture = await ownedEnvironment(t);
  const bundle = fixture.path('plugin.cjs');
  compilePlugin(bundle);
  const Plugin = createRequire(import.meta.url)(bundle).default;
  const plugin = new Plugin();
  const guide = {
    path: 'Notes/Docs/Guide.md',
    name: 'Guide.md',
    basename: 'Guide',
    extension: 'md',
    stat: { mtime: 5 },
  };
  const card = {
    path: 'Notes/Projects/Studio.md',
    name: 'Studio.md',
    basename: 'Studio',
    extension: 'md',
    stat: { mtime: 4 },
  };
  const folder = { children: [guide] };
  let summary = 'Studio';
  const on = () => undefined;
  const app = {
    workspace: { on, onLayoutReady: on, getLeavesOfType: () => [] },
    vault: {
      on,
      adapter: { exists: async () => false },
      getAbstractFileByPath: (path: string) =>
        path === 'Notes/Docs' ? folder : path === card.path ? card : path === guide.path ? guide : null,
      getMarkdownFiles: () => [guide, card],
    },
    metadataCache: {
      on,
      resolvedLinks: {},
      getFileCache: (file: typeof guide) => ({
        frontmatter:
          file === card ? { summary } : { summary: 'Scope', type: 'wiki-topic', project: 'Studio' },
      }),
    },
  };
  plugin.app = app;
  await plugin.onload();
  const hub = plugin.views.get('flowdesk-doc-hub')({ app, contentEl: new TestElement() });
  let renders = 0;
  hub.renderAll = () => {
    renders++;
  };
  await hub.reload();
  await hub.reload();
  assert.equal(renders, 1, 'refocusing an unchanged list must not replace its rows');
  summary = 'Studio 2';
  await hub.reload();
  assert.equal(renders, 2, 'a project summary change updates the project cover');
  guide.stat.mtime++;
  await hub.reload();
  assert.equal(renders, 3, 'source edits are still visible');
});
