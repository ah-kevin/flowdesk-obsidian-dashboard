import { App, ItemView, Notice, setIcon, TFile, WorkspaceLeaf } from 'obsidian';
import { knowledgeWarnings } from './knowledge-health';
import { knowledgeIndex, knowledgeKind, knowledgeSlice, neighbors, type KnowledgeIndex, type KnowledgeNode } from './knowledge-links';
import { mountKnowledgePlot, type Direction } from './knowledge-plot';

export const RELATIONS_VIEW = 'flowdesk-knowledge-relations';
const kindLabels = {project:'项目', doc:'文档', plan:'方案', research:'调研'};

function isMainLeaf(app:App, leaf:WorkspaceLeaf) {
  return !!app.workspace.rootSplit && leaf.getRoot() === app.workspace.rootSplit;
}

function button(parent: HTMLElement, title: string, run: () => void, glyph?: string) {
  const b = parent.createEl('button', {attr:{type:'button', 'aria-label':title, title}});
  if (glyph) setIcon(b, glyph);
  else b.textContent = title;
  b.addEventListener('click', run);
  return b;
}

export function openCurrentRelations(app: App) {
  const path = app.workspace.getActiveFile()?.path;
  return openKnowledgeRelations(app, path && knowledgeKind(path) ? path : null);
}

export async function openKnowledgeRelations(app: App, path: string | null) {
  try { await revealRelations(app, path); }
  catch { new Notice('知识关联暂不可用，请重新打开。'); }
}

async function revealRelations(app: App, path: string | null) {
  const {workspace} = app;
  const existing = workspace.getLeavesOfType(RELATIONS_VIEW).find(view => !isMainLeaf(app, view));
  const leaf = existing ?? workspace.getRightLeaf(false) ?? workspace.getLeaf('tab');
  if (!existing) await leaf.setViewState({type: RELATIONS_VIEW, active: true});
  await workspace.revealLeaf(leaf);
  if (leaf.view instanceof KnowledgeRelationsView) leaf.view.focusPath(path);
  else new Notice('知识关联面板尚未就绪，请重新打开。');
}

/** Follow Markdown only in this separate view. Never take ownership of Task or Case tabs. */
export class KnowledgeRelationsView extends ItemView {
  private center: string | null = null;
  private selected = '';
  private follow = true;
  private history = false;
  private depth: 1 | 2 = 1;
  private direction: Direction = 'all';
  private plot?: ReturnType<typeof mountKnowledgePlot>;
  private timer?: number;
  private disposed = false;
  private query = '';
  private expanding = false;
  private trail: (string | null)[] = [];

  constructor(leaf: WorkspaceLeaf) { super(leaf); }
  getViewType() { return RELATIONS_VIEW; }
  getDisplayText() { return isMainLeaf(this.app, this.leaf) ? '知识图谱' : '知识关联'; }
  getIcon() { return 'network'; }

  async onOpen() {
    this.disposed = false;
    this.contentEl.addClass('fd-relations');
    const file = this.app.workspace.getActiveFile();
    if (file && knowledgeKind(file.path)) this.center = file.path;
    this.registerEvent(this.app.workspace.on('file-open', next => {
      if (this.follow && next && knowledgeKind(next.path) && next.path !== this.center) this.focusPath(next.path);
    }));
    const refresh = () => {
      if (this.disposed) return;
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.render(), 220);
    };
    this.registerEvent(this.app.metadataCache.on('resolve', f => { if (knowledgeKind(f.path)) refresh(); }));
    this.registerEvent(this.app.metadataCache.on('changed', f => { if (knowledgeKind(f.path)) refresh(); }));
    this.registerEvent(this.app.workspace.on('css-change', refresh));
    this.registerEvent(this.app.vault.on('rename', (f, previous) => {
      if (this.center === previous) this.center = f.path;
      if (this.selected === previous) this.selected = f.path;
      this.trail = this.trail.map(p => p === previous ? f.path : p);
      if (knowledgeKind(previous) || knowledgeKind(f.path)) refresh();
    }));
    this.registerEvent(this.app.vault.on('delete', f => { if (knowledgeKind(f.path)) refresh(); }));
    this.render();
  }
  async onClose() {
    this.disposed = true;
    window.clearTimeout(this.timer);
    this.plot?.destroy();
    this.plot = undefined;
  }

  focusPath(path: string | null, remember = true) {
    if (remember && this.center !== path) this.trail = [...this.trail.slice(-19), this.center];
    this.center = path;
    this.selected = path ?? '';
    this.direction = 'all';
    this.query = '';
    this.depth = 1;
    this.contentEl.scrollTop = 0;
    this.render();
  }

  /** The main view is an independent copy. It never replaces a pinned or unrelated tab. */
  private async expand() {
    if (this.disposed || this.expanding) return;
    this.expanding = true;
    const {workspace} = this.app;
    let created: WorkspaceLeaf | undefined;
    try {
      const existing = workspace.getLeavesOfType(RELATIONS_VIEW).find(leaf =>
        isMainLeaf(this.app, leaf) && !leaf.getViewState().pinned);
      const target = existing ?? workspace.getLeaf('tab');
      if (!existing) {
        created = target;
        await target.setViewState({type: RELATIONS_VIEW, active: true});
      }
      await workspace.revealLeaf(target);
      if (!(target.view instanceof KnowledgeRelationsView)) throw Error('view unavailable');
      const view = target.view;
      view.center = this.center;
      view.selected = this.selected;
      view.follow = this.follow;
      view.history = this.history;
      view.depth = this.depth;
      view.direction = this.direction;
      view.query = this.query;
      view.trail = this.trail.slice();
      view.contentEl.scrollTop = 0;
      view.render();
    } catch {
      if (created?.view instanceof KnowledgeRelationsView) created.detach();
      new Notice('未能在主区域显示图谱。侧栏仍可使用。');
    } finally {
      this.expanding = false;
    }
  }

  private render() {
    if (this.disposed) return;
    const root = this.contentEl;
    const oldScroll = root.scrollTop;
    const oldSearch = root.querySelector('input');
    const searchFocused = oldSearch && oldSearch === root.ownerDocument.activeElement;
    this.plot?.destroy();
    this.plot = undefined;
    root.empty();
    const index = knowledgeIndex(this.app, this.history);
    const slice = knowledgeSlice(index, this.center, this.depth);
    const visible = new Set(slice.nodes.map(n => n.path));
    if (!visible.has(this.selected)) {
      this.selected = slice.nodes[0]?.path ?? '';
      this.direction = 'all';
    }
    const header = root.createDiv({cls:'fd-rel-title'});
    button(header,'返回上个中心',() => this.focusPath(this.trail.pop() ?? null, false),'arrow-left').disabled = !this.trail.length;
    header.createEl('strong', {text: this.center ? '局部图谱' : '知识图谱'});
    button(header, '全部知识', () => this.focusPath(null), 'globe').disabled = !this.center;
    const follow = button(header, '跟随当前资料', () => {
      this.follow = !this.follow;
      const path = this.app.workspace.getActiveFile()?.path;
      if (this.follow && path && knowledgeKind(path) && path !== this.center) this.focusPath(path);
      else updateFollow();
    });
    const updateFollow = () => {
      follow.empty();
      setIcon(follow.createSpan(), this.follow ? 'locate' : 'pin');
      follow.createSpan({text:this.follow ? '跟随中' : '已固定'});
      follow.title = this.follow ? '跟随当前资料，点击固定' : '已固定，点击跟随';
      follow.setAttribute('aria-label', follow.title);
      follow.setAttribute('aria-pressed', String(!this.follow));
    };
    updateFollow();
    if (!isMainLeaf(this.app, this.leaf)) {
      const expand = button(header, '在主区域打开大图', () => void this.expand(), 'expand');
      expand.createSpan({text:'大图'});
      expand.addClass('fd-rel-expand');
    }
    const layout = root.createDiv({cls:'fd-rel-layout'});
    const chart = layout.createDiv({cls:'fd-rel-chart'});
    const tools = chart.createDiv({cls:'fd-rel-tools'});
    if (this.center) {
      for (const depth of [1,2] as const) {
        button(tools, depth === 1 ? '一层' : '两层', () => { this.depth = depth; this.render(); })
          .setAttribute('aria-pressed',String(depth === this.depth));
      }
    }
    button(tools,'含历史',() => { this.history = !this.history; this.render(); })
      .setAttribute('aria-pressed',String(this.history));
    tools.createSpan({text: slice.nodes.length + ' 个节点 · ' + slice.edges.length + ' 条链接'});
    if (index.unparsed) chart.createDiv({text: index.unparsed + ' 份资料属性未就绪，解析后将刷新。',cls:'fd-rel-muted'});
    if (!slice.nodes.length) {
      chart.createDiv({cls:'fd-rel-message',text:this.center
        ? '中心资料已移出范围、未解析或属于历史。可切换含历史，或返回全部知识。'
        : '暂无知识资料。项目、文档、方案与调研会随解析结果出现在这里。'});
      return;
    }
    const host = chart.createDiv({cls:'fd-rel-plot'});
    const summary = chart.createDiv({cls:'fd-rel-controls'});
    const legend = summary.createDiv({cls:'fd-rel-legend'});
    const controls = summary.createDiv({cls:'fd-rel-zoom'});
    button(controls,'缩小',() => this.plot?.zoom(1 / 1.3),'minus');
    button(controls,'放大',() => this.plot?.zoom(1.3),'plus');
    button(controls,'重置视图',() => this.plot?.reset(),'scan');
    for (const [key, value] of Object.entries(kindLabels)) legend.createSpan({text:value, cls:'is-'+key});
    const reader = layout.createDiv({cls:'fd-rel-reader'});
    const field = reader.createDiv({cls:'fd-rel-search'});
    setIcon(field.createSpan(), 'search');
    const input = field.createEl('input', {attr:{type:'search',placeholder:'在图中查找资料…','aria-label':'在当前范围查找资料'}});
    input.value = this.query;
    const result = reader.createDiv({cls:'fd-rel-results'});
    const info = reader.createDiv({cls:'fd-rel-detail'});
    const breadcrumb = chart.createDiv({cls:'fd-rel-center'});
    const updateCenter = () => {
      breadcrumb.empty();
      if (!this.center || this.selected === this.center) return;
      const path = this.center;
      const title = index.documents.get(path)?.label ?? path;
      const jump = button(breadcrumb,'返回中心 · '+title,() => choose(path),'crosshair');
      jump.createSpan({text:'中心 · '+title});
    };
    const choose = (path: string) => {
      if (this.disposed || !visible.has(path)) return;
      this.selected = path;
      this.direction = 'all';
      this.query = input.value = '';
      result.empty();
      if (!this.plot?.select(path)) drawPlot();
      this.plot?.filter(this.direction);
      updateCenter();
      this.details(info, index, visible, choose);
      reader.scrollTop = 0;
      if (info.getBoundingClientRect().top < root.getBoundingClientRect().top) root.scrollTop = 0;
    };
    const drawPlot = () => {
      this.plot?.destroy();
      this.plot = mountKnowledgePlot(host, {...slice, center: this.center ?? slice.nodes[0].path,
        selected:this.selected, direction:this.direction, onSelect:choose});
    };
    const search = () => {
      this.query = input.value;
      const q = input.value.trim().toLowerCase();
      result.empty();
      if (!q) return;
      const matches = slice.nodes.filter(n => (n.label+' '+n.path).toLowerCase().includes(q));
      result.createDiv({cls:'fd-rel-muted', text:matches.length > 40 ? '前 40 项，共 '+matches.length+' 项' : matches.length+' 项匹配'});
      for (const n of matches.slice(0,40)) this.row(result,n,choose);
    };
    drawPlot();
    input.addEventListener('input',search);
    input.addEventListener('keydown', e => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        result.querySelector('button')?.click();
      } else if (e.key === 'Escape' && input.value) {
        e.preventDefault();
        e.stopPropagation();
        input.value = '';
        search();
      }
    });
    search();
    updateCenter();
    this.details(info, index, visible, choose);
    if (searchFocused) input.focus({preventScroll:true});
    root.scrollTop = oldScroll;
  }

  private row(container: HTMLElement, n: KnowledgeNode, choose:(path:string)=>void, relation?:string) {
    const control = button(container,n.label,()=>choose(n.path));
    control.textContent = '';
    control.title = [n.label, relation, n.path].filter(Boolean).join('\n');
    control.className='fd-rel-row is-'+n.kind;
    control.createSpan({text:n.label});
    if (n.historical) control.createEl('small',{text:'历史'});
    if (relation) {
      control.createEl('small',{text:relation});
      control.setAttribute('aria-label', n.label+' · '+relation);
    } else setIcon(control.createSpan(), 'chevron-right');
  }

  private details(el: HTMLElement, index: KnowledgeIndex, visible:Set<string>, choose:(path:string)=>void) {
    el.empty();
    const n = index.documents.get(this.selected);
    if (!n) return;
    const file = this.app.vault.getAbstractFileByPath(n.path);
    if (!(file instanceof TFile)) return;
    const panel = el.createDiv({cls:'fd-rel-selection'});
    const area = panel.createDiv({cls:'fd-rel-heading'});
    const isCenter = n.path === this.center;
    const kind = area.createSpan({cls:'fd-rel-kind is-'+n.kind,text:(isCenter ? '中心' : '已选')+' · '+kindLabels[n.kind]});
    kind.title = n.path;
    area.createEl('strong',{text:n.label,attr:{title:n.path}});
    const meta = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!n.historical && meta?.status === 'draft') area.createDiv({cls:'fd-rel-message',text:'设计草稿，不能据此认定已经实施。'});
    if (n.historical) area.createDiv({cls:'fd-rel-message',text:'历史资料，仅供追溯。'});
    else {
      const warnings = knowledgeWarnings(this.app, file);
      if (warnings.length) area.createDiv({cls:'fd-rel-message',text:warnings.join(' · ')});
    }
    const actions = panel.createDiv({cls:'fd-rel-actions'});
    button(actions, '打开原文', () => {
      if (this.app.vault.getAbstractFileByPath(n.path) !== file) { this.render(); return; }
      const workspace = this.app.workspace;
      const open = workspace.getLeavesOfType('markdown').find(leaf =>
        isMainLeaf(this.app, leaf) && leaf.getViewState().state?.file === file.path);
      const task = open ? workspace.revealLeaf(open) : workspace.getLeaf('tab').openFile(file);
      void Promise.resolve(task).catch(()=>new Notice('未能打开原文，请核对文件位置。'));
    }).addClass('mod-cta');
    if (!isCenter) button(actions,'以此为中心',()=>this.focusPath(n.path));
    const list = el.createDiv();
    const renderList = () => {
      list.empty();
      const tabs = list.createDiv({cls:'fd-rel-tabs'});
      const related = [...neighbors(index,n.path)].filter(p=>visible.has(p));
      const options: [Direction,string,string[]][] = [
        ['all','相邻',related],
        ['in','引用本页',related.filter(p=>index.incoming.get(n.path)?.has(p))],
        ['out','本页指向',related.filter(p=>index.outgoing.get(n.path)?.has(p))],
      ];
      for (const [key,title,paths] of options) {
        button(tabs,title+' '+paths.length,()=>{
          this.direction = key;
          this.plot?.filter(key);
          renderList();
          list.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({preventScroll:true});
        }).setAttribute('aria-pressed',String(this.direction===key));
      }
      const paths = options.find(([key])=>key===this.direction)![2];
      if (!paths.length) list.createDiv({cls:'fd-rel-muted',text:'当前范围内没有此类链接。'});
      for (const path of paths) {
        const mutual = index.incoming.get(n.path)?.has(path) && index.outgoing.get(n.path)?.has(path);
        this.row(list,index.documents.get(path)!,choose,mutual ? '双向' : undefined);
      }
    };
    renderList();
  }
}
