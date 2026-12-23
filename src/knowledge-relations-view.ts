import { App, ItemView, Notice, setIcon, TFile, WorkspaceLeaf } from 'obsidian';
import { knowledgeWarnings } from './knowledge-health';
import { knowledgeIndex, knowledgeKind, knowledgeSlice, neighbors, type KnowledgeIndex, type KnowledgeNode } from './knowledge-links';
import { mountKnowledgePlot } from './knowledge-plot';

export const RELATIONS_VIEW = 'flowdesk-knowledge-relations';
const kindLabels = {project:'项目', doc:'文档', plan:'方案', research:'调研'};
type Direction = 'all' | 'in' | 'out';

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
  const existing = workspace.getLeavesOfType(RELATIONS_VIEW)[0];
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
  private trail: (string | null)[] = [];

  constructor(leaf: WorkspaceLeaf) { super(leaf); }
  getViewType() { return RELATIONS_VIEW; }
  getDisplayText() { return '知识关联'; }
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

  private render() {
    if (this.disposed) return;
    const root = this.contentEl;
    const oldScroll = root.scrollTop;
    const searchFocused = root.querySelector('input') === root.ownerDocument.activeElement;
    this.plot?.destroy();
    this.plot = undefined;
    root.empty();
    const index = knowledgeIndex(this.app, this.history);
    const slice = knowledgeSlice(index, this.center, this.depth);
    const visible = new Set(slice.nodes.map(n => n.path));
    if (!visible.has(this.selected)) this.selected = slice.nodes[0]?.path ?? '';
    const header = root.createDiv({cls:'fd-rel-title'});
    button(header,'返回上个中心',() => this.focusPath(this.trail.pop() ?? null, false),'arrow-left').disabled = !this.trail.length;
    header.createEl('strong', {text: this.center ? '局部图谱' : '知识图谱'});
    button(header, '全部知识', () => this.focusPath(null), 'globe');
    button(header, this.follow ? '跟随当前资料，点击固定' : '已固定，点击跟随', () => {
      this.follow = !this.follow;
      const path = this.app.workspace.getActiveFile()?.path;
      if (this.follow && path && knowledgeKind(path)) this.focusPath(path);
      else this.render();
    }, this.follow ? 'locate' : 'pin').setAttribute('aria-pressed', String(!this.follow));
    const tools = root.createDiv({cls:'fd-rel-tools'});
    if (this.center) {
      for (const depth of [1,2] as const) {
        button(tools, depth === 1 ? '一层' : '两层', () => { this.depth = depth; this.render(); })
          .setAttribute('aria-pressed',String(depth === this.depth));
      }
    }
    button(tools,'含历史',() => { this.history = !this.history; this.render(); })
      .setAttribute('aria-pressed',String(this.history));
    tools.createSpan({text: slice.nodes.length + ' 个节点 · ' + slice.edges.length + ' 条链接'});
    if (index.unparsed) root.createDiv({text: index.unparsed + ' 份资料属性未就绪，解析后将刷新。',cls:'fd-rel-muted'});
    if (!slice.nodes.length) {
      root.createDiv({cls:'fd-rel-message',text:this.center
        ? '中心资料已移出范围、未解析或属于历史。可切换含历史，或返回全部知识。'
        : '暂无知识资料。项目、文档、方案与调研会随解析结果出现在这里。'});
      return;
    }
    if (this.center) {
      const name = index.documents.get(this.center)?.label;
      if (name) root.createDiv({text:'中心 · '+name,cls:'fd-rel-center'});
    }
    const host = root.createDiv({cls:'fd-rel-plot'});
    const summary = root.createDiv({cls:'fd-rel-controls'});
    const legend = summary.createDiv({cls:'fd-rel-legend'});
    const controls = summary.createDiv({cls:'fd-rel-zoom'});
    button(controls,'放大',() => this.plot?.zoom(1.3),'plus');
    button(controls,'缩小',() => this.plot?.zoom(1 / 1.3),'minus');
    button(controls,'重置视图',() => this.plot?.reset(),'maximize');
    for (const [key, value] of Object.entries(kindLabels)) legend.createSpan({text:value, cls:'is-'+key});
    const input = root.createEl('input', {attr:{type:'search',placeholder:'在当前范围查找资料…','aria-label':'在当前范围查找资料'}});
    input.value = this.query;
    const result = root.createDiv({cls:'fd-rel-results'});
    const info = root.createDiv({cls:'fd-rel-detail'});
    const choose = (path: string) => {
      if (this.disposed || !visible.has(path)) return;
      this.selected = path;
      this.direction = 'all';
      this.query = input.value = '';
      result.empty();
      if (!this.plot?.select(path)) drawPlot();
      this.details(info, index, visible, choose);
      if (root.scrollTop > info.offsetTop) root.scrollTop = info.offsetTop;
    };
    const drawPlot = () => {
      this.plot?.destroy();
      this.plot = mountKnowledgePlot(host, {...slice, center: this.center ?? slice.nodes[0].path,
        selected:this.selected,onSelect:choose});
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
    search();
    this.details(info, index, visible, choose);
    if (searchFocused) input.focus({preventScroll:true});
    root.scrollTop = oldScroll;
  }

  private row(container: HTMLElement, n: KnowledgeNode, choose:(path:string)=>void) {
    const control = button(container,n.label,()=>choose(n.path));
    control.textContent = '';
    control.title = n.path;
    control.className='fd-rel-row is-'+n.kind;
    control.createSpan({text:n.label});
    if (n.historical) control.createEl('small',{text:'历史'});
    setIcon(control.createSpan(), 'chevron-right');
  }

  private details(el: HTMLElement, index: KnowledgeIndex, visible:Set<string>, choose:(path:string)=>void) {
    el.empty();
    const n = index.documents.get(this.selected);
    if (!n) return;
    const file = this.app.vault.getAbstractFileByPath(n.path);
    if (!(file instanceof TFile)) return;
    const area = el.createDiv({cls:'fd-rel-selection'});
    area.createEl('strong',{text:n.label});
    area.createDiv({text:n.path,cls:'fd-rel-muted'});
    const meta = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!n.historical && meta?.status === 'draft') area.createDiv({cls:'fd-rel-message',text:'设计草稿，不能据此认定已经实施。'});
    if (n.historical) area.createDiv({cls:'fd-rel-message',text:'历史资料，仅供追溯。'});
    else {
      const warnings = knowledgeWarnings(this.app, file);
      if (warnings.length) area.createDiv({cls:'fd-rel-message',text:warnings.join(' · ')});
    }
    const actions = el.createDiv({cls:'fd-rel-tools'});
    button(actions, '打开原文', () => {
      if (this.app.vault.getAbstractFileByPath(n.path) !== file) { this.render(); return; }
      void this.app.workspace.getLeaf('tab').openFile(file).catch(()=>new Notice('未能打开原文，请核对文件位置。'));
    }).addClass('mod-cta');
    button(actions,'以此为中心',()=>this.focusPath(n.path)).disabled = n.path === this.center;
    const list = el.createDiv();
    const renderList = () => {
      list.empty();
      const tabs = list.createDiv({cls:'fd-rel-tools'});
      const related = [...neighbors(index,n.path)].filter(p=>visible.has(p));
      const options: [Direction,string,string[]][] = [
        ['all','相邻',related],
        ['in','引用本页',related.filter(p=>index.incoming.get(n.path)?.has(p))],
        ['out','本页指向',related.filter(p=>index.outgoing.get(n.path)?.has(p))],
      ];
      for (const [key,title,paths] of options) {
        button(tabs,title+' '+paths.length,()=>{this.direction=key;renderList();})
          .setAttribute('aria-pressed',String(this.direction===key));
      }
      const paths = options.find(([key])=>key===this.direction)![2];
      if (!paths.length) list.createDiv({cls:'fd-rel-muted',text:'当前范围内没有此类链接。'});
      for (const path of paths) this.row(list,index.documents.get(path)!,choose);
    };
    renderList();
  }
}
