import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { TestElement } from "./support/dom";
import { ReadingStateCache } from "../src/reading-state";
import { WorkCaseDashboardRenderer } from "../src/work-case-renderer";
import { createWorkCaseViewModel } from "../src/work-case-model";

const canonical = JSON.parse(
  readFileSync(
    path.join(process.cwd(), "tests", "fixtures", "work-case-canonical.json"),
    "utf8"
  )
);

class FakeElement {
  ownerDocument:any={createElement:(tag:string)=>new FakeElement(tag)};
  classList={add:(...names:string[])=>{for(const name of names)this.classes.add(name);},remove:(...names:string[])=>{for(const name of names)this.classes.delete(name);},contains:(name:string)=>this.classes.has(name)};
  style = { width: "", setProperty(_name: string, _value: string) {} };
  children: FakeElement[] = [];
  classes = new Set<string>();
  listeners = new Map<string, Array<() => void>>();
  text = "";
  disabled = false;
  open = false;
  value = 0;
  attrs: Record<string, string> = {};

  constructor(
    readonly tag = "div",
    options: { cls?: string; text?: string; attr?: Record<string, string> } = {}
  ) {
    for (const name of options.cls?.split(/\s+/).filter(Boolean) ?? []) {
      this.classes.add(name);
    }
    this.text = options.text ?? "";
    this.attrs = { ...(options.attr ?? {}) };
  }

  addClass(name: string): void {
    this.classes.add(name);
  }

  removeClass(name: string): void {
    this.classes.delete(name);
  }

  setText(text: string): void { this.text = text; }
  get textContent():string{return this.allText().join("");}
  set textContent(text:string){this.empty();this.text=String(text);}
  setAttribute(name:string,value:string){this.attrs[name]=String(value);}
  replaceChildren(...children:FakeElement[]){this.empty();for(const child of children)this.appendChild(child);}
  appendChild(child:FakeElement):FakeElement{child.ownerDocument=this.ownerDocument;return this.append(child);}
  empty(): void { this.children=[];this.text=""; }

  createDiv(options: { cls?: string; text?: string } = {}): FakeElement {
    return this.append(new FakeElement("div", options));
  }

  createSpan(options: { cls?: string; text?: string; attr?: Record<string, string> } = {}): FakeElement {
    return this.append(new FakeElement("span", options));
  }

  createEl(
    tag: string,
    options: { cls?: string; text?: string; attr?: Record<string, string> } = {}
  ): FakeElement {
    return this.append(new FakeElement(tag, options));
  }

  addEventListener(name: string, listener: () => void): void {
    const listeners = this.listeners.get(name) ?? [];
    listeners.push(listener);
    this.listeners.set(name, listeners);
  }

  click(): void {
    for (const listener of this.listeners.get("click") ?? []) listener();
  }

  findByClass(name: string): FakeElement[] {
    return [
      ...(this.classes.has(name) ? [this] : []),
      ...this.children.flatMap((child) => child.findByClass(name)),
    ];
  }

  allText(): string[] {
    return [this.text, ...this.children.flatMap((child) => child.allText())].filter(Boolean);
  }

  private append(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }
}

test("renderer 用 canonical model 渲染三层驾驶舱并接通只读导航", () => {
  const snapshot = structuredClone(canonical);
  snapshot.tasks.counts = {
    total: 1,
    active: 1,
    blocked: 0,
    completed: 0,
    archived: 0,
    by_status: { open: 1 },
  };
  snapshot.tasks.items = [
    {
      id: "Tasks/Long.md",
      title: "连续英文路径/" + "A".repeat(180),
      status: "open",
      status_is_completed: false,
      archived: false,
      is_blocked: false,
      association_source: "canonical",
    },
  ];
  snapshot.current.next = "很长的中文内容".repeat(60);
  const model = createWorkCaseViewModel(snapshot, snapshot.source.path);
  const openedTasks: Array<{ taskPath: string; origin: string }> = [];
  const openedSources: number[] = [];
  const openedRelated: Array<{ target: string; casePath: string }> = [];
  const renderer = new WorkCaseDashboardRenderer({
    refresh: () => {},
    openTask: (taskPath, origin) => openedTasks.push({ taskPath, origin }),
    openCaseSource: (_casePath, source) => openedSources.push(source.lineStart),
    openRelated: (target, casePath) => openedRelated.push({ target, casePath }),
  });
  const root = new FakeElement();

  renderer.render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model,
    loadedAt: "12:00:00",
    staleReason: "",
    error: "",
    loading: false,
  });

  assert.equal(root.classes.has("flowdesk-case-dashboard"), true);
  for (const text of ["工作案卷", "当前进展", "关联任务", "最近进展", "案卷内容", "精选入口"]) {
    assert.ok(root.allText().includes(text), text);
  }
  root.findByClass("flowdesk-case-task-row")[0].click();
  assert.equal(root.findByClass("flowdesk-case-source-action").length,0);
  root.findByClass("flowdesk-case-related-link")[0].click();
  assert.deepEqual(openedTasks, [
    { taskPath: "Tasks/Long.md", origin: "work-case" },
  ]);
  assert.deepEqual(openedSources, []);
  assert.deepEqual(openedRelated, [
    {
      target: "[[Notes/Projects/FlowDesk]]",
      casePath: snapshot.source.path,
    },
  ]);
  const date = root.findByClass("flowdesk-case-date")[0];
  assert.equal(date.text, "2026/08/10 12:00");
  assert.equal(date.attrs.title, "2026-08-10T12:00:00+08:00");

  renderer.reset(root as unknown as HTMLElement);
  assert.equal(root.classes.has("flowdesk-case-dashboard"), false);
});

test("关联任务按父、子固定顺序显示克制彩色圆徽标，旧 snapshot 与空角色不占位", () => {
  const snapshot = structuredClone(canonical);
  snapshot.tasks.counts = {
    total: 4,
    active: 4,
    blocked: 0,
    completed: 0,
    archived: 0,
    by_status: { open: 4 },
  };
  snapshot.tasks.items = [
    { id: "Tasks/Parent.md", title: "Parent", status: "open", status_is_completed: false, archived: false, is_blocked: false, association_source: "canonical", relation_roles: ["parent"] },
    { id: "Tasks/Child.md", title: "Child", status: "open", status_is_completed: false, archived: false, is_blocked: false, association_source: "canonical", relation_roles: ["child"] },
    { id: "Tasks/Both.md", title: "Both", status: "open", status_is_completed: false, archived: false, is_blocked: false, association_source: "canonical", relation_roles: ["child", "parent"] },
    { id: "Tasks/Legacy.md", title: "Legacy", status: "open", status_is_completed: false, archived: false, is_blocked: false, association_source: "canonical" },
  ];
  const openedTasks: string[] = [];
  const root = new FakeElement();
  new WorkCaseDashboardRenderer({
    refresh: () => {},
    openTask: (taskPath) => openedTasks.push(taskPath),
    openCaseSource: () => {},
    openRelated: () => {},
  }).render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model: createWorkCaseViewModel(snapshot, snapshot.source.path),
    loadedAt: "12:00:00",
    staleReason: "",
    error: "",
    loading: false,
  });

  const rows = root.findByClass("flowdesk-case-task-row");
  assert.deepEqual(
    rows.map((row) =>
      row.findByClass("flowdesk-case-task-role").map((badge) => [
        badge.text,
        badge.attrs["aria-label"],
      ])
    ),
    [
      [["父", "父任务"]],
      [["子", "子任务"]],
      [["父", "父任务"], ["子", "子任务"]],
      [],
    ]
  );
  assert.equal(rows[3].findByClass("flowdesk-case-task-roles").length, 0);
  assert.deepEqual(
    rows.map((row) => row.findByClass("flowdesk-case-task-title-text")[0].text),
    ["Parent", "Child", "Both", "Legacy"]
  );
  assert.deepEqual(
    rows.map((row) => row.findByClass("flowdesk-case-task-status")[0].text),
    ["待开始", "待开始", "待开始", "待开始"]
  );
  assert.deepEqual(
    rows.map((row) => row.attrs["aria-label"]),
    [
      "打开任务：Parent；关系：父任务",
      "打开任务：Child；关系：子任务",
      "打开任务：Both；关系：父任务、子任务",
      "打开任务：Legacy",
    ]
  );

  for (const row of rows) row.click();
  assert.deepEqual(openedTasks, [
    "Tasks/Parent.md",
    "Tasks/Child.md",
    "Tasks/Both.md",
    "Tasks/Legacy.md",
  ]);
});

test("最近 Progress 使用新到旧时间线并只标记第一条为最新", () => {
  const snapshot = structuredClone(canonical);
  const openedSources: number[] = [];
  const root = new FakeElement();
  new WorkCaseDashboardRenderer({
    refresh: () => {},
    openTask: () => {},
    openCaseSource: (_casePath, source) => openedSources.push(source.lineStart),
    openRelated: () => {},
  }).render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model: createWorkCaseViewModel(snapshot, snapshot.source.path),
    loadedAt: "12:00:00",
    staleReason: "",
    error: "",
    loading: false,
  });

  const rows = root.findByClass("flowdesk-case-progress-item");
  assert.deepEqual(
    rows.map((row) => row.findByClass("flowdesk-case-progress-time")[0].text),
    ["2026-08-10 13:00", "2026-08-10 12:00", "2026-08-10 11:00"]
  );
  assert.deepEqual(
    rows.map((row) => row.findByClass("flowdesk-case-progress-text")[0].text),
    ["第四条", "第三条", "第二条"]
  );
  assert.equal(rows[0].classes.has("is-latest"), true);
  assert.equal(rows[1].classes.has("is-latest"), false);
  assert.equal(rows[2].classes.has("is-latest"), false);
  assert.deepEqual(
    rows.map((row) => row.findByClass("flowdesk-case-progress-latest").map((item) => item.text)),
    [["最新"], [], []]
  );

  assert.ok(rows.every(row=>row.findByClass("flowdesk-case-source-action").length===0));
  assert.deepEqual(openedSources, []);
});

test("案卷内容优先展开 Goal Blockers Outcome 并隐藏空分组", () => {
  const snapshot = structuredClone(canonical);
  snapshot.sections = {
    goal: [{ heading: "Goal", level: 2, text: "目标", source: { line_start: 10, line_end: 11 } }],
    decisions: [{ heading: "Decisions", level: 3, text: "决策", source: { line_start: 20, line_end: 21 } }],
    discoveries: [],
    blockers: [{ heading: "Blockers", level: 3, text: "阻塞", source: { line_start: 30, line_end: 31 } }],
    outcome: [{ heading: "Outcome", level: 3, text: "结果", source: { line_start: 40, line_end: 41 } }],
    candidate_patterns: [{ heading: "Candidate Patterns", level: 2, text: "模式", source: { line_start: 50, line_end: 51 } }],
    definition_of_done: [],
  };
  const root = new FakeElement();
  new WorkCaseDashboardRenderer({
    refresh: () => {},
    openTask: () => {},
    openCaseSource: () => {},
    openRelated: () => {},
  }).render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model: createWorkCaseViewModel(snapshot, snapshot.source.path),
    loadedAt: "12:00:00",
    staleReason: "",
    error: "",
    loading: false,
  });

  const groups = root.findByClass("flowdesk-case-record-group");
  assert.deepEqual(
    groups.map((group) => group.children[0].text),
    ["目标 · 1", "风险与阻塞记录 · 1", "结果 · 1", "关键决定 · 1", "经验候选 · 1"]
  );
  assert.deepEqual(groups.map((group) => group.open), [false, false, false, false, false]);
  assert.ok(groups.slice(0,3).every(group=>group.classes.has("is-primary")));
  assert.ok(groups[0].classes.has("is-goal"));
  assert.ok(groups[1].classes.has("is-blockers"));
  assert.ok(groups[2].classes.has("is-outcome"));
  assert.equal(root.allText().includes("Discoveries · 0"), false);
  assert.equal(root.allText().includes("Definition of Done · 0"), false);
  assert.ok(root.allText().includes("更多案卷内容 · 1"));
});

test("案卷内容全空时只显示一个空状态", () => {
  const snapshot = structuredClone(canonical);
  for (const key of Object.keys(snapshot.sections)) snapshot.sections[key] = [];
  const root = new FakeElement();
  new WorkCaseDashboardRenderer({
    refresh: () => {},
    openTask: () => {},
    openCaseSource: () => {},
    openRelated: () => {},
  }).render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model: createWorkCaseViewModel(snapshot, snapshot.source.path),
    loadedAt: "12:00:00",
    staleReason: "",
    error: "",
    loading: false,
  });

  assert.equal(root.findByClass("flowdesk-case-record-group").length, 0);
  assert.deepEqual(
    root.findByClass("flowdesk-case-record")[0].findByClass("flowdesk-case-empty").map((item) => item.text),
    ["暂无案卷内容。"]
  );
});

test("任务观察 unavailable 时正文仍渲染，任务区不伪装成零任务", () => {
  const snapshot = structuredClone(canonical);
  snapshot.tasks.observation_health = "unavailable";
  snapshot.tasks.coverage.complete = false;
  snapshot.tasks.counts = {
    total: null,
    active: null,
    blocked: null,
    completed: null,
    archived: null,
    by_status: {},
  };
  const root = new FakeElement();
  new WorkCaseDashboardRenderer({
    refresh: () => {},
    openTask: () => {},
    openCaseSource: () => {},
    openRelated: () => {},
  }).render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model: createWorkCaseViewModel(snapshot, snapshot.source.path),
    loadedAt: "12:00:00",
    staleReason: "",
    error: "",
    loading: false,
  });

  assert.ok(root.allText().includes("Demo Case"));
  assert.ok(root.allText().includes("任务数据暂不可用，Case 主体仍可阅读。"));
  assert.equal(root.allText().includes("没有关联任务。"), false);
});

test("关联导航完整保留中英文及无空格长链接并逐项保持可点击", () => {
  const snapshot = structuredClone(canonical);
  const targets = [
    "[[Notes/项目/超长中文关联计划显示增强实施方案]]",
    "[[Notes/Plans/Long English Work Case Navigation Plan]]",
    `[[Notes/Plans/${"UnbrokenPath".repeat(20)}]]`,
  ];
  snapshot.related = {
    project: targets[0],
    plans: [targets[1]],
    docs: [targets[2]],
    sessions: [],
    related: [],
  };
  const openedRelated: Array<{ target: string; casePath: string }> = [];
  const root = new FakeElement();
  new WorkCaseDashboardRenderer({
    refresh: () => {},
    openTask: () => {},
    openCaseSource: () => {},
    openRelated: (target, casePath) => openedRelated.push({ target, casePath }),
  }).render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model: createWorkCaseViewModel(snapshot, snapshot.source.path),
    loadedAt: "12:00:00",
    staleReason: "",
    error: "",
    loading: false,
  });

  const relatedSection = root.findByClass("flowdesk-case-related")[0];
  const links = relatedSection.findByClass("flowdesk-case-related-link");
  assert.deepEqual(links.map((link) => link.findByClass("flowdesk-reference-title")[0].text), ["超长中文关联计划显示增强实施方案", "Long English Work Case Navigation Plan", "UnbrokenPath".repeat(20)]);
  for (const link of links) link.click();
  assert.deepEqual(
    openedRelated,
    targets.map((target) => ({ target, casePath: snapshot.source.path }))
  );
});


test("Case hierarchy puts read health and current ahead of relations and technical fields",()=>{
 const snapshot=structuredClone(canonical);snapshot.work_case.status="completed";
 snapshot.work_case.project="[[Notes/Projects/FlowDesk|工作站]]";
 snapshot.tasks.items=[
  {id:"Tasks/Done.md",title:"Done",status:"done",status_is_completed:true,archived:false,is_blocked:false,association_source:"canonical"},
  {id:"Tasks/Custom.md",title:"Custom",status:"awaiting-human",status_is_completed:null,archived:false,is_blocked:false,association_source:"canonical"},
  {id:"Tasks/Active.md",title:"Active",status:"in-progress",status_is_completed:false,archived:false,is_blocked:false,association_source:"canonical"},
 ];
 snapshot.tasks.counts.active=1;
 const root=new FakeElement();
 new WorkCaseDashboardRenderer({refresh(){},openTask(){},openCaseSource(){},openRelated(){}}).render(root as unknown as HTMLElement,{
  casePath:snapshot.source.path,model:createWorkCaseViewModel(snapshot,snapshot.source.path),loadedAt:"12:34:56",staleReason:"",error:"",loading:false,
 });
 const classes=root.children.map(x=>[...x.classes].join(" ")).join("|");
 assert.match(classes,/flowdesk-case-header.*flowdesk-case-observation.*flowdesk-case-current.*flowdesk-case-tasks.*flowdesk-case-recovery/);
 assert.ok(root.allText().includes("当前进展"));
 assert.ok(root.allText().join(" ").includes("12:34:56"));
 assert.ok(root.allText().join(" ").includes("来源读取完整"));
 assert.ok(root.allText().includes("已完成"));
 assert.ok(root.allText().join(" ").includes("awaiting-human（未知状态）"));
 assert.deepEqual(root.findByClass("flowdesk-case-task-title-text").map(x=>x.text),["Active","Custom","Done"]);
 assert.equal(root.findByClass("flowdesk-case-task-history")[0].open,false);
 assert.ok(root.allText().join(" ").includes("Case 状态为 completed"));
 assert.ok(root.findByClass("flowdesk-case-related-link").some(x=>x.text==="工作站"));
 assert.equal(root.findByClass("flowdesk-case-progress-bar").length,0);
});

test("model 存在与缺失两条路线都不重复渲染完整Case原文，恢复数据与动作保留", async () => {
  const { createCaseContent } = await import("../src/case-content");
  const snapshot = structuredClone(canonical);
  const model = createWorkCaseViewModel(snapshot, snapshot.source.path);
  const caseContent = createCaseContent(snapshot.source.path, "## Context\n\n唯一独立全文标记", "local-read");
  const copied: string[] = [];
  let menu:Array<{label:string;run:()=>unknown}>=[];
  const renderer = new WorkCaseDashboardRenderer({
    openActions: (_title,actions)=>{menu=actions;},
    refresh: () => {},
    openTask: () => {},
    openCaseSource: () => {},
    openRelated: () => {},
    copyText: (text) => { copied.push(text); },
  });
  const base = { casePath: snapshot.source.path, loadedAt: "12:00:00", staleReason: "", error: "", loading: false, caseContent };

  const withModel = new FakeElement();
  renderer.render(withModel as unknown as HTMLElement, { ...base, model });
  const withoutModel = new FakeElement();
  renderer.render(withoutModel as unknown as HTMLElement, { ...base, model: null });

  for (const root of [withModel, withoutModel]) {
    assert.equal(root.findByClass("flowdesk-case-full-content").length, 0);
    assert.equal(root.allText().some((text) => text.includes("完整Case原文")), false);
  }
  // 无 model 路线没有恢复摘要，独立全文不应出现在任何文本里；有 model 时仅由恢复摘要承载 sections。
  assert.equal(withoutModel.allText().some((text) => text.includes("唯一独立全文标记")), false);
  assert.equal(withModel.allText().includes(caseContent.details), false);
  assert.ok(withoutModel.allText().includes("WORK CASE"));
  assert.ok(withoutModel.findByClass("flowdesk-case-header").length > 0);

  assert.equal(withModel.findByClass("flowdesk-case-resume").length, 0);
  withModel.findByClass("flowdesk-more-actions")[0].click();
  menu.find(action=>action.label==="复制完整恢复资料")!.run();
  assert.equal(copied.length, 1);
  assert.match(copied[0], /Case独立原文读取时间：local-read/);
});

test("Codex Case keeps task actions specific to each row and completed work folded", () => {
  const snapshot = structuredClone(canonical);
  snapshot.tasks.items = [
    { id: "Tasks/Preview.md", title: "实施计划", status: "in-progress", status_is_completed: false, archived: false, is_blocked: false, association_source: "canonical", relation_roles: ["parent"] },
    { id: "Tasks/Reference.md", title: "上游约定", status: "open", status_is_completed: false, archived: false, is_blocked: false, association_source: "legacy", relation_roles: ["child"] },
    { id: "Tasks/Archive.md", title: "历史工作", status: "done", status_is_completed: true, archived: true, is_blocked: false, association_source: "canonical" },
  ];
  snapshot.tasks.counts = { total: 3, active: 2, blocked: 0, archived: 1, completed: 1, by_status: { "in-progress": 1, open: 1, done: 1 } };
  const opened: string[][] = [];
  const root = new FakeElement();
  const renderer = new WorkCaseDashboardRenderer({
    fullSections: true,
    caseKind: "execution",
    canPreviewTask: (id) => id === "Tasks/Preview.md",
    refresh() {},
    openTask(id, from) { opened.push([id, from]); },
    openCaseSource() {},
    openRelated() {},
  });
  renderer.render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model: createWorkCaseViewModel(snapshot, snapshot.source.path),
    loadedAt: "2026-08-10T12:00:00+08:00",
    staleReason: "",
    error: "",
    loading: false,
  });

  assert.equal(root.classes.has("flowdesk-case-reading"), true);
  assert.equal(root.findByClass("flowdesk-case-kicker").length, 0);
  const tasks = root.findByClass("flowdesk-case-tasks")[0];
  assert.equal(tasks.findByClass("flowdesk-case-section-title")[0].text, "关联任务");
  assert.equal(tasks.findByClass("flowdesk-case-section-count")[0].text, "已结束 1 / 3");
  assert.equal(root.findByClass("flowdesk-session-kind")[0].textContent, "执行 Case");
  assert.equal(root.findByClass("flowdesk-case-heading")[0].textContent, snapshot.work_case.title);
  assert.equal(root.findByClass("flowdesk-case-status")[0].text, "进行中");
  assert.equal(root.findByClass("flowdesk-panel-case-progress").length, 0);
  const track = tasks.findByClass("read-track")[0];
  assert.equal(track.attrs["aria-hidden"], "true");
  assert.equal(track.children[0].style.width, "33%");
  assert.equal(root.findByClass("flowdesk-case-recent-progress")[0].open, false);
  assert.equal(root.findByClass("flowdesk-case-recent-progress")[0].attrs["data-disclosure-key"], "case-progress");
  assert.equal(root.findByClass("flowdesk-case-observation")[0].findByClass("flowdesk-case-task-counts").length, 1);
  const history = tasks.findByClass("flowdesk-case-task-history")[0];
  assert.equal(history.open, false);
  assert.deepEqual(history.findByClass("flowdesk-case-task-title-text").map(row => row.text), ["历史工作"]);
  const rows = tasks.findByClass("flowdesk-case-task-row");
  assert.deepEqual(rows.map(row => row.attrs["aria-label"]), [
    "预览任务正文：实施计划；关系：父任务",
    "查看任务引用：上游约定；关系：子任务",
    "查看任务引用：历史工作",
  ]);
  assert.ok(rows.every(row => row.tag === "button" && row.attrs.type === "button"));
  assert.ok(rows.every(row => row.findByClass("flowdesk-case-task-arrow")[0].attrs["aria-hidden"] === "true"));
  assert.deepEqual(tasks.findByClass("flowdesk-case-task-status").map(status => status.text), ["进行中", "待开始", "已归档"]);
  assert.doesNotMatch(tasks.allText().join(" "), /\b(?:canonical|legacy|archived)\b/);
  rows[0].click();
  rows[1].click();
  assert.deepEqual(opened, [["Tasks/Preview.md", "work-case"], ["Tasks/Reference.md", "work-case"]]);
  renderer.reset(root as unknown as HTMLElement);
  assert.equal(root.classes.has("flowdesk-case-reading"), false);
});

test("Codex Case hides empty optional progress, preserves uncertainty and keeps full reading and references", async () => {
  const { createCaseContent } = await import("../src/case-content");
  const snapshot = structuredClone(canonical);
  snapshot.tasks.coverage.complete = false;
  snapshot.current.blockers = "**无。**";
  snapshot.current.pending = "未知，待核实";
  snapshot.sections.blockers = [{ heading: "Blockers", level: 2, text: "无", source: { line_start: 50, line_end: 51 } }];
  snapshot.related.docs = ["[[Notes/Docs/Demo|验收记录]]"];
  const opened: string[] = [];
  const root = new FakeElement();
  const renderer = new WorkCaseDashboardRenderer({
    fullSections: true,
    refresh() {},
    openTask() {},
    openCaseSource() {},
    openRelated(raw) { opened.push(raw); },
  });
  const caseContent = createCaseContent(snapshot.source.path, "## Context\n\n保留背景原文。", "local-read");
  renderer.render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model: createWorkCaseViewModel(snapshot, snapshot.source.path),
    loadedAt: "2026-08-10T12:00:00+08:00",
    staleReason: "",
    error: "",
    loading: false,
    caseContent,
  });

  const current = root.findByClass("flowdesk-case-current")[0];
  assert.equal(current.findByClass("story-ask").length, 1);
  assert.equal(current.findByClass("story-stop").length, 0);
  assert.equal(current.findByClass("story-next").length, 0);
  assert.match(current.findByClass("flowdesk-case-next")[0].textContent, /待核.*完成 contract/);
  assert.equal(root.findByClass("read-track").length, 0);
  assert.ok(current.allText().includes("未知，待核实"));
  const observation = root.findByClass("flowdesk-case-observation")[0];
  assert.equal(observation.open, false);
  assert.equal(observation.classes.has("is-degraded"), true);
  assert.ok(observation.allText().includes("关联读取不完整"));
  assert.ok(root.allText().includes("读取不完整"));
  assert.ok(!root.allText().includes("暂无关联任务"));
  assert.equal(root.findByClass("flowdesk-case-record")[0].findByClass("is-blockers").length, 0);
  const outcome = root.findByClass("is-outcome")[0];
  assert.equal(outcome.findByClass("flowdesk-case-record-heading").length, 0);
  assert.ok(outcome.allText().includes("第一个 Outcome。"));
  assert.ok(outcome.allText().includes("第二个 Outcome。"));
  const background = root.findByClass("flowdesk-case-background")[0].findByClass("flowdesk-case-record-group")[0];
  assert.equal(background.open, false);
  assert.equal(background.findByClass("flowdesk-case-record-text")[0].text, caseContent.sections[0].text);

  const related = root.findByClass("flowdesk-case-related")[0];
  assert.ok(related.allText().includes("相关资料"));
  assert.equal(related.open, false);
  assert.equal(related.attrs["data-disclosure-key"], "case-related");
  assert.equal(current.findByClass("flowdesk-case-stale-warning").length, 1);
  const link = related.findByClass("flowdesk-case-related-link").find(item =>
    item.findByClass("flowdesk-reference-title")[0].text === "验收记录");
  assert.ok(link);
  link.click();
  assert.deepEqual(opened, ["[[Notes/Docs/Demo|验收记录]]"]);
});

test("Codex Case keeps stale Next historical and preserves unabridged progress and both notices", () => {
  const snapshot = structuredClone(canonical);
  snapshot.current.progress_summary = "核对".repeat(60);
  snapshot.current.blockers = "等待依赖";
  snapshot.current.pending = "确认范围";
  const root = new FakeElement();
  new WorkCaseDashboardRenderer({
    fullSections: true,
    caseKind: "background",
    refresh() {}, openTask() {}, openCaseSource() {}, openRelated() {},
  }).render(root as unknown as HTMLElement, {
    casePath: snapshot.source.path,
    model: createWorkCaseViewModel(snapshot, snapshot.source.path),
    loadedAt: "2026-08-10T12:00:00+08:00",
    staleReason: "仅保留上次观测",
    error: "",
    loading: false,
  });
  const current = root.findByClass("flowdesk-case-current")[0];
  assert.equal(root.findByClass("flowdesk-session-kind")[0].textContent, "背景 Case");
  assert.equal(current.findByClass("flowdesk-case-stale-warning")[0].text, "仅保留上次观测");
  assert.equal(current.findByClass("story").length, 0);
  assert.equal(root.findByClass("read-track").length, 0);
  assert.equal(root.findByClass("case-purpose")[0].open, false);
  assert.ok(current.allText().includes("上次记录的风险与阻塞"));
  assert.ok(current.allText().includes("上次记录的待处理事项"));
  assert.ok(current.allText().includes(snapshot.current.blockers));
  assert.ok(current.allText().includes(snapshot.current.pending));
  assert.ok(current.allText().includes(snapshot.current.progress_summary));
  const next = current.findByClass("flowdesk-case-next")[0];
  assert.equal(next.attrs["data-disclosure-key"], "current:next");
  assert.ok(next.allText().includes("上次记录的下一步"));
  assert.ok(next.allText().includes(snapshot.current.next));
  assert.equal(next.open, false);
});

function renderCaseReading(model: ReturnType<typeof createWorkCaseViewModel>, error = "") {
  const root = new TestElement();
  new WorkCaseDashboardRenderer({
    fullSections: true,
    refresh() {}, openTask() {}, openCaseSource() {}, openRelated() {},
  }).render(root as unknown as HTMLElement, {
    casePath: model.source.path, model, loadedAt: "2026-08-10T12:00:00+08:00", staleReason: "", error, loading: false,
  });
  return root;
}

test("Case reading shows the objective, blocker, progress time and parked continuation without duplicating the empty list", () => {
  const model = createWorkCaseViewModel(canonical, canonical.source.path);
  model.workCase.status = "parked";
  model.current.blockers = "依赖尚未就绪";
  model.recentProgress = model.recentProgress.slice(0, 2);
  model.recentProgress[0].timestamp = "2026-08-10T05:00:00Z";
  const root = renderCaseReading(model);
  assert.equal(root.children[0].classes.has("flowdesk-case-header"), true);
  assert.equal(root.children[1].classes.has("case-purpose"), true);
  const current = root.children[2];
  assert.deepEqual(current.findByClass("story-head").map(head => head.findByClass("flowdesk-panel-icon")[0]?.attrs["data-icon"]),
    ["block", undefined, "next", "ask"]);
  assert.deepEqual(current.findByClass("story-body").map(body => body.textContent),
    [model.current.blockers, model.current.progressSummary, model.current.next, model.current.pending]);
  assert.match(current.textContent, /当前阻塞.*当前进展.*下次继续.*待确认/);
  assert.equal(current.querySelectorAll("time")[0].attrs.datetime, "2026-08-10T05:00:00Z");
  assert.match(current.querySelectorAll("time")[0].textContent, /最近记录 .*13:00/);
  assert.equal(root.findByClass("empty-tasks")[0].textContent, "关联任务暂无关联任务");
  assert.equal(root.findByClass("read-track").length, 0);
  const keys = ["case-purpose", "is-decisions", "is-definitionOfDone", "is-outcome", "case-recent"];
  for (const cls of keys) {
    assert.equal(root.findByClass(cls)[0].open, true, cls);
    root.findByClass(cls)[0].open = false;
  }
  const cache = new ReadingStateCache();
  cache.capture(model.source.path, root as unknown as HTMLElement);
  const next = renderCaseReading(model);
  cache.restore(model.source.path, next as unknown as HTMLElement);
  for (const cls of keys) assert.equal(next.findByClass(cls)[0].open, false, cls);
});

test("Case reading retains long and formatted records, and folds repeated progress", () => {
  const model = createWorkCaseViewModel(canonical, canonical.source.path);
  model.sections.goal[0].text = "长目标".repeat(60);
  model.sections.decisions[0].text = "~~~js\nrun()\n~~~";
  model.sections.definitionOfDone[0].text = "|完成条件|\n|---|";
  model.sections.outcome[0].text = "甲\n乙\n丙";
  model.recentProgress = [{ ...model.recentProgress[0], text: model.current.progressSummary!, timestamp: "invalid" }];
  const root = renderCaseReading(model);
  for (const key of ["goal", "decisions", "definitionOfDone", "outcome"] as const) {
    const group = root.findByClass("is-" + key)[0];
    assert.equal(group.open, false);
    assert.deepEqual(group.findByClass("flowdesk-case-record-text").map(node => node.textContent),
      model.sections[key].map(item => item.text));
  }
  assert.equal(root.findByClass("case-recent")[0].open, false);
  assert.equal(root.findByClass("story-time").length, 0);
});

test("unknown, inconsistent or failed task observations do not advertise a completion ratio or current Next", () => {
  const model = createWorkCaseViewModel(canonical, canonical.source.path);
  model.tasks.items = [{ id: "Tasks/T.md", title: "待处理", status: "open", statusIsCompleted: false,
    archived: false, isBlocked: false, associationSource: "canonical", relationRoles: [] }];
  for (const [total, completed, error] of [[null, null, ""], [0, 0, ""], [1, 2, ""], [1, 0, "读取失败"]] as const) {
    Object.assign(model.tasks.counts, { total, completed });
    const root = renderCaseReading(model, error);
    assert.equal(root.findByClass("flowdesk-case-task-row").length, 1);
    assert.equal(root.findByClass("story-next").length, 0);
    assert.equal(root.findByClass("read-track").length, 0);
    assert.equal(root.findByClass("empty-tasks").length, 0);
    assert.match(root.findByClass("flowdesk-case-stale-warning")[0].textContent, /读取失败|读取不完整/);
  }
});

test("a stale, incomplete Case never presents its per-status counts as reliable totals", () => {
  const snapshot = structuredClone(canonical);
  snapshot.tasks.coverage.complete = false;
  snapshot.tasks.counts.by_status = { done: 7 };
  const root = renderCaseReading(createWorkCaseViewModel(snapshot, snapshot.source.path), "刷新失败");
  assert.equal(root.findByClass("flowdesk-case-status-chip").length, 0);
  assert.equal(root.findByClass("flowdesk-case-count-value").length, 0);
  assert.equal(root.findByClass("read-track").length, 0);
  assert.ok(root.textContent.includes("无法确认状态统计"));
});

function caseRow(id: string, parent_id?: string, done = false) {
  return { id, title: id, parent_id, status: done ? "done" : "open", status_is_completed: done,
    archived: false, is_blocked: false, association_source: "canonical" };
}

test("Both Case surfaces keep active descendants visible and fold completed subtrees under their parent", async () => {
  const snapshot = structuredClone(canonical);
  snapshot.tasks.items = [
    caseRow("child", "done-parent"), caseRow("old", "child", true), caseRow("older", "old", true),
    caseRow("done-parent", undefined, true), caseRow("other", undefined, true),
  ];
  Object.assign(snapshot.tasks.counts, { total: 5, completed: 4, active: 1 });
  snapshot.current.format_status = "partial";
  snapshot.current.raw.text = "private raw content";
  const model = createWorkCaseViewModel(snapshot, snapshot.source.path);
  for (const fullSections of [false, true]) {
    const root = new TestElement();
    const opened: string[] = [];
    new WorkCaseDashboardRenderer({
      fullSections, refresh() {}, openTask(id) { opened.push(id); }, openCaseSource() {}, openRelated() {},
    }).render(root as unknown as HTMLElement, {
      casePath: model.source.path, model, loadedAt: "12:00", staleReason: "", error: "", loading: false,
    });
    assert.match(root.findByClass("flowdesk-case-current-warning")[0].textContent, /部分/);
    assert.doesNotMatch(root.textContent, /private raw content/);
    assert.match(root.textContent, /当前进展需核对/);
    assert.doesNotMatch(root.textContent, /来源读取完整/);
    const rows = root.findByClass("flowdesk-case-task-row");
    assert.deepEqual(rows.map(row => row.findByClass("flowdesk-case-task-title-text")[0].text),
      ["done-parent", "child", "old", "older", "other"]);
    assert.equal(rows[1].closest("details"), null);
    const [nested, top] = root.findByClass("flowdesk-case-task-history");
    assert.equal(nested.open, false);
    assert.equal(nested.attrs["data-disclosure-key"], "case-task-history:child");
    assert.equal(nested.findByClass("flowdesk-case-task-row").length, 2);
    assert.equal(top.findByClass("flowdesk-case-task-row").length, 1);
    nested.open = true;
    await rows[3].click();
    assert.deepEqual(opened, ["older"]);
  }
});

test("Cycles, ambiguous references and legacy roles never drop or invent task rows", () => {
  const snapshot = structuredClone(canonical);
  snapshot.tasks.items = [
    caseRow("a", "b"), caseRow("b", "a"), caseRow("self", "self"), caseRow("orphan", "missing"),
    caseRow("dup"), caseRow("dup"), caseRow("ambiguous", "dup"),
    { ...caseRow("role"), relation_roles: ["child"] }, caseRow("real-child", "a"),
  ];
  const root = renderCaseReading(createWorkCaseViewModel(snapshot, snapshot.source.path));
  assert.equal(root.findByClass("flowdesk-case-task-row").length, 9);
  const groups = root.findByClass("flowdesk-case-task-children");
  assert.equal(groups.length, 1);
  assert.equal(groups[0].findByClass("flowdesk-case-task-title-text")[0].text, "real-child");
});

test("Current warning handles legacy empty templates, hidden raw text and stale compatible fields", () => {
  const snapshot = structuredClone(canonical);
  Object.assign(snapshot.current, { progress_summary: null, blockers: null, next: null, pending: null });
  snapshot.current.raw.text = "> [!info] Last Status\n> **做到哪了**:\n> **下一步**: 无\n> **当前风险/阻塞**：none\n> **未提交/待处理**: 未记录";
  const read = () => createWorkCaseViewModel(snapshot, snapshot.source.path);
  assert.equal(read().current.formatStatus, undefined);
  snapshot.current.raw.text = "private raw content";
  const legacy = renderCaseReading(read());
  assert.match(legacy.findByClass("flowdesk-case-current-warning")[0].textContent, /未能解析/);
  assert.doesNotMatch(legacy.textContent, /private raw content/);
  snapshot.current.format_status = "nonstandard";
  snapshot.current.next = "旧步骤";
  const stale = renderCaseReading(read(), "已过期");
  assert.match(stale.findByClass("flowdesk-case-current-warning")[0].textContent, /兼容读取/);
  assert.equal(stale.findByClass("flowdesk-case-next")[0].open, false);
});
