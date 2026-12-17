import { fdCreateDiv, fdCreateEl, fdCreateSpan } from "./dom.js";
import { formatDisplayTime } from "./reading-presentation.js";

export interface MemoryPanelEntry {
  ref: string;
  scope: "user" | "project";
  type: "user" | "feedback" | "reference" | "project";
  title: string;
  source: string;
  description?: string;
  policy?: "core" | "scenario" | "specialist" | "required" | "optional";
  status: "prepared" | "confirmed" | "catalog" | "selected" | "changed" | "incomplete" | "unknown";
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

export interface MemoryPanelActions {
  open?(ref: string): void;
  back?(): void;
  copy(text: string): void;
  renderMarkdown(text: string, element: HTMLElement): Promise<void>;
}

const roleLabels = { orchestrator: "主控", worker: "Worker", ordinary: "普通会话" };
const statusLabels: Record<MemoryPanelEntry["status"], string> = {
  prepared: "已准备",
  confirmed: "会话确认读取",
  catalog: "仅目录",
  selected: "已补读",
  changed: "来源已更新",
  incomplete: "不完整",
  unknown: "未确认",
};
const stateLabels = {
  available: "",
  empty: "暂无记录",
  unknown: "当前会话身份未确认",
  unavailable: "暂时无法读取",
};
const policyLabels = {
  core: "核心必读",
  scenario: "场景偏好",
  specialist: "专项记忆",
  required: "必读",
  optional: "按需",
};
const typeLabels = { user: "个人资料", feedback: "偏好与反馈", reference: "参考资料", project: "项目记忆" };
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

function diagnostics(parent: HTMLElement, data: MemoryPanelData): void {
  if (!data.diagnostics.length && !data.pluginVersion && !data.events?.length) return;
  const details = fdCreateEl(parent, "details");
  fdCreateEl(details, "summary", { text: "加载记录与诊断" });
  metadata(details, [["FlowDesk 版本", data.pluginVersion]]);
  if (data.events?.length) {
    const list = fdCreateEl(details, "ul");
    for (const event of data.events) {
      fdCreateEl(list, "li", {
        text: `${formatDisplayTime(event.at)} · ${eventLabels[event.kind]} · ${event.count} 项 · ${event.bytes} 字节`,
      });
    }
  }
  if (data.diagnostics.length) {
    const list = fdCreateEl(details, "ul");
    for (const message of data.diagnostics) fdCreateEl(list, "li", { text: message });
  }
}

function statusTags(parent: HTMLElement, counts: ReadonlyMap<MemoryPanelEntry["status"], number>): void {
  if (!counts.size) return;
  const tags = fdCreateDiv(parent, "flowdesk-memory-statuses");
  for (const [status, count] of counts) {
    fdCreateSpan(tags, { text: `${statusLabels[status]} ${count}`, attr: { "data-status": status } });
  }
}

function entryHeading(parent: HTMLElement, entry: MemoryPanelEntry, actions: MemoryPanelActions): void {
  if (actions.open && /^[0-9a-f]{64}$/i.test(entry.ref)) {
    const open = button(parent, entry.title, () => actions.open?.(entry.ref), "flowdesk-memory-entry-open");
    open.setAttribute("data-memory-ref", entry.ref);
  } else {
    fdCreateDiv(parent, { cls: "flowdesk-memory-entry-title", text: entry.title });
  }
}

function renderContext(parent: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions): void {
  const card = fdCreateEl(parent, "section", "flowdesk-memory-card");
  fdCreateEl(card, "h2", { text: "当前上下文" });
  metadata(card, [
    ["项目", data.project],
    ["角色", data.role && roleLabels[data.role]],
    ["最近加载记录", data.updatedAt && formatDisplayTime(data.updatedAt)],
    ["查阅时间", data.observedAt && formatDisplayTime(data.observedAt)],
    ["Task", data.work?.taskId],
    ["Case", data.work?.caseRef],
  ]);
  if (data.state !== "available") notice(card, stateLabels[data.state]);

  if (data.state === "available" && data.entries.length) {
    const counts = new Map<MemoryPanelEntry["status"], number>();
    for (const entry of data.entries) counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
    statusTags(card, counts);

    const items = fdCreateEl(card, "details");
    fdCreateEl(items, "summary", { text: `加载条目 · ${data.entries.length}` });
    const list = fdCreateDiv(items, "flowdesk-memory-list");
    for (const entry of data.entries) {
      const row = fdCreateDiv(list, "flowdesk-memory-entry");
      entryHeading(row, entry, actions);
      metadata(row, [
        ["状态", statusLabels[entry.status]],
        ["来源", entry.source],
        ["加载策略", entry.policy && policyLabels[entry.policy]],
        ["时间", entry.at && formatDisplayTime(entry.at)],
      ]);
    }
  }
  diagnostics(card, data);
}

function renderMemoryList(parent: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions): void {
  const card = fdCreateEl(parent, "section", "flowdesk-memory-card");
  fdCreateEl(card, "h2", { text: "长期记忆" });
  metadata(card, [["项目", data.project]]);
  if (data.state !== "available") {
    notice(card, stateLabels[data.state]);
    diagnostics(card, data);
    return;
  }

  let scope: MemoryPanelEntry["scope"] = data.entries.some(entry => entry.scope === "user") ? "user" : "project";
  const toolbar = fdCreateDiv(card, { cls: "flowdesk-memory-toolbar", attr: { role: "group", "aria-label": "记忆范围" } });
  const user = button(toolbar, "个人", () => changeScope("user"));
  const project = button(toolbar, "项目", () => changeScope("project"));
  const filters = fdCreateDiv(card, "flowdesk-memory-toolbar");
  const search = fdCreateEl(filters, "input", {
    attr: { type: "search", "aria-label": "搜索记忆目录", placeholder: "搜索记忆目录" },
  });
  search.value = "";
  const policy = fdCreateEl(filters, "select", { attr: { "aria-label": "加载策略" } });
  const list = fdCreateDiv(card, "flowdesk-memory-list");
  search.addEventListener("input", renderEntries);
  policy.addEventListener("change", renderEntries);
  changeScope(scope);
  diagnostics(card, data);

  function changeScope(next: MemoryPanelEntry["scope"]): void {
    scope = next;
    user.setAttribute("aria-pressed", String(scope === "user"));
    project.setAttribute("aria-pressed", String(scope === "project"));
    const policies = new Set(data.entries.filter(entry => entry.scope === scope).map(entry => entry.policy));
    policy.replaceChildren();
    fdCreateEl(policy, "option", { text: "全部策略", attr: { value: "" } });
    for (const [value, label] of Object.entries(policyLabels)) {
      if (policies.has(value as MemoryPanelEntry["policy"])) {
        fdCreateEl(policy, "option", { text: label, attr: { value } });
      }
    }
    policy.value = "";
    policy.hidden = policy.children.length <= 1;
    renderEntries();
  }

  function renderEntries(): void {
    const query = search.value.trim().toLocaleLowerCase();
    const items = data.entries.filter(entry => {
      if (entry.scope !== scope || (policy.value && entry.policy !== policy.value)) return false;
      const indexed = [entry.title, entry.description, entry.source, typeLabels[entry.type]];
      return indexed.some(value => value?.toLocaleLowerCase().includes(query));
    });
    list.replaceChildren();
    if (!items.length) {
      notice(list, query || policy.value ? "没有匹配的记忆" : scope === "user" ? "暂无个人记忆" : "暂无项目记忆");
      return;
    }
    for (const [type, label] of Object.entries(typeLabels)) {
      const members = items.filter(entry => entry.type === type);
      if (!members.length) continue;
      const group = fdCreateEl(list, "section", "flowdesk-memory-group");
      fdCreateEl(group, "h3", { text: label });
      for (const entry of members) {
        const row = fdCreateDiv(group, "flowdesk-memory-entry");
        entryHeading(row, entry, actions);
        if (entry.description) fdCreateEl(row, "p", { cls: "flowdesk-memory-description", text: entry.description });
        metadata(row, [
          ["来源", entry.source],
          ["加载策略", entry.policy && policyLabels[entry.policy]],
          ["状态", statusLabels[entry.status]],
        ]);
      }
    }
  }
}

function renderMemoryDetail(parent: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions): void {
  const card = fdCreateEl(parent, "section", "flowdesk-memory-card");
  if (actions.back) {
    const toolbar = fdCreateDiv(card, "flowdesk-memory-toolbar");
    button(toolbar, data.view === "context" ? "返回上下文" : "返回记忆列表", actions.back, "flowdesk-memory-detail-back");
  }
  const detail = data.detail;
  const entry = data.entries.length === 1 ? data.entries[0] : undefined;
  if (data.state !== "available" || !entry?.ref || detail?.ref !== entry.ref) {
    notice(card, stateLabels[data.state] || "暂时无法读取此条记忆");
    diagnostics(card, data);
    return;
  }
  fdCreateEl(card, "h2", { text: entry.title });
  metadata(card, [
    ["范围", entry.scope === "user" ? "个人记忆" : "项目记忆"],
    ["来源", entry.source],
    ["加载策略", entry.policy && policyLabels[entry.policy]],
    ["状态", statusLabels[entry.status]],
    ["时间", entry.at && formatDisplayTime(entry.at)],
  ]);
  const toolbar = fdCreateDiv(card, "flowdesk-memory-actions");
  const reference = entry.scope === "project" ? `${entry.source}#${entry.title}` : entry.source;
  button(toolbar, "复制引用", () => actions.copy(reference));
  button(toolbar, "复制修改指令", () => actions.copy(
    `请修改${entry.scope === "user" ? "个人" : "项目"}记忆中的「${entry.title}」。\n来源 ${reference}\n具体改动〔填写需要修改的内容〕`,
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
  diagnostics(card, data);
}

/** Renders read-only state. The host owns identity, navigation, and body fetching. */
export function renderMemoryPanel(container: HTMLElement, data: MemoryPanelData, actions: MemoryPanelActions): void {
  container.replaceChildren();
  const root = fdCreateDiv(container, "flowdesk-memory-panel");
  if (actions.back || data.detail) {
    renderMemoryDetail(root, data, actions);
  } else if (data.view === "context") {
    renderContext(root, data, actions);
  } else {
    renderMemoryList(root, data, actions);
  }
}
