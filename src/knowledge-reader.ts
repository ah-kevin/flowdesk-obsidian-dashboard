import type { HeadingCache } from 'obsidian';
import { knowledgeSourceRange } from '../web-workbench/flowdesk-workbench/knowledge-markdown.mjs';
import { stripFrontmatter } from './doc-hub-data';

export function headingRange(headings: HeadingCache[], anchor: string) {
  const hits = headings.filter((h) => h.heading === anchor);
  if (hits.length !== 1) return;
  const start = hits[0];
  const end = headings.slice(headings.indexOf(start) + 1).find((h) => h.level <= start.level);
  return { start, end };
}

function sourceRange(text: string, anchor: string) {
  const body = stripFrontmatter(text);
  const range = knowledgeSourceRange(body, anchor);
  if (!range) return;
  const prefix = text.slice(0, text.length - body.length);
  return { ...range, line: range.line + prefix.split('\n').length - 1, body };
}

export async function readingLocation(headings: HeadingCache[], anchor: string, load: () => Promise<string>) {
  const hits = headings.filter((h) => h.heading === anchor);
  if (hits.length > 1) return;
  if (hits.length) return { line: hits[0].position.start.line, subpath: '#' + anchor };
  const target = sourceRange(await load(), anchor);
  if (target) return { line: target.line };
}

export function excerpt(text: string, headings: HeadingCache[], anchor: string): string {
  let body: string;
  if (anchor) {
    const range = headingRange(headings, anchor);
    if (range) {
      const { start, end } = range;
      const title = text.slice(start.position.start.offset, start.position.end.offset);
      if (!title.includes(anchor)) return '标题位置已变化，请打开原文核对。';
      body = text.slice(start.position.end.offset, end?.position.start.offset);
    } else {
      if (headings.some((h) => h.heading === anchor)) return '未找到唯一匹配的标题，请打开原文核对。';
      const target = sourceRange(text, anchor);
      if (!target) return '未找到唯一匹配的标题或锚点，请打开原文核对。';
      body = target.body.split(/\r?\n/u).slice(target.contentLine, target.endLine).join('\n');
    }
  } else body = stripFrontmatter(text);
  body = body.trim();
  if (!body) return '暂无正文，打开原文查看。';
  return body.length > 1200 ? body.slice(0, 1200) + '…' : body;
}

/** Plain text only. Do not render Markdown, embeds, HTML or other plugins in the rail. */
export function mountExcerpt(parent: HTMLElement, trigger: HTMLButtonElement, load: () => Promise<string>) {
  const pane = parent.createDiv({ cls: 'fd-rel-excerpt', attr: { role: 'status', tabindex: '0' } });
  pane.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  let pending = false;
  trigger.addEventListener('click', async () => {
    pane.hidden = !pane.hidden;
    trigger.setAttribute('aria-expanded', String(!pane.hidden));
    if (pane.hidden || pending) return;
    pending = true;
    pane.textContent = '正在读取…';
    try {
      pane.textContent = await load();
    } catch {
      pane.textContent = '无法读取，重新展开重试或打开原文。';
    } finally {
      pending = false;
    }
  });
}
