import { buildGraph, candidatesByPath } from './knowledge-graph-model.mjs';
import { createScene } from './knowledge-graph-scene.mjs';
import { ic } from './knowledge-icons.mjs';
import { esc, icon, link, open, tag, reference, projectLinks, noteWarning } from './knowledge-panel.mjs';
import { filtered, split, toURL } from './knowledge-model.mjs';
import { reviewPrompt } from './knowledge-review.mjs';

const types = { project: '项目', engineering: '工程', topic: '主题', doc: '文档', plan: '方案', research: '调研' };
const modes = { project: '项目', knowledge: '知识', impact: '影响' };
const checks = { pendingOnly: '只看待核对资料', orphans: '只看孤立节点', history: '包含历史资料' };
const meanings = {
  component: ['包含工程', '所属产品'], membership: ['项目资料', '所属项目'],
  reference: ['参考项目', '参考了本项目'], rule: ['共享规则', '使用此规则'],
  source: ['引用依据', '以此为依据'], link: ['文中链接', '链接到这里'],
  related: ['延伸阅读', '相关资料'], supersedes: ['取代旧版', '替代本篇'],
};
const keyOf = (n, e) => e.source === n.id ? e.target : e.source;
const action = (key, content, title, value = '', cls = '') =>
  '<button type="button" class="' + cls + '" data-kg="' + key + '" data-ref="' + esc(value) +
  '" aria-label="' + esc(title) + '" title="' + esc(title) + '">' + content + '</button>';
const dot = type => '<i class="kg-dot kg-' + type + '"></i>';
const line = (n, detail = '') => action('locate', dot(n.historical ? 'history' : n.kind) +
  '<span class="cut">' + esc(n.title) + '</span><small>' + esc(n.contextOnly ? (n.relation === 'root' ? '影响源' : '路径节点') : detail) + '</small>',
  n.title + ' · ' + n.id, n.id, 'kg-row');
const section = (title, body, count = '') => body ? '<section class="part" data-group="' + esc(title) + '"><div class="line eyebrow"><h3>' +
  title + '</h3><span>' + count + '</span></div>' + body + '</section>' : '';

function controls(library) {
  return '<div class="kg-tools"><div class="kg-modes" aria-label="图谱视图">' +
    Object.entries(modes).map(([key, label]) => action('mode', label, label + '图谱', key)).join('') +
    '</div><select class="kg-project" aria-label="图谱项目范围"><option value="">全部项目</option>' +
    library.indexed.map(p => '<option value="' + esc(p.name) + '">' + esc(p.name) + '</option>').join('') +
    '</select><div class="kg-search">' + ic('search', 16) +
    '<input aria-label="搜索图谱节点" placeholder="查找节点" autocomplete="off" type="search">' +
    '<div class="kg-hits" hidden></div></div><div class="kg-filters">' +
    action('filters', ic('layers') + '<span>筛选</span>', '筛选与显示', '', 'kg-filter-button') +
    '<div class="kg-popup" hidden>' + Object.entries(checks).map(([key, label]) =>
      '<label><input type="checkbox" name="' + key + '">' + label + '</label>').join('') +
    '<label>标签密度<input name="labels" type="range" min="0" max="3" step="0.5" value="1"></label>' +
    '<label>节点间距<input name="spacing" type="range" min="0.6" max="1.8" step="0.2" value="1"></label>' +
    action('resetPositions', '恢复初始位置', '清除固定并恢复初始布局') +
    action('clear', '重置筛选和显示', '重置筛选和显示') + '</div></div></div>' +
    '<div class="kg-scope"></div><div class="kg-map">' +
    '<div class="kg-stage" tabindex="0" role="region" aria-label="关系画布，方向键平移，加减键缩放，0 复位。可用上方搜索选择节点。">' +
    '<canvas aria-hidden="true"></canvas><div class="kg-tip" hidden></div></div>' +
    '<div class="kg-counter" aria-live="polite"></div><div class="kg-empty" hidden></div>' +
    action('details', ic('rightPanel', 15) + '查看详情', '查看选中节点详情', '', 'kg-details') +
    '<div class="kg-camera">' + action('plus', ic('plus'), '放大') + action('minus', ic('minus'), '缩小') +
    action('fit', ic('fit'), '适应画布') + action('wide', ic('open'), '切换宽屏') + '</div>' +
    '<div class="kg-instructions">滚轮缩放 · 双击聚焦 · Shift 拖动固定</div></div>' +
    '<div class="kg-legend" aria-label="按类型筛选">' +
    Object.entries(types).map(([key, label]) => action('type', dot(key) + label, '显示或隐藏' + label, key)).join('') +
    action('pending', dot('signal') + '待核对', '只看待核对资料') + '</div>';
}

export function mountGraph({ main, right, desk, library, state, review, notify, sourceBadge, changed, pushGraph }) {
  const abort = new AbortController();
  const { signal } = abort;
  const on = (el, event, fn) => el.addEventListener(event, fn, { signal });
  const $ = selector => main.querySelector('.kg-' + selector);
  main.innerHTML = '<div class="kg">' + sourceBadge + controls(library) + '</div>';
  const input = $('search input'), hits = $('hits'), popup = $('popup'), stage = $('stage');
  let worker, graph, nodes, lastSearch = [], index = -1, busy = false;
  const saved = history.state?.graph;
  let returning = saved?.reading;
  let previous = saved?.previous;
  const views = new Map(saved?.others || []);
  const layouts = new Map();
  let selection = state.node || state.root;
  let activeKey, drawerTimer;
  const labels = popup.querySelector('[name=labels]');
  const spacing = popup.querySelector('[name=spacing]');
  labels.value = saved?.density ?? 1;
  spacing.value = saved?.spacing ?? 1;
  const hidden = new Set(state.hide.split(',').filter(key => Object.hasOwn(types, key)));
  const flags = new Set(state.flags.split(',').filter(key => Object.hasOwn(checks, key)));
  const opts = {
    mode: Object.hasOwn(modes, state.mode) ? state.mode : 'knowledge',
    project: state.project, root: state.root, depth: /^[0123]$/.test(state.depth) ? Number(state.depth) : 1,
  };
  if (opts.project && !library.projects.has(opts.project)) {
    $('project').add(new Option(opts.project + '（未找到）', opts.project));
  }
  $('project').value = opts.project;

  const viewKey = () => JSON.stringify([opts.project, opts.mode, opts.root]);
  if (saved) views.set(viewKey(), { pins: saved.pins, moved: saved.moved, view: saved.view, frame: saved.frame });

  function remember() {
    if (busy || !activeKey) return;
    const snapshot = scene.snapshot();
    // Hidden nodes can be restored by a later filter change in this same view.
    for (const row of views.get(activeKey)?.moved ?? []) {
      if (!nodes.has(row[0])) snapshot.moved.push(row);
    }
    views.set(activeKey, snapshot);
  }
  function save() {
    if (signal.aborted || !graph || busy) return;
    remember();
    const previousProject = state.project;
    syncRoute();
    const view = snapshot(activeKey);
    const reading = history.state?.graph?.reading;
    if (reading?.id === selection) view.reading = reading;
    history.replaceState({ ...history.state, graph: view }, '', toURL(state));
    if (previousProject !== state.project) changed();
  }
  function syncRoute() {
    Object.assign(state, { project: opts.project, mode: opts.mode, root: opts.root, node: selection,
      depth: opts.root ? String(opts.depth) : '', hide: [...hidden].join(','), flags: [...flags].join(',') });
  }
  function snapshot(key) {
    const others = [...views].filter(([id, v]) => id !== key &&
      (v.view || v.pins?.length || v.moved?.length));
    return { ...views.get(key), others, density: +labels.value, spacing: +spacing.value,
      wide: desk.classList.contains('kg-wide'), previous, drawer: desk.dataset.drawer };
  }
  function interrupt() {
    clearTimeout(drawerTimer);
  }
  function pick(id) {
    // Do not put an overlay under the second click of a double-click.
    if (id && (innerWidth <= 1000 || desk.classList.contains('no-right'))) {
      select(id, false, false);
      drawerTimer = setTimeout(() => {
        if (selection === id && !busy) revealDetails();
      }, 330);
    } else select(id);
  }
  const scene = createScene(stage, {
    scale(value) {
      const fit = main.querySelector('[data-kg="fit"]');
      fit.title = '适应画布 · ' + Math.round(value * 100) + '%';
    },
    save, interrupt, pick,
    pin: id => select(id, false, false),
    focus: id => focus(id),
  }, signal);
  scene.labels(+labels.value);

  function toolbar() {
    for (const b of main.querySelectorAll('[data-kg="mode"],[data-kg="type"],[data-kg="pending"]')) {
      const { kg, ref } = b.dataset;
      b.setAttribute('aria-pressed', String(kg === 'mode' ? opts.mode === ref :
        kg === 'type' ? !hidden.has(ref) : flags.has('pendingOnly')));
    }
    for (const el of popup.querySelectorAll('input[type="checkbox"]')) el.checked = flags.has(el.name);
    $('filter-button').classList.toggle('on', !!(hidden.size || flags.size));
    const name = library.records.get(opts.root)?.title;
    const impact = opts.mode === 'impact';
    $('scope').innerHTML = opts.root
      ? action('global', ic('fit', 14) + '全景', '回到当前范围的全景') +
        '<span class="cut" title="' + esc(name) + '">' + (impact ? '影响源 · ' : '聚焦 · ') + esc(name || '来源不存在') +
        '</span><select aria-label="关系深度">' + [1, 2, 3, 0].map(d =>
          '<option value="' + d + '"' + (opts.depth === d ? ' selected' : '') + '>' +
          (d ? d + ' 层' : '全部层级') + '</option>').join('') + '</select>'
      : impact ? '<span>箭头指向依据。选择来源，查看哪些资料引用了它。</span>' : '';
    const canReturn = previous && history.state?.seq > 0;
    if (canReturn) {
      $('scope').insertAdjacentHTML('afterbegin', action('previous', ic('back', 15) +
        '返回<span class="cut">' + esc(previous) + '</span>', '返回「' + previous + '」并恢复上次视图', '', 'kg-previous'));
    }
    $('scope').hidden = !opts.root && !impact && !canReturn;
  }

  function impactSummary() {
    const visible = graph.nodes.filter(n => !n.contextOnly);
    const count = visible.filter(n => n.relation === 'dependency').length;
    const clues = visible.filter(n => n.relation === 'clue').length;
    const context = graph.nodes.filter(n => n.contextOnly && n.id !== graph.root).length;
    return (flags.has('pendingOnly') ? '待核对 · ' : '') + count + ' 份引用资料 · ' + clues + ' 条线索' +
      (context ? ' · ' + context + ' 个路径节点' : '');
  }

  function inspector() {
    const byPath = candidatesByPath(library, review, opts.project);
    const n = nodes.get(selection), pending = graph.nodes.filter(p => p.pending);
    const impact = opts.mode === 'impact';
    const head = '<div class="railHead"><b>' + ic('graph', 17) + (n ? '节点详情' : '图谱概览') + '</b>' +
      (n ? action('deselect', ic('back', 16), '回到图谱概览', '', 'icon') : '') +
      icon('close-right', 'cross', '关闭关联') + '</div>';
    const warning = { loading: '正在读取本机复审记录…', remote: '远程仅显示目录中的核对提示。',
      unavailable: '本机复审报告暂不可用。', missing: '尚无本机复审报告。' }[review.status];
    let html = review.truncated ? '<p class="quiet">本机报告不完整，仅标注已读候选。</p>' : '';
    html += warning ? '<p class="quiet">' + warning + '</p>' : '';
    if (!n) {
      const highlights = graph.nodes.filter(p => p.kind === 'topic');
      const hubs = graph.nodes.filter(p => p.kind === 'project' || p.kind === 'engineering');
      const ranked = [...graph.nodes].sort((a, b) => b.degree - a.degree);
      const browse = (list, length = 5) => list.slice(0, length).map(p => line(p, p.degree + ' 条关系')).join('') +
        (list.length > length ? '<details><summary>其余 ' + (list.length - length) + ' 项</summary>' +
          list.slice(length).map(p => line(p, p.degree + ' 条关系')).join('') + '</details>' : '');
      const caption = { project: '从项目卡了解直接工程、共享规则和资料归属。参考项目只列入口。',
        knowledge: '点选节点查看原文和引用关系。双击节点，逐层展开附近资料。',
        impact: '按登记来源反查引用方。实线表示依据，虚线只提示可能相关的资料。' }[opts.mode];
      html += '<div class="kg-overview"><h2>' + esc(opts.project || '全部项目') + '</h2><p>' + caption + '</p></div>';
      if (impact && graph.root) html += section('引用方', browse(graph.nodes.filter(p => p.relation === 'dependency' && !p.contextOnly)) ||
        '<p class="quiet">当前筛选下没有可见的引用方。</p>') +
        section('其他线索', browse(graph.nodes.filter(p => p.relation === 'clue' && !p.contextOnly)));
      const pendingList = pending.map(p => {
        const count = byPath.get(p.id)?.length;
        return line(p, count ? count + ' 条候选' : '文档提示');
      }).join('');
      html += section('待核对资料', pendingList, pending.length + ' 份');
      if (opts.mode === 'project') html += section('项目与工程', browse(hubs), hubs.length);
      if (!impact) html += section('主题导读', browse(highlights), highlights.length);
      html += section('全部节点', browse(ranked), graph.nodes.length);
    } else {
      const doc = library.records.get(n.id);
      const candidates = byPath.get(n.id) ?? [];
      html += '<div class="kg-overview"><div class="kg-meta">' + dot(n.kind) + types[n.kind] + ' · ' + n.degree +
        ' 条关系' + (n.contextOnly ? tag(n.id === graph.root ? '影响源' : '路径节点') : '') + (n.historical ? tag('历史') : n.pending ? tag('待核对', 'amber') : '') + '</div><h2>' +
        esc(n.title) + '</h2>' +
        '<div class="kg-actions">' + open(n.id, '打开原文' + ic('arrow', 14), 'kg-read') +
        action('focus', '聚焦', '以此节点为中心', n.id) + action('impact', '看影响', '反查引用方', n.id) +
        (scene.isPinned(n.id) ? action('unpin', '取消固定', '允许此节点随关联移动', n.id) :
          action('pin', '固定位置', '其他节点移动时保持此位置', n.id)) +
        '</div></div>';
      if (impact) {
        html += '<p class="kg-explain">' + (n.contextOnly && n.id !== graph.root ?
          '此节点用于连接引用路径，不计入待核对数量。' : n.relation === 'clue' ? '当前节点仅为线索，不继续推导。' :
          !graph.root ? '箭头指向依据，点「看影响」反查当前节点。' :
          n.relation === 'root' ? impactSummary() + '。' :
            '此资料在第 ' + n.distance + ' 层引用链上。') + ' 仅登记依据参与追溯，虚线为线索。</p>';
      }
      const relevant = graph.edges.filter(e => e.source === n.id || e.target === n.id);
      const grouped = new Map();
      for (const e of relevant) {
        const title = impact && e.kind !== 'source' ? '其他线索' : meanings[e.kind][Number(e.target === n.id)];
        if (!grouped.has(title)) grouped.set(title, []);
        grouped.get(title).push(e);
      }
      if (!grouped.size) html += '<p class="quiet">当前筛选和深度下没有可见关系。</p>';
      const order = impact ? [...meanings.source].reverse() : meanings.source;
      const rank = title => order.includes(title) ? order.indexOf(title) : order.length;
      let secondary = '';
      for (const [title, list] of [...grouped].sort(([a], [b]) => rank(a) - rank(b))) {
        const group = section(title, list.map(e => {
          const other = nodes.get(keyOf(n, e));
          const refs = e.refs.filter(ref => split(ref).heading && library.records.has(split(ref).path));
          if (!refs.length) return line(other, '定位');
          const edgeId = esc(JSON.stringify([e.kind, e.source, e.target, e.refs]));
          const sources = refs.map(ref => reference(ref, library)).join('');
          const chapters = refs.length === 1
            ? '<div class="kg-section" data-edge="' + edgeId + '">' + sources + '</div>'
            : '<details class="kg-section" data-edge="' + edgeId + '"><summary>原文章节 · ' + refs.length +
              '</summary>' + sources + '</details>';
          return line(other, '定位') + chapters;
        }).join(''), list.length);
        if (order.includes(title)) html += group;
        else secondary += group;
      }
      html += noteWarning(doc);
      html += section('待核对候选', candidates.map(item => '<div class="kg-candidate"><p>' + esc(item.summary) + '</p>' +
        action('copy', ic('copy', 14) + '复制复审指令', '复制复审指令', item.id) + '</div>').join(''), candidates.length);

      html += secondary;
      if (doc.summary) html += '<details class="kg-notes" data-edge="summary"><summary>资料摘要</summary><p>' +
        esc(doc.summary) + '</p></details>';
      html += projectLinks(n.projects);
    }
    const reviewRoute = library.projects.get(opts.project)?.card?.portfolio?.members.length
      ? { page: 'space', project: opts.project, category: 'review', combined: true }
      : { page: 'review', project: opts.project };
    html += link(reviewRoute, '打开待核对列表' + ic('right', 14), 'textLink');
    $('details').hidden = !n;
    renderInspector(head, html);
  }

  function rememberReading() {
    if (busy) return;
    save();
    const panel = right.querySelector('.kg-info');
    if (!panel || !selection) return;
    const reading = {
      id: selection, revision: library.records.get(selection)?.revision, scroll: panel.scrollTop,
      open: [...panel.querySelectorAll('details[open][data-edge]')].map(el => el.dataset.edge),
      previews: [...panel.querySelectorAll('[data-edge] [data-action="preview"][aria-expanded="true"]')]
        .map(el => ({ edge: el.closest('[data-edge]').dataset.edge, ref: el.dataset.value,
          top: el.closest('.railSource').querySelector('.markdown').scrollTop })),
    };
    history.replaceState({ ...history.state, graph: { ...history.state.graph, reading } }, '', location.href);
  }
  function renderInspector(head, html) {
    const old = right.querySelector('.kg-info');
    const same = old && old.dataset.selection === selection;
    const expanded = new Map();
    const openGroups = new Set();
    const anchor = same && old.querySelector('[data-edge]:has([aria-expanded="true"]), details[open][data-edge]');
    const top = anchor ? anchor.getBoundingClientRect().top : 0;
    if (same) {
      for (const group of old.querySelectorAll('[data-group] > details[open]:not([data-edge])')) {
        openGroups.add(group.parentElement.dataset.group);
      }
      for (const entry of old.querySelectorAll('[data-edge]')) expanded.set(entry.dataset.edge, entry);
    }
    const scroll = same ? old.scrollTop : 0;
    right.innerHTML = head + '<div class="railScroll kg-info">' + html + '</div>';
    const panel = right.querySelector('.kg-info');
    panel.dataset.selection = selection;
    for (const group of panel.querySelectorAll('[data-group] > details:not([data-edge])')) {
      group.open = openGroups.has(group.parentElement.dataset.group);
    }
    for (const entry of panel.querySelectorAll('[data-edge]')) {
      const previous = expanded.get(entry.dataset.edge);
      if (previous) entry.replaceWith(previous);
    }
    panel.scrollTop = scroll;
    if (anchor?.isConnected) panel.scrollTop += anchor.getBoundingClientRect().top - top;
    if (returning && nodes.has(selection)) {
      const record = returning;
      returning = null;
      if (selection !== record.id || library.records.get(selection)?.revision !== record.revision) return;
      const openIds = new Set(record.open);
      for (const entry of panel.querySelectorAll('[data-edge]')) {
        if (entry.matches('details')) {
          if (!openIds.has(entry.dataset.edge)) continue;
          entry.open = true;
        }
        for (const btn of entry.querySelectorAll('[data-action="preview"]')) {
          // Several referring documents can cite the exact same section.
          const preview = record.previews.find(p => p.edge === entry.dataset.edge && p.ref === btn.dataset.value);
          if (preview) {
            btn.dataset.restoring = 'true';
            btn.dataset.previewTop = String(preview.top);
            btn.click();
            delete btn.dataset.restoring;
            delete btn.dataset.previewTop;
          }
        }
      }
      panel.scrollTop = record.scroll;
    }
  }
  function revealDetails() {
    if (desk.classList.contains('kg-wide')) return;
    desk.classList.remove('no-right');
    if (innerWidth <= 1000) desk.dataset.drawer = 'right';
  }
  function select(id, center = false, show = true) {
    if (busy) return;
    selection = nodes.has(id) ? id : '';
    scene.select(selection, center);
    if (show && selection) revealDetails();
    inspector();
    save();
  }
  function focus(id, impact = false) {
    switchView(impact ? 'impact' : opts.mode, id);
  }
  function switchView(mode, id, project = opts.project) {
    if (busy) return;
    const nextKey = JSON.stringify([project, mode, id]);
    const checkpoint = pushGraph && nextKey !== activeKey;
    if (checkpoint) {
      rememberReading();
      previous = library.records.get(opts.root)?.title || ((opts.project || '全部项目') + ' · ' + modes[opts.mode] + '全景');
    }
    opts.mode = mode;
    if (id !== opts.root || project !== opts.project || mode === 'impact') {
      selection = id;
      opts.depth = 1;
    }
    opts.project = project;
    opts.root = id;
    interrupt();
    delete desk.dataset.drawer;
    if (checkpoint) {
      syncRoute();
      pushGraph(state, snapshot(nextKey));
    }
    redraw();
  }
  function search() {
    const scope = flags.has('pendingOnly') || flags.has('orphans')
      ? graph.nodes.filter(n => !n.contextOnly && (!flags.has('pendingOnly') || n.pending)).map(n => n.id)
      : graph.availableRoots;
    lastSearch = filtered(scope.map(id => library.records.get(id)), input.value).slice(0, 40);
    hits.innerHTML = lastSearch.map(doc => action('search', '<span class="cut">' + esc(doc.title) +
      '</span><small class="cut">' + esc(doc.path) + '</small>', doc.path, doc.path)).join('') ||
      '<p class="quiet">当前筛选范围内没有匹配节点。</p>';
    index = -1;
    hits.hidden = false;
    popup.hidden = true;
  }
  function choose(id) {
    input.value = '';
    hits.hidden = true;
    input.blur();
    if (opts.mode === 'impact' || !nodes.has(id)) focus(id);
    else select(id, true);
  }
  function redraw() {
    interrupt();
    remember();
    worker?.terminate();
    hits.hidden = true;
    input.value = '';
    lastSearch = [];
    hits.replaceChildren();
    const key = viewKey();
    const restore = views.get(key);
    busy = true;
    stage.inert = true;
    right.inert = true;
    toolbar();
    graph = buildGraph(library, review, { ...opts, types: Object.keys(types).filter(k => !hidden.has(k)),
      ...Object.fromEntries([...flags].map(k => [k, true])) });
    nodes = new Map(graph.nodes.map(n => [n.id, n]));
    const loading = review.status === 'loading' && (flags.has('pendingOnly') || opts.mode === 'impact');
    if (!nodes.has(selection) && !loading) selection = nodes.has(opts.root) ? opts.root : '';
    const current = graph;
    const empty = $('empty');
    const count = graph.nodes.length;
    $('counter').textContent = count + ' 个节点 · ' + graph.edges.length + ' 条关系';
    if (opts.mode === 'impact' && opts.root) $('counter').textContent = impactSummary();
    if (loading) $('counter').textContent = '正在核对候选…';
    empty.hidden = !!count;
    if (!count) {
      const message = loading ? '正在读取本机复审报告…' : graph.rootMissing ? graph.rootHistorical ? '焦点已归档，可开启历史资料。' :
        '焦点不在当前范围。' : flags.has('pendingOnly') ? '此范围没有标记待核对的资料。' : '当前范围没有匹配节点。';
      empty.innerHTML = '<p>' + message + '</p>' + (loading ? '' :
        (hidden.size || flags.size ? action('clear', '清除筛选', '保留当前项目和聚焦') : '') +
        action('reset', '查看完整图谱', '清除聚焦与所有筛选'));
    }
    // Filtering hides nodes without moving the rest. Cache world coordinates
    // only for this mounted page. A new spacing or depth computes a fresh layout.
    const depth = opts.root ? opts.depth : 0;
    let basis = layouts.get(key);
    if (!basis || basis.spacing !== +spacing.value || basis.depth !== depth) {
      basis = { spacing: +spacing.value, depth, positions: new Map() };
      layouts.set(key, basis);
    }
    const filtering = !!(flags.size || hidden.size);
    function apply(positions, source = graph) {
      if (signal.aborted || graph !== current) return;
      worker?.terminate();
      worker = null;
      busy = false;
      stage.inert = false;
      right.inert = false;
      stage.dataset.ready = 'true';
      activeKey = key;
      positions.forEach((point, i) => {
        const id = source.nodes[i].id;
        if (!basis.positions.has(id)) basis.positions.set(id, point);
      });
      const coords = graph.nodes.map(node => basis.positions.get(node.id));
      scene.set(graph, coords, opts.mode, selection, restore, filtering);
      inspector();
      save();
    }
    if (!count || graph.nodes.every(node => basis.positions.has(node.id))) return apply([]);
    stage.dataset.ready = 'false';
    // A filtered deep link should use the same geometry as a filter applied
    // after entering the graph. Only the visible subgraph is sent to the scene.
    let source = graph;
    if (filtering) {
      const full = buildGraph(library, review, { ...opts, history: flags.has('history') });
      const ids = new Set(full.nodes.map(n => n.id));
      if (graph.nodes.every(n => ids.has(n.id))) source = full;
    }
    const request = { nodes: source.nodes, edges: source.edges, root: source.root, spacing: +spacing.value };
    function fallback() {
      if (signal.aborted || graph !== current) return;
      import('./knowledge-graph-layout.mjs').then(({ layout }) => {
        if (graph === current && !signal.aborted) apply(layout(request), source);
      }).catch(() => {
        if (graph !== current || signal.aborted) return;
        worker?.terminate();
        busy = false;
        right.inert = false;
        empty.hidden = false;
        empty.innerHTML = '<p>无法加载图谱布局，请刷新目录重试。</p>' + link({ page: 'library' }, '返回资料库');
      });
    }
    try {
      worker = new Worker(new URL('./knowledge-graph-layout.mjs', import.meta.url), { type: 'module' });
      worker.onmessage = event => apply(event.data, source);
      worker.onerror = fallback;
      worker.postMessage(request);
    } catch {
      fallback();
    }
  }
  function toggle(set, key) {
    if (set.has(key)) set.delete(key);
    else set.add(key);
  }
  function click(event) {
    const el = event.target.closest('[data-kg]');
    if (!el) return;
    interrupt();
    const { kg, ref } = el.dataset;
    switch (kg) {
      case 'plus': return scene.zoom(1.35);
      case 'minus': return scene.zoom(1 / 1.35);
      case 'fit': scene.fit(); return save();
      case 'wide':
        desk.classList.toggle('kg-wide');
        delete desk.dataset.drawer;
        return save();
      case 'details':
        desk.classList.remove('kg-wide');
        revealDetails();
        return save();
      case 'filters': popup.hidden = !popup.hidden; hits.hidden = true; return;
      case 'copy': {
        const item = review.items.find(row => row.id === ref);
        if (!item || !navigator.clipboard) return notify('请从待核对列表复制指令。');
        navigator.clipboard.writeText(reviewPrompt(item)).then(() => notify('已复制复审指令'),
          () => notify('复制失败，请检查剪贴板权限。'));
        return;
      }
      case 'deselect': return select('');
      case 'locate': return select(ref, true);
      case 'search': return choose(ref);
      case 'pin':
      case 'unpin': scene.togglePin(ref); return select(ref, false, false);
      case 'resetPositions':
        popup.hidden = true;
        views.delete(activeKey);
        scene.resetPositions();
        inspector();
        return save();
      case 'focus': return focus(ref);
      case 'impact': return focus(ref, true);
      case 'previous': rememberReading(); return history.back();
      case 'global': return switchView(opts.mode, '');
      case 'mode':
        if (opts.mode === ref) return;
        return switchView(ref, ref === 'impact' && selection ? selection : opts.root);
      case 'pending': toggle(flags, 'pendingOnly'); break;
      case 'type': toggle(hidden, ref); break;
      case 'reset':
        opts.root = selection = opts.project = $('project').value = '';
        opts.mode = 'knowledge';
        // fall through
      case 'clear':
        hidden.clear();
        flags.clear();
        for (const slider of popup.querySelectorAll('[type="range"]')) slider.value = '1';
        scene.labels(1);
        popup.hidden = true;
        break;
      default: return;
    }
    redraw();
  }
  on(main, 'click', click);
  on(right, 'click', click);
  on(right, 'pointerover', e => {
    const row = e.target.closest('.kg-row');
    if (row && !busy && e.pointerType !== 'touch') scene.highlight(row.dataset.ref);
  });
  on(right, 'pointerout', e => {
    const row = e.target.closest('.kg-row');
    if (row && !row.contains(e.relatedTarget)) scene.highlight('');
  });
  on(document, 'pointerdown', e => {
    if (!stage.contains(e.target)) interrupt();
    if (!e.target.closest('.kg-search')) hits.hidden = true;
    if (!e.target.closest('.kg-filters')) popup.hidden = true;
  });
  on(input, 'focus', search);
  on(input, 'input', search);
  on(input, 'keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && lastSearch.length) {
      event.preventDefault();
      choose(lastSearch[Math.max(index, 0)].path);
    }
    if (!['ArrowUp', 'ArrowDown'].includes(event.key) || !lastSearch.length) return;
    event.preventDefault();
    index = index < 0 && event.key === 'ArrowUp' ? lastSearch.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + lastSearch.length) % lastSearch.length;
    [...hits.children].forEach((el, i) => el.classList.toggle('on', i === index));
    hits.children[index].scrollIntoView({ block: 'nearest' });
  });
  on(main, 'keydown', event => {
    if (event.key === 'Escape') {
      interrupt();
      if (popup.hidden && hits.hidden) desk.classList.remove('kg-wide');
      popup.hidden = hits.hidden = true;
      input.blur();
    }
  });
  on(main, 'change', e => {
    const target = e.target;
    if (target === $('project')) {
      if (busy) target.value = opts.project;
      return switchView(opts.mode, '', target.value);
    } else if (target.matches('.kg-scope select')) opts.depth = Number(target.value);
    else if (Object.hasOwn(checks, target.name)) toggle(flags, target.name);
    else if (target === labels) {
      scene.labels(+labels.value);
      return save();
    } else if (target !== spacing) return;
    redraw();
  });
  if (saved?.wide) desk.classList.add('kg-wide');
  if (saved?.drawer === 'right' && innerWidth <= 1000) desk.dataset.drawer = 'right';
  redraw();
  return {
    theme: scene.theme,
    rememberReading,
    setReview(report) {
      review = report;
      if (flags.has('pendingOnly') || opts.mode === 'impact') {
        redraw();
        return;
      }
      // The optional report can arrive after the index. Preserve the camera,
      // positions and open inspector when it has no bearing on the topology.
      if (review.items.length) {
        const targets = candidatesByPath(library, review, opts.project);
        for (const n of graph.nodes) {
          if (targets.has(n.id)) n.pending = true;
        }
        if (!busy) scene.updatePending(graph.nodes);
      }
      if (!busy) inspector();
    },
    destroy() { interrupt(); worker?.terminate(); right.inert = false; abort.abort(); },
  };
}
