import { App, ItemView, Notice, setIcon, TFile, WorkspaceLeaf } from 'obsidian';
import { currentHub, type HubContext } from './doc-hub-view';
import { formatLocalDate, projectsOf, parseReviewed, stripFrontmatter, summaryOfBody } from './doc-hub-data';
import { knowledgeWarnings } from './knowledge-health';
import {
  projectBacklinks,
  knowledgeIndex,
  knowledgeKind,
  readingLinks,
  type KnowledgeIndex,
  type KnowledgeNode,
  type Reference,
} from './knowledge-links';
import { excerpt, headingRange, mountExcerpt, readingLocation } from './knowledge-reader';

export const RELATIONS_VIEW = 'flowdesk-knowledge-relations';
const kindLabels = { project: '项目', doc: '文档', plan: '方案', research: '调研' };
interface Options {
  history?: boolean;
  anchor?: string;
  hub?: HubContext;
}
type Direction = 'direct' | 'incoming' | 'outgoing' | 'second';
type Target = Pick<Reference, 'path' | 'anchor'>;

function button(parent: HTMLElement, title: string, run?: () => void, glyph?: string) {
  const b = parent.createEl('button', { attr: { type: 'button', 'aria-label': title, title } });
  if (glyph) setIcon(b, glyph);
  else b.textContent = title;
  if (run) b.addEventListener('click', run);
  return b;
}

function section(parent: HTMLElement, label: string, count?: number) {
  const group = parent.createDiv({ cls: 'fd-rel-group' });
  const heading = group.createEl('strong', { text: label });
  if (count !== undefined) heading.createEl('small', { text: String(count) });
  return group;
}

function batch<T>(
  host: HTMLElement,
  items: T[],
  limit: number,
  show: (parent: HTMLElement, item: T) => void
) {
  items.slice(0, limit).forEach((item) => show(host, item));
  if (items.length <= limit) return;
  const more = host.createEl('details');
  more.createEl('summary', { text: '其余 ' + (items.length - limit) + ' 项' });
  more.addEventListener('toggle', () => {
    if (more.open && more.childElementCount === 1) items.slice(limit).forEach((item) => show(more, item));
  });
}

export function openCurrentRelations(app: App) {
  const hub = currentHub(app.workspace)?.hubContext;
  if (hub) return openKnowledgeRelations(app, hub.path, { hub });
  const path = app.workspace.getActiveFile()?.path;
  return openKnowledgeRelations(app, path && knowledgeKind(path) ? path : null);
}

export async function openKnowledgeRelations(app: App, path: string | null, options: Options = {}) {
  try {
    const { workspace } = app;
    const existing = workspace
      .getLeavesOfType(RELATIONS_VIEW)
      .find((leaf) => leaf.getRoot() !== workspace.rootSplit);
    const leaf = existing ?? workspace.getRightLeaf(false) ?? workspace.getLeaf('tab');
    if (!existing) await leaf.setViewState({ type: RELATIONS_VIEW, active: true });
    await workspace.revealLeaf(leaf);
    if (leaf.view instanceof KnowledgeRelationsView) leaf.view.focusPath(path, options);
    else new Notice('知识关联面板尚未就绪，请重新打开。');
  } catch {
    new Notice('知识关联暂不可用，请重新打开。');
  }
}

export class KnowledgeRelationsView extends ItemView {
  private lastFile?: TFile;
  private center: string | null = null;
  private projectScope?: HubContext;
  private anchor = '';
  private follow = true;
  private history = false;
  private timer?: number;
  private disposed = false;
  private query = '';
  private trail: {
    path: string | null;
    anchor: string;
    scroll: number;
    query: string;
    direction: Direction;
    projectScope?: HubContext;
  }[] = [];
  private direction: Direction = 'direct';

  constructor(
    leaf: WorkspaceLeaf,
    private openProject?: (name: string) => void,
    private onFollowChange?: (follow: boolean) => void
  ) {
    super(leaf);
  }
  getViewType() {
    return RELATIONS_VIEW;
  }
  getDisplayText() {
    return '知识关联';
  }
  getIcon() {
    return 'link';
  }

  async onOpen() {
    this.disposed = false;
    this.contentEl.addClass('fd-relations');
    // Obsidian returns the previous Markdown file while a custom view is active.
    const hub = currentHub(this.app.workspace);
    const file = hub ? null : this.app.workspace.getActiveFile();
    if (hub) this.setHubTarget(hub.hubContext);
    if (file && knowledgeKind(file.path)) {
      this.lastFile = file;
      this.center = file.path;
    }
    this.registerEvent(
      this.app.workspace.on('file-open', (next) => {
        if (!next || !knowledgeKind(next.path)) return;
        this.lastFile = next;
        if (this.follow && next.path !== this.center && !currentHub(this.app.workspace)) this.focusPath(next.path);
      })
    );
    const refresh = () => {
      if (this.disposed) return;
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.render(), 220);
    };
    this.registerEvent(
      this.app.metadataCache.on('resolve', (f) => {
        if (knowledgeKind(f.path)) refresh();
      })
    );
    this.registerEvent(
      this.app.metadataCache.on('changed', (f) => {
        if (knowledgeKind(f.path)) refresh();
      })
    );
    this.registerEvent(
      this.app.vault.on('rename', (f, previous) => {
        if (this.center === previous) this.center = f.path;
        for (const entry of this.trail) if (entry.path === previous) entry.path = f.path;
        if (knowledgeKind(previous) || knowledgeKind(f.path)) refresh();
      })
    );
    this.registerEvent(
      this.app.vault.on('delete', (f) => {
        if (knowledgeKind(f.path)) refresh();
      })
    );
    this.render();
  }

  async onClose() {
    this.disposed = true;
    window.clearTimeout(this.timer);
  }

  get isFollowing(): boolean {
    return this.follow;
  }

  private setHubTarget(target: HubContext) {
    this.center = target.path;
    this.projectScope = target.documents ? target : undefined;
    this.anchor = '';
    this.query = '';
    this.direction = 'direct';
    this.trail = [];
    this.contentEl.scrollTop = 0;
  }

  followHub(target: HubContext) {
    if (!this.follow || this.disposed) return;
    if (this.center === target.path && !target.documents && !this.projectScope && !this.query &&
        !this.anchor && !this.trail.length && this.direction === 'direct') return;
    this.setHubTarget(target);
    this.render();
  }

  focusPath(path: string | null, options: Options = {}) {
    if (!this.follow) {
      new Notice('知识关联已固定，点击「已固定」恢复跟随。');
      return;
    }
    if (options.hub) return this.followHub(options.hub);
    this.history = options.history ?? this.history;
    this.navigate(path, options.anchor?.replace(/^#/, '') ?? '');
  }

  private navigate(path: string | null, anchor = '') {
    if (path !== this.center || anchor !== this.anchor) {
      this.trail.push({
        path: this.center,
        anchor: this.anchor,
        scroll: this.contentEl.scrollTop,
        query: this.query,
        direction: this.direction,
        projectScope: this.projectScope,
      });
      if (this.trail.length > 20) this.trail.shift();
    }
    this.projectScope = undefined;
    this.center = path;
    this.anchor = anchor;
    this.query = '';
    this.direction = 'direct';
    this.contentEl.scrollTop = 0;
    this.render();
  }

  // Obsidian owns View.open() and calls it to attach this view before onOpen().
  private async openNote(path: string, anchor = '') {
    const { workspace, vault, metadataCache } = this.app;
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !knowledgeKind(path)) {
      new Notice('资料已移出范围，请重新选择。');
      return;
    }
    try {
      const location = anchor && await readingLocation(
        metadataCache.getFileCache(file)?.headings ?? [], anchor, () => vault.cachedRead(file)
      );
      if (anchor && !location) new Notice('未找到唯一匹配的标题或锚点，将打开整篇原文。');
      const existing = workspace
        .getLeavesOfType('markdown')
        .find((leaf) => leaf.getRoot() === workspace.rootSplit && leaf.getViewState().state?.file === path);
      const leaf = existing ?? workspace.getLeaf('tab');
      if (existing) await workspace.revealLeaf(existing);
      else await leaf.openFile(file);
      if (location && leaf.getViewState().state?.file === path) {
        leaf.setEphemeralState(location);
      }
    } catch {
      new Notice('未能打开或定位原文，请核对文件位置。');
    }
  }

  private render() {
    if (this.disposed) return;
    const root = this.contentEl;
    const scroll = root.scrollTop;
    const previousInput = root.querySelector('input');
    const searchFocused = !!previousInput && previousInput === root.ownerDocument.activeElement;
    root.empty();
    const index = knowledgeIndex(this.app, true);
    const header = root.createDiv({ cls: 'fd-rel-title' });
    button(
      header,
      '返回上一份资料',
      () => {
        const entry = this.trail.pop();
        if (!entry) return;
        this.center = entry.path;
        this.projectScope = entry.projectScope;
        this.query = entry.query;
        this.anchor = entry.anchor;
        this.direction = entry.direction;
        this.render();
        root.scrollTop = entry.scroll;
      },
      'arrow-left'
    ).disabled = !this.trail.length;
    header.createEl('strong', { text: '知识关联' });
    const pin = button(
      header,
      this.follow ? '固定这份资料' : '恢复跟随当前资料',
      () => {
        this.follow = !this.follow;
        this.onFollowChange?.(this.follow);
        const hub = currentHub(this.app.workspace);
        if (this.follow && hub) return this.followHub(hub.hubContext);
        const path = (this.app.workspace.getActiveFile() ?? this.lastFile)?.path;
        if (this.follow && path && knowledgeKind(path) && path !== this.center) this.navigate(path);
        else this.render();
      },
      this.follow ? 'locate' : 'pin'
    );
    pin.createSpan({ text: this.follow ? '跟随中' : '已固定' });
    pin.setAttribute('aria-pressed', String(!this.follow));
    pin.disabled = this.follow && !this.center;
    button(
      header,
      '查找全部资料',
      () => {
        this.navigate(null);
        root.querySelector('input')?.focus();
      },
      'search'
    ).disabled = !this.center;
    if (index.unparsed) root.createDiv({ cls: 'fd-rel-muted', text: index.unparsed + ' 份资料尚未解析。' });
    const node = this.center && index.documents.get(this.center);
    const file = node && this.app.vault.getAbstractFileByPath(node.path);
    if (node && file instanceof TFile) this.details(root, index, node, file);
    else if (this.center)
      root.createDiv({ cls: 'fd-rel-warning', text: '资料已移出范围或尚未解析，请返回或查找其他资料。' });
    this.search(root, index, searchFocused);
    root.scrollTop = scroll;
  }

  private row(host: HTMLElement, node: KnowledgeNode, anchor = '', hint = '') {
    const label = anchor || node.label;
    const item = button(host, '查看关联 · ' + label, () => this.navigate(node.path, anchor), 'file-text');
    item.addClass('fd-rel-row');
    item.title = node.path;
    const text = item.createSpan();
    text.createSpan({ text: label });
    const detail = [node.historical ? '历史' : '', hint, anchor ? node.label : node.summary]
      .filter(Boolean)
      .join(' · ');
    if (detail) text.createEl('small', { text: detail });
    setIcon(item.createSpan(), 'chevron-right');
  }

  private source(host: HTMLElement, node: KnowledgeNode, anchor: string) {
    const file = this.app.vault.getAbstractFileByPath(node.path);
    if (!(file instanceof TFile)) return;
    const group = host.createDiv({ cls: 'fd-rel-source' });
    const row = group.createDiv({ cls: 'fd-rel-line' });
    const label = anchor || node.label;
    const open = button(row, '打开原文 · ' + label, () => void this.openNote(node.path, anchor), 'book-open');
    open.addClass('fd-rel-row');
    const text = open.createSpan();
    text.createSpan({ text: label });
    const range = anchor && headingRange(this.app.metadataCache.getFileCache(file)?.headings ?? [], anchor);
    const position = range
      ? '第 ' + (range.start.position.start.line + 1) + ' 行'
      : anchor
        ? '打开时定位'
        : '';
    text.createEl('small', {
      text: [node.historical ? '历史' : '', anchor ? node.label : kindLabels[node.kind], position]
        .filter(Boolean)
        .join(' · '),
    });
    const expand = button(row, '预览原文 · ' + label, undefined, 'chevron-down');
    mountExcerpt(group, expand, async () => {
      if (this.app.vault.getAbstractFileByPath(node.path) !== file) throw Error('file moved');
      const body = await this.app.vault.cachedRead(file);
      return excerpt(body, this.app.metadataCache.getFileCache(file)?.headings ?? [], anchor);
    });
  }

  private details(root: HTMLElement, index: KnowledgeIndex, node: KnowledgeNode, file: TFile) {
    const links = readingLinks(index, node.path, this.history);
    const target = (ref: Target) => index.documents.get(ref.path)!;
    const cache = this.app.metadataCache.getFileCache(file);
    const meta = cache?.frontmatter;
    const area = root.createDiv({ cls: 'fd-rel-focus' });
    const names = projectsOf(meta ?? {});
    if (!names.length && node.kind !== 'project')
      names.push(...(projectBacklinks(this.app).get(node.path) ?? []));
    const caption = [names.join('、'), node.guide ? '导读' : kindLabels[node.kind]];
    area.createDiv({ cls: 'fd-rel-muted', text: caption.filter(Boolean).join(' / ') });
    const title = button(area, '打开原文 · ' + node.label, () => void this.openNote(node.path, this.anchor));
    title.addClass('fd-rel-open');
    title.textContent = node.label;
    setIcon(title.createSpan(), 'arrow-up-right');
    if (this.anchor) area.createDiv({ cls: 'fd-rel-muted', text: '# ' + this.anchor });
    const summary = area.createDiv({ cls: 'fd-rel-summary', text: node.summary });
    if (!node.summary)
      void this.app.vault
        .cachedRead(file)
        .then((body) => {
          summary.textContent = summaryOfBody(stripFrontmatter(body));
        })
        .catch(() => {
          summary.textContent = '摘要暂不可用，点击标题查看原文。';
        });
    const headings = (cache?.headings ?? []).filter((h) => h.level > 1 || h.heading !== node.label);
    if (headings.length) {
      const outline = area.createDiv({ cls: 'fd-rel-outline' });
      batch(outline, headings, 4, (host, h) => {
        const jump = button(host, h.heading, () => void this.openNote(node.path, h.heading));
        if (h.heading === this.anchor) jump.setAttribute('aria-current', 'location');
      });
    }
    if (node.historical) area.createDiv({ cls: 'fd-rel-warning', text: '历史资料，仅供追溯。' });
    if (meta?.status === 'draft')
      area.createDiv({ cls: 'fd-rel-warning', text: '设计草稿，不能据此认定已经实施。' });
    const verified = parseReviewed(meta?.verified_at);
    const reviewed = parseReviewed(meta?.reviewed);
    const dates = [
      verified && '核验记录 ' + formatLocalDate(new Date(verified)),
      reviewed && '上次回看 ' + formatLocalDate(new Date(reviewed)),
    ];
    if (dates.some(Boolean)) area.createDiv({ cls: 'fd-rel-muted', text: dates.filter(Boolean).join(' · ') });
    if (names.length) {
      const projects = section(root, '所属项目');
      for (const name of names) {
        const item = button(projects, name, () => {
          if (this.openProject) this.openProject(name);
          else {
            const ref = links.projects.find((r) => r.path.split('/').pop() === name + '.md');
            if (ref) void this.openNote(ref.path, ref.anchor);
            else new Notice('无法定位项目卡。');
          }
        });
        item.addClass('fd-rel-project');
        setIcon(item.createSpan(), 'arrow-up-right');
      }
    }
    const list = (name: string, refs: Target[]) => {
      if (refs.length)
        batch(section(root, name, refs.length), refs, 3, (host, ref) =>
          this.row(host, target(ref), ref.anchor)
        );
    };
    list('替代本页的资料', links.replacements);
    list('本页替代的资料', links.previous);
    list(node.guide ? '相关主题' : '相关导读与资料', links.related);
    const warnings = knowledgeWarnings(this.app, file);
    if (warnings.length) {
      const box = section(root, 'Obsidian 链接提示').createDiv({ cls: 'fd-rel-warning' });
      for (const text of warnings) box.createDiv({ text });
    }
    if (links.sources.length) {
      batch(section(root, '原文依据', links.sources.length), links.sources, 3, (host, ref) =>
        this.source(host, target(ref), ref.anchor)
      );
    }
    const relations = section(root, '笔记引用');
    const tabs = relations.createDiv({ cls: 'fd-rel-tabs' });
    const results = relations.createDiv();
    const show = () => {
      tabs.empty();
      results.empty();
      for (const [key, title] of [
        ['direct', '相邻'],
        ['incoming', '引用本页'],
        ['outgoing', '本页指向'],
        ['second', '二层'],
      ] as const) {
        const tab = button(tabs, key === 'second' ? title : title + ' ' + links[key].length, () => {
          this.direction = key;
          show();
          tabs.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
        });
        tab.setAttribute('aria-pressed', String(this.direction === key));
      }
      const paths = this.direction === 'second' ? links.secondLevel() : links[this.direction];
      if (!paths.length) results.createDiv({ cls: 'fd-rel-muted', text: '当前范围没有此类链接。' });
      batch(results, paths, 8, (host, path) => {
        const mutual = index.incoming.get(node.path)?.has(path) && index.outgoing.get(node.path)?.has(path);
        this.row(host, index.documents.get(path)!, '', mutual ? '双向' : '');
      });
    };
    show();
  }

  private search(root: HTMLElement, index: KnowledgeIndex, focused: boolean) {
    const group = section(root, this.center ? '查找关联资料' : this.projectScope?.project || '全部知识资料');
    if (this.projectScope) group.createDiv({cls:'fd-rel-muted', text:'当前项目没有可用的项目卡，以下是项目资料。'});
    const line = group.createDiv({ cls: 'fd-rel-line' });
    const input = line.createEl('input', {
      attr: { type: 'search', placeholder: '搜索标题或路径', 'aria-label': '搜索标题或路径' },
    });
    input.value = this.query;
    button(line, '含历史', () => {
      this.history = !this.history;
      this.render();
    }).setAttribute('aria-pressed', String(this.history));
    const results = group.createDiv();
    const nodes =
      this.center && index.documents.has(this.center) ? readingLinks(index, this.center, this.history) : null;
    let scope: Set<string> | undefined;
    const update = () => {
      results.empty();
      this.query = input.value;
      const q = this.query.trim().toLowerCase();
      if (this.center && !q) return;
      if (nodes && !scope) scope = new Set([...nodes.direct, ...nodes.secondLevel()]);
      const hits = [...index.documents.values()].filter(
        (n) =>
          (!this.projectScope?.documents || this.projectScope.documents.has(n.path)) &&
          (!scope || scope.has(n.path)) &&
          (this.history || !n.historical) &&
          (n.label + ' ' + n.path).toLowerCase().includes(q)
      );
      results.createDiv({ cls: 'fd-rel-muted', text: hits.length + ' 份资料' });
      batch(results, hits, 20, (host, node) => this.row(host, node));
    };
    input.addEventListener('input', update);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        results.querySelector('button')?.click();
      } else if (e.key === 'Escape' && input.value) {
        e.preventDefault();
        e.stopPropagation();
        input.value = '';
        update();
      }
    });
    update();
    if (focused) input.focus({ preventScroll: true });
  }
}
