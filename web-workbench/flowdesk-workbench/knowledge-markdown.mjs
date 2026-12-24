import { posix } from 'node:path';
import MarkdownIt from 'markdown-it';
import { configureFlowDeskMarkdown } from './markdown-extensions.mjs';

const md = configureFlowDeskMarkdown(new MarkdownIt({ html: false, linkify: false }));

md.inline.ruler.before('link', 'knowledge_wikilink', (state, silent) => {
  const embed = state.src.startsWith('![[', state.pos);
  if (state.linkLevel || (!embed && !state.src.startsWith('[[', state.pos))) return false;
  const start = state.pos + (embed ? 3 : 2);
  const end = state.src.indexOf(']]', start);
  if (end === -1 || end + 2 > state.posMax) return false;
  const raw = state.src.slice(start, end);
  if (!raw.trim() || /[\r\n]/u.test(raw)) return false;
  const separator = raw.indexOf('|');
  const target = (separator < 0 ? raw : raw.slice(0, separator).replace(/\\$/u, '')).trim();
  if (!target) return false;
  if (!silent) {
    const token = state.push('knowledge_wikilink', '', 0);
    const path = target.split('#', 1)[0];
    const label = posix.basename(path, '.md') || target.slice(1);
    token.content = (separator < 0 ? '' : raw.slice(separator + 1).trim()) || label;
    token.meta = { target, embed };
  }
  state.pos = end + 2;
  return true;
});

function inlineText(inline) {
  return inline.children
    .map((token) => {
      if (token.type === 'softbreak' || token.type === 'hardbreak') return ' ';
      return ['text', 'code_inline', 'knowledge_wikilink', 'image'].includes(token.type) ? token.content : '';
    })
    .join('')
    .trim();
}

function wikiRef(token) {
  return { target: token.meta.target, wiki: true, embed: token.meta.embed };
}

function inlineReferences(tokens) {
  return tokens.flatMap((token) => {
    if (token.type === 'knowledge_wikilink') return [wikiRef(token)];
    if (token.type === 'link_open') return [{ target: token.attrGet('href'), wiki: false }];
    return [];
  });
}

export function propertyReference(value) {
  const tokens = md.parseInline(value, {})[0]?.children || [];
  const refs = inlineReferences(tokens);
  if (refs.length || /[\[\]]/u.test(value)) return refs;
  return [{ target: value, wiki: true }];
}

export function parseKnowledgeMarkdown(body) {
  const tokens = md.parse(body, {});
  const headings = [];
  const references = [];
  const tags = new Set();
  let summary = '';
  let anchors = [];
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'inline') continue;
    const previous = tokens[index - 1];
    const text = inlineText(token);
    // Support explicitly named anchors immediately before a heading without enabling raw HTML.
    const anchor = /^<a\s+(?:id|name)\s*=\s*(["'])([^"']+)\1\s*>\s*<\/a>$/iu.exec(token.content.trim());
    if (anchor && previous.type === 'paragraph_open') {
      anchors.push(anchor[2]);
      previous.hidden = true;
      tokens[index + 1].hidden = true;
      token.children = [];
      continue;
    }
    if (previous.type === 'heading_open') {
      const id = 'knowledge-heading-' + String(headings.length + 1);
      previous.attrSet('id', id);
      headings.push({
        id,
        text,
        level: Number(previous.tag.slice(1)),
        ...(anchors.length && { aliases: anchors }),
      });
    }
    anchors = [];
    if (!summary && previous.type === 'paragraph_open') summary = text;
    references.push(...inlineReferences(token.children));
    let link = false;
    for (const child of token.children) {
      if (child.type === 'link_open') link = true;
      else if (child.type === 'link_close') link = false;
      else if (!link && child.type === 'text') {
        for (const [, tag] of child.content.matchAll(/(?:^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu))
          tags.add(tag);
      }
    }
  }
  return { tokens, headings, references, tags: [...tags], summary };
}

export function knowledgeHeading(headings, reference) {
  const key = reference.normalize('NFC').toLowerCase();
  const matches = headings.filter(({ text, aliases = [] }) =>
    [text, ...aliases].some((x) => x.normalize('NFC').toLowerCase() === key)
  );
  if (matches.length) return matches.length === 1 ? matches[0] : null;
  const slugs = headings.filter(
    ({ text }) =>
      text
        .normalize('NFC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s+/gu, '-') === key
  );
  return slugs.length === 1 ? slugs[0] : null;
}

function linkAttrs(token, { path, heading }) {
  const url = new URLSearchParams({ path });
  token.attrSet('data-knowledge-path', path);
  if (heading) {
    token.attrSet('data-knowledge-heading', heading);
    url.set('heading', heading);
  }
  token.attrSet('href', '/knowledge?' + url);
}

md.renderer.rules.knowledge_wikilink = (tokens, index, _options, env, renderer) => {
  const token = tokens[index];
  const label = md.utils.escapeHtml(token.content);
  const ref = env.resolve(wikiRef(token));
  if (!ref) return token.meta.embed ? '〔嵌入：' + label + '〕' : label;
  linkAttrs(token, ref);
  return '<a' + renderer.renderAttrs(token) + '>' + label + '</a>';
};

md.renderer.rules.image = (tokens, index) => {
  const label = tokens[index].content;
  return label ? '〔图片：' + md.utils.escapeHtml(label) + '〕' : '〔图片〕';
};

export function renderKnowledgeMarkdown(tokens, resolve) {
  for (const { children } of tokens) {
    for (const token of children || []) {
      if (token.type !== 'link_open') continue;
      const target = token.attrGet('href');
      const ref = resolve({ target, wiki: false });
      if (ref) linkAttrs(token, ref);
      else if (/^https?:\/\//iu.test(target)) {
        token.attrSet('target', '_blank');
        token.attrSet('rel', 'noopener noreferrer');
      } else {
        token.attrs = token.attrs.filter(([name]) => name !== 'href');
        token.attrSet('aria-disabled', 'true');
      }
    }
  }
  return md.renderer.render(tokens, md.options, { resolve });
}
