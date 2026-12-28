import { sourceCoverage, portfolioLabel, portfolioView, governanceProjects, reviewItems, reviewCounts, renderReview } from './knowledge-review.mjs';
import { ic, logo, cover } from './knowledge-icons.mjs';
import {
  buildLibrary,
  filtered,
  label,
  projectName,
  split,
  headingFor,
  sectionText,
  toURL,
  routeFrom,
} from './knowledge-model.mjs';
import {
  esc,
  button,
  icon,
  link,
  open,
  tag,
  tone,
  glyph,
  stateTag,
  noteWarning,
  row,
  reference,
  projectLinks,
  panel,
} from './knowledge-panel.mjs';

const $ = (s) => document.querySelector(s);
const main = $('#page'),
  left = $('#left'),
  right = $('#right'),
  bar = $('#bar'),
  desk = $('#workspace'),
  modal = $('#modal');
const pages = {
  home: '知识首页',
  space: '项目空间',
  topics: '所有主题',
  graph: '知识图谱',
  library: '资料库',
  history: '历史资料',
  review: '待核对',
  saved: '快捷访问',
  projects: '所有项目',
};
const groupTitle = {
  current: '全部',
  doc: '文档',
  plan: '方案',
  research: '调研',
  shared: '跨项目',
  unassigned: '未关联',
};
const dateLabel = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
const prettyDate = (n) => dateLabel.format(new Date(n.mtime));
const nav = (route, iconName, title, count = '') =>
  link(
    route,
    `${ic(iconName, 16)}<span class="cut">${esc(title)}</span>${count !== '' ? `<i class="counter">${count}</i>` : ''}`,
    `nav ${route.page === state.page ? 'active' : ''}`
  );
const pageLink = (page, title, opts = {}) =>
  link({ page, ...opts }, esc(title) + ic('right', 13), 'textLink');
const heading = (title, add = '') => `<div class="line heading"><h2>${esc(title)}</h2>${add}</div>`;
const block = (title, content, add = '') => `<section>${heading(title, add)}${content}</section>`;
const title = (t, caption, controls = '') =>
  `<div class="mainhead"><div><h1>${esc(t)}</h1><p>${esc(caption)}</p></div>${controls}</div>`;
const empty = (message) => `<div class="empty">${esc(message)}</div>`;
const list = (items, render, nothing = '当前范围内没有对应资料。') =>
  items.length ? `<div class="list">${items.map((n) => render(n)).join('')}</div>` : empty(nothing);
const dates = (n) => `${label(n)} · ${prettyDate(n)}`;
const notes = (rows) => list(rows, (n) => row(n, n.summary || dates(n),
  n.topic && !n.historical ? sourceCoverage(review, n.path, n.sourceCount).summary : ''));

const visitProject = (name) => ({ page: 'space', project: name });
let graph;
let library,
  state = routeFrom(location.search),
  selected = '',
  fixed = '',
  previousPage = 0,
  showPast = false,
  edgeMode = 'in',
  scrollTimer;
let review = { status: 'missing', items: [] };
let dataHealth,
  requestGeneration = 0,
  reader,
  reading,
  offset = 40,
  modalIndex = 0,
  alertTimeout;
const shortcuts = [];
let recent = [];
const expanded = new Set();
function readPref(k) {
  try {
    return localStorage.getItem('flowdesk.knowledge.' + k);
  } catch {
    return null;
  }
}
function savePref(k, s) {
  try {
    localStorage.setItem('flowdesk.knowledge.' + k, s);
  } catch {
    /* session-only preference */
  }
}
const savedTheme = readPref('theme');
document.documentElement.toggleAttribute(
  'data-dark',
  savedTheme ? savedTheme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
);
function notify(s) {
  const notice = $('#notice');
  notice.textContent = s;
  notice.classList.add('on');
  clearTimeout(alertTimeout);
  alertTimeout = setTimeout(() => notice.classList.remove('on'), 2400);
}
async function request(uri) {
  const response = await fetch(uri, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { Accept: 'application/json' },
  });
  if (response.status === 401) {
    location.replace('/pair?return=' + encodeURIComponent(location.pathname + location.search));
    throw Error('请重新配对。');
  }
  if (!response.ok)
    throw Error(
      response.status === 403
        ? '当前连接不能访问知识中心，请从本机工作台或已授权的作者入口打开。'
        : '来源不可读取或已经变化，请刷新目录。'
    );
  return response.json();
}
async function fetchNote(path) {
  const result = await request('/api/knowledge/note?' + new URLSearchParams({ path }));
  if (result?.path !== path || typeof result.html !== 'string' || !Array.isArray(result.headings))
    throw Error('原文来源无法核实。');
  return result;
}
function navPanel() {
  const y = left.scrollTop;
  const favorites = shortcuts.map((path) => library.records.get(path)).filter((n) => n && !n.historical);
  const leaf = (n) =>
    link(
      { path: n.path },
      ic(n.topic ? 'book' : 'mark', 15) + `<span class="cut">${esc(n.title)}</span>`,
      'nav' + (state.path === n.path ? ' active' : ''),
      n.title
    );
  const activeProject = state.project || library.records.get(state.path)?.projects[0];
  const menu = library.indexed.slice(0, 8);
  if (activeProject && !menu.some((p) => p.name === activeProject) && library.projects.has(activeProject))
    menu.push(library.projects.get(activeProject));
  left.innerHTML = `<a href="/" class="brand" title="返回 FlowDesk 工作台">${logo}<b>FlowDesk</b><span>知识库</span></a>
  ${button('search', ic('search', 16) + '<span>搜索知识</span><kbd>⌘ K</kbd>', 'finder')}
  <div class="group">${nav({ page: 'home' }, 'home', '知识首页')}${nav({ page: 'topics' }, 'layers', '所有主题')}${nav({ page: 'graph' }, 'graph', '知识图谱')}${nav({ page: 'library' }, 'stack', '资料库')}${nav({ page: 'review' }, 'flag', '待核对', reviewCounts(review.items, library.pending).total)}${nav({ page: 'history' }, 'archive', '历史资料')}</div>
  <div class="group"><div class="navlabel">${pageLink('projects', '项目空间')}</div>
  ${menu
    .map(
      (
        p,
        i
      ) => `<div class="project-nav">${link(visitProject(p.name), `<i class="dot ${i % 2 ? 'violet' : 'green'}"></i><span class="cut">${esc(p.name)}</span>`, 'nav' + (p.name === activeProject ? ' projectActive' : ''), p.name)}
  ${p.topics.length ? icon('fold', expanded.has(p.name) ? 'unfold' : 'right', (expanded.has(p.name) ? '收起' : '展开') + p.name, p.name, 'fold') : ''}</div>
  ${expanded.has(p.name) ? `<div class="tree">${p.topics.slice(0, 6).map(leaf).join('')}${p.topics.length > 6 ? pageLink('space', '查看全部', { project: p.name }) : ''}</div>` : ''}`
    )
    .join('')}
  ${library.indexed.length > 8 ? pageLink('projects', '全部项目') : ''}</div>
  <div class="group"><div class="navlabel">${pageLink('saved', '快捷访问')}</div>${favorites.slice(0, 5).map(leaf).join('') || '<p class="quiet">阅读时可将资料加入快捷访问。</p>'}</div>
  ${
    recent.some((p) => p !== state.path && library.records.has(p))
      ? `<div class="group"><div class="navlabel">最近阅读</div>${recent
          .filter((p) => p !== state.path)
          .map((p) => library.records.get(p))
          .filter(Boolean)
          .slice(0, 4)
          .map(leaf)
          .join('')}</div>`
      : ''
  }
  <div class="grow"></div><div class="bottomnav"><a href="/#/doc-hub" class="nav">${ic('folderOpen', 16)}文档中心与图集</a><a href="/" class="nav">${ic('back', 16)}返回工作台</a><div class="footrow">${ic('book', 14)}只读浏览</div></div>`;
  left.scrollTop = y;
}
function top() {
  const n = library.records.get(state.path);
  const trail = [link({ page: 'home' }, '知识库', 'crumb')];
  const p = state.project || n?.projects[0];
  if (p && state.page !== 'space' && library.projects.has(p))
    trail.push(link(visitProject(p), esc(p), 'crumb'));
  const here = n?.title || (state.page === 'space' ? state.project : pages[state.page]) || '来源资料';
  document.title = here + ' · FlowDesk';
  trail.push(`<b class="cut">${esc(here)}</b>`);
  const graphLink = n || state.page === 'space' ? link(n
    ? { page: 'graph', root: n.path, depth: '1', flags: n.historical ? 'history' : '' }
    : { page: 'graph', project: state.project, mode: 'project' },
    ic('graph') + '<span>图谱</span>', 'icon kg-shortcut', n ? '查看局部图谱' : '查看项目图谱') : '';
  bar.innerHTML = `<div class="icons">${button('left', ic('panel', 17) + '<span>导航</span>', 'icon navtoggle', '知识导航')}${button('back', ic('left'), 'icon', '后退').replace('<button ', '<button ' + (!history.state?.seq ? 'disabled ' : ''))}${button('next', ic('right'), 'icon', '前进').replace('<button ', '<button ' + (history.state?.seq >= previousPage ? 'disabled ' : ''))}</div>
    <div class="crumbs">${trail.join(ic('right', 12))}</div>
    <div class="icons">${icon('search', 'search', '搜索知识', '', 'tinysearch')}${n ? icon('save', 'mark', shortcuts.includes(n.path) ? '从本次快捷访问移除' : '加入本次快捷访问', n.path, shortcuts.includes(n.path) ? 'marked' : '') : ''}
    ${graphLink}${icon('refresh', 'rotate', '刷新知识目录')}${icon('theme', document.documentElement.hasAttribute('data-dark') ? 'sun' : 'moon', '切换明暗主题')}
    ${button('right', ic('rightPanel', 17) + '<span>关联</span>', 'icon paneltoggle vis', '知识关联')}</div>`;
}
function card(p, i) {
  const green = i % 2 === 0;
  return link(
    visitProject(p.name),
    cover(green ? 'field' : 'layers') +
      `<span class="cardname">${ic(green ? 'leaf' : 'layers', 21)}<span class="cut">${esc(p.name)}</span></span>
    <span class="carddesc">${esc(p.card?.summary || p.docs[0]?.title || '查看项目卡')}</span>
    <span class="cardnum">${p.topics.length} 篇导读 <i>·</i> ${p.docs.length} 份资料 ${ic('arrow', 15)}</span>`,
    'pcard ' + (green ? 'green' : 'violet'),
    p.name
  );
}
function recommendations(project) {
  const docs = project?.docs || library.current;
  const pool = docs.some((d) => d.topic) ? docs.filter((n) => n.topic) : docs;
  return library.recommended(pool);
}
function feed(rows) {
  const result = filtered(rows, state.query);
  return (
    notes(result.slice(0, offset)) +
    (result.length > offset
      ? button('more', `继续显示 · 还有 ${result.length - offset} 份`, 'toolbtn full')
      : '')
  );
}
function home() {
  const priority = library.indexed.filter((p) => p.docs.length).slice(0, 2);
  const groups = [['', '全部'], ...priority.map((p) => [p.name, p.name])];
  const picks = recommendations(library.projects.get(state.project));
  return (
    title(
      '知识首页',
      `${library.indexed.length} 个项目 · ${library.topics.length} 篇主题导读 · ${library.current.length} 份当前资料`,
      button('search', ic('search', 15) + '查找资料', 'toolbtn mainsearch')
    ) +
    (priority.length
      ? `<div class="projects">${priority.map(card).join('')}</div>${library.indexed.length > 2 ? pageLink('projects', '全部项目') : ''}`
      : '') +
    block(
      picks.some((d) => d.topic) ? '按问题阅读' : '常用资料',
      notes(picks.slice(0, 5)) +
        pageLink(picks.some((n) => n.topic) ? 'topics' : 'library', '查看全部', { project: state.project }),
      tabs('project', groups)
    ) +
    block(
      '最近维护',
      list(library.current.slice(0, 6), (d) => row(d, dates(d))),
      pageLink('library', '查看资料库')
    )
  );
}
function tabs(key, options, defaultKey = '') {
  return `<div class="tabs">${options.map(([k, t]) => link({ ...state, [key]: k }, esc(t), 'tab ' + ((state[key] || defaultKey) === k ? 'on' : ''))).join('')}</div>`;
}
function projectScope() {
  const card = library.projects.get(state.project)?.card;
  if (state.page !== 'space' || !card?.portfolio) return;
  const scope = card.portfolio;
  const combined = !!state.combined && scope.members.length > 0;
  const { docs, items } = portfolioView(scope, combined,
    library.current.map(note => ({ path: note.path, projects: library.members(note) })), review);
  const paths = new Set(docs.map(doc => doc.path));
  const pending = library.pending.filter(note => paths.has(note.path))
    .map(note => ({ ...note, projects: library.members(note) }));
  return { scope, combined, items, pending, paths };
}

function portfolioHeader({ scope, combined }) {
  const buttons = scope.members.length ? tabs('combined', [[false, '本项目'], [true, '项目组合']], combined) : '';
  const group = (title, names) => names.length ? `<div class="projectLinks">${title} · ${names.map(name =>
    link(visitProject(name), esc(name), 'bare plainchip')).join('')}</div>` : '';
  return `${buttons ? `<div class="project-tabs">${buttons}</div>` : ''}
    <div class="portfolioSources">${group('直接成员', scope.members)}${group('参考项目（不汇总）', scope.references)}
    ${scope.rules.map(ref => `<div class="projectLinks">共享规则来源 · ${open(ref, esc(ref.slice('Notes/Projects/'.length).replace('.md#', ' › ')), 'bare plainchip')}</div>`).join('')}
    ${scope.warnings.length ? `<div class="banner amber">${scope.warnings.map(esc).join('；')}</div>` : ''}</div>`;
}

function projectPage() {
  let p = library.projects.get(state.project);
  if (!p) return recover('项目不存在或已移出当前范围。');
  const view = projectScope();
  if (view?.combined) {
    const docs = library.current.filter(doc => view.paths.has(doc.path));
    p = { ...p, docs, topics: docs.filter(doc => doc.topic) };
  }
  const pending = view?.pending ?? reviewDocuments(p.name);
  const section = state.category || (p.topics.length ? 'topics' : 'docs');
  const secondary =
    section === 'review' ? '<div id="wiki-review"></div>' : feed(section === 'topics' ? p.topics : p.docs);
  const green = library.indexed.indexOf(library.projects.get(p.name)) % 2 === 0;
  return `<div class="projectHero ${green ? 'green' : 'violet'}">${cover(green ? 'field' : 'layers')}<div class="kicker">${ic('folder', 16)}${portfolioLabel(view?.scope) || '项目空间'}</div><h1>${esc(p.name)}</h1><p>${esc(p.card?.summary || `${p.docs.length} 份关联资料`)}</p></div>
   ${view ? portfolioHeader(view) : ''}<div class="project-tabs">${tabs(
     'category',
     [
       ['topics', '主题导读 ' + p.topics.length],
       ['docs', '资料 ' + p.docs.length],
       ['review', '待核对 ' + reviewCounts(view?.items ?? reviewItems(review, p.name), pending).total],
     ],
     section
   )}${p.card ? open(p.card.path, '项目卡' + ic('right', 15), 'textLink') : ''}</div>
   ${p.ambiguous ? '<p class="banner amber">同名项目卡存在歧义，请先在资料库核实来源路径。</p>' : ''}
   ${section === 'topics' && !p.topics.length ? '<p class="foot">暂未维护主题导读，已有资料仍可直接查阅。</p>' : ''}${secondary}
   ${p.related.size ? block('关联工程', projectLinks([...p.related].map(projectName))) : ''}`;
}
function reviewDocuments(project, query = '') {
  const rows = library.pending.filter(n => !project || library.members(n).includes(project));
  const scoped = state.page === 'review' ? filterCollection(rows) : rows;
  return filtered(scoped.map(n => ({ ...n, projects: library.members(n) })), query);
}
function projectSelector() {
  const names = new Set(library.indexed.map(p => p.name));
  if (state.page === 'review') {
    for (const name of governanceProjects(review)) names.add(name);
    for (const item of review.items) for (const name of item.subjects ?? [item.project]) names.add(name);
  }
  return `<select id="project-select" aria-label="按项目筛选" class="jump"><option value="">全部项目</option>${[...names].map((name) => `<option ${state.project === name ? 'selected' : ''} value="${esc(name)}">${esc(name)}</option>`).join('')}</select>`;
}
function filterCollection(rows) {
  if (state.tag) rows = rows.filter(n => n.tags.includes(state.tag));
  if (state.category === 'shared') return rows.filter(n => library.members(n).length > 1);
  if (state.category === 'unassigned') return rows.filter(n => !library.members(n).length);
  if (state.category && state.category !== 'current') return rows.filter(n => n.kind === state.category);
  return rows;
}
function collection() {
  let rows;
  switch (state.page) {
    case 'saved':
      rows = shortcuts.map((p) => library.records.get(p)).filter((n) => n && !n.historical);
      break;
    case 'history':
      rows = library.history;
      break;
    case 'topics':
      rows = library.topics;
      break;
    default:
      rows = library.current;
  }
  if (state.project) rows = rows.filter((n) => library.members(n).includes(state.project));
  rows = filterCollection(rows);
  const desc = {
    saved: '本次快捷访问只保存在当前标签页，刷新目录不会写入文档。',
    history: '保留已归档和已被替代的资料，使用前请核对适用范围。',
    review: '按来源查看知识变化和引用问题，展开详情核对具体依据。',
    topics: '主题导读按具体问题组织，点击标题查看正文和依据。',
  };
  let markup = title(
    pages[state.page],
    desc[state.page] || '浏览当前文档、方案和调研。图集与评审仍在文档中心。',
    projectSelector()
  );
  if (state.page === 'library')
    markup += `<div class="project-tabs">${tabs('category', Object.entries(groupTitle), 'current')}</div>`;
  if (state.tag) markup += link({ ...state, tag: '' }, '#' + esc(state.tag) + ' ×', 'toolbtn');
  const total = state.page === 'review'
    ? reviewCounts(reviewItems(review, state.project, state.query), reviewDocuments(state.project, state.query)).total
    : filtered(rows, state.query).length;
  markup += `<form class="librarySearch"><input type="search" name="query" placeholder="标题、摘要、标签或项目" aria-label="在列表内搜索" value="${esc(state.query)}">${button('filter', '筛选', 'toolbtn')}${state.query ? link({ ...state, query: '' }, '清除', 'bare') : ''}<small>${total} ${state.page === 'review' ? '项' : '份'}</small></form>`;
  if (state.page === 'review') return markup + '<div id="wiki-review"></div>';
  if (state.page === 'topics' && !library.topics.length)
    return (
      markup +
      `<p class="banner">当前库还没有主题导读。可先按项目查阅现有资料，获得授权后再从资料中整理可复用的导读。</p>` +
      pageLink('library', '打开资料库')
    );
  return markup + feed(rows);
}
function indexPage() {
  switch (state.page) {
    case 'home':
      return home();
    case 'projects':
      return (
        title('项目空间', '查看每个项目的主题、资料与核对提示。') +
        `<div class="projects">${library.indexed.map(card).join('')}</div>`
      );
    case 'space':
      return projectPage();
    default:
      return collection();
  }
}
function recover(message) {
  return `<div class="banner amber">${esc(message)}</div><div class="line">${button('refresh', '重新读取', 'toolbtn')}${pageLink('home', '返回知识首页')}</div>`;
}
function previewContext() {
  const project = library.projects.get(state.project);
  const focus =
    library.records.get(fixed) || library.records.get(selected) || library.records.get(state.path);
  if (focus) return focus;
  if (state.page === 'space' && project?.card) return project.card;
  const first = [...main.querySelectorAll('[data-note]')].find(row => !row.closest('[hidden]'))?.dataset.note;
  if (first) return library.records.get(first);
  if (state.page === 'home' || state.page === 'space') return recommendations(project)[0] || project?.card;
  return null;
}
function renderPanel(restore = false) {
  const previous = right.querySelector('.railScroll')?.scrollTop || 0;
  const focus = previewContext();
  const range = focus && focus.path === reading?.path ? reading.headings : [];
  const keep = restore && right.dataset.focus === focus?.path;
  const openSources = new Map();
  if (keep)
    for (const node of right.querySelectorAll('.railSource')) {
      const toggle = node.querySelector('[aria-expanded="true"]');
      if (toggle) openSources.set(toggle.dataset.value, node);
    }
  right.dataset.focus = focus?.path || '';
  right.innerHTML = panel(library, focus, {
    locked: !!fixed,
    headingList: range,
    activePath: state.path,
    edgeMode,
    includePast: showPast,
  });
  if (keep) {
    for (const node of right.querySelectorAll('.railSource')) {
      const old = openSources.get(node.querySelector('[data-action=preview]')?.dataset.value);
      if (old) node.replaceWith(old);
    }
    const rail = right.querySelector('.railScroll');
    if (rail) rail.scrollTop = previous;
  }
  for (const item of main.querySelectorAll('[data-note]')) {
    item.classList.toggle('highlight', item.dataset.note === focus?.path);
    item.querySelector('.pick')?.classList.toggle('chosen', item.dataset.note === focus?.path);
  }
  syncOutline();
}
function syncOutline() {
  const active = main.getBoundingClientRect().top + 116;
  let key = '';
  for (const h of main.querySelectorAll('.markdown h2,.markdown h3')) {
    if (h.getBoundingClientRect().top > active) break;
    key = h.id;
  }
  for (const el of right.querySelectorAll('.toSec')) el.classList.toggle('active', el.dataset.value === key);
}
function reviewPane(n) {
  const sources = n.sources.map((ref) => reference(ref, library)).join('');
  return `<section class="reviewDetail"><div class="line"><h2>对照依据</h2>${pageLink('review', '待核对列表')}</div>
    ${noteWarning(n)}
    ${sources || '<p>未找到可直接定位的依据。请查看下方正文和笔记引用。</p>'}
    <div class="line"><small>此处只读，查看原文不会改变核对状态。</small>${open(n.path, '回到阅读', 'textLink')}</div></section>`;
}
function coverageInfo(n) {
  const { summary, details } = sourceCoverage(review, n.path, n.sourceCount);
  if (!details.length) return esc(summary);
  return `<details><summary>${esc(summary)}</summary>
    ${details.map(text => '<div>' + esc(text) + '</div>').join('')}
    登记只反映复审时的范围。来源或内容可能已变，请按原组复核。</details>`;
}

function readPane(doc, n) {
  const intro = doc.headings[0]?.level === 1 ? doc.headings[0] : null;
  const html = `<div class="line gap wrap">${tag(label(n), tone(n))}${stateTag(n)}
   <span class="quiettxt">修改于 ${prettyDate(n)}</span>${button('copy', ic('link', 13) + '复制引用', 'bare')}</div>
   ${intro ? '' : `<h1 class="readTitle">${esc(n.title)}</h1>`}
   <div class="sourcepath">${ic('file', 14)}<span>${esc(n.path)}</span></div>
   ${!n.historical && n.kind !== 'project' && (n.topic || n.sourceCount !== 0)
     ? `<div id="source-coverage" class="quiettxt">${coverageInfo(n)}</div>` : ''}
   ${state.category === 'review' ? reviewPane(n) : noteWarning(n)}
   ${library.members(n).length ? projectLinks(library.members(n)) : ''}
   <article class="reading"><div class="markdown">${doc.html}</div></article>
   ${n.sources.length && state.category !== 'review' ? block('原文依据', n.sources.map((ref) => reference(ref, library)).join('')) : ''}
   ${
     n.related.length
       ? block(
           '接着阅读',
           list(
             n.related.map((r) => library.records.get(split(r).path)).filter((d) => d && !d.historical),
             (d) => row(d)
           )
         )
       : ''
   }`;
  return html;
}
function jump(id) {
  const target = document.getElementById(id);
  if (!target || !main.contains(target)) return;
  main.scrollTop += target.getBoundingClientRect().top - main.getBoundingClientRect().top - 24;
  target.classList.remove('pulse');
  requestAnimationFrame(() => target.classList.add('pulse'));
}
function renderNote(doc, n, restore) {
  reading = doc;
  recent.unshift(n.path);
  recent = [...new Set(recent)].slice(0, 8);
  navPanel();
  main.querySelector('.paper').innerHTML =
    (dataHealth?.status !== 'ok' ? '<p class="banner amber">目录不完整，请核对来源范围。</p>' : '') +
    readPane(doc, n);
  if (state.heading) {
    const header = headingFor(doc.headings, state.heading);
    if (header) jump(header.id);
    else
      main
        .querySelector('.reading')
        .insertAdjacentHTML(
          'beforebegin',
          '<p class="banner amber">此章节无法唯一定位，已保留完整正文。</p>'
        );
  }
  if (restore) main.scrollTop = restore;
  renderPanel(!!fixed);
}
function render(restore = 0) {
  const gen = ++requestGeneration;
  graph?.destroy();
  graph = null;
  desk.classList.remove('kg-wide');
  delete desk.dataset.drawer;
  selected = '';
  reading = null;
  if (!fixed) {
    edgeMode = 'in';
    showPast = false;
  }
  navPanel();
  top();
  const n = library.records.get(state.path);
  const sourceBadge =
    dataHealth?.status !== 'ok'
      ? `<div class="banner amber">${esc(dataHealth?.detail || '部分来源不可用，请核对范围。')}</div>`
      : '';
  if (state.page === 'graph') {
    main.innerHTML = empty('正在准备图谱…');
    right.replaceChildren();
    import('./knowledge-graph.mjs').then(({ mountGraph }) => {
      if (gen !== requestGeneration) return;
      graph = mountGraph({ main, right, desk, library, state, review, notify, sourceBadge,
        pushGraph(route, snapshot) {
          const seq = (history.state?.seq || 0) + 1;
          previousPage = seq;
          history.pushState({ seq, graph: snapshot }, '', toURL(route));
          navPanel();
          top();
        },
        changed() { navPanel(); top(); } });
    }).catch(() => {
      if (gen === requestGeneration) main.innerHTML = empty('图谱暂不可用，请刷新目录重试。') + pageLink('library', '打开资料库');
    });
    return;
  }
  main.innerHTML = `<div class="paper">${sourceBadge}${state.page === 'note' ? (n ? '<p class="empty">正在读取原文…</p>' : recover('未在知识目录中找到这份资料。')) : indexPage()}</div>`;
  const slot = main.querySelector('#wiki-review');
  const scope = slot && projectScope();
  if (slot) renderReview(slot, review, scope?.items ?? reviewItems(review, state.project, state.query), {
    project: state.project,
    members: scope?.combined ? scope.scope.members : undefined,
    query: state.query,
    documents: scope?.pending ?? reviewDocuments(state.project, state.query),
    openDocument: path => navigate({ path, category: 'review' }),
    activeBucket: history.state?.reviewBucket,
    selectBucket: reviewBucket => {
      history.replaceState({ ...history.state, reviewBucket }, '', location.href);
      renderPanel();
    },
    canOpen: ref => library.records.has(split(ref).path),
    open: ref => navigate(split(ref)),
    notify,
  });
  main.scrollTop = restore;
  renderPanel(!!fixed);
  if (state.page !== 'note' || !n) return;
  fetchNote(n.path)
    .then((doc) => {
      if (gen !== requestGeneration) return;
      if (doc.revision !== n.revision)
        throw Error('目录生成后这份笔记有更新。请刷新目录后再查看最新正文与关联。');
      renderNote(doc, n, restore);
    })
    .catch((error) => {
      if (gen === requestGeneration) main.querySelector('.paper').innerHTML = recover(error.message);
    });
}
function savePosition() {
  history.replaceState({ ...history.state, top: main.scrollTop, limit: offset }, '', location.href);
}
function navigate(route) {
  graph?.rememberReading();
  clearTimeout(scrollTimer);
  savePosition();
  const seq = (history.state?.seq || 0) + 1;
  previousPage = seq;
  history.pushState({ seq }, '', toURL(route));
  state = routeFrom(location.search);
  offset = 40;
  render();
}
function switchDrawer(side) {
  const compact = innerWidth <= (side === 'left' ? 870 : 1000);
  if (desk.classList.contains('kg-wide')) {
    desk.classList.remove('kg-wide', 'no-' + side);
    if (!compact) return;
  }
  if (compact) {
    desk.classList.remove('no-' + side);
    if (desk.dataset.drawer === side) delete desk.dataset.drawer;
    else desk.dataset.drawer = side;
  } else desk.classList.toggle('no-' + side);
  top();
}
async function preview(b, ref) {
  const restoring = b.dataset.restoring === 'true';
  const previewTop = Number(b.dataset.previewTop) || 0;
  const box = b.closest('.railSource').querySelector('.sourceExcerpt');
  box.hidden = !box.hidden;
  b.setAttribute('aria-expanded', String(!box.hidden));
  if (box.hidden) return;
  const info = box.querySelector('.markdown');
  info.textContent = '正在读取…';
  const { path, heading } = split(ref);
  try {
    const doc = await fetchNote(path);
    if (doc.revision !== library.records.get(path)?.revision) throw Error('来源已更改，请刷新目录后核对。');
    if (!box.isConnected || box.hidden) return;
    const txt = sectionText(doc, heading, (html) => {
      const div = document.createElement('div');
      div.innerHTML = html;
      return div;
    });
    const excerpt = b.closest('.kg-section') ? txt?.replace(/\n{3,}/gu, '\n\n') : txt;
    info.textContent = txt === null ? '未能唯一定位章节，请打开原文核对。' : excerpt || '本节暂无内容。';
    if (restoring) info.scrollTop = previewTop;
  } catch (e) {
    info.textContent = e.message;
  }
  if (!restoring && box.isConnected && !box.hidden) b.closest('.railSource').scrollIntoView({ block: 'nearest' });
}
function search() {
  const input = `<div class="line dialogHead"><h2 id="searchTitle">搜索知识</h2>${icon('closeModal', 'cross', '关闭')}</div>
   <div class="searchbar">${ic('search', 20)}<input type="search" placeholder="标题、摘要、项目、标签" aria-label="搜索知识"><kbd>Esc</kbd></div><div id="hits"></div><div class="hintBar">↑ ↓ 选择　↵ 打开</div>`;
  modal.innerHTML = input;
  modal.showModal();
  const field = modal.querySelector('input');
  const list = () => {
    const matches = filtered(library.active, field.value).slice(0, 40);
    $('#hits').innerHTML =
      matches
        .map((n, i) =>
          open(
            n.path,
            ic(glyph(n)) + `<span class="cut">${esc(n.title)}</span><small>${label(n)}</small>`,
            'menuItem result ' + (i ? '' : 'current')
          )
        )
        .join('') || empty('没有匹配项，历史资料请进入历史视图查询。');
    modalIndex = 0;
  };
  field.oninput = list;
  field.onkeydown = (e) => {
    if (e.isComposing) return;
    const items = modal.querySelectorAll('.result');
    if (!items.length) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      items[modalIndex].click();
    } else if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      items[modalIndex].classList.remove('current');
      modalIndex = (modalIndex + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      items[modalIndex].classList.add('current');
      items[modalIndex].scrollIntoView({ block: 'nearest' });
    }
  };
  list();
  field.focus();
}
function run(action, v, b) {
  switch (action) {
    case 'back':
      history.back();
      break;
    case 'next':
      history.forward();
      break;
    case 'theme': {
      const dark = document.documentElement.toggleAttribute('data-dark');
      savePref('theme', dark ? 'dark' : 'light');
      graph?.theme();
      top();
      break;
    }
    case 'left':
    case 'right':
      switchDrawer(action);
      break;
    case 'dismiss':
      delete desk.dataset.drawer;
      break;
    case 'close-right':
      if (innerWidth <= 1000) delete desk.dataset.drawer;
      else desk.classList.add('no-right');
      break;
    case 'search':
      search();
      break;
    case 'closeModal':
      modal.close();
      break;
    case 'refresh':
      void load(true);
      break;
    case 'save': {
      if (shortcuts.includes(v)) shortcuts.splice(shortcuts.indexOf(v), 1);
      else shortcuts.unshift(v);
      notify('本次快捷访问已更新');
      top();
      navPanel();
      break;
    }
    case 'fold':
      expanded.has(v) ? expanded.delete(v) : expanded.add(v);
      navPanel();
      break;
    case 'select': {
      if (!fixed) {
        selected = v;
        edgeMode = 'in';
        renderPanel();
      } else notify('右栏已固定，取消固定后可切换资料。');
      if (innerWidth <= 1000) switchDrawer('right');
      else desk.classList.remove('no-right');
      break;
    }
    case 'pin':
      fixed = fixed ? '' : previewContext()?.path;
      renderPanel(true);
      notify(fixed ? '已固定当前资料' : '已恢复跟随');
      break;
    case 'preview':
      void preview(b, v);
      break;
    case 'edge':
      edgeMode = v;
      renderPanel(true);
      break;
    case 'edge-past':
      showPast = !showPast;
      renderPanel(true);
      break;
    case 'review':
      navigate({ path: v, category: 'review' });
      break;
    case 'jump':
      jump(v);
      delete desk.dataset.drawer;
      break;
    case 'more': {
      const top = main.scrollTop;
      offset += 40;
      render(top);
      break;
    }
    case 'filter':
      navigate({ ...state, query: main.querySelector('[name=query]').value.trim() });
      break;
    case 'copy': {
      const value = `[[${state.path.slice(0, -3)}${state.heading ? '#' + state.heading : ''}]]`;
      navigator.clipboard?.writeText(value).then(
        () => notify('已复制引用'),
        () => notify(value)
      ) ?? notify(value);
      break;
    }
  }
}
function boot() {
  document.addEventListener('click', (e) => {
    const target = e.target.closest('button[data-action],#scrim');
    if (target) {
      run(target.id === 'scrim' ? 'dismiss' : target.dataset.action, target.dataset.value, target);
      return;
    }
    const a = e.target.closest('a[data-visit],a[data-knowledge-path]');
    if (!a || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    if (modal.open) modal.close();
    if (a.dataset.knowledgePath)
      navigate({ path: a.dataset.knowledgePath, heading: a.dataset.knowledgeHeading });
    else navigate(routeFrom(new URL(a.href).search));
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'project-select') navigate({ ...state, project: e.target.value });
  });
  document.addEventListener('submit', (e) => {
    if (e.target.matches('.librarySearch')) {
      e.preventDefault();
      run('filter');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      delete desk.dataset.drawer;
      desk.classList.remove('kg-wide');
      return;
    }
    if (graph && e.key === '/' && !modal.open && !e.target.matches('input,textarea,select')) {
      e.preventDefault();
      main.querySelector('.kg-search input').focus();
      return;
    }
    if (
      !modal.open &&
      library &&
      ((e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) ||
        (e.key === '/' && !e.target.matches('input,textarea,select')))
    ) {
      e.preventDefault();
      search();
    }
  });
  main.addEventListener(
    'scroll',
    () => {
      syncOutline();
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(savePosition, 100);
    },
    { passive: true }
  );
  window.addEventListener('popstate', () => {
    clearTimeout(scrollTimer);
    modal.close();
    state = routeFrom(location.search);
    offset = history.state?.limit || 40;
    if (library) render(history.state?.top || 0);
  });
  window.addEventListener('resize', () => {
    delete desk.dataset.drawer;
    desk.style.removeProperty('--left');
    desk.style.removeProperty('--right');
  });
  for (const [side, id, el, other] of [
    ['left', '#splitL', left, right],
    ['right', '#splitR', right, left],
  ]) {
    const handle = $(id);
    const resize = (n) => {
      const lo = side === 'left' ? 186 : 280,
        hi = Math.max(lo, Math.min(side === 'left' ? 320 : 472, innerWidth - other.clientWidth - 505));
      const width = Math.max(lo, Math.min(hi, n));
      desk.style.setProperty('--' + side, width + 'px');
      handle.setAttribute('aria-valuenow', String(width));
    };
    handle.ondblclick = () => desk.style.removeProperty('--' + side);
    handle.onpointerdown = (e) => {
      if (e.button === 0) {
        handle.setPointerCapture(e.pointerId);
        e.preventDefault();
      }
    };
    handle.onpointermove = (e) => {
      if (handle.hasPointerCapture(e.pointerId)) resize(side === 'left' ? e.clientX : innerWidth - e.clientX);
    };
    handle.onkeydown = (e) => {
      if (e.key === 'Enter') handle.ondblclick();
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        resize(el.offsetWidth + (e.key === 'ArrowLeft' ? -10 : 10) * (side === 'left' ? 1 : -1));
      }
    };
  }
}
let loadId = 0;
async function load(refresh = false) {
  const generation = ++loadId;
  try {
    const data = await request('/api/knowledge' + (refresh ? '?refresh=1' : ''));
    if (generation !== loadId) return;
    if (!Array.isArray(data?.documents) || data.source?.status === 'unavailable')
      throw Error('知识来源不可用，请检查笔记目录。');
    library = buildLibrary(data.documents);
    const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
    review = { status: local ? 'loading' : 'remote', items: [] };
    dataHealth = data.source;
    right.replaceChildren();
    if (fixed && !library.records.has(fixed)) fixed = '';
    render(refresh ? main.scrollTop : 0);
    if (refresh) notify('目录已刷新');
    // Reading the optional local report cannot block the directory or the Markdown reader.
    if (local) {
      const report = await request('/api/knowledge/review').catch(() => ({ status: 'unavailable', items: [] }));
      if (generation !== loadId) return;
      review = report;
      graph?.setReview(report);
      if (state.page === 'review' || state.page === 'space') render(main.scrollTop);
      else {
        navPanel();
        // Update late reports without refetching the note or disturbing selection.
        const info = main.querySelector('#source-coverage');
        if (info && state.page === 'note' && library.records.has(state.path)) info.innerHTML = coverageInfo(library.records.get(state.path));
        for (const node of main.querySelectorAll('[data-note] [data-coverage]')) {
          const note = library.records.get(node.closest('[data-note]').dataset.note);
          if (note) node.textContent = sourceCoverage(review, note.path, note.sourceCount).summary;
        }
      }
    }
  } catch (error) {
    if (generation !== loadId) return;
    requestGeneration++;
    graph?.destroy();
    graph = null;
    desk.classList.remove('kg-wide');
    left.replaceChildren();
    bar.replaceChildren();
    right.replaceChildren();
    modal.close();
    library = null;
    main.innerHTML = `<div class="paper">${recover(error.message)}<a class="toolbtn" href="/">返回工作台</a></div>`;
  }
}
history.replaceState({ seq: 0, ...(state.page === 'graph' && { graph: history.state?.graph }) }, '', location.href);
boot();
void load();
