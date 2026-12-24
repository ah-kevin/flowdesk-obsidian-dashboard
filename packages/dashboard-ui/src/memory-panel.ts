import { fdCreateDiv, fdCreateEl, fdCreateSpan } from "./dom.js";
import { createMemoryInline } from "./memory-inline.js";
import { memoryPolicyPicker, policyLabels } from "./memory-policy.js";
import { panelIcon } from "./panel-elements.js";
import { formatDisplayTime } from "./reading-presentation.js";

type MemoryScope = "user" | "project";
type MemoryStatus = "prepared" | "confirmed" | "catalog" | "selected" | "changed" | "incomplete" | "unknown";

export interface MemoryPanelEntry {
  ref: string;
  scope: MemoryScope;
  type: "user" | "feedback" | "reference" | "project";
  title: string;
  source: string;
  description?: string;
  policy?: "core" | "scenario" | "specialist" | "required" | "optional";
  status: MemoryStatus;
  at?: string;
  bytes?: number;
}

export interface MemoryPanelData {
  schema: "association-memory/1";
  view: "context" | "memory";
  state: "available" | "empty" | "unknown" | "unavailable";
  project?: string;
  role?: "orchestrator" | "worker" | "ordinary";
  pluginVersion?: string;
  observedAt: string;
  updatedAt?: string;
  entries: readonly MemoryPanelEntry[];
  diagnostics: readonly string[];
  events?: readonly {
    kind: "prepared" | "confirmed" | "catalog" | "select" | "preload" | "failed";
    at: string;
    bytes: number;
    count: number;
  }[];
  wiki?: readonly {
    kind: "prepared" | "confirmed" | "preload" | "received" | "read";
    at: string;
    bytes: number;
    count: number;
    incomplete: boolean;
  }[];
  detail?: { ref: string; content: string };
  work?: { caseRef?: string; taskId?: string };
}

interface MemoryDirectoryFilters {
  policy?: MemoryPanelEntry["policy"];
  query?: string;
  status?: MemoryStatus | "attention";
}

/** Hosts may reuse this mutable state within the same thread, view, and data scope. */
export interface MemoryPanelViewState {
  scope?: MemoryScope;
  filters?: Partial<Record<MemoryScope | "all", MemoryDirectoryFilters>>;
  disclosures?: Record<string, boolean>;
  expanded?: Partial<Record<MemoryScope | "all", string[]>>;
}

export interface MemoryPanelActions {
  open?(ref: string): void;
  /** Host validates thread and scope and returns the same read-only projection used by open. */
  readInline?(ref: string): Promise<MemoryPanelData>;
  back?(): void;
  copy(text: string): void;
  renderMarkdown(text: string, element: HTMLElement): Promise<void>;
  viewState?: MemoryPanelViewState;
}

const roleLabels = { orchestrator: "主控", worker: "Worker", ordinary: "普通会话" };
const scopeLabels = { user: "个人", project: "项目" };
const statusLabels: Record<MemoryStatus, string> = {
  confirmed: "确认读取",
  selected: "补读返回",
  catalog: "仅目录",
  prepared: "已准备",
  changed: "来源已更新",
  incomplete: "不完整",
  unknown: "未确认",
};
const statusNotes: Record<MemoryStatus, string> = {
  confirmed: "本次会话已确认读取包含这条记忆的上下文包。是否采用，还要结合会话判断。",
  selected: "工具在返回目录或按需补读时提供了这条正文。是否采用，还要结合会话判断。",
  catalog: "这条记忆只列入了目录，本次记录中没有随目录提供正文。",
  prepared: "正文已放入上下文包，尚未收到本次会话的读取确认。",
  changed: "当前来源与会话记录的版本不同，无法确认本次会话是否读过新版。",
  incomplete: "加载时未能完整提供这条记忆。请查看加载记录，核对缺失或截断的内容。",
  unknown: "本次会话没有这条记忆的可核实记录，无法判断是否读取过正文。",
};
const statusOrder = Object.keys(statusLabels) as MemoryStatus[];

const stateLabels = {
  available: "",
  empty: "暂无记忆目录",
  unknown: "当前会话身份未确认",
  unavailable: "暂时无法读取，请稍后刷新。",
};
const typeLabels = { user: "个人资料", feedback: "偏好与反馈", reference: "参考资料", project: "项目记忆" };
const projectTitles = new Map([
  ["Context", "项目背景"],
  ["Constraints", "约束与决策"],
  ["Patterns", "惯例与经验"],
  ["User Notes", "项目偏好"],
]);
const eventLabels = {
  prepared: "准备上下文",
  confirmed: "会话确认读取",
  catalog: "取得目录",
  select: "补读返回",
  preload: "为 Worker 准备",
  failed: "加载不完整",
};

function metadata(parent: HTMLElement, rows: readonly [string, string | undefined][]): void {
  const visible = rows.filter((row): row is [string, string] => !!row[1]);
  if (!visible.length) return;
  const list = fdCreateEl(parent, "dl", "flowdesk-memory-meta");
  for (const [label, value] of visible) {
    fdCreateEl(list, "dt", { text: label });
    fdCreateEl(list, "dd", { text: value });
  }
}

function button(parent: HTMLElement, text: string, onClick?: () => void, cls?: string): HTMLButtonElement {
  const element = fdCreateEl(parent, "button", { cls, text, attr: { type: "button" } });
  if (onClick) element.addEventListener("click", onClick);
  return element;
}

function notice(parent: HTMLElement, text: string): void {
  fdCreateEl(parent, "p", { cls: "flowdesk-memory-empty", text, attr: { role: "status" } });
}

function disclosure(
  parent: HTMLElement, label: string, state: MemoryPanelViewState, key: string, openByDefault: boolean, cls: string,
): HTMLDetailsElement {
  const details = fdCreateEl(parent, "details", cls);
  fdCreateEl(details, "summary", { text: label });
  let open = state.disclosures?.[key] ?? openByDefault;
  details.open = open;
  details.addEventListener("toggle", () => {
    if (details.open === open || details.parentElement !== parent) return;
    open = details.open;
    (state.disclosures ??= {})[key] = open;
  });
  return details;
}

function diagnostics(parent: HTMLElement, data: MemoryPanelData, state: MemoryPanelViewState): void {
  const stamps: [string, string | undefined][] = [
    ["FlowDesk 版本", data.pluginVersion],
    ["最近加载", data.updatedAt && formatDisplayTime(data.updatedAt)],
    ["查阅时间", data.observedAt && formatDisplayTime(data.observedAt)],
    ["Task", data.work?.taskId],
    ["Case", data.work?.caseRef],
  ];
  if (!data.diagnostics.length && !data.events?.length && !stamps.some(([, value]) => value)) return;
  const label = data.diagnostics.length ? "加载记录与诊断 · " + data.diagnostics.length + " 条提示" : "加载记录与诊断";
  const details = disclosure(parent, label, state, "diagnostics", data.state !== "available", "flowdesk-memory-diagnostics");
  metadata(details, stamps);
  if (data.events?.length) {
    const list = fdCreateEl(details, "ul");
    for (const event of data.events) {
      fdCreateEl(list, "li", {
        text: [formatDisplayTime(event.at), eventLabels[event.kind], event.count + " 项", event.bytes + " 字节"].join(" · "),
      });
    }
  }
  if (data.diagnostics.length) {
    const list = fdCreateEl(details, "ul");
    for (const message of data.diagnostics) fdCreateEl(list, "li", { text: message });
  }
}

function displayTitle(entry: MemoryPanelEntry): string {
  if (entry.scope === "project") return projectTitles.get(entry.title) ?? entry.title;
  const chinese = /\p{Script=Han}/u;
  if (!chinese.test(entry.title) && entry.description && chinese.test(entry.description)) return entry.description;
  return entry.title;
}

function needsAttention(status: MemoryStatus): boolean {
  return status === "changed" || status === "incomplete";
}

function renderEntry(
  parent: HTMLElement, entry: MemoryPanelEntry, actions: MemoryPanelActions, context: boolean,
  inline: ReturnType<typeof createMemoryInline>, groupLabel?: string,
): void {
  const row = fdCreateEl(parent, "li", { cls: "flowdesk-memory-entry", attr: { "data-status": entry.status } });
  const title = displayTitle(entry);
  let line: HTMLElement;
  if ((inline || actions.open) && /^[0-9a-f]{64}$/i.test(entry.ref)) {
    const trigger = button(row, "", undefined, "flowdesk-memory-entry-line flowdesk-memory-entry-open");
    if (inline) inline.bind(row, trigger, entry, title);
    else trigger.addEventListener("click", () => actions.open?.(entry.ref));
    line = trigger;
    line.setAttribute("data-memory-ref", entry.ref);
    line.setAttribute("aria-label", title + " · " + statusLabels[entry.status]);
  } else {
    line = fdCreateDiv(row, "flowdesk-memory-entry-line");
  }
  const heading = fdCreateSpan(line, "flowdesk-memory-heading");
  fdCreateSpan(heading, { text: title, cls: "flowdesk-memory-entry-title" });
  fdCreateSpan(heading, { text: statusLabels[entry.status], cls: "flowdesk-memory-entry-status" });
  const description = context ? groupLabel : entry.description;
  if (description && description !== title) {
    fdCreateSpan(line, { text: description, cls: "flowdesk-memory-description" });
  }
}

const personalGroups = new Map([
  ["core", "核心必读"], ["scenario", "场景偏好"], ["specialist", "专项记忆"],
  ["user", "个人资料"], ["feedback", "偏好与反馈"], ["reference", "参考资料"],
]);
const personalGroupOrder = [...personalGroups.keys()];

function entryGroup(entry: MemoryPanelEntry, project?: string): { key: string; label: string; order: number } {
  if (entry.scope === "project") {
    const current = entry.source === project;
    const label = project ? [current ? "当前项目" : "补充项目", entry.source].join(" · ") : entry.source;
    return { key: "project:" + entry.source, label, order: current ? 0 : 1 };
  }
  const policy = entry.policy ?? "";
  const key = entry.type !== "reference" && personalGroups.has(policy) ? policy : entry.type;
  return { key: "user:" + key, label: personalGroups.get(key) ?? typeLabels[entry.type], order: personalGroupOrder.indexOf(key) };
}

function directoryIndex(entry: MemoryPanelEntry, groupLabel: string): string {
  const fields = [
    displayTitle(entry), entry.title, entry.description, entry.source, groupLabel, statusLabels[entry.status], typeLabels[entry.type], entry.type,
    entry.policy && policyLabels[entry.policy], entry.policy,
  ];
  return fields.filter(Boolean).join(" ").normalize("NFKC").toLowerCase();
}

function wikiHistory(card: HTMLElement, events: NonNullable<MemoryPanelData["wiki"]>, state: MemoryPanelViewState) {
  const labels = {
    prepared: "目录已随包准备，尚未确认",
    confirmed: "已确认读取上下文包（含目录）",
    preload: "已为 Worker 代备目录，未计入本会话读取",
    received: "已确认读取主控代备的上下文包（含目录）",
    read: "按需返回正文",
  };
  const latest = events[events.length - 1]!;
  const label = (event: typeof latest) => {
    const status = event.kind === "read" && !event.count ? "未返回正文" : labels[event.kind];
    return status + (event.incomplete ? " · 有缺口" : "");
  };
  const details = disclosure(card, "Wiki · " + label(latest), state, "wiki", false, "flowdesk-memory-diagnostics");
  const list = fdCreateEl(details, "ul");
  for (const event of [...events].reverse()) {
    fdCreateEl(list, "li", {
      text: [formatDisplayTime(event.at), label(event), event.count + " 项", event.bytes + " 字节"].join(" · "),
    });
  }
  fdCreateEl(details, "p", {text: "目录不含正文。记录不代表采纳，查看面板不计入读取。"});
}

function renderDirectory(card: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions, state: MemoryPanelViewState) {
  const context = data.view === "context";
  fdCreateEl(card, "h2", { cls: "flowdesk-memory-page-title", text: context ? "当前上下文" : "长期记忆" });
  const overview = [data.project, data.role && roleLabels[data.role]].filter(Boolean).join(" · ");
  if (context && overview) fdCreateEl(card, "p", { text: overview, cls: "flowdesk-memory-overview" });
  if (context && data.wiki?.length) {
    wikiHistory(card, data.wiki, state);
    if (!data.entries.length) {
      diagnostics(card, data, state);
      return;
    }
  }
  if (data.state !== "available") {
    const empty = context ? "暂无本会话的上下文记录" : stateLabels.empty;
    notice(card, data.state === "empty" ? empty : stateLabels[data.state]);
    diagnostics(card, data, state);
    return;
  }

  const summary = context ? fdCreateDiv(card, "flowdesk-memory-summary") : null;
  const attentionCount = data.entries.filter(entry => needsAttention(entry.status)).length;
  let attention: HTMLButtonElement | undefined;
  let bar: HTMLElement | undefined;
  if (summary) {
    const heading = fdCreateDiv(summary, "flowdesk-memory-heading");
    fdCreateEl(heading, "h3", { text: "本次会话" });
    fdCreateSpan(heading, { text: data.entries.length + " 条" });
    if (attentionCount) {
      attention = button(heading, "", () => toggleStatus("attention"), "flowdesk-memory-attention");
      panelIcon(attention, "wait", 14);
      fdCreateSpan(attention, { text: attentionCount + " 条需核对" });
    }
    bar = fdCreateDiv(summary, { cls: "flowdesk-memory-bar", attr: { "aria-hidden": true } });
  }
  const tabs = fdCreateDiv(card, { cls: "flowdesk-memory-toolbar", attr: { role: "group", "aria-label": "记忆范围" } });
  let scope = state.scope ?? (data.entries.some(entry => entry.scope === "user") ? "user" : "project");
  // Context summarizes the conversation across all sources. Only the directory has scope tabs.
  tabs.hidden = context;
  const user = context ? null : scopeButton("user");
  const project = context ? null : scopeButton("project");
  const filters = fdCreateDiv(card, "flowdesk-memory-toolbar");
  const searchBox = fdCreateDiv(filters, "flowdesk-memory-search");
  panelIcon(searchBox, "search");
  const policy = memoryPolicyPicker(filters, !context && !!actions.readInline, value => {
    activeFilters.policy = value;
    renderEntries();
  });
  const search = fdCreateEl(searchBox, "input", {
    attr: { type: "search", "aria-label": context ? "搜索本次上下文" : "搜索记忆目录",
      placeholder: context ? "搜索本次上下文" : "搜索记忆", title: "搜索标题、分类、来源、状态或描述" },
  });
  const inline = createMemoryInline(filters, search, data.view, actions, state);
  search.addEventListener("input", () => {
    activeFilters.query = search.value;
    renderEntries();
  });
  const statuses = fdCreateDiv(summary ?? card, { cls: "flowdesk-memory-statuses", attr: { role: "group", "aria-label": "按读取状态筛选" } });
  const guide = disclosure(summary ?? card, "读取状态说明", state, "status-guide", false, "flowdesk-memory-guide");
  fdCreateEl(guide, "p", { text: "状态记录这次聊天中发生的读取。加载策略决定何时应读。「需核对」汇总来源已更新和不完整的条目。预览不会改变读取状态，也不能证明模型采用了哪条记忆。" });
  const definitions = fdCreateEl(guide, "dl");
  for (const status of statusOrder) {
    fdCreateEl(definitions, "dt", { text: statusLabels[status], attr: { "data-status": status } });
    fdCreateEl(definitions, "dd", { text: statusNotes[status] });
  }
  const results = fdCreateDiv(card, "flowdesk-memory-results");
  const matches = fdCreateSpan(results, { attr: { role: "status" } });
  button(results, "清除筛选", () => {
    delete activeFilters.query;
    delete activeFilters.status;
    delete activeFilters.policy;
    updatePolicy();
    search.value = "";
    search.focus();
    renderEntries();
  }, "flowdesk-memory-clear");
  const list = fdCreateDiv(card, "flowdesk-memory-list");
  const savedFilters = state.filters ??= {};
  const statusButtons = new Map<MemoryStatus, HTMLButtonElement>();
  let activeFilters: MemoryDirectoryFilters;
  let entries: readonly MemoryPanelEntry[];
  changeScope(scope);
  diagnostics(card, data, state);
  return () => {
    policy.dispose();
    inline?.dispose();
  };

  function scopeButton(next: MemoryScope): HTMLButtonElement {
    const scoped = data.entries.filter(entry => entry.scope === next);
    const tab = button(tabs, scopeLabels[next] + "记忆 ", () => changeScope(next), "flowdesk-memory-scope");
    fdCreateSpan(tab, { cls: "flowdesk-memory-count", text: String(scoped.length) });
    const pending = scoped.filter(entry => needsAttention(entry.status)).length;
    if (pending) fdCreateSpan(tab, { cls: "flowdesk-memory-scope-attention", text: pending + " 项待核" });
    return tab;
  }

  function toggleStatus(status: MemoryStatus | "attention"): void {
    activeFilters.status = activeFilters.status === status ? undefined : status;
    renderEntries();
  }

  function updatePolicy(): void {
    const policies = new Set(entries.map(entry => entry.policy).filter(Boolean));
    if (!policies.has(activeFilters.policy)) delete activeFilters.policy;
    const hidden = context || policies.size < 2;
    policy.update(policies, activeFilters.policy, hidden);
    inline?.scope(context ? "all" : scope, entries, !hidden);
  }

  function changeScope(next: MemoryScope): void {
    if (!context) state.scope = next;
    scope = next;
    user?.setAttribute("aria-pressed", String(scope === "user"));
    project?.setAttribute("aria-pressed", String(scope === "project"));
    activeFilters = savedFilters[context ? "all" : scope] ??= {};
    search.value = activeFilters.query ?? "";
    entries = context ? data.entries : data.entries.filter(entry => entry.scope === scope);
    updatePolicy();
    const counts = new Map<MemoryStatus, number>();
    for (const entry of entries) counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
    const status = activeFilters.status;
    if (status && !(status === "attention" ? attention : counts.has(status))) delete activeFilters.status;
    statuses.replaceChildren();
    statusButtons.clear();
    for (const status of statusOrder) {
      const count = counts.get(status);
      if (!count) continue;
      if (bar) {
        const segment = fdCreateSpan(bar, { attr: { "data-status": status } });
        segment.style.setProperty("flex-grow", String(count));
      }
      const stat = button(statuses, statusLabels[status] + " ", () => toggleStatus(status), "flowdesk-memory-status");
      fdCreateEl(stat, "b", { text: String(count) });
      stat.setAttribute("title", statusNotes[status]);
      stat.setAttribute("data-status", status);
      statusButtons.set(status, stat);
    }
    statuses.hidden = statusButtons.size === 0;
    renderEntries();
  }

  function renderEntries(): void {
    const words = (activeFilters.query ?? "").trim().normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
    const filtering = words.length > 0 || !!activeFilters.status || !!activeFilters.policy;
    results.hidden = !filtering;
    attention?.setAttribute("aria-pressed", String(activeFilters.status === "attention"));
    for (const [status, stat] of statusButtons) stat.setAttribute("aria-pressed", String(status === activeFilters.status));
    const groups = new Map<string, { label: string; order: number; members: MemoryPanelEntry[] }>();
    let matched = 0;
    for (const entry of entries) {
      const { status } = activeFilters;
      if (status && !(status === "attention" ? needsAttention(entry.status) : entry.status === status)) continue;
      if (activeFilters.policy && activeFilters.policy !== entry.policy) continue;
      const source = entryGroup(entry, data.project);
      const alert = context && needsAttention(entry.status);
      const key = alert ? "attention" : source.key;
      if (words.length) {
        const indexed = directoryIndex(entry, source.label);
        if (!words.every(word => indexed.includes(word))) continue;
      }
      matched++;
      const group = groups.get(key);
      if (group) group.members.push(entry);
      else groups.set(key, {
        label: alert ? "需要核对" : context && entry.scope === "user" ? "个人 · " + source.label : source.label,
        order: alert ? -1 : entry.scope === "project" ? personalGroupOrder.length + source.order : source.order,
        members: [entry],
      });
    }
    matches.textContent = matched + " 条匹配";
    inline?.resetRows();
    list.replaceChildren();
    if (!groups.size) {
      let message = scope === "user" ? "此目录暂无个人记忆。" : "此目录暂无项目记忆。";
      if (filtering) message = "目录中没有匹配的条目，可以调整搜索或清除筛选。";
      else if (scope === "project" && !data.project) message = "项目范围尚未确认。" + message;
      notice(list, message);
      return;
    }
    for (const [key, { label, members }] of [...groups].sort(([, left], [, right]) => left.order - right.order)) {
      const group = disclosure(list, label + " · " + members.length, state, filtering ? "filtered:" + key : key, true, "flowdesk-memory-group");
      if (key === "attention") group.classList.add("flowdesk-memory-alerts");
      const rows = fdCreateEl(group, "ul", "flowdesk-memory-rows");
      members.sort((left, right) => Number(needsAttention(right.status)) - Number(needsAttention(left.status)));
      for (const entry of members) {
        const source = key === "attention" ? entryGroup(entry, data.project).label : undefined;
        renderEntry(rows, entry, actions, context, inline, source);
      }
    }
  }
}

function renderMemoryDetail(parent: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions, state: MemoryPanelViewState): void {
  const card = fdCreateEl(parent, "section", "flowdesk-memory-section");
  if (actions.back) {
    const toolbar = fdCreateDiv(card, "flowdesk-memory-toolbar");
    const back = button(toolbar, "", actions.back, "flowdesk-memory-detail-back");
    panelIcon(back, "back");
    fdCreateSpan(back, { text: data.view === "context" ? "返回上下文" : "返回记忆列表" });
  }
  const detail = data.detail;
  const entry = data.entries.length === 1 ? data.entries[0] : undefined;
  if (data.state !== "available" || !entry?.ref || detail?.ref !== entry.ref) {
    notice(card, stateLabels[data.state] || "暂时无法读取此条记忆");
    diagnostics(card, data, state);
    return;
  }
  const title = displayTitle(entry);
  const sourceLabel = entryGroup(entry, data.project).label;
  const header = fdCreateDiv(card, "flowdesk-memory-heading flowdesk-memory-identity");
  panelIcon(header, entry.scope === "project" ? "case" : "bookmark");
  fdCreateSpan(header, { text: entry.scope === "project" ? sourceLabel : "个人记忆 · " + sourceLabel });
  fdCreateSpan(header, {
    text: statusLabels[entry.status], cls: "flowdesk-memory-entry-status", attr: { "data-status": entry.status },
  });
  fdCreateEl(card, "h2", { text: title });
  if (entry.description && entry.description !== title) {
    fdCreateEl(card, "p", { text: entry.description, cls: "flowdesk-memory-description" });
  }
  const body = fdCreateDiv(card, "flowdesk-memory-entry-body flowdesk-body-content markdown-rendered");
  if (detail.content.trim()) {
    void actions.renderMarkdown(detail.content, body).catch(() => {
      body.textContent = detail.content;
      body.classList.add("flowdesk-memory-plain-body");
    });
  } else {
    notice(body, "这条记忆没有正文");
  }
  fdCreateEl(card, "h3", { text: "读取状态", cls: "flowdesk-memory-reading" });
  fdCreateEl(card, "p", { cls: "flowdesk-memory-note", text: statusNotes[entry.status] });
  metadata(card, [
    ["来源", entry.source],
    ["加载策略", entry.policy && policyLabels[entry.policy]],
  ]);
  const toolbar = fdCreateDiv(card, "flowdesk-memory-actions");
  const reference = entry.scope === "project" ? entry.source + "#" + entry.title : entry.source;
  const copy = button(toolbar, "", () => actions.copy(reference));
  panelIcon(copy, "link");
  fdCreateSpan(copy, { text: "复制引用" });
  const edit = button(toolbar, "", () => actions.copy(
    "请修改" + scopeLabels[entry.scope] + "记忆中的「" + title + "」。\n来源 " + reference + "\n具体改动〔填写需要修改的内容〕",
  ));
  panelIcon(edit, "copy");
  fdCreateSpan(edit, { text: "复制修改指令" });
  if (entry.at) {
    const time = fdCreateDiv(card, "flowdesk-memory-time");
    panelIcon(time, "clock", 14);
    fdCreateSpan(time, { text: "状态记录于 " + formatDisplayTime(entry.at) });
  }
  if (title !== entry.title || entry.bytes !== undefined || entry.scope === "user") {
    const source = fdCreateEl(card, "details", "flowdesk-memory-diagnostics");
    fdCreateEl(source, "summary", { text: "来源详情" });
    metadata(source, [
      ["类型", entry.scope === "user" ? typeLabels[entry.type] : undefined],
      ["标题原文", title !== entry.title ? entry.title : undefined],
      ["正文大小", entry.bytes !== undefined ? entry.bytes + " 字节" : undefined],
    ]);
  }
  diagnostics(card, data, state);
}

/** Renders read-only state. Dispose when leaving the directory to invalidate pending reads and close menus. */
export function renderMemoryPanel(container: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions): () => void {
  container.replaceChildren();
  const root = fdCreateDiv(container, "flowdesk-memory-panel");
  root.setAttribute("data-view", data.view);
  const state = actions.viewState ?? {};
  if (actions.back || data.detail) {
    renderMemoryDetail(root, data, actions, state);
  } else {
    const dispose = renderDirectory(fdCreateEl(root, "section", "flowdesk-memory-section"), data, actions, state);
    if (dispose) return dispose;
  }
  return () => {};
}
