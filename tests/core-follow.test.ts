import assert from "node:assert/strict";
import {mkdirSync,writeFileSync,chmodSync,rmSync,symlinkSync} from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import test from "node:test";
import {resolveCore} from "../src/core-resolution";
import {ownedEnvironment,compilePlugin,allowOwnedProducer} from "./support/owned-environment.ts";
const require=createRequire(import.meta.url);
function core(root:string,version:string){
  mkdirSync(path.join(root,"bin"),{recursive:true});mkdirSync(path.join(root,".claude-plugin"),{recursive:true});
  for(const name of ["flowdesk-execution-snapshot","flowdesk-work-case-snapshot"]){writeFileSync(path.join(root,"bin",name),"#!/bin/sh\nexit 99\n");chmodSync(path.join(root,"bin",name),0o755);}
  writeFileSync(path.join(root,".claude-plugin/plugin.json"),JSON.stringify({name:"flow-desk",version}));return root;
}
function cacheRoot(home: string): string {
  return path.join(home, ".codex/plugins/cache/flowdesk-marketplace/flow-desk");
}

function codexCore(home: string, version: string): string {
  const root = core(path.join(cacheRoot(home), version), version);
  mkdirSync(path.join(root, ".codex-plugin"));
  writeFileSync(path.join(root, ".codex-plugin/plugin.json"), JSON.stringify({name: "flow-desk", version}));
  mkdirSync(path.join(root, "lib"));
  for (const name of ["flowdesk_execution_snapshot.py", "flowdesk_work_case_snapshot.py"]) {
    writeFileSync(path.join(root, "lib", name), "# Owned reader fixture\n");
  }
  return root;
}

function registerClaude(home: string, rows: {scope: string; installPath: string; version: string; projectPath?: string}[]): void {
  const registry = path.join(home, ".claude/plugins/installed_plugins.json");
  mkdirSync(path.dirname(registry), {recursive: true});
  writeFileSync(registry, JSON.stringify({version: 2, plugins: {"flow-desk@flowdesk-marketplace": rows}}));
}

function follow(home: string, workingDirectory?: string) {
  return resolveCore({mode: "installed", fixedPath: "", home, workingDirectory});
}

async function plugin(t:any){const f=await ownedEnvironment(t);const output=f.path("plugin.cjs");compilePlugin(output);const Plugin=require(output).default;const p=new Plugin();p.app={vault:{adapter:{getBasePath:()=>f.env.OBSIDIAN_VAULT}}};return {f,p};}
test("installed mode rereads Claude registration after an upgrade and shares its actual version",async t=>{
  const {f,p}=await plugin(t);const previous=process.env.HOME;process.env.HOME=f.env.HOME;t.after(()=>{process.env.HOME=previous;});
  const first=core(f.path("core-2.0.4"),"2.0.4"),second=core(f.path("core-2.0.5"),"2.0.5");
  const registry=path.join(f.env.HOME!,".claude/plugins/installed_plugins.json");mkdirSync(path.dirname(registry),{recursive:true});
  const save=(root:string,version:string)=>writeFileSync(registry,JSON.stringify({version:2,plugins:{"flow-desk@flowdesk-marketplace":[{scope:"user",installPath:root,version}]}}));
  p.settings={coreMode:"installed",flowdeskRoot:"",workingDirectory:"",tasknotesEnv:"{}",apiUrl:""};
  save(first,"2.0.4");assert.equal(p.createSnapshotInvocation("Tasks/Owned.md","json").executable,path.join(first,"bin/flowdesk-execution-snapshot"));
  save(second,"2.0.5");assert.equal(p.createWorkCaseSnapshotInvocation("Notes/Sessions/Owned.md").executable,path.join(second,"bin/flowdesk-work-case-snapshot"));
  assert.equal(p.coreResolution.version,"2.0.5");assert.equal(p.coreResolution.source,"claude-installed");
});
test("fixed mode refuses an invalid explicit path instead of silently choosing the environment Core",async t=>{
  const {f,p}=await plugin(t);p.settings={coreMode:"fixed",flowdeskRoot:f.path("missing"),workingDirectory:"",tasknotesEnv:"{}",apiUrl:""};
  assert.throws(()=>p.createSnapshotInvocation("Tasks/Owned.md","json"),/固定|不存在|无效/);
});
test("Codex fallback selects numeric stable versions and identifies the cache source",async t=>{
  const {f,p}=await plugin(t);const previous=process.env.HOME;process.env.HOME=f.env.HOME;t.after(()=>{process.env.HOME=previous;});
  codexCore(f.env.HOME!, "2.0.9");
  const wanted = codexCore(f.env.HOME!, "2.0.10");
  codexCore(f.env.HOME!, "2.1.0-beta");
  codexCore(f.env.HOME!, "2.1.0\n");
  codexCore(f.env.HOME!, "3.0.0");
  p.settings={coreMode:"installed",flowdeskRoot:"",workingDirectory:"",tasknotesEnv:"{}",apiUrl:""};
  assert.equal(p.createSnapshotInvocation("Tasks/Owned.md","json").executable,path.join(wanted,"bin/flowdesk-execution-snapshot"));
  assert.equal(p.coreResolution.source,"codex-cache");
});

test("both Dashboard snapshot entry points follow a newer complete Codex candidate", async t => {
  const {f, p} = await plugin(t);
  const previous = process.env.HOME;
  const home = f.env.HOME!;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = previous; });
  const claude = core(f.path("claude"), "2.0.77");
  registerClaude(home, [{scope: "user", installPath: claude, version: "2.0.77"}]);
  const newer = codexCore(home, "2.5.3");
  p.settings = {coreMode: "installed", flowdeskRoot: "", workingDirectory: "", tasknotesEnv: "{}", apiUrl: ""};

  assert.equal(p.createSnapshotInvocation("Tasks/Owned.md", "json").executable, path.join(newer, "bin/flowdesk-execution-snapshot"));
  assert.equal(p.createWorkCaseSnapshotInvocation("Notes/Sessions/Owned.md").executable, path.join(newer, "bin/flowdesk-work-case-snapshot"));
  assert.equal(p.coreResolution.source, "codex-cache");
  assert.equal(p.coreResolution.version, "2.5.3");
  assert.match(p.coreResolution.notices.join(" "), /缓存候选.*宿主实际加载/);

  p.settings.coreMode = "fixed";
  p.settings.flowdeskRoot = claude;
  assert.equal(p.inspectCore().root, claude);
  assert.equal(p.inspectCore().source, "fixed");
});

test("a matching project or local registration takes precedence and conflicting or broken scoped entries require a fixed path", async t => {
  const f = await ownedEnvironment(t);
  const home = f.env.HOME!;
  const newer = codexCore(home, "2.5.3");
  const project = f.path("project");
  const first = core(f.path("claude-project"), "2.0.77");
  const second = core(f.path("claude-local"), "2.1.0");
  const projectRow = {scope: "project", projectPath: project, installPath: first, version: "2.0.77"};
  const localRow = {scope: "local", projectPath: project, installPath: second, version: "2.1.0"};
  registerClaude(home, [projectRow, {...localRow, installPath: first, version: "2.0.77"}]);
  assert.equal(follow(home, project).root, first);
  assert.equal(follow(home, f.path("other-project")).root, newer);

  registerClaude(home, [projectRow, localRow]);
  assert.throws(() => follow(home, project), /多个适用.*固定路径/);
  registerClaude(home, [{...localRow, installPath: f.path("missing")}]);
  assert.throws(() => follow(home, project), /当前工程.*不可用.*固定路径/);
});

test("a Claude user registration keeps ties and newer versions and refuses ambiguous sources", async t => {
  const f = await ownedEnvironment(t);
  const home = f.env.HOME!;
  const first = core(f.path("claude"), "2.5.3");
  const userRow = {scope: "user", installPath: first, version: "2.5.3"};
  const tied = codexCore(home, "2.5.3");
  codexCore(home, "2.4.99");
  registerClaude(home, [userRow]);
  assert.equal(follow(home).root, first);
  rmSync(tied, {recursive: true});
  assert.equal(follow(home).root, first);

  const second = core(f.path("other-claude"), "2.0.77");
  registerClaude(home, [userRow, {...userRow, installPath: second, version: "2.0.77"}]);
  assert.throws(() => follow(home), /多个适用.*固定路径/);
});

test("incomplete, mismatched and redirected Codex entries do not replace a valid Claude registration", async t => {
  const f = await ownedEnvironment(t);
  const home = f.env.HOME!;
  const claude = core(f.path("claude"), "2.0.77");
  registerClaude(home, [{scope: "user", installPath: claude, version: "2.0.77"}]);

  const oneManifest = codexCore(home, "2.5.3");
  rmSync(path.join(oneManifest, ".claude-plugin/plugin.json"));
  const invalidManifest = codexCore(home, "2.5.4");
  writeFileSync(path.join(invalidManifest, ".codex-plugin/plugin.json"), "{");
  const mismatch = codexCore(home, "2.5.5");
  writeFileSync(path.join(mismatch, ".codex-plugin/plugin.json"), JSON.stringify({name: "flow-desk", version: "2.5.6"}));
  const missingImplementation = codexCore(home, "2.5.6");
  rmSync(path.join(missingImplementation, "lib/flowdesk_work_case_snapshot.py"));
  const redirected = codexCore(home, "2.5.7");
  const producer = path.join(redirected, "bin/flowdesk-execution-snapshot");
  rmSync(producer);
  symlinkSync(path.join(claude, "bin/flowdesk-execution-snapshot"), producer);

  const anotherHome = f.path("home-b");
  const outside = codexCore(anotherHome, "2.5.8");
  symlinkSync(outside, path.join(cacheRoot(home), "2.5.8"));
  codexCore(home, "3.0.0");
  assert.equal(follow(home).root, claude);
  const nextComplete = codexCore(home, "2.5.2");
  assert.equal(follow(home).root, nextComplete);

  rmSync(path.join(home, ".codex"), {recursive: true});
  symlinkSync(path.join(anotherHome, ".codex"), path.join(home, ".codex"));
  assert.equal(follow(home).root, claude);
});

test("the Core that produced an existing snapshot survives a later failed resolution and invocation",async t=>{
  const {f,p}=await plugin(t);const first=core(f.path("old-core"),"2.0.4"),second=core(f.path("new-core"),"2.0.5");
  writeFileSync(path.join(first,"bin/flowdesk-execution-snapshot"),'#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({source:{task_id:"Tasks/Owned.md"}}));\n',{mode:0o755});
  p.settings={coreMode:"fixed",flowdeskRoot:first,workingDirectory:f.root,tasknotesEnv:"{}",apiUrl:""};
  for(const root of [first,second]){p.settings.flowdeskRoot=root;const invocation=p.createSnapshotInvocation("Tasks/Owned.md","json");allowOwnedProducer(invocation.executable,invocation.args,invocation.cwd);}
  p.settings.flowdeskRoot=first;const snapshot=await p.loadSnapshot("Tasks/Owned.md",new AbortController().signal);
  p.settings.flowdeskRoot=second;await assert.rejects(p.loadSnapshot("Tasks/Owned.md",new AbortController().signal));
  assert.equal(p.coreResolution.version,"2.0.5");
  assert.equal((p.snapshotCoreInfo?.(snapshot)??p.coreResolution).version,"2.0.4");
});
