import { posix } from 'node:path';
import MarkdownIt from 'markdown-it';
import { configureFlowDeskMarkdown } from './markdown-extensions.mjs';

const md = configureFlowDeskMarkdown(new MarkdownIt({ html: false, linkify: false }));

// Recognize only empty named anchors in Markdown source, before entity decoding.
// Code spans, escapes and fenced code are consumed by Markdown's own rules.
const namedAnchor = /^<a[ \t]+(?:id|name)[ \t]*=[ \t]*(["'])([\p{L}\p{M}\p{N}_.:-]+)\1[ \t]*>[ \t]*<\/a>/iu;
// Keep examples and attributes literal. These matches are always escaped as text.
const literalTag = /^<([a-z][\w:-]*)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/iu;
md.inline.ruler.after('flowdesk_internal_comment', 'knowledge_anchor', (state, silent) => {
  const source = state.src.slice(state.pos, state.posMax);
  const until = state.env.literalEnd;
  if (until || source.startsWith('<!--')) {
    if (silent) return false;
    const delimiter = until || '-->';
    const end = source.toLowerCase().indexOf(delimiter);
    state.env.literalEnd = end < 0 ? delimiter : null;
    const length = end < 0 ? source.length : end + delimiter.length;
    state.pending += source.slice(0, length);
    state.pos += length;
    return true;
  }
  if (state.linkLevel || source[0] !== '<') return false;
  const match = namedAnchor.exec(source);
  if (match) {
    if (!silent) state.push('knowledge_anchor', 'span', 0).content = match[2];
    state.pos += match[0].length;
    return true;
  }
  const tag = literalTag.exec(source);
  if (!tag || silent) return false;
  if (/^(?:pre|code|script|style|textarea)$/iu.test(tag[1])) {
    state.env.literalEnd = '</' + tag[1].toLowerCase() + '>';
  }
  state.pending += tag[0];
  state.pos += tag[0].length;
  return true;
});

md.renderer.rules.knowledge_anchor = (tokens, index) => '<span id="' + tokens[index].attrGet('id') + '"></span>';

function isAnchorParagraph(open, children) {
  return open.type === 'paragraph_open' && open.level === 0 && children.every((child) =>
    child.type === 'knowledge_anchor' || child.type === 'softbreak' || child.type === 'hardbreak' ||
    (child.type === 'text' && !child.content.trim()));
}

function collectAnchors(tokens) {
  const targets = [];
  const pending = [];
  const attached = new Set();
  let sequence = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'inline') {
      if (!['paragraph_open', 'paragraph_close', 'heading_open'].includes(token.type)) pending.length = 0;
      continue;
    }
    const open = tokens[index - 1];
    const anchors = token.children.filter((child) => child.type === 'knowledge_anchor');
    for (const anchor of anchors) {
      const id = 'knowledge-anchor-' + ++sequence;
      anchor.attrSet('id', id);
      targets.push({ id, text: '', level: 0, aliases: [anchor.content] });
    }
    if (anchors.length && isAnchorParagraph(open, token.children)) {
      pending.push(...anchors);
      token.children = anchors;
      continue;
    }
    if (open.type === 'heading_open') {
      const aliases = [];
      const seen = new Set();
      for (const anchor of [...pending, ...anchors]) {
        const key = anchor.content.normalize('NFC').toLowerCase();
        // A second occurrence must remain a separate target so lookup rejects ambiguity.
        if (seen.has(key)) continue;
        seen.add(key);
        aliases.push(anchor.content);
        attached.add(anchor.attrGet('id'));
      }
      open.meta = { aliases };
    }
    pending.length = 0;
  }
  // Avoid adding blank paragraphs between the section title and its aliases.
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'inline' || !token.children.length || tokens[index - 1].type !== 'paragraph_open') continue;
    if (token.children.every((child) => child.type === 'knowledge_anchor' && attached.has(child.attrGet('id')))) {
      tokens[index - 1].hidden = true;
      tokens[index + 1].hidden = true;
      token.children = [];
    }
  }
  return targets.filter((target) => !attached.has(target.id));
}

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
  const targets = collectAnchors(tokens);
  let row;
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'tr_open') row = token.map;
    if (token.type === 'tr_close') row = null;
    if (token.type !== 'inline') continue;
    // Table cells have no map of their own. Retain the enclosing row for source navigation.
    if (!token.map && row) token.map = row;
    const previous = tokens[index - 1];
    const text = inlineText(token);
    if (previous.type === 'heading_open') {
      const id = 'knowledge-heading-' + String(headings.length + 1);
      previous.attrSet('id', id);
      headings.push({
        id,
        text,
        level: Number(previous.tag.slice(1)),
        ...(previous.meta.aliases.length && { aliases: previous.meta.aliases }),
      });
    }

    if (!summary && previous.type === 'paragraph_open') summary = text;
    for (const ref of inlineReferences(token.children)) {
      references.push(token.map ? { ...ref, line: token.map[0] + 1 } : ref);
    }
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
  headings.push(...targets);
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

// Resolve a single opened note against exactly the same destinations used by the Web reader.
// markdown-it maps are zero-based, with an exclusive end. Table cells inherit their row's map.
export function knowledgeSourceRange(body, reference) {
  const { tokens, headings } = parseKnowledgeMarkdown(body);
  const target = knowledgeHeading(headings, reference);
  if (!target) return;
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'heading_open' && token.attrGet('id') === target.id) {
      const next = tokens.slice(index + 1).find((item) =>
        item.type === 'heading_open' && Number(item.tag.slice(1)) <= target.level);
      return { line: token.map[0], contentLine: token.map[1], endLine: next?.map[0] };
    }
    if (token.type !== 'inline' || !token.map) continue;
    const block = token.map;
    let line = block[0];
    for (const child of token.children) {
      if (child.type === 'knowledge_anchor' && child.attrGet('id') === target.id) {
        const standalone = isAnchorParagraph(tokens[index - 1], token.children);
        return { line, contentLine: line, endLine: standalone ? undefined : block[1] };
      }
      if (child.type === 'softbreak' || child.type === 'hardbreak') line++;
    }
  }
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
