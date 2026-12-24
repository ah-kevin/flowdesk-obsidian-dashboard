import assert from 'node:assert/strict';
import test from 'node:test';
import type { HeadingCache } from 'obsidian';
import { excerpt, mountExcerpt } from '../src/knowledge-reader';
import { TestElement } from './support/dom';

test('Excerpt stays in the chosen section including subsections and never guesses missing or ambiguous titles', () => {
  const text = '---\nprivate: true\n---\n## 甲\n第一段\n### 甲一\n第二段\n## 乙\n其余';
  const headings = [...text.matchAll(/^(#+) (.+)$/gm)].map(
    (m) =>
      ({
        heading: m[2],
        level: m[1].length,
        position: { start: { offset: m.index! }, end: { offset: m.index! + m[0].length } },
      }) as HeadingCache
  );
  assert.equal(excerpt(text, headings, '甲'), '第一段\n### 甲一\n第二段');
  assert.equal(excerpt(text, headings, '乙'), '其余');
  assert.match(excerpt(text, headings, '丙'), /唯一/);
  assert.match(excerpt(text, [...headings, headings[0]], '甲'), /唯一/);
  assert.match(excerpt(text.replace('甲', '一'), headings, '甲'), /变化/);
  assert.doesNotMatch(excerpt(text, headings, ''), /private/);
  assert.equal(excerpt('a'.repeat(5000), [], '').length, 1201);
});

test('Disclosure is lazy, retryable and keeps unsafe HTML and transclusion syntax inert', async () => {
  const parent = new TestElement();
  const trigger = parent.createEl('button');
  const body = '<img src="bad"> ![[Secret]]';
  let reads = 0;
  mountExcerpt(parent as unknown as HTMLElement, trigger as unknown as HTMLButtonElement, async () => {
    if (++reads === 1) throw Error('unavailable');
    return body;
  });
  assert.equal(reads, 0);
  assert.equal(trigger.attrs['aria-expanded'], 'false');
  await trigger.click();
  const pane = parent.children[1];
  assert.match(pane.textContent, /重试/);
  await trigger.click();
  assert.equal(reads, 1);
  await trigger.click();
  assert.equal(trigger.attrs['aria-expanded'], 'true');
  assert.equal(pane.textContent, body);
  assert.equal(pane.children.length, 0);
});
