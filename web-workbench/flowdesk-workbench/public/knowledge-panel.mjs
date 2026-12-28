import { ic } from './knowledge-icons.mjs';
import { label, projectName, split, toURL } from './knowledge-model.mjs';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const button = (action, text, cls = '', title = '', value = '') =>
  `<button type="button" data-action="${action}" data-value="${esc(value)}" class="${cls}" ${title ? `aria-label="${esc(title)}" title="${esc(title)}"` : ''}>${text}</button>`;
const icon = (action, glyph, title, value = '', cls = '') =>
  button(action, ic(glyph), 'icon ' + cls, title, value);
function link(route, content, cls = '', title = '') {
  return `<a data-visit href="${esc(toURL(route))}" class="${cls}" ${title ? `title="${esc(title)}"` : ''}>${content}</a>`;
}
const open = (ref, content, cls = '', title = '') => link(split(ref), content, cls, title);
const tag = (title, tone = 'grey') => `<span class="tag ${tone}">${esc(title)}</span>`;
const tone = (d) =>
  d.historical
    ? 'grey'
    : d.topic
      ? 'violet'
      : { doc: 'green', plan: 'amber', research: 'violet', project: 'blue' }[d.kind];
const glyph = (d) =>
  d.topic ? 'book' : { doc: 'file', plan: 'layers', research: 'search', project: 'folder' }[d.kind];
const part = (title, content, count = '') =>
  content
    ? `<section class="part"><div class="line eyebrow"><h3>${title}</h3><span>${count}</span></div>${content}</section>`
    : '';

const batch = (items, make, limit = 4) =>
  items.slice(0, limit).map(make).join('') +
  (items.length > limit
    ? `<details><summary>其余 ${items.length - limit} 项</summary>${items.slice(limit).map(make).join('')}</details>`
    : '');
function stateTag(n) {
  if (n.historical) return tag(n.status === 'superseded' ? '已被替代' : '历史');
  if (n.status === 'draft') return tag('草稿', 'amber');
  if (n.warnings.length) return tag('待核对', 'amber');
  if (n.findings?.length) return tag('暂无法核实');
  return '';
}
function noteWarning(n) {
  if (n.historical)
    return `<div class="banner amber smallBanner">${ic('history')}<span>仅供历史追溯。使用前请核对替代资料。</span></div>`;
  const notices = [...n.warnings];
  const unknown = n.findings?.filter(item => item.kind === 'unverified').length;
  if (unknown) notices.push('有 ' + unknown + ' 处引用暂无法核实，详见待核对列表。');
  if (n.reviewReason && notices.length && !notices.includes(n.reviewReason)) notices.unshift(n.reviewReason);
  if (n.status === 'draft') notices.unshift('草稿内容可能包含待评审建议，请核对实施状态。');
  return notices.length
    ? `<div class="banner amber smallBanner">${ic('flag')}<div>${notices.map((t) => `<div>${esc(t)}</div>`).join('')}</div></div>`
    : '';
}
function row(n, description = '', coverage = '') {
  return `<div class="item ${n.topic ? 'topitem' : 'filerow'}" data-note="${esc(n.path)}">${open(n.path, `<span class="${n.topic ? 'boxicon' : 'fileicon'} ${tone(n)}">${ic(glyph(n), n.topic ? 19 : 16)}</span><span class="itembody"><b>${esc(n.title)}</b><small>${esc(description || n.summary || n.path)}</small>${coverage ? '<small data-coverage>' + esc(coverage) + '</small>' : ''}</span>${stateTag(n)}<span class="sourceName">${esc(n.projects[0] || label(n))}${n.projects.length > 1 ? ' +' + (n.projects.length - 1) : ''}</span>`, 'rowbutton', n.path)}${icon('select', 'rightPanel', '查看关联 · ' + n.title, n.path, 'pick')}</div>`;
}
function brief(n, summary = true, end = '') {
  return open(
    n.path,
    `<span class="icn ${tone(n)}">${ic(glyph(n), 16)}</span><span class="itembody"><b>${esc(n.title)}</b>${summary ? `<small>${esc(n.summary || label(n))}</small>` : ''}</span>${n.historical ? tag('历史') : end || ic('right', 13)}`,
    'railLink',
    n.path
  );
}
function reference(ref, lib) {
  const { path, heading } = split(ref),
    n = lib.records.get(path);
  if (!n) return '';
  return `<div class="railSource"><div class="sourceLine">${open(ref, `<span class="icn ${tone(n)}">${ic(glyph(n), 16)}</span><span class="itembody"><b>${esc(heading || n.title)}</b><small>${esc(heading ? n.title : label(n))}${n.historical ? ' · 历史资料' : n.status === 'draft' ? ' · 草稿' : ''}</small></span>`, 'railLink', ref)}${button('preview', ic('unfold', 16), 'icon caret', '就地预览 · ' + (heading || n.title), ref).replace('<button ', '<button aria-expanded="false" ')}</div><div class="sourceExcerpt" hidden><div class="markdown"></div>${open(ref, '打开原文' + ic('right', 13), 'textLink')}</div></div>`;
}
function projectLinks(names) {
  return `<div class="projectLinks">${names.map((p) => link({ page: 'space', project: p }, ic('folder', 14) + esc(p), 'bare plainchip')).join('')}</div>`;
}
function panel(lib, focus, { locked, headingList, activePath, edgeMode, includePast }) {
  let html = `<header class="railHead"><b>${ic('link')}知识关联</b>${focus ? button('pin', ic(locked ? 'pin' : 'loc', 15) + (locked ? '已固定' : '跟随中'), 'pinbtn ' + (locked ? 'on' : ''), locked ? '取消固定，跟随当前资料' : '固定此资料') : ''}${icon('close-right', 'rightPanel', '收起关联', '', 'closeRel')}</header>`;
  if (!focus) return html + '<div class="empty">选择一份资料查看关联。</div>';
  const n = focus;
  const { incoming, outgoing } = lib.refsOf(n, includePast);
  const related = lib.relatedTo(n);
  const list = edgeMode === 'out' ? outgoing : incoming;
  const matches = headingList.filter((h) => h.level === 2 || h.level === 3);
  const outline =
    activePath === n.path && matches.length
      ? `<div class="miniOutline">${matches.map((h) => button('jump', esc(h.text), 'toSec level-' + h.level, h.text, h.id)).join('')}</div>`
      : '';
  html += `<div class="railScroll"><div class="railFocus"><div class="focusCap"><i class="dot ${tone(n)}"></i>${esc(label(n))}${n.status === 'draft' ? ' · 草稿' : ''}${n.historical ? ' · 历史' : ''}</div>
      ${activePath === n.path ? `<strong>${esc(n.title)}</strong>` : open(n.path, `<strong>${esc(n.title)}</strong>${ic('diag', 16)}`, 'focusLink')}${outline || (!activePath || activePath !== n.path ? `<p class="focusDesc">${esc(n.summary)}</p>` : '')}</div>`;
  const dates = [n.verifiedAt && '核验记录 ' + n.verifiedAt, n.reviewed && '上次回看 ' + n.reviewed].filter(
    Boolean
  );
  if (dates.length) html += '<p class="quiettxt">' + esc(dates.join(' · ')) + '</p>';
  if (n.kind === 'project') {
    const p = lib.projects.get(projectName(n));
    if (p)
      html += part(
        '项目空间',
        link({ page: 'space', project: p.name }, esc(p.name) + ic('diag', 13), 'projectLink blue')
      );
  } else if (lib.members(n).length)
    html += part(lib.members(n).length > 1 ? '共享项目' : '所属项目', projectLinks(lib.members(n)));
  if (n.warnings.length)
    html += part(
      '需要核对',
      `<div class="alert">${ic('flag', 16)}<div><strong>${esc(n.reviewReason || n.warnings[0])}</strong><p>${n.warnings
        .filter((s) => s !== (n.reviewReason || n.warnings[0]))
        .map(esc)
        .join(' · ')}</p>${button('review', ic('eye', 14) + ' 对照依据', 'textLink', '', n.path)}</div></div>`
    );
  html += part(
    '相关导读与资料',
    batch(related, (x) => brief(x), 3),
    related.length
  );
  html += part(
    '原文依据',
    batch(n.sources, (ref) => reference(ref, lib)),
    n.sources.length
  );
  const prior = new Set(n.supersedes);
  for (const doc of lib.records.values())
    if (
      doc.superseded_by.some((ref) => split(ref).path === n.path) &&
      !n.supersedes.some((ref) => split(ref).path === doc.path)
    )
      prior.add(doc.path);
  html += part(
    '本页替代的资料',
    batch([...prior], (ref) => reference(ref, lib))
  );
  const relevant = lib.active.filter(
    (x) =>
      x.path !== n.path &&
      (x.supersedes.some((r) => split(r).path === n.path) ||
        n.superseded_by.some((r) => split(r).path === x.path))
  );
  html += part(
    '后续资料',
    batch(relevant, (x) => brief(x))
  );
  if (n.historical) html += '<div class="banner amber">历史资料只用于追溯，使用时核对当前来源。</div>';
  const selector = (v, name, items) =>
    button('edge', `${name} ${items.length}`, 'tab ' + (edgeMode === v ? 'on' : ''), '', v);
  html += part(
    '笔记引用',
    `<div class="line wrap"><div class="tabs">${selector('in', '引用本页', incoming)}${selector('out', '本页指向', outgoing)}</div>${button('edge-past', '含历史', 'tab ' + (includePast ? 'on' : ''))}</div>
   <div class="edgelist">${batch(list, (item) => brief(item, false, incoming.includes(item) && outgoing.includes(item) ? tag('双向') : ''), 8) || '<p class="foot">此范围内没有匹配项。</p>'}</div><p class="foot">只显示知识目录内已解析的笔记关系。</p>`
  );
  return html + '</div>';
}

export {
  esc,
  button,
  icon,
  link,
  open,
  tag,
  tone,
  glyph,
  part,
  stateTag,
  noteWarning,
  row,
  brief,
  reference,
  projectLinks,
  panel,
};
