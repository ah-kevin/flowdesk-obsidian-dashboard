import { isDeepStrictEqual } from 'util';
import { FileSystemAdapter, ItemView, Notice, TFile, TFolder, Workspace, WorkspaceLeaf, setIcon } from 'obsidian';
import { checkedReviewPath, readWikiReview, type ReviewItem, type WikiReview } from '../web-workbench/flowdesk-workbench/wiki-review.mjs';
import { sourceCoverage, portfolioLabel, portfolioView, governanceProjects, renderReview, reviewCounts, reviewItems, type ReviewFinding } from '../web-workbench/flowdesk-workbench/public/knowledge-review.mjs';
import { createKnowledgeHealthReader, type Portfolio } from '../web-workbench/flowdesk-workbench/knowledge.mjs';
import { readingLocation } from './knowledge-reader';
import { projectBacklinks } from './knowledge-links';
import { projectCover } from './doc-hub-cover';
import { knowledgeSpace, matchingDocs, page, readingEntries, readingGroups, type KnowledgePage, type ProjectSection } from './knowledge-navigation';
import { knowledgeHome } from './knowledge-home';
import { fileMetadata, isHistorical } from './knowledge-health';
import { AtlasIndex, confirmAndTrashCollection, showReferences } from './atlas-index';
import type { AtlasPreview } from './atlas-preview';
import { buildAtlasPrompt, pageMatches } from './atlas-data';
import {
  DOC_HUB_FOLDERS, DOC_HUB_KIND_LABELS, SUMMARY_LIMIT, UNLINKED_PROJECT, agoText, buildAtlasDoc, buildDoc, formatLocalDate, groupByProject, groupRecent, isHidden, kindOfPath,
  markReviewed, pinnedDocs, resolveKey, reviewBadge, setPinned, stripFrontmatter, summaryOfBody, type DocHubDoc, type DocHubKeyAction, type DocHubTab, type ProjectGroup,
} from './doc-hub-data';
import { DOC_HUB_STYLES, effectiveTheme, nextStyle, normalizePrefs, styleLabel, toggleTheme, type DocHubPrefs, type DocHubStyleId, type DocHubTheme } from './doc-hub-style';

export const DOC_HUB_VIEW_TYPE = 'flowdesk-doc-hub';
export const DOC_HUB_HOVER_SOURCE = 'flowdesk-doc-hub';
const RECENT_CAP = 48;
const REFRESH_DELAY = 300;
const HOVER_DELAY = 700;
const TITLES: Record<DocHubTab, string> = {
  home: '知识首页', topics: '所有主题', recent: '资料库', review: '待核对', history: '历史', pinned: '收藏', project: '按项目', space: '项目空间',
};

export interface DocHubHost { prefs(): unknown; savePrefs(prefs: DocHubPrefs): Promise<void> }

export interface HubContext {
  project: string | null;
  path: string | null;
  // A project without a card can only show its own indexed notes.
  documents?: ReadonlySet<string>;
}

export function mainLeaf(workspace: Workspace): WorkspaceLeaf | null {
  const active = workspace.activeLeaf;
  if (active && active.getRoot?.() === workspace.rootSplit) return active;
  return workspace.getMostRecentLeaf?.(workspace.rootSplit) ?? null;
}

export function currentHub(workspace: Workspace): DocHubView | undefined {
  const leaf = mainLeaf(workspace);
  return leaf?.view instanceof DocHubView && leaf.getRoot() === workspace.rootSplit ? leaf.view : undefined;
}

export async function openDocHub(workspace: Workspace): Promise<void> {
  const existing = workspace.getLeavesOfType(DOC_HUB_VIEW_TYPE)[0];
  const leaf = existing ?? workspace.getLeaf('tab');
  if (!existing) await leaf.setViewState({ type: DOC_HUB_VIEW_TYPE, active: true });
  await workspace.revealLeaf(leaf);
  // Revealing an existing tab does not necessarily make it the active main view.
  if (workspace.activeLeaf !== leaf && leaf.getRoot() === workspace.rootSplit &&
      leaf.view.containerEl.getClientRects().length) workspace.setActiveLeaf(leaf, {focus:true});
}

export class DocHubView extends ItemView {
  private docs: DocHubDoc[] = [];
  private summaries = new Map<string, { mtime: number; text: string }>();
  private location = page('home');
  private previous: KnowledgePage[] = [];
  private next: KnowledgePage[] = [];
  private get tab() { return this.location.tab; }
  private get filter() { return this.location.filter; }
  private selectedPath = '';
  private projectColors = new Map<string, number>();
  private projectMenuOpen = false;
  private review: WikiReview = { status: 'missing', items: [] };
  private warnings = new Map<string, ReviewFinding[]>();
  private readHealth = createKnowledgeHealthReader();
  private healthNotice = '';
  private loading = true;
  private lastRefreshDay = '';
  private portfolios: Portfolio[] = [];
  private projectSummaries = new Map<string, string>();
  private unresolved = 0;
  private showAllRecent = false;
  private prefs: DocHubPrefs;
  private generation = 0;
  private timer: number | null = null;
  private hoverTimer: number | null = null;
  private closed = false;
  private readonly atlasIndex = new AtlasIndex();
  private els!: Record<'root' | 'sub' | 'aside' | 'scroll' | 'back' | 'forward' | 'crumb' | 'tabs' | 'filters' | 'list' | 'searchBox' | 'theme' | 'preset' | 'presetName' | 'menu' | 'full', HTMLElement> & { search: HTMLInputElement };
  constructor(
    leaf: WorkspaceLeaf,
    private readonly host: DocHubHost,
    private readonly atlasPreview: AtlasPreview,
    private readonly onRelations?: (file?: TFile, auto?: boolean) => void,
    private readonly onContextChange?: () => void,
  ) {
    super(leaf);
    this.prefs = normalizePrefs(host.prefs());
  }
  getViewType(): string { return DOC_HUB_VIEW_TYPE; }
  getDisplayText(): string { return '知识中心'; }
  getIcon(): string { return 'library'; }

  async onOpen(): Promise<void> {
    this.closed = false;
    this.loading = true;
    this.buildShell();
    const touch = (path: string) => { if (kindOfPath(path) || path.startsWith('Notes/Projects/') || path.startsWith('Attachments/archify/')) this.scheduleReload(); };
    this.registerEvent(this.app.metadataCache.on('changed', file => touch(file.path)));
    this.registerEvent(this.app.metadataCache.on('resolved', () => { if (this.unresolved) this.scheduleReload(); }));
    this.registerEvent(this.app.metadataCache.on('resolve', file => { touch(file.path); }));
    this.registerEvent(this.app.vault.on('create', file => touch(file.path)));
    this.registerEvent(this.app.vault.on('delete', file => touch(file.path)));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => { touch(file.path); touch(oldPath); }));
    // 未显式选择明暗时跟随 Obsidian：主题切换后同步开关与 data-theme，不需要重开视图。
    this.registerEvent(this.app.workspace.on('css-change', () => this.syncChrome()));
    // 图集是 HTML，Obsidian 不一定为它发文件事件；回到知识中心时顺带按 mtime 增量刷新。
    this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => { if (leaf === this.leaf && !this.loading && this.timer === null) this.scheduleReload(); }));
    await this.reload();
  }
  async onClose(): Promise<void> { this.closed = true; this.generation++; if (this.timer !== null) window.clearTimeout(this.timer); this.timer = null; this.cancelHover(); }

  private currentTheme(): DocHubTheme { return effectiveTheme(this.prefs, this.contentEl.ownerDocument.body.classList.contains('theme-light') ? 'light' : 'dark'); }
  private scheduleReload(): void {
    if (this.closed) return;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = null; void this.reload(); }, REFRESH_DELAY);
  }

  /** 实时读取三个目录及其子目录的 Markdown；摘要缺失时读正文，并按 mtime 缓存。 */
  private async reload(): Promise<void> {
    const generation = ++this.generation;
    const { adapter } = this.app.vault;
    if (adapter instanceof FileSystemAdapter) {
      void readWikiReview(adapter.getBasePath()).then(report => {
        if (this.closed || generation !== this.generation || isDeepStrictEqual(report, this.review)) return;
        this.review = report;
        if (!this.loading) this.renderBody();
      });
    }
    const health = adapter instanceof FileSystemAdapter
      ? this.readHealth(adapter.getBasePath()).catch(() => null)
      : null;
    const files: TFile[] = [];
    const collect = (dir: TFolder) => {
      for (const child of dir.children) {
        if (child.name.startsWith('.')) continue;
        if (child instanceof TFolder) collect(child);
        else if (child instanceof TFile && kindOfPath(child.path)) files.push(child);
      }
    };
    for (const folder of Object.keys(DOC_HUB_FOLDERS)) {
      const dir = this.app.vault.getAbstractFileByPath(folder);
      if (dir instanceof TFolder) collect(dir);
    }
    const docs = (await Promise.all(files.map(file => this.toDoc(file)))).filter((doc): doc is DocHubDoc => !!doc);
    const backlinks = projectBacklinks(this.app);
    for (const doc of docs) {
      if (!doc.projects.length) doc.projects = backlinks.get(doc.path) ?? [];
    }
    let unresolved = files.length - docs.length;
    try {
      for (const collection of await this.atlasIndex.load(this.app)) {
        const source = collection.documentPath && this.app.vault.getAbstractFileByPath(collection.documentPath);
        const sourceMeta = source instanceof TFile ? fileMetadata(this.app, source) : undefined;
        if (source instanceof TFile && !sourceMeta) { unresolved++; continue; }
        docs.push(buildAtlasDoc({ ...collection, sourceMeta }));
      }
    } catch (error) { new Notice(`图集读取失败：${error instanceof Error ? error.message : String(error)}`); }
    const atlasPinned = new Set(this.prefs.atlasPinned ?? []);
    for (const doc of docs) if (doc.atlas) doc.pinned = atlasPinned.has(doc.atlas.collection);
    if (this.closed || generation !== this.generation) return;
    const catalog = await health;
    if (this.closed || generation !== this.generation) return;
    const warnings = new Map<string, ReviewFinding[]>();
    const knowledge = new Map(catalog?.documents.map(doc => [doc.path.normalize('NFC'), doc]));
    const healthNotice = catalog?.source.status === 'ok' ? '' :
      catalog?.source.detail ?? '知识目录暂不可用，当前引用统计不完整。';
    for (const doc of docs) {
      if (doc.atlas) continue;
      const entry = knowledge.get(doc.path.normalize('NFC'));
      if (!entry) continue;
      // Use the same declared owner/backlink decision when filtering a review.
      doc.projects = entry.projects;
      doc.sourceCount = entry.sourceCount;
      if (entry.findings.length) warnings.set(doc.path, entry.findings);
    }
    const projectSummaries = new Map<string, string>();
    for (const name of new Set(docs.flatMap(doc => doc.projects))) {
      const card = this.projectFile(name);
      if (!card) continue;
      const meta = fileMetadata(this.app, card);
      const summary = [meta?.summary, meta?.description].find((value): value is string => typeof value === 'string' && !!value.trim());
      projectSummaries.set(name, summary ?? '');
    }
    // Returning from a side pane can trigger a rescan. Keep the live list, focus
    // and scroll position intact when the data used to render it has not changed.
    const day = new Date().toDateString();
    if (!this.loading && this.unresolved === unresolved && this.healthNotice === healthNotice && this.lastRefreshDay === day
      && isDeepStrictEqual(this.docs, docs) && isDeepStrictEqual(this.warnings, warnings)
      && isDeepStrictEqual(this.portfolios, catalog?.portfolios ?? [])
      && isDeepStrictEqual(this.projectSummaries, projectSummaries)) return;

    this.portfolios = catalog?.portfolios ?? [];

    this.lastRefreshDay = day;
    this.healthNotice = healthNotice;
    this.warnings = warnings;
    this.projectSummaries = projectSummaries;
    this.unresolved = unresolved;
    this.loading = false;
    this.docs = docs;
    this.renderAll();
    this.onContextChange?.();
  }
  private async toDoc(file: TFile): Promise<DocHubDoc | null> {
    const meta = fileMetadata(this.app, file);
    if (!meta) return null;
    let summary = typeof meta?.summary === 'string' ? Array.from(meta.summary.trim()).slice(0, SUMMARY_LIMIT).join('') : '';
    if (!summary) {
      const cached = this.summaries.get(file.path);
      if (cached && cached.mtime === file.stat.mtime) summary = cached.text;
      else {
        summary = await this.app.vault.cachedRead(file).then(text => summaryOfBody(stripFrontmatter(text)), () => '');
        this.summaries.set(file.path, { mtime: file.stat.mtime, text: summary });
      }
    }
    return buildDoc(file.path, file.basename, file.stat.mtime, meta, summary);
  }

  private buildShell(): void {
    const root = this.contentEl;
    root.empty(); root.addClass('fd-dochub'); root.setAttr('tabindex', '-1');
    const aside = root.createEl('nav', { cls: 'fd-knowledge-aside', attr: { 'aria-label': '知识导航' } });
    const brand = this.button(aside, 'brand', 'FlowDesk', () => this.navigate(page('home')), 'layers');
    brand.createSpan({ text: '知识库' });
    const find = this.button(aside, 'find', '搜索知识', () => {
      this.navigate(page('recent'));
      this.find();
    }, 'search');
    find.createEl('kbd', { text: '/' });
    const tabs = aside.createDiv({ cls: 'fd-knowledge-nav' });
    const scrim = this.button(root, 'scrim', '', () => root.removeClass('drawer-open'));
    scrim.setAttr('aria-label', '关闭导航');
    const main = root.createDiv({ cls: 'fd-knowledge-main' });
    const tools = main.createDiv({ cls: 'fd-knowledge-tools' });
    this.iconButton(tools, 'panel-left', '展开或收起导航', () => {
      if (root.clientWidth <= 760) root.toggleClass('drawer-open', !root.hasClass('drawer-open'));
      else root.toggleClass('nav-closed', !root.hasClass('nav-closed'));
    });
    const back = this.iconButton(tools, 'chevron-left', '后退', () => this.move(this.previous, this.next));
    const forward = this.iconButton(tools, 'chevron-right', '前进', () => this.move(this.next, this.previous));
    const crumb = tools.createDiv({ cls: 'fd-knowledge-crumb' });
    this.iconButton(tools, 'search', '搜索知识（/）', () => this.find());
    const graph = this.iconButton(tools, 'network', '打开原生关系图谱', () => void this.openGraph(graph));
    graph.addClass('fd-knowledge-graph');
    graph.createSpan({ cls: 'fd-knowledge-label', text: '图谱' });
    if (this.onRelations) this.iconButton(tools, 'panel-right', '查看关联', () => {
      const file = this.tab === 'space' ? this.projectFile(this.filter.project!) : undefined;
      this.onRelations?.(file);
    });
    const scroll = main.createDiv({ cls: 'fd-knowledge-scroll' });
    const pane = scroll.createDiv({ cls: 'fd-knowledge-pane' });
    const sub = pane.createDiv({ cls: 'fd-knowledge-intro' });
    const searchBox = pane.createDiv({ cls: 'fd-dochub-searchbox' });
    searchBox.createSpan({ cls: 'fd-dochub-ticon fd-dochub-search-icon', attr: { 'aria-hidden': 'true' } });
    const search = searchBox.createEl('input', { cls: 'fd-dochub-search', attr: { type: 'search', placeholder: '搜索标题 / 摘要 / 项目 / 图集内容…', 'aria-label': '搜索文档', 'aria-keyshortcuts': '/', spellcheck: 'false' } });
    searchBox.createEl('kbd', { cls: 'fd-dochub-search-kbd', text: '/', attr: { 'aria-hidden': 'true' } });
    const clear = searchBox.createEl('button', { cls: 'fd-dochub-search-clear', attr: { type: 'button', title: '清除搜索（Esc）', 'aria-label': '清除搜索' } });
    clear.createSpan({ cls: 'fd-dochub-ticon', attr: { 'aria-hidden': 'true' } });
    search.addEventListener('input', () => { this.filter.query = search.value; this.showAllRecent = false; this.syncSearch(); this.renderBody(); });
    clear.addEventListener('click', () => { search.value = ''; this.filter.query = ''; this.syncSearch(); this.renderBody(); search.focus(); });
    const bar = tools.createDiv({ cls: 'fd-dochub-toolbar', attr: { role: 'toolbar', 'aria-label': '知识中心工具' } });
    const theme = bar.createEl('button', { cls: 'fd-dochub-tbtn fd-dochub-theme', attr: { type: 'button', title: '切换主题（T）', 'aria-keyshortcuts': 'T' } });
    theme.createSpan({ cls: 'fd-dochub-ticon fd-dochub-theme-icon', attr: { 'aria-hidden': 'true' } });
    const wrap = bar.createDiv({ cls: 'fd-dochub-preset-wrap' });
    const preset = wrap.createEl('button', { cls: 'fd-dochub-tbtn fd-dochub-preset', attr: { type: 'button', title: '选择视觉风格（S 循环切换）', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-keyshortcuts': 'S' } });
    preset.createSpan({ cls: 'fd-dochub-mark', attr: { 'aria-hidden': 'true' } });
    const presetName = preset.createSpan({ cls: 'fd-dochub-preset-name' });
    preset.createSpan({ cls: 'fd-dochub-ticon fd-dochub-chevron', attr: { 'aria-hidden': 'true' } });
    const menu = wrap.createDiv({ cls: 'fd-dochub-menu', attr: { role: 'menu', 'aria-label': '视觉风格' } });
    const heading = menu.createDiv({ cls: 'fd-dochub-menu-heading', attr: { role: 'presentation' } });
    heading.createSpan({ text: '视觉表达' });
    const shortcut = heading.createSpan({ cls: 'fd-dochub-menu-shortcut' });
    shortcut.createEl('kbd', { text: 'S' }); shortcut.appendText('循环切换');
    for (const item of DOC_HUB_STYLES) {
      const option = menu.createEl('button', { cls: 'fd-dochub-option', attr: { type: 'button', role: 'menuitemradio', 'aria-checked': 'false', tabindex: '-1', 'data-style-id': item.id } });
      option.createSpan({ cls: `fd-dochub-swatch is-${item.id}`, attr: { 'aria-hidden': 'true' } });
      const copy = option.createSpan({ cls: 'fd-dochub-option-copy' });
      copy.createEl('strong', { text: item.label }); copy.createEl('small', { text: item.hint });
      option.createSpan({ cls: 'fd-dochub-check', attr: { 'aria-hidden': 'true' } });
    }
    const full = bar.createEl('button', { cls: 'fd-dochub-tbtn fd-dochub-full', attr: { type: 'button', title: '全屏（F）', 'aria-keyshortcuts': 'F' } });
    full.createSpan({ cls: 'fd-dochub-ticon fd-dochub-full-icon', attr: { 'aria-hidden': 'true' } });
    theme.addEventListener('click', () => this.act({ type: 'theme' }));
    full.addEventListener('click', () => this.act({ type: 'fullscreen' }));
    preset.addEventListener('click', () => (this.menuOpen() ? this.closeMenu(false) : this.openMenu(false)));
    preset.addEventListener('keydown', event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); if (!this.menuOpen()) this.openMenu(event.key === 'ArrowUp'); } });
    menu.addEventListener('click', event => {
      const option = (event.target as HTMLElement).closest<HTMLElement>('[data-style-id]');
      if (option) { this.setStyle(option.dataset.styleId as DocHubStyleId); this.closeMenu(true); }
    });
    menu.addEventListener('keydown', event => this.onMenuKey(event));
    const filters = pane.createDiv({ cls: 'fd-dochub-filters' });
    const list = pane.createDiv({ cls: 'fd-dochub-list' });
    this.els = { root, aside, scroll, back, forward, crumb, sub, tabs, filters, list, searchBox, theme, preset, presetName, menu, full, search };
    this.registerDomEvent(root, 'keydown', event => {
      const target = event.target as HTMLElement;
      if (event.key === 'Escape' && root.hasClass('drawer-open')) {
        root.removeClass('drawer-open');
        root.focus();
        return;
      }
      const action = resolveKey(event.key, ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable || !!target.closest?.('.fd-dochub-project-wrap'), event.metaKey || event.ctrlKey || event.altKey);
      if (action) { event.preventDefault(); this.act(action); }
    });
    // 点击菜单与触发按钮之外的位置关闭风格菜单；全屏状态变化时同步按钮。
    this.registerDomEvent(root.ownerDocument, 'click', event => {
      const target = event.target as Node;
      if (!this.els.menu.contains(target) && !this.els.preset.contains(target)) this.closeMenu(false);
      if (this.projectMenuOpen && !(target as HTMLElement).closest?.('.fd-dochub-project-wrap')) this.closeProjectMenu(false);
    });
    this.registerDomEvent(root.ownerDocument, 'fullscreenchange', () => this.syncChrome());
    this.renderAll();
    root.focus();
  }


  private act(action: DocHubKeyAction): void {
    if (action.type === 'focus-search') this.find();
    else if (action.type === 'tab') this.navigate(page(action.tab));
    else if (action.type === 'theme') { this.prefs = { ...this.prefs, theme: toggleTheme(this.currentTheme()) }; this.persistPrefs(); }
    else if (action.type === 'style') this.setStyle(nextStyle(this.prefs.style));
    else if (action.type === 'fullscreen') void this.toggleFullscreen();
    else { this.closeMenu(false); this.filter.query = ''; this.els.search.value = ''; this.syncSearch(); this.els.search.blur(); this.els.root.focus(); this.renderBody(); }
  }
  /** 有内容时才显示清除按钮、隐藏 `/` 提示。 */
  private syncSearch(): void { this.els.searchBox.toggleClass('has-value', this.els.search.value.length > 0); }
  private setStyle(style: DocHubStyleId): void { this.prefs = { ...this.prefs, style }; this.persistPrefs(); }
  private persistPrefs(): void {
    this.syncChrome();
    this.host.savePrefs(this.prefs).catch(error => new Notice(`知识中心设置未能保存：${error instanceof Error ? error.message : String(error)}`));
  }

  private renderAll(): void { this.syncChrome(); this.renderBody(); }
  /** 同步工具栏与根元素状态：生效明暗、风格、菜单选中项、全屏按钮。 */
  private syncChrome(): void {
    const { root, theme, preset, presetName, menu, full } = this.els;
    const dark = this.currentTheme() === 'dark', fullscreen = root.ownerDocument.fullscreenElement === root;
    root.setAttr('data-theme', dark ? 'dark' : 'light'); root.setAttr('data-style', this.prefs.style);
    theme.setAttr('aria-pressed', String(dark)); theme.setAttr('aria-label', `切换颜色主题（当前${dark ? '深色' : '浅色'}）`);
    presetName.setText(styleLabel(this.prefs.style)); preset.setAttr('aria-label', `选择视觉风格（当前${styleLabel(this.prefs.style)}）`);
    menu.querySelectorAll<HTMLElement>('[data-style-id]').forEach(option => option.setAttr('aria-checked', String(option.dataset.styleId === this.prefs.style)));
    full.setAttr('aria-pressed', String(fullscreen)); full.setAttr('aria-label', fullscreen ? '退出全屏' : '进入全屏'); full.title = fullscreen ? '退出全屏（F / Esc）' : '全屏（F）';
  }

  /** 项目筛选菜单：沿用视觉风格菜单的外观与键盘交互；筛选行每次重绘，所以展开状态单独记在 projectMenuOpen 里。 */
  private renderProjectMenu(parent: HTMLElement, projects: ProjectGroup[], total: number): void {
    const wrap = parent.createDiv({ cls: 'fd-dochub-project-wrap' });
    const counts = new Map(projects.map(group => [group.name,
      this.tab === 'review' ? reviewCounts([], this.reviewDocuments(group.docs)).total : group.docs.length]));
    if (this.tab === 'review') {
      for (const name of governanceProjects(this.review)) {
        if (!counts.has(name)) counts.set(name, 0);
      }
      for (const item of this.candidates()) {
        for (const name of item.subjects ?? [item.project]) counts.set(name, (counts.get(name) ?? 0) + 1);
        total++;
      }
    }
    const current = this.filter.project;
    const trigger = wrap.createEl('button', { cls: `fd-dochub-chip fd-dochub-project-trigger${current ? ' is-on' : ''}`, attr: { type: 'button', title: '按项目筛选', 'aria-haspopup': 'menu', 'aria-expanded': String(this.projectMenuOpen) } });
    trigger.createSpan({ cls: 'fd-dochub-project-label', text: current ?? `全部项目（${counts.size}）` });
    trigger.createSpan({ cls: 'fd-dochub-ticon fd-dochub-chevron', attr: { 'aria-hidden': 'true' } });
    const menu = wrap.createDiv({ cls: `fd-dochub-menu is-project${this.projectMenuOpen ? ' is-open' : ''}`, attr: { role: 'menu', 'aria-label': '按项目筛选' } });
    const heading = menu.createDiv({ cls: 'fd-dochub-menu-heading', attr: { role: 'presentation' } });
    heading.createSpan({ text: '按项目筛选' }); heading.createSpan({ text: `${counts.size} 个项目` });
    const entries: Array<[string, string, number]> = [['', '全部项目', total]];
    for (const [name, count] of counts) entries.push([name, name, count]);
    for (const [value, name, count] of entries) {
      const on = (current ?? '') === value;
      const option = menu.createEl('button', { cls: 'fd-dochub-option', attr: { type: 'button', role: 'menuitemradio', 'aria-checked': String(on), tabindex: '-1', 'data-project': value } });
      option.createEl('strong', { cls: 'fd-dochub-option-name', text: name });
      option.createSpan({ cls: 'fd-dochub-option-count', text: String(count) });
      option.createSpan({ cls: 'fd-dochub-check', attr: { 'aria-hidden': 'true' } });
    }
    trigger.addEventListener('click', () => (this.projectMenuOpen ? this.closeProjectMenu(false) : this.openProjectMenu(false)));
    trigger.addEventListener('keydown', event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); if (!this.projectMenuOpen) this.openProjectMenu(event.key === 'ArrowUp'); } });
    menu.addEventListener('click', event => {
      const option = (event.target as HTMLElement).closest<HTMLElement>('[data-project]');
      if (!option) return;
      this.filter.project = option.dataset.project || undefined;
      this.location.reviewBucket = undefined;
      this.projectMenuOpen = false;
      this.renderBody();
      this.els.filters.querySelector<HTMLElement>('.fd-dochub-project-trigger')?.focus();
    });
    menu.addEventListener('keydown', event => this.onProjectMenuKey(event));
  }
  private projectMenuEls(): { trigger: HTMLElement | null; menu: HTMLElement | null; options: HTMLElement[] } {
    const wrap = this.els.filters.querySelector<HTMLElement>('.fd-dochub-project-wrap');
    const menu = wrap?.querySelector<HTMLElement>('.fd-dochub-menu') ?? null;
    return { trigger: wrap?.querySelector<HTMLElement>('.fd-dochub-project-trigger') ?? null, menu, options: menu ? Array.from(menu.querySelectorAll<HTMLElement>('[data-project]')) : [] };
  }
  private openProjectMenu(focusLast: boolean): void {
    const { trigger, menu, options } = this.projectMenuEls();
    if (!trigger || !menu) return;
    this.closeMenu(false);
    this.projectMenuOpen = true; menu.addClass('is-open'); trigger.setAttr('aria-expanded', 'true');
    const selected = options.find(option => option.getAttr('aria-checked') === 'true');
    (focusLast ? options[options.length - 1] : selected ?? options[0])?.focus();
    selected?.scrollIntoView({ block: 'nearest' });
  }
  private closeProjectMenu(focusTrigger: boolean): void {
    if (!this.projectMenuOpen) return;
    const { trigger, menu } = this.projectMenuEls();
    this.projectMenuOpen = false; menu?.removeClass('is-open'); trigger?.setAttr('aria-expanded', 'false');
    if (focusTrigger) trigger?.focus();
  }
  private onProjectMenuKey(event: KeyboardEvent): void {
    if (event.key === 'Tab') { this.closeProjectMenu(false); return; }
    const { options } = this.projectMenuEls(), active = options.indexOf(event.target as HTMLElement), last = options.length - 1;
    const target = event.key === 'ArrowDown' ? options[(active + 1) % options.length] : event.key === 'ArrowUp' ? options[(active - 1 + options.length) % options.length]
      : event.key === 'Home' ? options[0] : event.key === 'End' ? options[last] : null;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.closeProjectMenu(true); }
    else if (target) { event.preventDefault(); event.stopPropagation(); target.focus(); }
  }
  private menuOpen(): boolean { return this.els.menu.hasClass('is-open'); }
  private menuOptions(): HTMLElement[] { return Array.from(this.els.menu.querySelectorAll<HTMLElement>('[data-style-id]')); }
  private openMenu(focusLast: boolean): void {
    this.closeProjectMenu(false);
    this.els.menu.addClass('is-open'); this.els.preset.setAttr('aria-expanded', 'true');
    const options = this.menuOptions();
    (focusLast ? options[options.length - 1] : options.find(option => option.dataset.styleId === this.prefs.style) ?? options[0])?.focus();
  }
  private closeMenu(focusTrigger: boolean): void {
    if (!this.menuOpen()) return;
    this.els.menu.removeClass('is-open'); this.els.preset.setAttr('aria-expanded', 'false');
    if (focusTrigger) this.els.preset.focus();
  }
  /** 菜单内键盘：方向键 / Home / End 移动，Esc 关闭并回到触发按钮；这些键不再冒泡成知识中心的全局快捷键。 */
  private onMenuKey(event: KeyboardEvent): void {
    if (event.key === 'Tab') { this.closeMenu(false); return; }
    const options = this.menuOptions(), active = options.indexOf(event.target as HTMLElement), last = options.length - 1;
    const target = event.key === 'ArrowDown' ? options[(active + 1) % options.length] : event.key === 'ArrowUp' ? options[(active - 1 + options.length) % options.length]
      : event.key === 'Home' ? options[0] : event.key === 'End' ? options[last] : null;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.closeMenu(true); }
    else if (target) { event.preventDefault(); event.stopPropagation(); target.focus(); }
  }
  /** 全屏作用于知识中心根元素；失败只提示，不抛出。退出由再次触发或浏览器原生 Esc 完成。 */
  private async toggleFullscreen(): Promise<void> {
    const doc = this.els.root.ownerDocument;
    try {
      if (doc.fullscreenElement === this.els.root) await doc.exitFullscreen();
      else await this.els.root.requestFullscreen();
    } catch (error) { new Notice(`全屏切换失败：${error instanceof Error ? error.message : String(error)}`); }
  }

  private async openGraph(button: HTMLButtonElement): Promise<void> {
    if (button.disabled) return;
    button.disabled = true;
    const workspace = this.app.workspace;
    let created: WorkspaceLeaf | undefined;
    try {
      const doc = this.contentEl.ownerDocument;
      if (doc.fullscreenElement === this.contentEl) await doc.exitFullscreen();
      if (this.closed) return;

      // Reuse the native global graph without replacing its filters or a local graph.
      let leaf = workspace.getLeavesOfType('graph').find(tab => tab.getRoot() === this.leaf.getRoot());
      if (!leaf) {
        leaf = workspace.getLeaf('tab');
        created = leaf;
        await leaf.setViewState({ type: 'graph', active: true });
      }
      await workspace.revealLeaf(leaf);
      if (leaf.view.getViewType() !== 'graph') throw new Error('Graph view unavailable');
      if (workspace.activeLeaf !== leaf) workspace.setActiveLeaf(leaf, { focus: true });

      // The native filter can be collapsed or absent. Never change the graph's settings.
      const graph = leaf;
      const container = graph.view.containerEl;
      container.ownerDocument.defaultView?.requestAnimationFrame(() => {
        if (workspace.activeLeaf !== graph || !container.isConnected) return;
        const search = container.querySelector<HTMLInputElement>('.graph-controls .search-input-container input[type="search"]');
        if (search?.getClientRects().length) search.focus({ preventScroll: true });
      });
    } catch {
      if (created && !created.getViewState().pinned && ['empty', 'unknown'].includes(created.view.getViewType())) {
        created.detach();
      }
      new Notice('未能打开原生关系图谱。请到设置 → 核心插件，确认已启用「关系图谱」后重试。');
    } finally {
      button.disabled = false;
    }
  }

  onProject(name: string): void {
    if (!name.trim()) return;
    const target = page('space', { project: name.trim() });
    if (!this.els) this.location = target;
    else this.navigate(target);
  }

  get hubContext(): HubContext {
    const project = this.tab === 'space' ? this.filter.project : undefined;
    if (!project) return { project: null, path: null };
    const card = this.projectFile(project);
    if (card) return { project, path: card.path };
    const docs = matchingDocs(this.docs, this.location, this.warnings).visible;
    return { project, path: null, documents: new Set(docs.filter(d => !d.atlas && !isHidden(d)).map(d => d.path)) };
  }

  private projectFile(name: string): TFile | undefined {
    if (/[\\/]/.test(name) || name.startsWith('.')) return;
    const file = this.app.vault.getAbstractFileByPath('Notes/Projects/' + name + '.md');
    if (!(file instanceof TFile) || file.basename !== name) return;
    const meta = fileMetadata(this.app, file);
    if (meta && !isHistorical(file.path, meta)) return file;
  }

  private navigate(target: KnowledgePage): void {
    this.next = [];
    this.move([target], this.previous);
    if (this.previous.length > 60) this.previous.shift();
  }

  private move(from: KnowledgePage[], to: KnowledgePage[]): void {
    const target = from.pop();
    if (!target) return;
    const { root, scroll, search } = this.els;
    this.location.scroll = scroll.scrollTop;
    to.push(this.location);
    this.location = target;
    this.showAllRecent = false;
    this.projectMenuOpen = false;
    this.cancelHover();
    this.closeMenu(false);
    root.removeClass('drawer-open');
    search.value = this.filter.query;
    this.syncSearch();
    this.renderBody();
    scroll.scrollTop = target.scroll;
    root.focus({ preventScroll: true });
    this.onContextChange?.();
  }

  private find(): void {
    const { root, scroll, search } = this.els;
    if (this.tab === 'home') this.navigate(page('recent'));
    else if (this.tab === 'space') this.navigate(page('recent', { project: this.filter.project }));
    root.removeClass('drawer-open');
    scroll.scrollTop = 0;
    search.focus();
    search.select();
  }

  private button(parent: HTMLElement, cls: string, text: string, action: (event: MouseEvent) => void, icon?: string) {
    const button = parent.createEl('button', { cls: 'fd-knowledge-btn fd-knowledge-' + cls, attr: { type: 'button' } });
    if (icon) setIcon(button.createSpan({ cls: 'fd-knowledge-icon' }), icon);
    if (text) button.createSpan({ cls: 'fd-knowledge-label', text });
    button.addEventListener('click', action);
    return button;
  }

  private iconButton(parent: HTMLElement, icon: string, label: string, action: () => void) {
    const button = this.button(parent, 'icon-btn', '', action, icon);
    button.title = label;
    button.setAttr('aria-label', label);
    return button;
  }

  private tone(name?: string): string {
    return 'tone-' + ((name && this.projectColors.get(name)) || 0);
  }

  private sidebar(space: ReturnType<typeof knowledgeSpace>): void {
    const { tabs, crumb, back, forward } = this.els;
    back.toggleAttribute('disabled', !this.previous.length);
    forward.toggleAttribute('disabled', !this.next.length);
    crumb.empty();
    this.button(crumb, 'trail', '知识库', () => this.navigate(page('home')));
    setIcon(crumb.createSpan({ cls: 'fd-knowledge-icon' }), 'chevron-right');
    crumb.createEl('strong', { text: this.tab === 'space' ? this.filter.project : TITLES[this.tab] });
    const top = tabs.scrollTop;
    tabs.empty();
    const nav = (tab: DocHubTab, icon: string, label = TITLES[tab]) => {
      const link = this.button(tabs, 'nav-item', label, () => this.navigate(page(tab)), icon);
      if (this.tab === tab) link.setAttr('aria-current', 'page');
      if (tab === 'review' && !this.loading) {
        const count = reviewCounts(this.review.items, this.reviewDocuments(space.pending)).total;
        link.createSpan({ cls: 'fd-knowledge-total', text: String(count) });
      }
      return link;
    };
    nav('home', 'house');
    nav('topics', 'layers');
    nav('recent', 'library');
    nav('review', 'flag');
    nav('history', 'history');
    nav('project', 'folders', '项目空间').addClass('is-section');
    const projects = [...space.projects];
    for (const scope of this.portfolios) {
      if (!projects.some(group => group.name === scope.name)) projects.push({ name: scope.name, docs: [], latest: 0 });
    }
    for (const { name, docs } of projects) {
      const active = this.tab === 'space' && name === this.filter.project;
      const link = this.button(tabs, 'nav-item', name, () => this.onProject(name));
      link.addClass(this.tone(name), 'is-project');
      link.title = name;
      setIcon(link.createSpan({ cls: 'fd-knowledge-icon' }), active ? 'chevron-down' : 'chevron-right');
      if (active) {
        link.setAttr('aria-current', 'page');
        const nested = tabs.createDiv({ cls: 'fd-knowledge-children' });
        const entries = readingEntries(docs);
        for (const doc of entries.slice(0, 5)) {
          this.button(nested, 'nav-item', doc.title, event => this.openDoc(doc, event.ctrlKey || event.metaKey)).title = doc.title;
        }
        if (entries.length > 5) this.button(nested, 'link', '查看全部', () => this.navigate(page('topics', { project: name })));
      }
    }
    nav('pinned', 'bookmark', '快捷访问 · 收藏').addClass('is-section');
    for (const doc of pinnedDocs(space.entries).slice(0, 5)) {
      this.button(tabs, 'nav-item', doc.title, event => this.openDoc(doc, event.ctrlKey || event.metaKey), 'bookmark').title = doc.title;
    }
    tabs.scrollTop = top;
  }

  private reviewTargetFilter() {
    const { kind, sharedOnly } = this.filter;
    if (kind === 'all' && !sharedOnly) return undefined;
    const paths = new Set(this.docs.filter(doc => (kind === 'all' || doc.kind === kind)
      && (!sharedOnly || doc.projects.length > 1)).map(doc => doc.path));
    return (path: string) => paths.has(path);
  }

  private candidates(project?: string): ReviewItem[] {
    const items = reviewItems(this.review, project, this.filter.query);
    const matches = this.reviewTargetFilter();
    return matches ? items.filter(item => item.target && matches(item.target)) : items;
  }

  private reviewDocuments(docs: DocHubDoc[]) {
    return docs.map(doc => ({ path: doc.path, title: doc.title, projects: doc.projects, findings: this.warnings.get(doc.path) ?? [] }));
  }

  private showReview(items: ReviewItem[], docs: DocHubDoc[], members?: string[]): void {
    const sources = new Map(docs.map(doc => [doc.path, doc]));
    renderReview(this.els.list, this.review, items, {
      project: this.filter.project,
      members,
      query: this.filter.query,
      matchesTarget: this.reviewTargetFilter(),
      documents: this.reviewDocuments(docs),
      activeBucket: this.location.reviewBucket,
      selectBucket: kind => { this.location.reviewBucket = kind; },
      renderDocument: (parent, doc) => {
        const source = sources.get(doc.path);
        if (source) this.rows(parent, [source], 'review');
      },
      canOpen: ref => this.app.vault.getAbstractFileByPath(ref.split('#')[0]) instanceof TFile,
      open: ref => void this.openReviewNote(ref),
      notify: message => new Notice(message),
    });
  }

  private async openReviewNote(ref: string): Promise<void> {
    const { vault, workspace, metadataCache } = this.app;
    try {
      if (!(vault.adapter instanceof FileSystemAdapter)) throw Error();
      const path = await checkedReviewPath(vault.adapter.getBasePath(), ref);
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile) || file.path !== path || this.closed) throw Error();
      const anchor = ref.slice(path.length + 1);
      const location = anchor && await readingLocation(metadataCache.getFileCache(file)?.headings ?? [], anchor,
        () => vault.cachedRead(file));
      if (this.closed || vault.getAbstractFileByPath(path) !== file) return;
      const leaf = workspace.getLeaf('tab');
      await leaf.openFile(file);
      if (location && leaf.getViewState().state?.file === path) leaf.setEphemeralState(location);
      else if (anchor) new Notice('标题或锚点无法唯一定位，已打开整篇原文。');
    } catch {
      new Notice('未能核实资料位置，请刷新后重试。');
    }
  }

  private renderBody(): void {
    const { sub, filters, list, searchBox } = this.els;
    const space = knowledgeSpace(this.docs, this.warnings);
    this.projectColors = new Map(space.projects.map((group, i) => [group.name, i % 4]));
    this.sidebar(space);
    sub.empty();
    filters.empty();
    list.empty();
    const landing = this.tab === 'home' || this.tab === 'space';
    searchBox.hidden = landing;
    filters.hidden = landing;
    if (this.loading) { this.empty('正在读取资料…'); return; }
    if (this.healthNotice) sub.createDiv({ cls: 'fd-knowledge-note', text: this.healthNotice });
    if (this.unresolved) sub.createDiv({ cls: 'fd-knowledge-note', text: this.unresolved + ' 份资料等待 Obsidian 解析属性' });
    if (this.tab === 'home') { this.renderHome(space); return; }
    const { base, visible, projects } = matchingDocs(this.docs, this.location, this.warnings);
    if (this.tab === 'space') { this.renderSpace(visible); return; }
    const hints = {
      recent: '按最近修改时间排列，打开标题阅读原文。',
      topics: '按主题标签查找导读和相关笔记。',
      pinned: '置顶的资料按回看时间排列，未回看的排在最前。',
      project: '共享资料会同时出现在它关联的项目中。',
      review: '展开详情核对引用。标记已回看只记录阅读日期。',
      history: '只显示已取代或归档的资料。',
    };
    const items = this.tab === 'review' ? this.candidates(this.filter.project) : [];
    const count = this.tab === 'review'
      ? reviewCounts(items, this.reviewDocuments(visible)).total + ' 项'
      : visible.length + ' 份';
    this.title(TITLES[this.tab], count + ' · ' + hints[this.tab]);
    this.renderFilters(projects, this.tab === 'review' ? reviewCounts([], this.reviewDocuments(base)).total : base.length);
    if (this.tab === 'review') {
      this.showReview(items, [...visible].sort((a, b) => b.mtime - a.mtime));
      return;
    }
    if (!visible.length) {
      this.empty(this.tab === 'pinned' ? '没有匹配的收藏。点击资料旁的书签即可置顶。' : '没有匹配的资料，可切换项目或清除筛选。');
      return;
    }
    if (this.tab === 'project') this.renderProjects(visible);
    else if (this.tab === 'topics') this.renderTopics(visible);
    else if (this.tab === 'pinned') this.rows(list, pinnedDocs(visible), 'saved');
    else this.renderRecent(visible);
  }

  private renderFilters(projects: ProjectGroup[], total: number): void {
    const { filters } = this.els;
    const chip = (text: string, on: boolean, click: () => void) => {
      const el = filters.createEl('button', { cls: 'fd-dochub-chip' + (on ? ' is-on' : ''), text, attr: { 'aria-pressed': String(on) } });
      el.addEventListener('click', () => { click(); this.showAllRecent = false; this.renderBody(); });
    };
    chip('全部', this.filter.kind === 'all', () => { this.filter.kind = 'all'; });
    for (const [kind, label] of Object.entries(DOC_HUB_KIND_LABELS)) {
      if (kind !== 'atlas' || this.tab !== 'topics' && this.tab !== 'review') {
        chip(label, this.filter.kind === kind, () => { this.filter.kind = kind as DocHubDoc['kind']; });
      }
    }
    this.renderProjectMenu(filters, projects, total);
    chip('仅共享', !!this.filter.sharedOnly, () => { this.filter.sharedOnly = !this.filter.sharedOnly; });
    if (this.tab === 'topics') {
      const tags = new Set(this.docs.filter(doc => !isHidden(doc)).flatMap(doc => doc.topics ?? []));
      if (this.filter.topic) tags.add(this.filter.topic);
      if (tags.size) {
        const select = filters.createEl('select', { cls: 'fd-knowledge-tags', attr: { 'aria-label': '按主题标签筛选' } });
        select.createEl('option', { text: '全部标签', attr: { value: '' } });
        for (const tag of [...tags].sort((a, b) => a.localeCompare(b))) {
          select.createEl('option', { text: '#' + tag, attr: { value: tag } });
        }
        select.value = this.filter.topic ?? '';
        select.addEventListener('change', () => {
          this.filter.topic = select.value || undefined;
          this.renderBody();
          filters.querySelector('select')?.focus();
        });
      }
    }
    if (['recent', 'project', 'pinned'].includes(this.tab)) {
      chip('显示已取代/归档', this.filter.showSuperseded, () => { this.filter.showSuperseded = !this.filter.showSuperseded; });
    }
    if (this.filter.query || this.filter.kind !== 'all' || this.filter.sharedOnly || this.filter.project || this.filter.topic) {
      this.button(filters, 'link', '清除筛选', () => this.navigate(page(this.tab)));
    }
  }

  private title(heading: string, caption: string): HTMLElement {
    const header = this.els.sub.createDiv({ cls: 'fd-knowledge-title' });
    const text = header.createDiv();
    text.createEl('h1', { text: heading });
    text.createDiv({ cls: 'fd-knowledge-note', text: caption });
    return header;
  }

  private section(title: string, link?: string, action?: () => void): HTMLElement {
    const header = this.els.list.createDiv({ cls: 'fd-knowledge-heading' });
    header.createEl('h2', { text: title });
    if (link && action) this.button(header, 'link', link, action, 'chevron-right');
    return header;
  }

  private renderHome(space: ReturnType<typeof knowledgeSpace>): void {
    const { list } = this.els;
    const { current, projects, guides, entries } = space;
    const home = knowledgeHome(current);
    const title = this.title('知识首页', `${projects.length} 个项目 · ${guides.length} 篇主题导读 · ${current.length} 份当前资料`);
    this.button(title, 'tool', '查找资料', () => this.find(), 'search');
    if (!current.length) {
      this.empty('暂无当前资料。可在历史中查看已归档或被取代的资料。');
      return;
    }
    if (projects.length) {
      const cards = list.createDiv({ cls: 'fd-knowledge-projects' });
      for (const group of projects.slice(0, 2)) {
        const card = this.button(cards, 'project', '', () => this.onProject(group.name));
        this.cover(card, group.name, group.docs);
      }
      if (cards.childElementCount < projects.length) this.button(list, 'more', '全部项目', () => this.navigate(page('project')), 'chevron-right');
    }
    if (entries.length) {
      const header = this.section(guides.length ? '按问题阅读' : '从资料开始阅读');
      const assign = (name?: string) => {
        const button = this.button(header, 'filter', name ?? '全部', () => {
          this.filter.project = name;
          this.renderBody();
        });
        button.setAttr('aria-pressed', String(name === this.filter.project));
      };
      const featured = projects.length > 1 ? projects.slice(0, 2) : [];
      if (!featured.some(group => group.name === this.filter.project)) this.filter.project = undefined;
      if (featured.length) {
        assign();
        for (const group of featured) assign(group.name);
      }
      const candidates = entries.filter(doc => !this.filter.project || doc.projects.includes(this.filter.project));
      const scoped = candidates.some(doc => doc.guide) ? candidates.filter(doc => doc.guide) : candidates;
      this.rows(list, scoped.slice(0, 4), 'topic');
      if (!scoped.length) list.createDiv({ cls: 'fd-knowledge-note', text: '该项目暂无可阅读的笔记。' });
      this.button(list, 'more', '查看全部主题', () => this.navigate(page('topics', { project: this.filter.project })), 'chevron-right');
    }
    this.section('最近维护', '查看资料库', () => this.navigate(page('recent')));
    this.rows(list, home.recent.length ? home.recent : current.slice(0, 4), 'brief');
    if (home.topics.length) {
      this.section('常用主题');
      const tags = list.createDiv({ cls: 'fd-knowledge-links' });
      for (const [topic, count] of home.topics) this.button(tags, 'tool', '#' + topic + ' · ' + count, () => this.navigate(page('topics', { topic })));
    }
    if (home.shared) {
      this.section('共享知识', '查看 ' + home.shared + ' 份', () => this.navigate(page('recent', { sharedOnly: true })));
      this.rows(list, current.filter(doc => doc.projects.length > 1 && !doc.atlas).slice(0, 4), 'brief');
    }
  }

  private cover(parent: HTMLElement, name: string, docs: DocHubDoc[], hero = false): void {
    const tone = this.tone(name);
    parent.addClass(tone);
    const green = tone === 'tone-0' || tone === 'tone-2';
    projectCover(parent, green);
    const summary = this.projectSummaries.get(name);
    const tags = [...new Set(docs.flatMap(doc => doc.topics ?? []))].slice(0, 3).join(' · ');
    const heading = parent.createSpan({ cls: 'fd-knowledge-name' });
    setIcon(heading.createSpan({ cls: 'fd-knowledge-icon' }), green ? 'leaf' : 'layers');
    const role = hero && portfolioLabel(this.portfolios.find(scope => scope.name === name));
    heading.createEl('strong', { text: hero ? role || '项目空间' : name });
    if (hero) parent.createEl('h1', { text: name });
    const count = docs.filter(doc => doc.guide).length + ' 篇导读 · ' + docs.length + ' 份资料';
    parent.createSpan({ cls: 'fd-knowledge-summary', text: summary || tags || (hero ? count : '项目资料') });
    if (!hero) setIcon(parent.createSpan({ cls: 'fd-knowledge-stats', text: count }).createSpan({ cls: 'fd-knowledge-icon' }), 'arrow-right');
    parent.title = name;
  }

  private portfolioLinks(list: HTMLElement, scope: Portfolio, combined: boolean): void {
    if (scope.members.length) {
      const controls = list.createDiv({ cls: 'fd-knowledge-switch' });
      for (const [label, value] of [['本项目', false], ['项目组合', true]] as const) {
        const button = this.button(controls, 'filter', label, () =>
          this.navigate({ ...this.location, combined: value, scroll: 0, reviewBucket: undefined }));
        button.setAttr('aria-pressed', String(combined === value));
      }
    }
    if (!scope.members.length && !scope.references.length && !scope.rules.length && !scope.warnings.length) return;
    const links = list.createDiv({ cls: 'fd-knowledge-links' });
    for (const name of scope.members) this.button(links, 'tool', '直接成员 · ' + name, () => this.onProject(name), 'folder');
    for (const name of scope.references) this.button(links, 'tool', '参考项目（不汇总） · ' + name, () => this.onProject(name), 'folder');
    for (const ref of scope.rules) {
      this.button(links, 'tool', '共享规则来源 · ' + ref.slice('Notes/Projects/'.length).replace('.md#', ' › '),
        () => void this.openReviewNote(ref), 'arrow-up-right');
    }
    for (const warning of scope.warnings) list.createDiv({ cls: 'fd-knowledge-note', text: warning });
  }

  private renderSpace(docs: DocHubDoc[]): void {
    const { list } = this.els;
    const name = this.filter.project!;
    const scope = this.portfolios.find(row => row.name === name);
    const combined = !!this.location.combined && !!scope?.members.length;
    const view = scope && portfolioView(scope, combined, this.docs, this.review);
    const { current, guides, pending, entries } = knowledgeSpace(combined && view ? view.docs : docs, this.warnings);
    this.cover(list.createDiv({ cls: 'fd-knowledge-hero' }), name, current, true);
    if (scope) this.portfolioLinks(list, scope, combined);
    const bar = list.createDiv({ cls: 'fd-knowledge-switch' });
    const tab = (id: ProjectSection, label: string, count: number) => {
      const button = this.button(bar, 'filter', label + ' ' + count, () => this.navigate({ ...page('space', { project: name }, id), combined }));
      button.setAttr('aria-pressed', String(this.location.section === id));
    };
    tab('topics', guides.length ? '主题导读' : '阅读入口', guides.length || entries.length);
    tab('docs', '资料', current.length);
    const items = view?.items ?? reviewItems(this.review, name);
    tab('review', '待核对', reviewCounts(items, this.reviewDocuments(pending)).total);
    const file = this.projectFile(name);
    if (file) {
      this.button(bar, 'link', '项目卡', () => {
        void this.app.workspace.getLeaf('tab').openFile(file).catch(() => new Notice('未能打开项目卡。'));
      }, 'arrow-up-right');
      if (this.onRelations) this.iconButton(bar, 'panel-right', '查看项目关联', () => this.onRelations?.(file));
    }
    if (this.location.section === 'review') {
      this.showReview(items, pending, combined ? scope?.members : undefined);
    } else if (this.location.section === 'docs') {
      this.rows(list, current, 'library');
      if (!current.length) this.empty('该项目没有当前资料。');
    } else {
      this.renderTopics(guides.length ? guides : entries);
      if (!entries.length) this.empty('该项目暂无阅读入口，可切换到资料查看。');
      const shared = current.filter(doc => doc.projects.length > 1);
      if (shared.length && !combined) {
        this.section('关联项目', '查看共享资料', () => this.navigate(page('recent', { project: name, sharedOnly: true })));
        const links = list.createDiv({ cls: 'fd-knowledge-links' });
        for (const group of groupByProject(shared)) {
          if (group.name !== name) this.button(links, 'tool', group.name, () => this.onProject(group.name), 'folder');
        }
      }
    }
    const history = this.docs.filter(doc => isHidden(doc) && doc.projects.includes(name));
    if (history.length && !combined) this.button(list, 'more', '历史资料 · ' + history.length, () => this.navigate(page('history', { project: name })), 'history');
  }

  private renderTopics(docs: DocHubDoc[]): void {
    for (const [title, items] of readingGroups(docs)) {
      this.section(title);
      this.rows(this.els.list, items, 'topic');
    }
  }

  private renderProjects(docs: DocHubDoc[]): void {
    for (const group of groupByProject(docs)) {
      if (this.filter.project && this.filter.project !== group.name) continue;
      const details = this.els.list.createEl('details', { cls: 'fd-dochub-project' });
      details.open = !!this.filter.project || !!this.filter.query;
      const summary = details.createEl('summary');
      summary.createSpan({ cls: 'fd-dochub-project-name', text: group.name });
      summary.createSpan({ cls: 'fd-dochub-count', text: group.docs.length + ' 份' });
      if (group.name !== UNLINKED_PROJECT) this.button(details, 'link', '进入项目空间', () => this.onProject(group.name), 'arrow-right');
      this.rows(details, group.docs, 'library');
    }
  }

  private renderRecent(docs: DocHubDoc[]): void {
    let shown = 0;
    for (const group of groupRecent(docs, Date.now())) {
      const take = group.docs.slice(0, this.showAllRecent ? Infinity : Math.max(0, RECENT_CAP - shown));
      if (!take.length) break;
      shown += take.length;
      this.section(group.label + ' · ' + group.docs.length);
      this.rows(this.els.list, take, 'library');
    }
    if (shown < docs.length) this.button(this.els.list, 'more', '显示全部 ' + docs.length + ' 份', () => {
      this.showAllRecent = true;
      this.renderBody();
    });
  }

  private empty(text: string): void { this.els.list.createDiv({ cls: 'fd-dochub-empty', text }); }

  private rows(parent: HTMLElement, docs: DocHubDoc[], mode: 'brief' | 'topic' | 'library' | 'saved' | 'review'): void {
    const now = Date.now();
    for (const doc of docs) {
      if (doc.atlas) { this.renderAtlasCard(parent, doc, now); continue; }
      const row = parent.createDiv({ cls: 'fd-knowledge-row is-' + mode + ' ' + this.tone(doc.projects[0]) });
      const link = this.button(row, 'doc', '', event => this.openDoc(doc, event.ctrlKey || event.metaKey, mode === 'review' || !!doc.guide),
        mode === 'review' ? 'flag' : doc.guide ? 'book-open' : doc.kind === 'plan' ? 'layers' : doc.kind === 'research' ? 'flask-conical' : 'file-text');
      link.title = doc.path;
      const copy = link.createSpan({ cls: 'fd-knowledge-copy' });
      copy.createEl('strong', { text: doc.title });
      if (mode === 'review') {
        copy.createSpan({ cls: 'fd-knowledge-note', text: doc.reviewedAt === null ? '尚未回看' : '上次回看 ' + formatLocalDate(new Date(doc.reviewedAt)) });
      } else if (mode !== 'brief' && doc.summary) copy.createSpan({ cls: 'fd-knowledge-note', text: doc.summary });
      if (doc.guide && !isHidden(doc) && mode !== 'brief') {
        const coverage = sourceCoverage(this.review, doc.path, doc.sourceCount);
        const status = copy.createSpan({ cls: 'fd-knowledge-note is-coverage', text: coverage.summary });
        if (coverage.details.length) status.title = coverage.details.join('\n') + '\n登记仅反映复审时的情况。';
      }
      const details = [
        isHidden(doc) ? '历史' : '', doc.status,
        mode === 'topic' && !doc.guide || mode === 'library' || mode === 'review' ? DOC_HUB_KIND_LABELS[doc.kind] : '',
        mode === 'library' && doc.guide ? '主题导读' : '',
        mode === 'brief' || this.tab === 'space' ? (doc.projects.length > 1 ? doc.projects.length + ' 项目共享' : '') : doc.projects.join(' · '),
      ].filter(Boolean);
      if (details.length) {
        const meta = link.createSpan({ cls: 'fd-knowledge-meta', text: details.join(' · ') });
        meta.title = details.join(' · ');
      }
      if (mode === 'saved') {
        const badge = reviewBadge(doc, now);
        link.createSpan({ cls: 'fd-dochub-when is-' + badge.tone, text: badge.text });
      }
      if (mode === 'brief' || mode === 'library') link.createSpan({ cls: 'fd-knowledge-date', text: formatLocalDate(new Date(doc.mtime)).replace(/-/g, '/') });
      link.addEventListener('mouseenter', event => this.scheduleHover(link, doc, event));
      link.addEventListener('mouseleave', () => this.cancelHover());
      if (doc.pinned && mode !== 'brief' && mode !== 'topic') {
        this.iconButton(row, 'check-check', '已回看 · ' + doc.title, () => void this.write(
          () => markReviewed(this.processor, this.fileOf(doc), new Date()),
          () => { doc.reviewedAt = new Date().setHours(0, 0, 0, 0); new Notice('已记录回看日期'); },
        ));
      }
      const pin = this.iconButton(row, 'bookmark', (doc.pinned ? '取消置顶' : '置顶到收藏') + ' · ' + doc.title, () => void this.write(
        () => setPinned(this.processor, this.fileOf(doc), !doc.pinned), () => { doc.pinned = !doc.pinned; },
      ));
      pin.addClass('is-bookmark');
      pin.setAttr('aria-pressed', String(doc.pinned));
      if (this.onRelations) {
        const pick = this.iconButton(row, 'panel-right', '查看关联 · ' + doc.title, () => {
          try {
            this.onRelations?.(this.fileOf(doc));
            this.selectedPath = doc.path;
            this.els.list.querySelectorAll('.is-picked').forEach(node => node.removeClass('is-picked'));
            row.addClass('is-picked');
          } catch (error) { new Notice('无法查看关联：' + String(error)); }
        });
        pick.addClass('is-picker');
        if (this.selectedPath === doc.path) row.addClass('is-picked');
      }
    }
  }

  /** 图集卡：点页面预览，点带总览标识的卡片预览入口页。搜索时命中的页排前并高亮。 */
  private renderAtlasCard(grid: HTMLElement, doc: DocHubDoc, now: number): void {
    const atlas = doc.atlas!;
    const entry = atlas.entryPath ?? (atlas.pages.length === 1 ? atlas.pages[0].path : null);
    const card = grid.createDiv({ cls: `fd-dochub-card is-atlas${isHidden(doc) ? ' is-dim' : ''}${entry ? '' : ' is-static'}${doc.pinned ? ' is-pinned' : ''}`, attr: entry ? { role: 'link', tabindex: '0', title: entry } : { title: doc.title } });
    if (doc.pinned) setIcon(card.createDiv({ cls: 'fd-dochub-pinbadge', attr: { 'aria-label': '已置顶', title: '已置顶' } }), 'pin');
    card.createDiv({ cls: 'fd-dochub-title', text: doc.title });
    const query = this.filter.query.trim();
    const hits = query ? atlas.pages.filter(page => pageMatches(page, query)) : [];
    const ordered = [...hits, ...atlas.pages.filter(page => !hits.includes(page))];
    // 页面区固定高度，页面再多也在区内滚动，所有图集卡一样高。
    const pages = card.createDiv({ cls: 'fd-dochub-pages' });
    for (const page of ordered) {
      const chip = pages.createEl('button', { cls: `fd-dochub-page${hits.includes(page) ? ' is-hit' : ''}`, text: page.title, attr: { type: 'button', title: page.path } });
      chip.addEventListener('click', event => { event.stopPropagation(); void this.atlasPreview.open(page.path, () => !this.closed); });
    }
    const meta = card.createDiv({ cls: 'fd-dochub-meta' });
    if (isHidden(doc)) meta.createSpan({ cls: 'fd-dochub-pill', text: '历史' });
    if (entry) setIcon(meta.createSpan({ cls: 'fd-dochub-entrymark', attr: { 'aria-label': '点卡片打开总览页', title: '点卡片打开总览页' } }), 'layout-dashboard');
    meta.createSpan({ cls: 'fd-dochub-pill is-kind', text: DOC_HUB_KIND_LABELS.atlas });
    for (const name of doc.projects.slice(0, 2)) meta.createSpan({ cls: 'fd-dochub-pill is-project', text: name });
    meta.createSpan({ cls: 'fd-dochub-pill', text: `${atlas.pages.length} 页` });
    meta.createSpan({ cls: 'fd-dochub-when', text: agoText(doc.mtime, now) });
    const actions = card.createDiv({ cls: 'fd-dochub-actions' });
    const refs = actions.createEl('button', { cls: 'fd-dochub-action', text: '关联文档', attr: { type: 'button', title: '哪些文档引用了这个图集，点击跳转' } });
    refs.addEventListener('click', event => { event.stopPropagation(); void showReferences(this.app, atlas.collection, doc.title).catch(error => new Notice(`读取关联文档失败：${error instanceof Error ? error.message : String(error)}`)); });
    const prompt = actions.createEl('button', { cls: 'fd-dochub-action', text: '复制提示词', attr: { type: 'button', title: '复制给 agent 的提示词：评估并优化这个图集的组织方式' } });
    prompt.addEventListener('click', event => { event.stopPropagation(); void this.copyAtlasPrompt(doc); });
    const pin = actions.createEl('button', { cls: `fd-dochub-action${doc.pinned ? ' is-on' : ''}`, text: doc.pinned ? '取消置顶' : '置顶', attr: { type: 'button', 'aria-pressed': String(doc.pinned) } });
    pin.addEventListener('click', event => { event.stopPropagation(); this.setAtlasPinned(atlas.collection, !doc.pinned); });
    const remove = actions.createEl('button', { cls: 'fd-dochub-action is-danger', text: '删除', attr: { type: 'button', title: '整个图集目录移到废纸篓（先确认）' } });
    remove.addEventListener('click', event => { event.stopPropagation(); void this.deleteAtlas(doc); });
    if (entry) {
      const open = (event: Event) => { event.preventDefault(); void this.atlasPreview.open(entry, () => !this.closed); };
      card.addEventListener('click', event => { if (!(event.target as HTMLElement).closest('button')) open(event); });
      card.addEventListener('keydown', event => { if (event.key === 'Enter' && event.target === card) { event.stopPropagation(); open(event); } });
    }
  }
  private async copyAtlasPrompt(doc: DocHubDoc): Promise<void> {
    const atlas = doc.atlas!;
    try {
      await navigator.clipboard.writeText(buildAtlasPrompt({ collection: atlas.collection, project: doc.projects[0] ?? '未关联项目', title: doc.title, documentPath: atlas.documentPath, entryPath: atlas.entryPath, pages: atlas.pages }));
      new Notice('提示词已复制，粘贴给 agent 即可');
    } catch (error) { new Notice(`复制失败：${error instanceof Error ? error.message : String(error)}`); }
  }

  private setAtlasPinned(collection: string, pinned: boolean): void {
    const current = new Set(this.prefs.atlasPinned ?? []);
    if (pinned) current.add(collection); else current.delete(collection);
    this.prefs = normalizePrefs({ ...this.prefs, atlasPinned: [...current] });
    for (const doc of this.docs) if (doc.atlas?.collection === collection) doc.pinned = pinned;
    this.persistPrefs();
    this.renderBody();
  }
  private async deleteAtlas(doc: DocHubDoc): Promise<void> {
    const atlas = doc.atlas!;
    try {
      if (!(await confirmAndTrashCollection(this.app, atlas.collection, doc.title))) return;
      if (this.prefs.atlasPinned?.includes(atlas.collection)) this.setAtlasPinned(atlas.collection, false);
      new Notice(`已移到废纸篓：${doc.title}`);
      await this.reload();
    } catch (error) { new Notice(`删除失败：${error instanceof Error ? error.message : String(error)}`); }
  }

  /** 悬停预览防抖：停留满 HOVER_DELAY 才触发，划过不弹；同一时间只保留一个待触发。 */
  private scheduleHover(card: HTMLElement, doc: DocHubDoc, event: MouseEvent): void {
    this.cancelHover();
    this.hoverTimer = window.setTimeout(() => {
      this.hoverTimer = null;
      if (this.closed || !card.isConnected) return;
      this.app.workspace.trigger('hover-link', { event, source: DOC_HUB_HOVER_SOURCE, hoverParent: this, targetEl: card, linktext: doc.path });
    }, HOVER_DELAY);
  }
  private cancelHover(): void {
    if (this.hoverTimer !== null) window.clearTimeout(this.hoverTimer);
    this.hoverTimer = null;
  }

  private readonly processor = (file: TFile, mutate: (frontmatter: Record<string, unknown>) => void) => this.app.fileManager.processFrontMatter(file, mutate);
  private fileOf(doc: DocHubDoc): TFile {
    const file = this.app.vault.getAbstractFileByPath(doc.path);
    if (!(file instanceof TFile)) throw new Error(`未找到文档：${doc.path}`);
    return file;
  }
  /** 写回只经 processFrontMatter；成功后乐观更新本地视图，随后 metadataCache 事件会按真实内容刷新。 */
  private async write(run: () => Promise<void>, apply: () => void): Promise<void> {
    try { await run(); apply(); this.renderBody(); }
    catch (error) { new Notice(`写回失败：${error instanceof Error ? error.message : String(error)}`); }
  }
  private openDoc(doc: DocHubDoc, newTab: boolean, withSources = !!doc.guide): void {
    try {
      const file = this.fileOf(doc);
      const workspace = this.app.workspace;
      const revealSources = () => {
        if (withSources && !newTab) this.onRelations?.(file, true);
      };
      const existing = !newTab && workspace.getLeavesOfType('markdown').find(leaf =>
        leaf.getRoot() === workspace.rootSplit && leaf.getViewState().state?.file === file.path);
      this.els.root.removeClass('drawer-open');
      if (existing) {
        void workspace.revealLeaf(existing).then(revealSources).catch(() => new Notice('未能切换到已打开的文档。'));
        return;
      }
      const leaf = workspace.getLeaf('tab');
      void leaf.openFile(file).then(() => {
        if (workspace.activeLeaf !== leaf) workspace.setActiveLeaf(leaf, { focus: true });
        revealSources();
      }).catch(() => new Notice('未能打开文档，请核对文件位置。'));
    } catch (error) { new Notice(`未能打开文档：${error instanceof Error ? error.message : String(error)}`); }
  }
}
