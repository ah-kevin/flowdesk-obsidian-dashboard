import { fdCreateDiv, fdCreateEl, fdCreateSpan } from "./dom.js";
import type { MemoryPanelActions, MemoryPanelData, MemoryPanelEntry, MemoryPanelViewState } from "./memory-panel.js";

type DirectoryScope = MemoryPanelEntry["scope"] | "all";

function initialSelections(entries: readonly MemoryPanelEntry[], previous?: string[]): string[] {
  const eligible = entries.filter(entry => /^[0-9a-f]{64}$/.test(entry.ref) &&
    (entry.status === "confirmed" || entry.status === "selected") &&
    typeof entry.bytes === "number" && Number.isInteger(entry.bytes) && entry.bytes > 0 && entry.bytes <= 216);
  // A new directory may have different statuses. Never replay a manual read of an ineligible entry.
  if (previous) return previous.filter(ref => eligible.some(entry => entry.ref === ref)).slice(0, 2);
  const candidates = [
    ...eligible.filter(entry => entry.scope === "project" && entry.title === "Constraints"),
    ...eligible.filter(entry => entry.scope === "user" && entry.policy === "core"),
    ...eligible.filter(entry => entry.status === "selected"),
    ...eligible.filter(entry => entry.scope === "project" && entry.title === "Context"),
  ];
  return [...new Set(candidates.map(entry => entry.ref))].slice(0, 2);
}

function quickLink(parent: HTMLElement, label: string, click: () => void): void {
  const link = fdCreateEl(parent, "button", { text: label, cls: "quick-link", attr: { type: "button" } });
  link.addEventListener("click", click);
}

/** Keep body nodes and outstanding reads local to this directory, never in shared view state. */
export function createMemoryInline(
  filters: HTMLElement, search: HTMLInputElement, view: MemoryPanelData["view"],
  actions: MemoryPanelActions, state: MemoryPanelViewState,
) {
  const read = actions.readInline;
  if (!read) return;
  const collapseAll = fdCreateEl(filters, "button", { text: "全部收起", cls: "close-all", attr: { type: "button" } });
  const saved = state.expanded ??= {};
  const initialized = new Set<DirectoryScope>();
  const bodies = new Map<string, HTMLElement>();
  const visible = new Map<string, HTMLButtonElement>();
  let expanded: string[];
  let fixedToolbar = false;
  let disposed = false;

  function updateToolbar(): void {
    collapseAll.disabled = !expanded.some(ref => visible.has(ref));
    collapseAll.hidden = collapseAll.disabled && !fixedToolbar;
  }

  function collapse(ref: string): void {
    const index = expanded.indexOf(ref);
    if (index >= 0) expanded.splice(index, 1);
    bodies.get(ref)?.remove();
    bodies.delete(ref);
    visible.get(ref)?.setAttribute("aria-expanded", "false");
  }

  collapseAll.addEventListener("click", () => {
    if (disposed) return;
    for (const ref of [...expanded]) collapse(ref);
    updateToolbar();
    search.focus({ preventScroll: true });
  });

  const show = async (row: HTMLElement, entry: MemoryPanelEntry): Promise<void> => {
    const { ref } = entry;
    const existing = bodies.get(ref);
    if (existing) {
      row.appendChild(existing);
      return;
    }
    const body = fdCreateDiv(row, { cls: "inline-body", attr: { "aria-busy": true } });
    bodies.set(ref, body);
    const current = () => bodies.get(ref) === body;
    fdCreateDiv(body, { text: "读取中…", cls: "quick-muted" });
    try {
      const reply = await read(ref);
      if (!current()) return;
      const item = reply.entries[0];
      if (reply.schema !== "association-memory/1" || reply.view !== view || reply.state !== "available" ||
          reply.entries.length !== 1 || item.ref !== ref || item.scope !== entry.scope ||
          reply.detail?.ref !== ref || typeof reply.detail.content !== "string") throw Error("Invalid memory detail");
      const text = reply.detail.content;
      body.replaceChildren();
      if (item.status === "changed") fdCreateDiv(body, { text: "下方为更新后的正文。", cls: "quick-muted" });
      if (text.trim()) {
        const content = fdCreateDiv(body, "markdown-rendered quick-copy");
        try {
          await actions.renderMarkdown(text, content);
        } catch {
          content.textContent = text;
          content.classList.add("flowdesk-memory-plain-body");
        }
      } else {
        fdCreateDiv(body, { text: "暂无正文", cls: "quick-muted" });
      }
      if (!current()) return;
      const foot = fdCreateDiv(body, "inline-foot");
      if (text.trim()) quickLink(foot, "复制正文", () => {
        if (current() && visible.has(ref)) actions.copy(text);
      });
      quickLink(foot, "收起", () => {
        const line = visible.get(ref);
        if (!current() || !line) return;
        collapse(ref);
        updateToolbar();
        line.focus({ preventScroll: true });
        line.scrollIntoView?.({ block: "nearest" });
      });
    } catch {
      if (!current()) return;
      body.textContent = "正文暂不可读。";
      quickLink(body, "重试", () => {
        const parent = body.parentElement;
        if (!current() || !parent || !visible.has(ref)) return;
        body.remove();
        bodies.delete(ref);
        void show(parent, entry);
      });
    } finally {
      body.setAttribute("aria-busy", "false");
    }
  };

  return {
    scope(key: DirectoryScope, entries: readonly MemoryPanelEntry[], policyVisible: boolean) {
      if (!initialized.has(key)) {
        saved[key] = initialSelections(entries, saved[key]);
        initialized.add(key);
      }
      expanded = saved[key]!;
      fixedToolbar = policyVisible;
    },
    resetRows() {
      for (const body of bodies.values()) body.remove();
      visible.clear();
      updateToolbar();
    },
    bind(row: HTMLElement, line: HTMLButtonElement, entry: MemoryPanelEntry, title: string) {
      if (disposed) return;
      const { ref } = entry;
      const open = expanded.includes(ref);
      visible.set(ref, line);
      fdCreateSpan(line, { cls: "quick-arrow", attr: { "aria-hidden": true } });
      line.setAttribute("aria-expanded", String(open));
      line.addEventListener("click", () => {
        if (visible.get(ref) !== line) return;
        if (expanded.includes(ref)) collapse(ref);
        else {
          expanded.push(ref);
          line.setAttribute("aria-expanded", "true");
          void show(row, entry);
        }
        updateToolbar();
      });
      if (actions.open) {
        const detail = fdCreateEl(row, "button", {
          text: "详情", cls: "inline-detail", attr: { type: "button", "aria-label": "查看完整详情 " + title },
        });
        detail.addEventListener("click", () => {
          if (visible.get(ref) === line) actions.open?.(ref);
        });
      }
      if (open) {
        void show(row, entry);
        updateToolbar();
      }
    },
    dispose() {
      disposed = true;
      bodies.clear();
      visible.clear();
    },
  };
}
