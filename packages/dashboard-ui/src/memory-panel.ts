import { fdCreateDiv, fdCreateEl, fdCreateSpan } from "./dom.js";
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
  detail?: { ref: string; content: string };
  work?: { caseRef?: string; taskId?: string };
}

interface MemoryDirectoryFilters {
  policy?: MemoryPanelEntry["policy"];
  query?: string;
  status?: MemoryStatus;
}

/** Hosts may reuse this mutable state within the same thread, view, and data scope. */
export interface MemoryPanelViewState {
  scope?: MemoryScope;
  filters?: Partial<Record<MemoryScope | "all", MemoryDirectoryFilters>>;
  disclosures?: Record<string, boolean>;
}

export interface MemoryPanelActions {
  open?(ref: string): void;
  back?(): void;
  copy(text: string): void;
  renderMarkdown(text: string, element: HTMLElement): Promise<void>;
  viewState?: MemoryPanelViewState;
}

const roleLabels = { orchestrator: "主控", worker: "Worker", ordinary: "普通会话" };
const scopeLabels = { user: "个人", project: "项目" };
const statusLabels: Record<MemoryStatus, string> = {
  changed: "来源已更新",
  incomplete: "不完整",
  confirmed: "会话确认读取",
  selected: "已补读",
  prepared: "已准备",
  catalog: "仅目录",
  unknown: "未确认",
};
const stateLabels = {
  available: "",
  empty: "暂无记忆目录",
  unknown: "当前会话身份未确认",
  unavailable: "暂时无法读取，请稍后刷新。",
};
const policyLabels = {
  core: "核心必读",
  scenario: "场景偏好",
  specialist: "专项记忆",
  required: "必读",
  optional: "按需",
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

function renderEntry(parent: HTMLElement, entry: MemoryPanelEntry, actions: MemoryPanelActions, groupLabel?: string): void {
  const row = fdCreateEl(parent, "li", { cls: "flowdesk-memory-entry", attr: { "data-status": entry.status } });
  const title = displayTitle(entry);
  let line: HTMLElement;
  if (actions.open && /^[0-9a-f]{64}$/i.test(entry.ref)) {
    line = button(row, "", () => actions.open?.(entry.ref), "flowdesk-memory-entry-line flowdesk-memory-entry-open");
    line.setAttribute("data-memory-ref", entry.ref);
    line.setAttribute("aria-label", title + " · " + statusLabels[entry.status]);
  } else {
    line = fdCreateDiv(row, "flowdesk-memory-entry-line");
  }
  fdCreateSpan(line, { text: title, cls: "flowdesk-memory-entry-title" });
  fdCreateSpan(line, { text: statusLabels[entry.status], cls: "flowdesk-memory-entry-status" });
  if (groupLabel) fdCreateDiv(row, { text: groupLabel, cls: "flowdesk-memory-description" });
  if (entry.description && entry.description !== title) {
    fdCreateEl(row, "p", { text: entry.description, cls: "flowdesk-memory-description" });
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
    displayTitle(entry), entry.title, entry.description, entry.source, groupLabel, typeLabels[entry.type], entry.type,
    entry.policy && policyLabels[entry.policy], entry.policy,
  ];
  return fields.filter(Boolean).join(" ").normalize("NFKC").toLowerCase();
}

function renderDirectory(card: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions, state: MemoryPanelViewState): void {
  const context = data.view === "context";
  fdCreateEl(card, "h2", { text: context ? "当前上下文" : "长期记忆" });
  const overview = [data.project, data.role && roleLabels[data.role]].filter(Boolean).join(" · ");
  if (context && overview) fdCreateEl(card, "p", { text: overview, cls: "flowdesk-memory-overview" });
  if (data.state !== "available") {
    const empty = context ? "暂无本会话的上下文记录" : stateLabels.empty;
    notice(card, data.state === "empty" ? empty : stateLabels[data.state]);
    diagnostics(card, data, state);
    return;
  }

  const tabs = fdCreateDiv(card, { cls: "flowdesk-memory-toolbar", attr: { role: "group", "aria-label": "记忆范围" } });
  let scope = state.scope ?? (data.entries.some(entry => entry.scope === "user") ? "user" : "project");
  // Context summarizes the conversation across all sources. Only the directory has scope tabs.
  tabs.hidden = context;
  const user = context ? null : scopeButton("user");
  const project = context ? null : scopeButton("project");
  const policy = fdCreateEl(tabs, "select", { attr: { "aria-label": "加载策略" } });
  policy.addEventListener("change", () => {
    activeFilters.policy = (Object.keys(policyLabels) as Array<keyof typeof policyLabels>).find(key => key === policy.value);
    renderEntries();
  });
  const filters = fdCreateDiv(card, "flowdesk-memory-toolbar");
  const search = fdCreateEl(filters, "input", {
    attr: { type: "search", "aria-label": "搜索记忆目录", placeholder: "搜标题、分类、来源或描述" },
  });
  search.addEventListener("input", () => {
    activeFilters.query = search.value;
    renderEntries();
  });
  const clear = button(filters, "清除筛选", () => {
    delete activeFilters.query;
    delete activeFilters.status;
    delete activeFilters.policy;
    policy.value = "";
    search.value = "";
    search.focus();
    renderEntries();
  }, "flowdesk-memory-clear");
  const statuses = fdCreateDiv(card, { cls: "flowdesk-memory-statuses", attr: { role: "group", "aria-label": "按读取状态筛选" } });
  const list = fdCreateDiv(card, "flowdesk-memory-list");
  const savedFilters = state.filters ??= {};
  const statusButtons = new Map<MemoryStatus, HTMLButtonElement>();
  let activeFilters: MemoryDirectoryFilters;
  let entries: readonly MemoryPanelEntry[];
  changeScope(scope);
  diagnostics(card, data, state);

  function scopeButton(next: MemoryScope): HTMLButtonElement {
    const tab = button(tabs, scopeLabels[next], () => changeScope(next), "flowdesk-memory-scope");
    const attention = data.entries.filter(entry => entry.scope === next && needsAttention(entry.status)).length;
    if (attention) {
      const count = attention + " 项待核";
      fdCreateSpan(tab, { cls: "flowdesk-memory-scope-attention", text: count });
      tab.setAttribute("aria-label", scopeLabels[next] + " · " + count);
    }
    return tab;
  }

  function changeScope(next: MemoryScope): void {
    if (!context) state.scope = next;
    scope = next;
    user?.setAttribute("aria-pressed", String(scope === "user"));
    project?.setAttribute("aria-pressed", String(scope === "project"));
    activeFilters = savedFilters[context ? "all" : scope] ??= {};
    search.value = activeFilters.query ?? "";
    entries = context ? data.entries : data.entries.filter(entry => entry.scope === scope);
    const policies = new Set(entries.map(entry => entry.policy).filter(Boolean));
    policy.replaceChildren();
    fdCreateEl(policy, "option", { text: "全部策略", attr: { value: "" } });
    for (const key of Object.keys(policyLabels) as Array<keyof typeof policyLabels>) {
      if (policies.has(key)) fdCreateEl(policy, "option", { text: policyLabels[key], attr: {value: key} });
    }
    if (!policies.has(activeFilters.policy)) delete activeFilters.policy;
    policy.value = activeFilters.policy ?? "";
    policy.hidden = context || policies.size < 2;
    const counts = new Map<MemoryStatus, number>();
    for (const entry of entries) counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
    if (activeFilters.status && !counts.has(activeFilters.status)) delete activeFilters.status;
    statuses.replaceChildren();
    statusButtons.clear();
    for (const status of Object.keys(statusLabels) as MemoryStatus[]) {
      const count = counts.get(status);
      if (!count) continue;
      const stat = button(statuses, statusLabels[status] + " " + count, () => {
        activeFilters.status = activeFilters.status === status ? undefined : status;
        renderEntries();
      }, "flowdesk-memory-status");
      stat.setAttribute("data-status", status);
      statusButtons.set(status, stat);
    }
    statuses.hidden = statusButtons.size === 0;
    renderEntries();
  }

  function renderEntries(): void {
    const words = (activeFilters.query ?? "").trim().normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
    const filtering = words.length > 0 || !!activeFilters.status || !!activeFilters.policy;
    clear.hidden = !filtering;
    for (const [status, stat] of statusButtons) stat.setAttribute("aria-pressed", String(status === activeFilters.status));
    const groups = new Map<string, { label: string; order: number; members: MemoryPanelEntry[] }>();
    for (const entry of entries) {
      if (activeFilters.status && entry.status !== activeFilters.status) continue;
      if (activeFilters.policy && activeFilters.policy !== entry.policy) continue;
      const source = entryGroup(entry, data.project);
      const alert = context && needsAttention(entry.status);
      const key = alert ? "attention" : source.key;
      if (words.length) {
        const indexed = directoryIndex(entry, source.label);
        if (!words.every(word => indexed.includes(word))) continue;
      }
      const group = groups.get(key);
      if (group) group.members.push(entry);
      else groups.set(key, {
        label: alert ? "需要核对" : source.label,
        order: alert ? -1 : entry.scope === "project" ? personalGroupOrder.length + source.order : source.order,
        members: [entry],
      });
    }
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
      const rows = fdCreateEl(group, "ul", "flowdesk-memory-rows");
      members.sort((left, right) => Number(needsAttention(right.status)) - Number(needsAttention(left.status)));
      for (const entry of members) {
        const source = key === "attention" ? entryGroup(entry, data.project).label : undefined;
        renderEntry(rows, entry, actions, source);
      }
    }
  }
}

function renderMemoryDetail(parent: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions, state: MemoryPanelViewState): void {
  const card = fdCreateEl(parent, "section", "flowdesk-memory-section");
  if (actions.back) {
    const toolbar = fdCreateDiv(card, "flowdesk-memory-toolbar");
    button(toolbar, data.view === "context" ? "返回上下文" : "返回记忆列表", actions.back, "flowdesk-memory-detail-back");
  }
  const detail = data.detail;
  const entry = data.entries.length === 1 ? data.entries[0] : undefined;
  if (data.state !== "available" || !entry?.ref || detail?.ref !== entry.ref) {
    notice(card, stateLabels[data.state] || "暂时无法读取此条记忆");
    diagnostics(card, data, state);
    return;
  }
  const title = displayTitle(entry);
  fdCreateEl(card, "h2", { text: title });
  const identity = entry.scope === "project" ? entryGroup(entry, data.project).label : typeLabels[entry.type];
  const header = fdCreateEl(card, "p", { cls: "flowdesk-memory-overview" });
  fdCreateSpan(header, { text: identity + " · " });
  fdCreateSpan(header, {
    text: statusLabels[entry.status], cls: "flowdesk-memory-entry-status", attr: { "data-status": entry.status },
  });
  if (entry.description && entry.description !== title) {
    fdCreateEl(card, "p", { text: entry.description, cls: "flowdesk-memory-description" });
  }
  const toolbar = fdCreateDiv(card, "flowdesk-memory-actions");
  const reference = entry.scope === "project" ? entry.source + "#" + entry.title : entry.source;
  button(toolbar, "复制引用", () => actions.copy(reference));
  button(toolbar, "复制修改指令", () => actions.copy(
    "请修改" + scopeLabels[entry.scope] + "记忆中的「" + title + "」。\n来源 " + reference + "\n具体改动〔填写需要修改的内容〕",
  ));

  const body = fdCreateDiv(card, "flowdesk-memory-entry-body flowdesk-body-content markdown-rendered");
  if (detail.content.trim()) {
    void actions.renderMarkdown(detail.content, body).catch(() => {
      body.textContent = detail.content;
      body.classList.add("flowdesk-memory-plain-body");
    });
  } else {
    notice(body, "这条记忆没有正文");
  }
  const source = fdCreateEl(card, "details", "flowdesk-memory-diagnostics");
  fdCreateEl(source, "summary", { text: "来源与读取详情" });
  metadata(source, [
    ["来源", entry.source],
    ["标题原文", title !== entry.title ? entry.title : undefined],
    ["加载策略", entry.policy && policyLabels[entry.policy]],
    ["读取记录时间", entry.at && formatDisplayTime(entry.at)],
    ["正文大小", entry.bytes !== undefined ? entry.bytes + " 字节" : undefined],
  ]);
  diagnostics(card, data, state);
}

/** Renders read-only state. The host owns identity, navigation, and body fetching. */
export function renderMemoryPanel(container: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions): void {
  container.replaceChildren();
  const root = fdCreateDiv(container, "flowdesk-memory-panel");
  const state = actions.viewState ?? {};
  if (actions.back || data.detail) {
    renderMemoryDetail(root, data, actions, state);
  } else {
    renderDirectory(fdCreateEl(root, "section", "flowdesk-memory-section"), data, actions, state);
  }
}
