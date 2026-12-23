import test from 'node:test';
import assert from 'node:assert/strict';
import type {App,TFile} from 'obsidian';
import {knowledgeIndex,knowledgeSlice,neighbors} from '../src/knowledge-links';
import {isHistorical,knowledgeWarnings} from '../src/knowledge-health';

const p='Notes/Projects/Studio.md', d='Notes/Docs/Foo/Guide.md', a='Notes/Plans/New.md',
  w='Notes/Research/Source.md', old='Notes/Docs/Previous.md', unknown='Notes/Docs/Waiting.md',
  task='Tasks/Task.md', log='Codex-Sessions/Conversation.md';
function host() {
  const files = [p,d,a,w,old,task,log,unknown].map(path => ({path, basename:path.split('/').pop()!.slice(0,-3), extension:'md'}));
  const meta: Record<string,Record<string,unknown>> = {
    [d]:{projects:['[[Studio]]'],review_state:'needs_review', reviewed:'2026-12-21', sources:['[[Previous]]','[[Missing]]']},
    [a]:{status:'draft',supersedes:['[[Guide]]']},[old]:{status:'superseded'},[p]:{},[w]:{reviewed:'2005-01-01'},
  };
  const app = {
    vault: {getMarkdownFiles:()=>files},
    metadataCache: {
      resolvedLinks:{[p]:{[d]:1,[p]:1,[task]:1},[d]:{[p]:2,[a]:1,[old]:1,[log]:2},[w]:{[a]:1},[old]:{[a]:1}},
      unresolvedLinks: {[d]:{Missing:1}},
      getFileCache:(f:TFile)=>meta[f.path] ? {frontmatter:meta[f.path]} : null,
      getFirstLinkpathDest:(s:string)=>files.find(x=>x.basename===s)??null,
    }
  } as unknown as App;
  return {app,file:(path:string)=>files.find(f=>f.path===path) as TFile};
}

test('Knowledge separates direction, distinct notes, depth and historical scope',()=>{
  const {app}=host(), index=knowledgeIndex(app,false);
  assert.equal(index.unparsed,1);
  assert.deepEqual([...index.documents.keys()],[p,d,a,w]);
  assert.deepEqual(neighbors(index,d),new Set([p,a]));
  const one = knowledgeSlice(index,d,1);
  assert.equal(one.nodes.length,3);
  assert.equal(one.edges.length,3);
  assert.equal(knowledgeSlice(index,d,2).nodes.length,4);
  assert.equal(knowledgeSlice(index,old,1).nodes.length,0);
  assert.equal(knowledgeSlice(knowledgeIndex(app,true),null,1).nodes.length,5);
});
test('Metadata signals identify review candidates, with no time-based verdicts',()=>{
  const {app,file}=host();
  assert.deepEqual(knowledgeWarnings(app,file(w)),[]);
  assert.deepEqual(knowledgeWarnings(app,file(old)),[]);
  assert.deepEqual(knowledgeWarnings(app,file(d)),['已标记待核对','有 1 个未解析的链接','引用了历史依据','依据链接未解析']);
  assert.deepEqual(knowledgeWarnings(app,file(a)),['被替代资料仍在普通视图中']);
  for(const meta of [{archived:true},{tags:['#archived']},{status:'ARCHIVED'},{status:'superseded'}]) assert.ok(isHistorical(d,meta));
  assert.ok(isHistorical('Notes/Research/Archive/old.md',{}));
  assert.equal(isHistorical('Notes/Plans/archive-rules.md',{status:'implemented',tags:['archive-guide']}),false);
});
