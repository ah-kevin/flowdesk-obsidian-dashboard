import assert from "node:assert/strict";
import test from "node:test";
import { TaskContentRenderer } from "../src/task-content-renderer.ts";
import { ReadingStateCache } from "../src/reading-state.ts";
import type { TaskContent } from "../packages/dashboard-ui/src/task-content.ts";
import { createDashboardViewModel, type DashboardViewModel, type SnapshotTaskSummary } from "../src/snapshot-model.ts";
import { TestElement } from "./support/dom.ts";

const section={heading:"Execution Result (2026-10-01 10:00)",level:2,text:"\n原文\n```ts\nconst x=1;\n```",source:{section:"Execution Result",line_start:10}};
test("all Markdown and repeated rounds remain readable with a single static acceptance list", async()=>{
  const root=new TestElement();const markdown:string[]=[];const opened:any[]=[];
  const renderer=new TaskContentRenderer({showSourceActions:true,renderMarkdown:async(text,el,id)=>{markdown.push(text);(el as any).setText(text);},openSource:async(id,s)=>{opened.push([id,s]);}});
  const content:any={taskId:"Tasks/A.md",goal:"目标\n",why:"背景\n",scopeText:"范围\n",steps:"- [ ] 步骤",domainSections:[{...section,heading:"根因"},{...section,heading:"Review Record"}],records:{execution:[section,{...section,text:"第二轮"}],verification:[section],delivery:[section]},requirements:[{text:"需求原文",source:{section:"Requirements"}}],scenarios:[],acceptance:[{text:"验收原文",checked:true}]};
  renderer.render(root as any,content);
  assert.ok(markdown.includes(section.text));assert.ok(markdown.includes("第二轮"));assert.ok(markdown.includes("背景\n"));
  const rounds=root.findByClass("flowdesk-record-round");assert.equal(rounds.length,3);assert.ok(rounds.every(round=>!round.open));
  const history=root.findByClass("flowdesk-process-records");assert.equal(history.length,1);assert.equal(history[0].open,false);
  assert.equal(history[0].querySelectorAll("details").length,0);
  assert.equal(history[0].findByClass("flowdesk-process-entry").length,6);
  assert.equal(history[0].findByClass("flowdesk-content-source").length,1);
  assert.equal(root.findByClass("flowdesk-acceptance-list").length,1);
  assert.doesNotMatch(root.allText().join("\n"),/验收通过|证据有效|复核任务/);
  await history[0].findByClass("flowdesk-content-source")[0].click();
  assert.ok(opened.some(x=>x[0]==="Tasks/A.md"));
});


const readingContent=(domainSections:any[],records:any)=>({taskId:"Tasks/Reading.md",goal:"",why:"",scopeText:"",steps:"",domainSections,records,requirements:[],scenarios:[],acceptance:[]});

const renderReadingContent=(content:TaskContent,panelModel?:DashboardViewModel,panelOriginalStale=false)=>{
  const root=new TestElement();
  new TaskContentRenderer({panelModel,panelOriginalStale,renderMarkdown:async(text,element)=>{element.textContent=text;},openSource:async()=>{}}).render(root as unknown as HTMLElement,content);
  return root;
};
const disclosureByKey=(root:TestElement,key:string)=>root.querySelectorAll("details").find(element=>element.getAttribute("data-disclosure-key")===key)!;

test("a new task exposes specification and acceptance while optional groups remain folded",()=>{
  const content=readingContent([],{execution:[section],verification:[section],delivery:[section]}) as any;
  content.goal="任务目标原文";content.requirements=[{text:"第一条需求"},{text:"第二条需求"}];content.scenarios=[{text:"一个场景"}];content.acceptance=[{text:"验收原文",checked:false}];
  const before=JSON.stringify(content),root=renderReadingContent(content);
  assert.equal(disclosureByKey(root,"task-specification").open,true,"the task specification is readable on first visit");
  assert.equal(disclosureByKey(root,"acceptance").open,true,"acceptance is readable on first visit");
  for(const key of ["list:需求","list:场景","result:execution","result:verification","result:delivery","process-records"])assert.equal(disclosureByKey(root,key).open,false,`${key} remains optional`);
  assert.equal(disclosureByKey(root,"list:需求").querySelectorAll("summary")[0].textContent,"需求 · 2 条");
  assert.equal(disclosureByKey(root,"list:场景").querySelectorAll("summary")[0].textContent,"场景 · 1 条");
  assert.equal(JSON.stringify(content),before);
});

test("saved explicit closed choices override reading defaults after a refresh and transfer",()=>{
  const content=readingContent([],{execution:[section],verification:[],delivery:[]}) as any;
  content.requirements=[{text:"需求原文"}];content.acceptance=[{text:"验收原文",checked:true}];
  const first=renderReadingContent(content),cache=new ReadingStateCache();
  assert.equal(disclosureByKey(first,"task-specification").open,true);
  assert.equal(disclosureByKey(first,"acceptance").open,true);
  disclosureByKey(first,"task-specification").open=false;disclosureByKey(first,"acceptance").open=false;
  disclosureByKey(first,"list:需求").open=true;disclosureByKey(first,"process-records").open=true;
  cache.capture("task:Tasks/Reading.md",first as any);
  const transferred=new ReadingStateCache();transferred.restoreSnapshot(cache.snapshot());
  const refreshed=renderReadingContent(content);transferred.restore("task:Tasks/Reading.md",refreshed as any);
  assert.equal(disclosureByKey(refreshed,"task-specification").open,false);
  assert.equal(disclosureByKey(refreshed,"acceptance").open,false);
  assert.equal(disclosureByKey(refreshed,"list:需求").open,true);
  assert.equal(disclosureByKey(refreshed,"process-records").open,true);
  const other=renderReadingContent({...content,taskId:"Tasks/Other.md"});transferred.restore("task:Tasks/Other.md",other as any);
  assert.equal(disclosureByKey(other,"task-specification").open,true);
  assert.equal(disclosureByKey(other,"acceptance").open,true);
  assert.equal(disclosureByKey(other,"list:需求").open,false);
  assert.equal(disclosureByKey(other,"process-records").open,false);
});

test("changed item counts retain the focused requirement group and its expanded choice",()=>{
  const content=readingContent([],{execution:[],verification:[],delivery:[]}) as any;
  content.requirements=[{text:"需求一"},{text:"需求二"}];
  const first=renderReadingContent(content),group=disclosureByKey(first,"list:需求"),summary=group.querySelectorAll("summary")[0],cache=new ReadingStateCache();
  group.open=true;summary.focus();cache.capture("task:Tasks/Reading.md",first as any);
  const refreshed=renderReadingContent({...content,requirements:[...content.requirements,{text:"需求三"}]}),nextGroup=disclosureByKey(refreshed,"list:需求"),nextSummary=nextGroup.querySelectorAll("summary")[0];
  cache.restore("task:Tasks/Reading.md",refreshed as any);
  assert.equal(nextSummary.textContent,"需求 · 3 条");
  assert.equal(nextSummary.getAttribute("data-focus-key"),"disclosure:list:需求");
  assert.equal(nextGroup.open,true);
  assert.equal(refreshed.ownerDocument.activeElement,nextSummary,"focus follows the same group when its count changes");
});

test("folded result groups identify recent excerpts without presenting unconfirmed rounds as latest",()=>{
  const earlier={heading:"Execution Result",level:2,text:"早期执行正文",source:{line_start:10}};
  const latest={heading:"Execution Result",level:2,text:"最近执行首段\n\n最近执行完整尾部",source:{line_start:30}};
  const verification={heading:"Verification Result",level:2,text:"验证首段\n\n验证完整尾部",source:{line_start:40}};
  const delivery={heading:"Delivery Record",level:2,text:"交付首段\n\n交付完整尾部",source:{line_start:50}};
  const content=readingContent([],{execution:[latest,earlier],verification:[verification],delivery:[delivery]}),before=JSON.stringify(content),root=renderReadingContent(content);
  for(const [key,title,excerptText] of [["result:execution","最近执行结果 · 摘录","最近执行首段"],["result:verification","最近验证结果 · 摘录","验证首段"],["result:delivery","最近交付记录 · 摘录","交付首段"]]) {
    const group=disclosureByKey(root,key);assert.equal(group.open,false);
    assert.equal(group.querySelectorAll("summary")[0].textContent,title);
    assert.ok(group.allText().includes(excerptText));assert.doesNotMatch(group.allText().join("\n"),/完整尾部|早期执行正文/);
  }
  const history=disclosureByKey(root,"process-records");assert.equal(history.open,false);
  assert.deepEqual(history.findByClass("flowdesk-process-entry").map(entry=>entry.findByClass("flowdesk-contract-scope-markdown")[0].textContent),[earlier.text,latest.text,verification.text,delivery.text]);
  const uncertain=renderReadingContent(readingContent([],{execution:[earlier,{...latest,source:undefined}],verification:[],delivery:[]}));
  assert.equal(disclosureByKey(uncertain,"result:execution").querySelectorAll("summary")[0].textContent,"执行结果 · 最近记录未确认");
  assert.equal(JSON.stringify(content),before);
});
test("results_keep_source_order_across_record_types_and_plain_h3",async()=>{
  const e={heading:"Execution Result",level:2,text:"执行正文",source:{line_start:10,line_end:12}};
  const h3={heading:"普通标题",level:3,text:"普通H3正文",source:{line_start:14,line_end:17}};
  const v={heading:"Verification Result",level:2,text:"验证正文",source:{line_start:20,line_end:22}};
  const manual={heading:"人工说明",level:2,text:"人工说明正文",source:{line_start:25,line_end:27}};
  const d={heading:"Delivery Record",level:2,text:"交付正文",source:{line_start:30,line_end:32}};
  const content=readingContent([h3,manual],{execution:[e],verification:[v],delivery:[d]});const original=JSON.stringify(content);
  const rendered:string[]=[],opened:any[]=[],root=new TestElement();
  new TaskContentRenderer({showSourceActions:true,renderMarkdown:async(text,el)=>{if((el as any).parentElement.classes.has("flowdesk-process-entry"))rendered.push(text);(el as any).setText(text);},openSource:async(id,section)=>{opened.push([id,section]);}}).render(root as any,content);
  assert.deepEqual(rendered,["执行正文","普通H3正文","验证正文","人工说明正文","交付正文"]);
  const output=root.allText().join("\n");assert.match(output,/执行结果/);assert.match(output,/验证结果/);assert.match(output,/交付记录/);assert.match(output,/普通标题/);assert.doesNotMatch(output,/正文 · H[23]|H3.*普通标题/);
  const sources=root.findByClass("flowdesk-record-round").flatMap(round=>round.findByClass("flowdesk-content-source"));
  for(const source of sources)await source.click();
  assert.deepEqual(opened.map(x=>x[1]),[e,v,d]);assert.equal(opened[1][1],v);assert.equal(opened[1][1].source,v.source);
  assert.ok(root.findByClass("flowdesk-record-round").every(round=>!round.open));assert.equal(JSON.stringify(content),original);
});

test("acceptance stays one list with true false and absent marks preserved, no interactive checkbox",async()=>{
  const content=readingContent([],{execution:[],verification:[],delivery:[]}) as any;
  content.acceptance=[{text:"测试方案经用户确认",checked:true},{text:"记录验证结果",checked:false},{text:"历史纯 bullet",checked:null}];
  const root=new TestElement();
  new TaskContentRenderer({renderMarkdown:async(text,el)=>{(el as any).setText(text);},openSource:async()=>{}}).render(root as any,content);
  assert.equal(root.findByClass("flowdesk-acceptance-list").length,1);
  assert.equal(root.findByClass("flowdesk-acceptance-item").length,3);
  assert.deepEqual(root.findByClass("flowdesk-acceptance-marker").map(x=>x.attrs["aria-label"]),["原文已勾选","原文未勾选","原文无勾选标记"]);
  assert.equal(root.querySelectorAll("input").length,0);
  assert.equal(root.allText().filter(x=>x.includes("验收原文条目")).length,0);
  assert.ok(root.allText().includes("历史纯 bullet"));
});

test("repeated_headings_and_missing_sources_preserve_every_section",async()=>{
  const make=(text:string,line:any)=>({heading:"重复标题",level:2,text,source:line===undefined?undefined:{line_start:line}});
  const a=make("同号A",5),b=make("同号B",5),c=make("缺位置",undefined),d=make("null位置",null),e=make("非法位置",0),f=make("较早",2),g=make("同号执行",5),h=make("非整数",1.2);
  const root=new TestElement(),rendered:string[]=[];
  new TaskContentRenderer({showSourceActions:true,renderMarkdown:async(text,el)=>{if((el as any).parentElement.classes.has("flowdesk-process-entry"))rendered.push(text);},openSource:async()=>{}}).render(root as any,readingContent([a,b,c,d,e,f],{execution:[g,h],verification:[],delivery:[]}));
  assert.deepEqual(rendered,["较早","同号A","同号B","同号执行","缺位置","null位置","非法位置","非整数"]);
  assert.match(root.allText().join("\n"),/部分段落无可靠位置.*原文件/);assert.doesNotMatch(root.allText().join("\n"),/第 1\.2 行/);
  assert.equal(root.findByClass("flowdesk-content-source").length,2);
  assert.match(root.findByClass("flowdesk-record-round")[0].allText().join("\n"),/无法确认最近一轮/);
});

test("daily reader shows at most three source-ordered progress excerpts and preserves every full event without source controls",async()=>{
  const progress={heading:"Progress",level:2,text: "> [!faq]- 详细过程日志\n> - [x] `2026-10-01 01:17` 第一轮原文。\n> - [x] `2026-10-02T01:00:00Z` 第二轮原文。\n> - [x] `2026-10-03T01:00:00Z` 第三轮原文。\n>   下一步：历史Next。\n> - [x] `2026-10-04T01:00:00Z` 第四轮原文。\n>   ```md\n>   ## 围栏内正文\n>   - [x] 不是新事件\n>   ```\n> - [x] `2026-10-04T02:00:00Z` 第五轮原文。\n>   操作：保留原引用",source:{line_start:10,line_end:24}};
  const content=readingContent([progress],{execution:[],verification:[],delivery:[]}),before=JSON.stringify(content),root=new TestElement();
  new TaskContentRenderer({renderMarkdown:async(text,element)=>{(element as any).setText(text);},openSource:async()=>{}}).render(root as any,content);
  const recent=root.findByClass("flowdesk-log-recent")[0];assert.ok(recent);
  assert.equal(recent.findByClass("flowdesk-log-entry").length,3);
  const text=recent.allText().join("\n");assert.ok(text.indexOf("第五轮")<text.indexOf("第四轮"));assert.ok(text.indexOf("第四轮")<text.indexOf("第三轮"));assert.doesNotMatch(text,/第一轮|第二轮/);
  const all=root.findByClass("flowdesk-log-all")[0];assert.equal(all.open,false);
  assert.equal(all.findByClass("flowdesk-log-entry").length,0,"collapsed history does not render Markdown or create events");
  assert.equal(root.findByClass("flowdesk-content-source").length,0);
  assert.equal(JSON.stringify(content),before);
  await all.querySelectorAll("summary")[0].click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(all.findByClass("flowdesk-log-entry").length,5);
  assert.match(all.allText().join("\n"),/历史Next|## 围栏内正文|不是新事件|保留原引用/);
  assert.equal(all.open,true);assert.equal((recent as any).hidden,true);
  await all.querySelectorAll("summary")[0].click();
  assert.equal(all.open,false);assert.equal((recent as any).hidden,false);
});

test("full history renders only the requested batch and an aborted resource stops queued Markdown",async()=>{
  const events=Array.from({length:61},(_,index)=>`> - [x] \`2026-10-04T01:00:00Z\` 原记录${index}`);
  const progress={heading:"Progress",level:2,text:["> [!faq]- 详细过程日志",...events].join("\n"),source:{line_start:1,line_end:63}};
  const root=new TestElement(),signal=new AbortController(),fullTexts:string[]=[];
  let release:()=>void=()=>{};const gate=new Promise<void>(resolve=>{release=resolve;});
  new TaskContentRenderer({signal:signal.signal,renderMarkdown:async(text,element)=>{
    if((element as any).classes.has("flowdesk-log-body")){fullTexts.push(text);await gate;}
    (element as any).setText(text);
  },openSource:async()=>{}}).render(root as any,readingContent([progress],{execution:[],verification:[],delivery:[]}));
  const all=root.findByClass("flowdesk-log-all")[0];assert.equal(all.findByClass("flowdesk-log-entry").length,0);
  await all.querySelectorAll("summary")[0].click();
  assert.equal(all.findByClass("flowdesk-log-entry").length,12);assert.equal(fullTexts.length,1);
  signal.abort();release();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fullTexts.length,1,"no remaining history render after resource removal");
});

test("older history batches preserve all 61 source events exactly once in display order",async()=>{
  const text=["> [!faq]- 详细过程日志",...Array.from({length:61},(_,index)=>`> - [x] \`2026-10-04T01:00:00Z\` 原记录${index}`)].join("\n");
  const root=new TestElement();
  new TaskContentRenderer({renderMarkdown:async(text,element)=>(element as any).setText(text),openSource:async()=>{}}).render(root as any,readingContent([{heading:"Progress",level:2,text,source:{line_start:1,line_end:63}}],{execution:[],verification:[],delivery:[]}));
  const all=root.findByClass("flowdesk-log-all")[0],more=root.findByClass("flowdesk-log-more")[0] as any;
  await all.querySelectorAll("summary")[0].click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(all.findByClass("flowdesk-log-entry").length,12);
  while(!more.hidden){await more.click();await new Promise(resolve=>setImmediate(resolve));}
  const entries=all.findByClass("flowdesk-log-entry");
  assert.deepEqual(entries.map(entry=>Number(entry.attrs["data-source-index"])),Array.from({length:61},(_,index)=>60-index));
});

test("unrecognized or truncated Progress stays complete in original reading instead of silently dropping its tail",()=>{
  for(const source of [{line_start:2,line_end:8},{line_start:2,line_end:8,truncated:true}]) {
    const text="> [!faq]- 详细过程日志\n> - [x] `2026-10-04T01:00:00Z` 可读开头\n未引用的关键尾部";
    const root=new TestElement(),rendered:string[]=[];
    new TaskContentRenderer({renderMarkdown:async(value,element)=>{rendered.push(value);(element as any).setText(value);},openSource:async()=>{}}).render(root as any,readingContent([{heading:"Progress",level:2,text,source}],{execution:[],verification:[],delivery:[]}));
    assert.ok(rendered.includes(text));assert.equal(root.findByClass("flowdesk-log-recent").length,0);
  }
});


test("record headings show Beijing time without exposing valid metadata or mutating sources",()=>{
  const raw="2026-10-24T23:32:35.123456-03:00";
  const timed="Execution Result (`2026-10-25 10:32` <!-- flowdesk.progress-time/1 "+raw+" -->)";
  for(const [heading,expected] of [[timed,"执行结果 (2026-10-25 10:32)"],["Verification Result ("+raw+")","验证结果 (2026-10-25 10:32)"],[timed.replace("10:32","10:33"),timed.replace("Execution Result","执行结果").replace("10:32","10:33")]]) {
    const row={heading,level:2,text:"完整结果",source:{section:heading,line_start:10,line_end:12}};
    const content=readingContent([],{execution:[row],verification:[],delivery:[]});
    const before=JSON.stringify(content),root=renderReadingContent(content);
    const entry=root.findByClass("flowdesk-process-entry")[0];
    assert.equal(entry.children[0].textContent,expected);
    assert.equal(JSON.stringify(content),before);
  }
});


const panelProgress = {
  heading: "Progress", level: 2, source: {line_start: 10, line_end: 14},
  text: [
    "> [!faq]- 详细过程日志",
    "> - [x] `2026-10-04T01:00:00Z` 旧进展",
    ">   下一步：旧计划",
    "> - [x] `2026-10-05T01:00:00Z` 本轮进展原文",
    ">   下一步：本轮下一步原文",
  ].join("\n"),
};
const panelModelFor = (content: TaskContent, currentTask: SnapshotTaskSummary, options: {stale?: boolean} = {}) =>
  createDashboardViewModel({
    snapshot_schema_version: 4,
    snapshot_model: "task-centric",
    source: {task_id: content.taskId, generated_at: "2026-10-06T01:00:00Z"},
    protocol: {
      producer_protocol_version: 4, task_contract_schema: "flowdesk.task-contract/4",
      evidence_contract_schema: "flowdesk.evidence-contract/1", evidence_record_schema: "flowdesk.evidence-record/1",
      review_record_schema: "flowdesk.review-record/1",
    },
    observation: {
      health: "healthy", current_task: "observed", parent: "not_applicable", children: "observed",
      tasknotes_api: "ok", source_identity_match: true, stale: options.stale ?? false,
    },
    current_task: {id: content.taskId, records: content.records, ...currentTask},
    contract: {task_contract: {
      goal: content.goal, why: content.why, scope_text: content.scopeText, steps: content.steps,
      domain_sections: content.domainSections, acceptance: content.acceptance,
      requirements: content.requirements, scenarios: content.scenarios,
    }},
  }, {expectedTaskPath: content.taskId});
const panelChapterKeys = (root: TestElement) =>
  root.findByClass("flowdesk-panel-task-reading")[0].children.map(element => element.getAttribute("data-disclosure-key"));

test("the Task panel shows the goal, active progress and checklist before brief acceptance and specification", () => {
  const content: TaskContent = {
    ...readingContent([panelProgress], {execution: [], verification: [], delivery: []}),
    goal: "目标原文", steps: "- [x] **先做**\n- [ ] 待做", why: "背景原文", scopeText: "范围原文", requirements: [{text: "需求原文"}],
    acceptance: [{text: "完成甲", checked: true}, {text: "完成乙", checked: false}, {text: "历史条目"}],
  };
  const open = renderReadingContent(content, panelModelFor(content, {status: "open", status_is_completed: false}));
  assert.deepEqual(panelChapterKeys(open).slice(0, 5), [null, null, "task-specification", "acceptance", "list:需求"]);
  assert.equal(disclosureByKey(open, "task-specification").open, true);
  assert.deepEqual(disclosureByKey(open, "task-specification").querySelectorAll("h3").map(node => node.textContent), ["范围", "背景"]);
  assert.equal(open.findByClass("flowdesk-panel-task-focus").length, 0);

  const active = renderReadingContent(content, panelModelFor(content, {status: "in-progress", status_is_completed: false}));
  assert.deepEqual(panelChapterKeys(active).slice(0, 5), [null, null, null, "acceptance", "task-specification"]);
  const focus = active.findByClass("flowdesk-panel-task-focus")[0];
  assert.equal(active.findByClass("flowdesk-panel-task-goal")[0].textContent, content.goal);
  assert.equal(active.allText().filter(text => text === content.goal).length, 1);
  assert.equal(active.findByClass("flowdesk-panel-task-steps")[0].textContent, "执行清单" + content.steps);
  assert.equal(focus.querySelectorAll("time")[0].getAttribute("datetime"), "2026-10-05T01:00:00Z");
  assert.match(focus.textContent, /当前进展.*下一步/);
  assert.match(focus.findByClass("flowdesk-panel-next")[0].textContent, /本轮下一步原文/);
  assert.match(focus.textContent, /本轮进展原文.*本轮下一步原文/);
  assert.doesNotMatch(focus.textContent, /旧计划|旧进展/);
  const acceptance = disclosureByKey(active, "acceptance");
  assert.equal(acceptance.open, true);
  assert.equal(acceptance.querySelectorAll("summary")[0].textContent, "验收标准 · 原文已勾选 1/3");
  assert.equal(disclosureByKey(active, "task-specification").open, true);
  assert.equal(disclosureByKey(active, "panel-progress-history").open, false);
});

test("panel keeps a multi-paragraph goal intact in the specification and counts rendered checkboxes only", async () => {
  const content: TaskContent = {
    ...readingContent([], {execution: [], verification: [], delivery: []}),
    goal: "第一段\n\n**第二段**",
    steps: "- [x] 甲\n- [ ] 乙\n\n```\n- [x] 示例\n```",
  };
  const root = new TestElement();
  const jobs: Promise<void>[] = [];
  new TaskContentRenderer({
    panelModel: panelModelFor(content, {status: "open", status_is_completed: false}),
    openSource: async () => {},
    trackRender: job => jobs.push(job),
    renderMarkdown: async (text, element) => {
      element.textContent = text;
      if (text === content.steps) {
        for (const checked of [true, false]) {
          const input = element.ownerDocument.createElement("input");
          input.type = "checkbox";
          input.disabled = true;
          input.checked = checked;
          element.appendChild(input);
        }
      }
    },
  }).render(root as unknown as HTMLElement, content);
  await Promise.all(jobs);
  assert.equal(root.findByClass("flowdesk-panel-task-goal")[0].textContent, "第一段");
  assert.ok(disclosureByKey(root, "task-specification").textContent.includes(content.goal));
  assert.match(root.findByClass("flowdesk-panel-task-steps")[0].textContent, /已勾选 1 \/ 2/);
});

test("the Task panel prioritizes sourced blocker and pending decision records, and keeps cancelled history", () => {
  const blocker = {heading: "Blocker (2026-10-05T01:00:00Z)", level: 2, text: "等待结果原文", source: {line_start: 20}};
  const pending = {heading: "待定事项", level: 2, text: "确认范围原文", source: {line_start: 28}};
  const cancellation = {heading: "取消原因", level: 2, text: "范围调整后取消原文", source: {line_start: 30}};
  const content: TaskContent = readingContent([panelProgress, cancellation, blocker, pending], {execution: [], verification: [], delivery: []});
  const blocked = renderReadingContent(content, panelModelFor(content, {
    status: "in-progress", status_is_completed: false, is_blocked: true, blocked_by: ["Tasks/Dependency.md"],
  }));
  const blockedFocus = blocked.findByClass("flowdesk-panel-task-focus")[0];
  assert.equal(blockedFocus.findByClass("flowdesk-panel-notice").length, 2);
  assert.match(blockedFocus.textContent, /Dependency.*等待结果原文.*确认范围原文/);
  assert.doesNotMatch(blockedFocus.textContent, /本轮下一步原文|范围调整后取消原文/);
  assert.deepEqual(blocked.findByClass("flowdesk-process-entry").map(entry => entry.children[1].textContent), [blocker.text, pending.text, cancellation.text]);

  const cancelled = renderReadingContent(content, panelModelFor(content, {status: "cancel", status_is_completed: true}));
  const cancelFocus = cancelled.findByClass("flowdesk-panel-task-focus")[0];
  assert.equal(cancelFocus.children[0].textContent, "取消原因");
  assert.match(cancelFocus.textContent, /范围调整后取消原文/);
  assert.equal(cancelled.findByClass("flowdesk-panel-task-results").length, 0);
  assert.equal(disclosureByKey(cancelled, "panel-progress-history").open, true);
});

test("the Task panel promotes confirmed result excerpts, retaining original sources, and respects saved folding choices", () => {
  const earlier = {heading: "Execution Result", level: 2, text: "较早执行正文", source: {line_start: 25}};
  const execution = {heading: "Execution Result", level: 2, text: "近期执行摘要\n\n保留执行全文", source: {line_start: 35}};
  const verification = {heading: "Verification Result", level: 2, text: "保留验证", source: {line_start: 30}};
  const delivery = {heading: "Delivery Record", level: 2, text: "部分记录", source: {line_start: 40, truncated: true}};
  const content: TaskContent = readingContent([panelProgress], {execution: [execution, earlier], verification: [verification], delivery: [delivery]});
  const model = panelModelFor(content, {status: "done", status_is_completed: true});
  const first = renderReadingContent(content, model);
  const results = first.findByClass("flowdesk-panel-task-results")[0];
  assert.equal(results.children[0].textContent, "结果概览");
  assert.deepEqual(results.children.slice(1).map(element => element.getAttribute("data-disclosure-key")), ["result:execution", "result:verification", "result:delivery"]);
  assert.equal(disclosureByKey(first, "result:execution").open, true);
  assert.equal(disclosureByKey(first, "result:verification").open, true);
  assert.equal(disclosureByKey(first, "result:delivery").open, false);
  assert.match(disclosureByKey(first, "result:execution").textContent, /近期执行摘要$/);
  assert.deepEqual(first.findByClass("flowdesk-process-entry").map(entry => entry.children[1].textContent), [earlier.text, verification.text, execution.text, delivery.text]);
  const cache = new ReadingStateCache();
  disclosureByKey(first, "result:execution").open = false;
  disclosureByKey(first, "process-records").open = true;
  cache.capture("panel-task", first as unknown as HTMLElement);
  const refreshed = renderReadingContent(content, model);
  cache.restore("panel-task", refreshed as unknown as HTMLElement);
  assert.equal(disclosureByKey(refreshed, "result:execution").open, false);
  assert.equal(disclosureByKey(refreshed, "process-records").open, true);
});

test("the Task panel keeps unknown, contradictory and stale lifecycle observations in neutral reading mode", () => {
  const content: TaskContent = readingContent([panelProgress], {execution: [section], verification: [], delivery: []});
  const models = [
    panelModelFor(content, {status: "custom", status_is_completed: true}),
    panelModelFor(content, {status: "done", status_is_completed: false, is_blocked: true}),
    panelModelFor(content, {status: "in-progress", status_is_completed: null}),
    panelModelFor(content, {status: "in-progress", status_is_completed: false}, {stale: true}),
  ];
  for (const model of models) {
    const root = renderReadingContent(content, model);
    assert.equal(root.findByClass("flowdesk-panel-task-focus").length, 0);
    assert.equal(root.findByClass("flowdesk-panel-task-results").length, 0);
    assert.equal(disclosureByKey(root, "result:execution").open, false);
    assert.ok(disclosureByKey(root, "panel-progress-history"));
  }
});

test("Task panel keeps long, formatted or stale content folded and respects saved choices for short groups", () => {
  const content: TaskContent = {
    ...readingContent([], {execution: [], verification: [], delivery: []}),
    why: "简短背景", acceptance: [{text: "验收项"}],
  };
  const task = {status: "open", status_is_completed: false};
  const model = panelModelFor(content, task);
  const first = renderReadingContent(content, model);
  const keys = ["acceptance", "task-specification"];
  for (const key of keys) {
    assert.equal(disclosureByKey(first, key).open, true);
    disclosureByKey(first, key).open = false;
  }
  const cache = new ReadingStateCache();
  cache.capture("panel-task", first as unknown as HTMLElement);
  const refreshed = renderReadingContent(content, model);
  cache.restore("panel-task", refreshed as unknown as HTMLElement);
  const stale = renderReadingContent(content, panelModelFor(content, task, {stale: true}));
  const oldOriginal = renderReadingContent(content, model, true);
  for (const root of [refreshed, stale, oldOriginal])
    for (const key of keys) assert.equal(disclosureByKey(root, key).open, false);

  for (const text of ["长".repeat(97), "甲\n乙\n丙\n丁", "|标题|\n|---|", "```ts\nfn()\n```"]) {
    const long = {...content, why: text, acceptance: [{text}]};
    const rendered = renderReadingContent(long, panelModelFor(long, task));
    for (const key of keys) {
      const group = disclosureByKey(rendered, key);
      assert.equal(group.open, false);
      assert.ok(group.textContent.includes(text));
    }
  }
});
