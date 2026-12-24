import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { TestElement } from "./support/dom";
import { TaskContentRenderer } from "../src/task-content-renderer";
import { WorkCaseDashboardRenderer } from "../src/work-case-renderer";
import { createWorkCaseViewModel } from "../src/work-case-model";

// Standard DOM boundary; intentionally offers no Obsidian HTMLElement methods.
class NativeElement extends TestElement {
  constructor(tag="div") {
    super(tag);
    for(const name of ["createDiv","createEl","createSpan","addClass","removeClass","setAttr","setText","empty"])
      Object.defineProperty(this,name,{value:undefined});
    this.ownerDocument={activeElement:null,defaultView:null,createElement:(tag:string)=>new NativeElement(tag)};
    this.classList={
      contains:(name:string)=>this.classes.has(name),
      add:(...names:string[])=>{for(const name of names)this.classes.add(name);},
      remove:(...names:string[])=>{for(const name of names)this.classes.delete(name);},
    };
    Object.defineProperty(this,"textContent",{get:()=>this.allText().join(""),set:(value:string)=>{this.text=String(value);this.replaceChildren();}});
  }
  setAttribute(name:string,value:string){this.attrs[name]=String(value);}
  replaceChildren(...nodes:TestElement[]){for(const child of this.children)child.parentElement=null;this.children=[];for(const node of nodes)this.appendChild(node);}
}

test("shared Task reader renders complete source-order content on standard DOM only",()=>{
  const root=new NativeElement();
  const content:any={taskId:"Tasks/A.md",goal:"目标正文",why:"背景",scopeText:"范围",steps:"- [ ] 原始步骤",
    domainSections:[{heading:"正文",level:2,text:"中间说明",source:{line_start:12,line_end:14}}],
    records:{execution:[{heading:"Execution Result",level:2,text:"先执行",source:{line_start:5,line_end:8}}],verification:[{heading:"Verification Result",level:2,text:"后验证",source:{line_start:20,line_end:24}}],delivery:[]},
    requirements:[],scenarios:[],acceptance:[{text:"原始验收条目",checked:true}]};
  const original=JSON.stringify(content);
  const renderer=new TaskContentRenderer({renderMarkdown:async(text,el)=>{el.textContent=text;},openSource:async()=>{}});
  assert.doesNotThrow(()=>renderer.render(root as any,content));
  assert.ok(root.textContent.includes("目标正文"));
  assert.deepEqual(root.findByClass("flowdesk-process-entry").map(x=>x.findByClass("flowdesk-contract-scope-markdown")[0].textContent),["先执行","中间说明","后验证"]);
  assert.equal(root.querySelectorAll("input").length,0);
  assert.equal(JSON.stringify(content),original);
});

test("shared Case reader preserves source facts without Obsidian DOM helpers",()=>{
  const root=new NativeElement();
  const snapshot=JSON.parse(readFileSync("tests/fixtures/work-case-canonical.json","utf8"));
  const model=createWorkCaseViewModel(snapshot,snapshot.source.path);
  const renderer=new WorkCaseDashboardRenderer({refresh(){},openTask(){},openCaseSource(){},openRelated(){},fullSections:true,renderMarkdown:async(text,el)=>{el.textContent=text;}});
  assert.doesNotThrow(()=>renderer.render(root as any,{casePath:snapshot.source.path,model,loading:false,error:"",staleReason:"",loadedAt:"2026-10-12T10:00:00Z"}));
  assert.ok(root.textContent.includes("Demo Case"));
  assert.ok(root.textContent.includes("producer 已开始"));
  assert.ok(root.textContent.includes("第一个 Outcome。"));
  assert.ok(root.textContent.includes("第二个 Outcome。"));
});

test('complete Case mode exposes source-only background and noncanonical history',()=>{
  const root=new NativeElement(),snapshot=JSON.parse(readFileSync('tests/fixtures/work-case-canonical.json','utf8'));
  const model=createWorkCaseViewModel(snapshot,snapshot.source.path);model.recentProgress=[];
  let history='';
  const sections=['Summary','Context','Current','Progress'].map((heading,index)=>({heading,level:2,text:heading+'_SOURCE_ONLY',source:{lineStart:10+index*4,lineEnd:12+index*4}}));
  const renderer=new WorkCaseDashboardRenderer({refresh(){},openTask(){},openCaseSource(){},openRelated(){},fullSections:true,renderMarkdown:async(text,el)=>{el.textContent=text;},openContent:(_,render)=>{const body=new NativeElement();render(body as any);history=body.textContent;}});
  renderer.render(root as any,{casePath:snapshot.source.path,model,loading:false,error:'',staleReason:'',loadedAt:'2026-10-12T10:00:00Z',caseContent:{casePath:snapshot.source.path,details:'',readAt:'2026-10-12T10:00:00Z',sections}});
  for(const heading of ['Summary','Context','Current'])assert.ok(root.textContent.includes(heading+'_SOURCE_ONLY'),heading+' remains readable');
  const button=root.findByClass('flowdesk-case-progress-history')[0];assert.ok(button);button.click();assert.ok(history.includes('Progress_SOURCE_ONLY'));
});

import * as shared from "../packages/dashboard-ui/src/index";
test("readonly body reader shows complete text and preserves exact action references",()=>{
 const Renderer=(shared as any).ReadonlyBodyRenderer;
 assert.ok(Renderer,"readonly body reader missing");
 const root=new NativeElement(),calls:string[]=[],markdown:string[]=[];
 const renderer=new Renderer({renderMarkdown:async(text:string,el:HTMLElement)=>{markdown.push(text);el.textContent=text;},back:()=>calls.push('back'),refresh:()=>calls.push('refresh'),showReference:(raw:string)=>calls.push('show:'+raw),copyReference:(raw:string)=>calls.push('copy:'+raw)});
 const ref='[[Notes/Docs/Exact|资料]]',body='## A\r\n\r\nfirst\r\n## A\r\n\r\nsecond';
 renderer.render(root as any,{title:'<img src=x onerror=attack()>',status:'custom',reference:ref,sourceLabel:'TaskNotes API',readAt:'13:20',state:'available',details:body});
 assert.deepEqual(markdown,[body]);assert.ok(root.textContent.includes('<img src=x onerror=attack()>'));
 for(const cls of ['flowdesk-body-back','flowdesk-body-refresh','flowdesk-body-reference','flowdesk-body-copy'])root.findByClass(cls)[0].click();
 assert.deepEqual(calls,['back','refresh','show:'+ref,'copy:'+ref]);assert.equal(root.querySelectorAll('img').length,0);
});
test("readonly error and loading views never render an old supplied body",()=>{
 const Renderer=(shared as any).ReadonlyBodyRenderer;assert.ok(Renderer,"readonly body reader missing");
 const root=new NativeElement(),markdown:string[]=[];
 const renderer=new Renderer({renderMarkdown:async(text:string)=>{markdown.push(text);},back(){},refresh(){},showReference(){},copyReference(){}});
 for(const state of ['loading','unavailable','unsupported','too_large']){
  renderer.render(root as any,{title:'A',reference:'exact.md',sourceLabel:'Markdown',readAt:'',state,details:'OLD_SECRET'});
  assert.ok(!root.textContent.includes('OLD_SECRET'));assert.ok(root.textContent.includes('A'));
 }
 assert.deepEqual(markdown,[]);
});

const memoryEntry = {
  ref: "a".repeat(64),
  scope: "user",
  type: "feedback",
  title: "界面偏好",
  source: "user/界面.md",
  description: "窄侧栏",
  policy: "scenario",
  status: "catalog",
} as const;
const projectEntry = {
  ref: "c".repeat(64),
  scope: "project",
  type: "project",
  title: "Context",
  source: "Dashboard",
  policy: "required",
  status: "confirmed",
} as const;
const memoryData = {
  schema: "association-memory/1",
  view: "memory",
  state: "available",
  project: "Dashboard",
  observedAt: "2026-12-17T02:00:00Z",
  entries: [memoryEntry],
  diagnostics: [],
} as const;
const memoryActions = { copy() {}, renderMarkdown: async () => {} };
const memoryContainer = (element: NativeElement) => element as unknown as HTMLElement;
const entryTitles = (root: TestElement) => root.findByClass("flowdesk-memory-entry-title").map(title => title.textContent);
const memoryStatus = (root: TestElement, status: shared.MemoryPanelEntry["status"]) =>
  root.findByClass("flowdesk-memory-status").find(button => button.getAttribute("data-status") === status)!;

test("memory directory groups by scope and searches metadata in Chinese and English", async () => {
  const root = new NativeElement();
  const refs: string[] = [];
  shared.renderMemoryPanel(memoryContainer(root), {
    ...memoryData,
    entries: [
      memoryEntry,
      { ...memoryEntry, ref: "b".repeat(64), title: "首载规则", policy: "core" },
      { ...memoryEntry, title: "sidebar-density", description: "目录里的中文说明", ref: "", status: "changed" },
      projectEntry,
      { ...projectEntry, title: "Constraints", ref: "d".repeat(64) },
      { ...projectEntry, title: "Patterns", source: "FlowDesk", ref: "e".repeat(64) },
      { ...projectEntry, title: "User Notes", source: "FlowDesk", ref: "f".repeat(64), status: "incomplete" },
    ],
  }, { ...memoryActions, open: ref => refs.push(ref) });

  assert.match(root.textContent, /核心必读.*场景偏好/);
  assert.deepEqual(entryTitles(root), ["首载规则", "目录里的中文说明", "界面偏好"]);
  assert.doesNotMatch(root.textContent, /sidebar-density|user\/界面\.md|当前项目|补充项目/);
  assert.equal(root.findByClass("flowdesk-memory-entry-open").length, 2);
  assert.deepEqual(refs, []);

  const search = root.querySelectorAll("input")[0] as TestElement & { value: string };
  assert.equal(search.getAttribute("aria-label"), "搜索记忆目录");
  function searchFor(query: string) {
    search.value = query;
    search.dispatchEvent(new Event("input"));
  }
  searchFor("SCENARIO 窄侧栏");
  assert.deepEqual(entryTitles(root), ["界面偏好"]);
  searchFor("sidebar-density");
  assert.deepEqual(entryTitles(root), ["目录里的中文说明"]);
  searchFor("场景偏好 user/界面.md");
  assert.deepEqual(entryTitles(root), ["目录里的中文说明", "界面偏好"]);
  searchFor("无结果");
  assert.match(root.textContent, /没有匹配的条目.*清除筛选/);
  const [userTab, projectTab] = root.findByClass("flowdesk-memory-scope");
  assert.match(projectTab.textContent, /1 项待核/);
  await projectTab.click();
  assert.equal(search.value, "");
  assert.match(root.textContent, /当前项目 · Dashboard.*补充项目 · FlowDesk/);
  assert.deepEqual(entryTitles(root), ["项目背景", "约束与决策", "项目偏好", "惯例与经验"]);
  searchFor("FLOWDESK user notes");
  assert.deepEqual(entryTitles(root), ["项目偏好"]);
  searchFor("Dashboard Context");
  assert.deepEqual(entryTitles(root), ["项目背景"]);
  await root.findByClass("flowdesk-memory-entry-open")[0].click();
  assert.deepEqual(refs, [projectEntry.ref]);
  await userTab.click();
  assert.equal(search.value, "无结果");
  await root.findByClass("flowdesk-memory-clear")[0].click();
  assert.equal(search.value, "");
  assert.deepEqual(entryTitles(root), ["首载规则", "目录里的中文说明", "界面偏好"]);
});

test("memory status and disclosure state survive refresh in the same scope", async () => {
  const root = new NativeElement();
  const viewState: shared.MemoryPanelViewState = {};
  const actions = { ...memoryActions, viewState, open() {} };
  const entries = [memoryEntry, { ...memoryEntry, title: "新界面规则", status: "changed" as const }, projectEntry];
  const render = () => shared.renderMemoryPanel(memoryContainer(root), { ...memoryData, entries }, actions);
  render();

  const group = root.findByClass("flowdesk-memory-group")[0];
  assert.equal(group.open, true);
  group.open = false;
  group.dispatchEvent(new Event("toggle"));
  render();
  assert.equal(root.findByClass("flowdesk-memory-group")[0].open, false);
  await memoryStatus(root, "changed").click();
  assert.equal(memoryStatus(root, "changed").getAttribute("aria-pressed"), "true");
  assert.equal(root.findByClass("flowdesk-memory-group")[0].open, true);
  assert.deepEqual(entryTitles(root), ["新界面规则"]);

  const search = root.querySelectorAll("input")[0] as TestElement & { value: string };
  search.value = "新界面";
  search.dispatchEvent(new Event("input"));
  render();
  assert.deepEqual(entryTitles(root), ["新界面规则"]);
  assert.equal((root.querySelectorAll("input")[0] as TestElement & { value: string }).value, "新界面");
  assert.equal(memoryStatus(root, "changed").getAttribute("aria-pressed"), "true");
  await root.findByClass("flowdesk-memory-clear")[0].click();
  assert.equal(memoryStatus(root, "changed").getAttribute("aria-pressed"), "false");
  assert.equal(root.findByClass("flowdesk-memory-group")[0].open, false);
  assert.deepEqual(entryTitles(root), ["新界面规则", "界面偏好"]);
  await root.findByClass("flowdesk-memory-scope")[1].click();
  render();
  assert.deepEqual(entryTitles(root), ["项目背景"]);
  assert.equal(viewState.scope, "project");
});

test("memory detail renders only a matching body and preserves the original references", async () => {
  const root = new NativeElement();
  const copied: string[] = [];
  const bodies: string[] = [];
  let back = 0;
  const actions = {
    back: () => back++,
    copy: (text: string) => copied.push(text),
    renderMarkdown: async (text: string, element: HTMLElement) => {
      bodies.push(text);
      element.textContent = text;
    },
  };
  const detail = { ref: memoryEntry.ref, content: "原始正文" };
  const click = async (label: string) => root.querySelectorAll("button").find(button => button.textContent === label)!.click();
  shared.renderMemoryPanel(memoryContainer(root), { ...memoryData, detail }, actions);
  assert.deepEqual(bodies, [detail.content]);
  assert.match(root.textContent, /原始正文/);
  await click("复制引用");
  await click("复制修改指令");
  assert.equal(copied[0], memoryEntry.source);
  assert.match(copied[1], /请修改个人记忆中的「界面偏好」/);

  shared.renderMemoryPanel(memoryContainer(root), {
    ...memoryData, state: "unavailable", entries: [], detail, diagnostics: ["目录已刷新"],
  }, actions);
  assert.doesNotMatch(root.textContent, /原始正文|复制修改指令/);
  assert.match(root.textContent, /目录已刷新/);
  assert.equal(root.findByClass("flowdesk-memory-diagnostics")[0].open, true);
  await click("返回记忆列表");
  assert.equal(back, 1);

  shared.renderMemoryPanel(memoryContainer(root), { ...memoryData, detail: { ...detail, ref: "b".repeat(64) } }, actions);
  assert.doesNotMatch(root.textContent, /原始正文/);
  assert.deepEqual(bodies, [detail.content]);

  shared.renderMemoryPanel(memoryContainer(root), {
    ...memoryData,
    entries: [{ ...projectEntry, status: "changed", bytes: 27, at: memoryData.observedAt }],
    detail: { ref: projectEntry.ref, content: "项目正文" },
  }, actions);
  assert.equal(root.querySelectorAll("h2")[0].textContent, "项目背景");
  const source = root.findByClass("flowdesk-memory-diagnostics")[0];
  assert.equal(source.open, false);
  assert.match(source.textContent, /标题原文Context.*正文大小27 字节/);
  assert.match(root.textContent, /来源已更新.*项目正文.*读取状态.*无法确认本次会话是否读过新版.*状态记录于/);
  await click("复制引用");
  await click("复制修改指令");
  assert.equal(copied[2], "Dashboard#Context");
  assert.match(copied[3], /请修改项目记忆中的「项目背景」。\n来源 Dashboard#Context/);
});

test("context separates observed load states from diagnostics and filters actionable entries", async () => {
  const root = new NativeElement();
  const refs: string[] = [];
  let wentBack = false;
  const statuses = ["prepared", "confirmed", "catalog", "selected", "changed", "incomplete", "unknown"] as const;
  const expected = ["已准备", "确认读取", "仅目录", "补读返回", "来源已更新", "不完整", "未确认"];
  const entries = statuses.map((status, index) => ({
    ...memoryEntry, title: "偏好 " + index, ref: String(index).repeat(64), status,
  }));
  shared.renderMemoryPanel(memoryContainer(root), {
    ...memoryData,
    view: "context",
    role: "worker",
    updatedAt: "2026-12-17T01:00:00Z",
    entries,
    events: [
      { kind: "select", at: memoryData.observedAt, bytes: 85, count: 1 },
      { kind: "preload", at: memoryData.observedAt, bytes: 101, count: 3 },
    ],
    diagnostics: ["有一条来源未确认"],
  }, {
    copy: () => assert.fail("unexpected clipboard use"),
    renderMarkdown: async () => assert.fail("unexpected memory body"),
    open: ref => refs.push(ref),
  });
  assert.equal(root.findByClass("flowdesk-memory-overview")[0].textContent, "Dashboard · Worker");
  const details = root.findByClass("flowdesk-memory-diagnostics")[0];
  assert.equal(details.open, false);
  assert.match(details.textContent, /1 条提示.*最近加载.*查阅时间/);
  assert.match(details.textContent, /补读返回 · 1 项 · 85 字节/);
  assert.match(details.textContent, /为 Worker 准备 · 3 项 · 101 字节/);
  assert.match(details.textContent, /有一条来源未确认/);
  assert.deepEqual(refs, []);
  for (const [index, status] of statuses.entries()) assert.equal(memoryStatus(root, status).textContent, expected[index] + " 1");
  assert.deepEqual(entryTitles(root).slice(0, 2), ["偏好 4", "偏好 5"]);
  const summary = root.findByClass("flowdesk-memory-summary")[0];
  assert.match(summary.textContent, /本次会话7 条/);
  assert.equal(summary.findByClass("flowdesk-memory-bar")[0].children.length, statuses.length);
  const guide = summary.findByClass("flowdesk-memory-guide")[0];
  assert.equal(guide.open, false);
  assert.match(guide.textContent, /预览不会改变读取状态/);
  assert.deepEqual(guide.querySelectorAll("dt").map(item => item.textContent).sort(), [...expected].sort());
  const attention = summary.findByClass("flowdesk-memory-attention")[0];
  assert.equal(attention.textContent, "2 条需核对");
  await attention.click();
  assert.equal(attention.getAttribute("aria-pressed"), "true");
  assert.deepEqual(entryTitles(root), ["偏好 4", "偏好 5"]);
  await memoryStatus(root, "incomplete").click();
  assert.equal(attention.getAttribute("aria-pressed"), "false");
  assert.deepEqual(entryTitles(root), ["偏好 5"]);
  const open = root.findByClass("flowdesk-memory-entry-open")[0];
  assert.equal(open.getAttribute("aria-label"), "偏好 5 · 不完整");
  await open.click();
  assert.deepEqual(refs, ["5".repeat(64)]);
  await memoryStatus(root, "incomplete").click();
  assert.equal(entryTitles(root).length, statuses.length);

  shared.renderMemoryPanel(memoryContainer(root), {
    ...memoryData, view: "context", state: "unavailable", entries: [],
  }, { ...memoryActions, back: () => { wentBack = true; } });
  const back = root.findByClass("flowdesk-memory-detail-back")[0];
  assert.equal(back.textContent, "返回上下文");
  await back.click();
  assert.equal(wentBack, true);
});

test("detail explains exactly one observed status and falls back to plain text on Markdown errors", async () => {
  const root = new NativeElement();
  const notes: Record<shared.MemoryPanelEntry["status"], RegExp> = {
    confirmed: /会话已确认读取.*上下文包.*是否采用/,
    selected: /返回目录或按需补读.*正文.*是否采用/,
    catalog: /只列入了目录/,
    prepared: /尚未收到.*读取确认/,
    changed: /无法确认.*新版/,
    incomplete: /未能完整提供/,
    unknown: /没有.*可核实记录/,
  };
  for (const status of Object.keys(notes) as shared.MemoryPanelEntry["status"][]) {
    shared.renderMemoryPanel(memoryContainer(root), {
      ...memoryData,
      entries: [{...memoryEntry, status}],
      detail: {ref: memoryEntry.ref, content: "未渲染的 <b>正文</b>"},
    }, {...memoryActions, renderMarkdown: async () => { throw Error("markdown"); }});
    await Promise.resolve();
    assert.equal(root.findByClass("flowdesk-memory-plain-body")[0].textContent, "未渲染的 <b>正文</b>");
    assert.match(root.findByClass("flowdesk-memory-note")[0].textContent, notes[status]);
    assert.equal(root.findByClass("flowdesk-memory-entry-status")[0].getAttribute("data-status"), status);
    assert.equal(root.findByClass("flowdesk-memory-guide").length, 0);
  }
});

test("context puts changed project notes before personal groups without fetching any bodies", async () => {
  const root = new NativeElement();
  const refs: string[] = [];
  shared.renderMemoryPanel(memoryContainer(root), {
    ...memoryData, view: "context",
    entries: [memoryEntry, {...projectEntry, title: "User Notes", status: "changed"}],
  }, {...memoryActions, open: ref => refs.push(ref)});
  assert.deepEqual(entryTitles(root), ["项目偏好", "界面偏好"]);
  assert.match(root.textContent, /需要核对.*项目偏好.*当前项目/);
  await memoryStatus(root, "changed").click();
  assert.deepEqual(entryTitles(root), ["项目偏好"]);
  assert.deepEqual(refs, []);
  await root.findByClass("flowdesk-memory-entry-open")[0].click();
  assert.deepEqual(refs, [projectEntry.ref]);
});

test("panel activity keeps the last observation separate from Task completion", () => {
  const root = new NativeElement();
  const panel = root as unknown as HTMLElement;
  shared.renderPanelActivity(panel);
  shared.renderPanelActivity(panel, { workers: [] });
  assert.equal(root.children.length, 0);
  const at = "2025-01-01T22:31:00Z";
  shared.renderPanelActivity(panel, {
    current: { state: "waiting", at },
    workers: [
      { label: "<img src=x>", state: "idle" },
      { label: "二", state: "ended" },
      { label: "三", state: "stale", at },
      { label: "四", state: "interrupted" },
      { label: "五", state: "error" },
      { label: "六", state: "unknown", at: "invalid" },
      { label: "七", state: "working" },
    ],
  });
  const summary = root.querySelectorAll("summary")[0];
  assert.match(summary.textContent, /最近观测.*可能需确认.*Worker 62 待核$/);
  assert.match(summary.attrs["aria-label"], /当前会话最近观测可能需确认.*，直属 Worker 6，2 待核/);
  assert.equal(root.querySelectorAll("details")[0].attrs.open, undefined);
  assert.equal(root.findByClass("flowdesk-activity-worker").length, 6);
  assert.equal(root.querySelectorAll("time").length, 2);
  assert.equal(root.querySelectorAll("time")[0].attrs.datetime, new Date(at).toISOString());
  assert.match(root.textContent, /<img src=x>空闲.*会话已结束.*观测已过期.*已中断.*出错.*未观察到/);
  assert.doesNotMatch(root.textContent, /工作中|完成|Invalid Date/);
  assert.equal(root.querySelectorAll("img").length, 0);
});

test("panel activity without workers is a noninteractive observation", () => {
  const root = new NativeElement();
  shared.renderPanelActivity(root as unknown as HTMLElement, { current: { state: "working" } });
  assert.match(root.textContent, /最近观测工作中/);
  assert.equal(root.querySelectorAll("details").length, 0);
});


test("the collapsed Worker count highlights possible confirmation only when observed", () => {
  for (const state of ["waiting", "working"] as const) {
    const root = new NativeElement();
    shared.renderPanelActivity(root as unknown as HTMLElement, { workers: [{ label: "一", state }] });
    const summary = root.querySelectorAll("summary")[0];
    assert.equal(summary.attrs["aria-label"], state === "waiting" ? "直属 Worker 1，1 待核" : "直属 Worker 1");
    assert.equal(summary.findByClass("flowdesk-activity-attention").length, state === "waiting" ? 1 : 0);
  }
});

test("Wiki history is context-only, separate from memory and never requests a body", async () => {
  const root = new NativeElement();
  const actions = { ...memoryActions, open: () => assert.fail("unexpected source open"), viewState: {} };
  const facts = {at: memoryData.observedAt, bytes: 456, count: 2, incomplete: false};
  const wiki: shared.MemoryPanelData["wiki"] = [
    {...facts, kind: "prepared"}, {...facts, kind: "confirmed"}, {...facts, kind: "preload"},
    {...facts, kind: "received"}, {...facts, kind: "read"}, {...facts, kind: "read", count: 0, incomplete: true},
  ];
  const render = () => shared.renderMemoryPanel(memoryContainer(root), {...memoryData, view:"context", wiki}, actions);
  render();
  const details = root.findByClass("flowdesk-memory-diagnostics")[0];
  assert.equal(details.open, false);
  assert.match(details.children[0].textContent, /Wiki · 未返回正文 · 有缺口/);
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
  await memoryStatus(root, "catalog").click();
  assert.deepEqual(entryTitles(root), [memoryEntry.title]);
  render();
  assert.equal(root.findByClass("flowdesk-memory-diagnostics")[0].open, true);
  for (const text of ["尚未确认","已确认读取上下文包","为 Worker 代备","已确认读取主控代备","按需返回正文","不代表采纳","不计入读取"]) {
    assert.ok(root.textContent.includes(text), text);
  }
  shared.renderMemoryPanel(memoryContainer(root), {...memoryData, wiki}, actions);
  assert.doesNotMatch(root.textContent, /Wiki/);
  shared.renderMemoryPanel(memoryContainer(root), {...memoryData, view:"context", wiki, entries:[]}, actions);
  assert.match(root.textContent, /Wiki/);
  assert.doesNotMatch(root.textContent, /暂无本会话/);
  shared.renderMemoryPanel(memoryContainer(root), {...memoryData, view:"context"}, actions);
  assert.doesNotMatch(root.textContent, /Wiki/);
});
