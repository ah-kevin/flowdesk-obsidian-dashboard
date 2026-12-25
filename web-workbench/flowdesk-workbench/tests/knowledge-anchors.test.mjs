import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knowledgeHeading, parseKnowledgeMarkdown, renderKnowledgeMarkdown } from '../knowledge-markdown.mjs';
import { headingFor } from '../public/knowledge-model.mjs';

function read(body) {
  const { headings, tokens, summary } = parseKnowledgeMarkdown(body);
  const html = renderKnowledgeMarkdown(tokens, () => null);
  function find(name) {
    const target = knowledgeHeading(headings, name);
    assert.equal(headingFor(headings, name), target);
    if (target) assert.equal(html.split('id="' + target.id + '"').length, 2);
    return target;
  }
  return { headings, html, summary, find };
}

test('consecutive anchors retain their heading, including separate paragraphs', () => {
  const { headings, html, summary, find } = read(`<a id="customer-handoff"></a>
<a id="11-办好开通并核对集团基地"></a>

<a name='task-1-1'></a>

### 1.1 核对服务开通

正文`);
  assert.equal(headings.length, 1);
  assert.equal(summary, '正文');
  assert.doesNotMatch(html, /&lt;a/u);
  for (const name of ['customer-handoff', '11-办好开通并核对集团基地', 'task-1-1', '11-核对服务开通']) {
    assert.equal(find(name), headings[0]);
  }
});

test('paragraph, table, list and standalone targets keep their actual position outside the outline', () => {
  const { headings, html, find } = read(`正文<a id="middle"></a>结尾

| 要求 | 描述 |
| --- | --- |
| <a id="req-core-001"></a>CORE-001 | 甲 |
| <a id="req-core-002"></a>CORE-002 | 乙 |

- <a id="req-ops-001"></a>**OPS-001**

<a id="alone"></a>

---

## 标题`);
  assert.deepEqual(headings.filter((h) => h.level).map((h) => h.text), ['标题']);
  const marker = (name) => {
    const target = find(name);
    assert.equal(target.level, 0);
    return '<span id="' + target.id + '"></span>';
  };
  assert.ok(html.includes('正文' + marker('middle') + '结尾'));
  assert.ok(html.includes('<td>' + marker('req-core-001') + 'CORE-001'));
  assert.ok(html.includes('<td>' + marker('req-core-002') + 'CORE-002'));
  assert.ok(html.includes('<li>' + marker('req-ops-001') + '<strong>OPS-001'));
  assert.ok(html.includes('<p>' + marker('alone') + '</p>'));
});

test('code, literal examples, comments and arbitrary HTML cannot create destinations', () => {
  const { html, find } = read(`\`<a id="inline"></a>\`

~~~
<a id="fence"></a>
~~~

    <a id="indent"></a>

\\<a id="escaped"></a>
&lt;a id="entity"&gt;&lt;/a&gt;
<!-- <a id="comment"></a> -->
<!-- start

<a id="hidden"></a>

-->
<a id="extra" onclick="alert(1)"></a>
<a name="label">text</a>
<pre><a id="pre"></a></pre>
<div title='<a id="attr"></a>'></div>
<script><a id="script"></a></script>
<a id="ok"></a>正文`);
  for (const name of ['inline', 'fence', 'indent', 'escaped', 'entity', 'comment', 'hidden', 'extra', 'label', 'pre', 'attr', 'script'])
    assert.equal(find(name), null);
  assert.doesNotMatch(html, /<script|<a /iu);
  assert.ok(find('ok'));
});

test('duplicate aliases and conflicts with a heading fail on both sides', () => {
  const { find } = read(`<a id="same"></a><a name="SAME"></a>
## 第一节

正文<a id="other"></a>

## Other`);
  assert.equal(find('same'), null);
  assert.equal(find('other'), null);
  assert.equal(find('第一节').level, 2);
});

test('source references use one-based body block lines including table rows', () => {
  const { references } = parseKnowledgeMarkdown('## 标题\n\n[外部](file:///test) [[内部]]\n\n| 甲 |\n| --- |\n| [[乙]] |');
  assert.deepEqual(references.filter((r) => r.wiki).map((r) => r.line), [3, 7]);
});
