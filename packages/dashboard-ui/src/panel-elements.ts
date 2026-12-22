import { fdCreateDiv, fdCreateEl, fdCreateSpan } from "./dom.js";
import { excerpt, firstParagraph } from "./reading-presentation.js";
import { hasWorkCaseCurrentItem } from "./work-case-presentation.js";
import type { WorkCaseViewModel } from "./work-case-model.js";

type RenderMarkdown = (text: string, target: HTMLElement) => Promise<void>;

/** Only expand brief prose or checklists; leave tables and code in their disclosures. */
export function isShortPanelText(items: string[], maxChars: number, maxLines = 3): boolean {
  const lines = items.flatMap(item => item.trim().split(/\r?\n+/)).filter(line => line.trim());
  return lines.length > 0 && lines.length <= maxLines &&
    lines.every(line => !/^\s*(?:```|~~~|\|)/.test(line)) &&
    Array.from(lines.join("")).length <= maxChars;
}

const paths = {
  task: "M7 4h10q3 0 3 3v10q0 3-3 3H7q-3 0-3-3V7q0-3 3-3Z M8 9.5h.1m3 0H16M8 14.5h.1m3 0H16",
  case: "M3 8V5q0-2 2-2h5l2.5 3H19q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V8Zm0 1h18",
  arrow: "m9 5 7 7-7 7",
  back: "m15 5-7 7 7 7",
  next: "M4 5v7a3 3 0 0 0 3 3h13m-5-5 5 5-5 5",
  ask: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9a3 3 0 1 1 5 2.3c-1 .8-2 1.1-2 2.7m0 3v.15",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6.6v5.5l3.3 2",
  link: "m9 15 6-6m-5-2 2.3-2.3a5 5 0 0 1 7 7L17 14m-3 3-2.3 2.3a5 5 0 1 1-7-7L7 10",
  ok: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M7.5 12l3 3 6-6",
  empty: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  dot: "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 4v16",
  block: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 6l12 12",
  wait: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v6m0 3.5v.1",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-1.7 5.3 5 5",
  file: "M6 3h8l5 5v13H5V3Zm7 0v6h6M9 13h6M9 17h4",
  bookmark: "M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4-7 4Z",
  copy: "M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 5V4q0-1-1-1H5Q3 3 3 5v10q0 1 1 1h1",
  layers: "m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5",
};

/** Icons are decorative. Labels and controls work in text-only DOMs too. */
export function panelIcon(parent: HTMLElement, name: keyof typeof paths, size = 16): HTMLElement {
  const host = fdCreateSpan(parent, { cls: "flowdesk-panel-icon", attr: { "data-icon": name, "aria-hidden": true } });
  const doc = parent.ownerDocument;
  if (!doc.createElementNS) return host;
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  const attrs = { width: size, height: size, viewBox: "0 0 24 24", stroke: "currentColor", fill: "none",
    "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" };
  for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, String(value));
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  svg.appendChild(path);
  host.appendChild(svg);
  return host;
}

function body(parent: HTMLElement, text: string, renderMarkdown: RenderMarkdown) {
  const block = fdCreateDiv(parent, "markdown-rendered");
  void renderMarkdown(text, block).catch(() => { block.textContent = text; });
}

export function panelNext(parent: HTMLElement, text: string, renderMarkdown: RenderMarkdown): void {
  if (!text.trim()) return;
  const card = fdCreateDiv(parent, "flowdesk-panel-next");
  const label = fdCreateDiv(card, "flowdesk-panel-label");
  panelIcon(label, "next", 17);
  fdCreateSpan(label, { text: "下一步" });
  body(card, text, renderMarkdown);
}

const notices = {
  pending: { icon: "ask", title: "待确认" },
  blocked: { icon: "block", title: "已阻塞" },
  warning: { icon: "wait", title: "需要核对" },
} as const;

export function panelNotice(parent: HTMLElement, kind: keyof typeof notices, text: string,
    renderMarkdown: RenderMarkdown, open?: () => void, destination?: "Case" | "Task"): void {
  if (!text.trim()) return;
  const card = fdCreateEl(parent, "section", { cls: "flowdesk-panel-notice", attr: { "data-kind": kind } });
  const header = fdCreateDiv(card, "flowdesk-panel-label");
  panelIcon(header, notices[kind].icon, 17);
  fdCreateSpan(header, { text: notices[kind].title });
  if (open && destination) {
    const button = fdCreateEl(header, "button", { cls: "flowdesk-notice-link", text: "查看 " + destination, attr: { type: "button" } });
    panelIcon(button, "arrow", 14);
    button.addEventListener("click", open);
  }
  body(card, text, renderMarkdown);
}

export function panelCaseProgress(parent: HTMLElement, model: WorkCaseViewModel, stale: boolean,
    renderMarkdown: RenderMarkdown): boolean {
  const { observationHealth, coverage, counts: { total, completed } } = model.tasks;
  const summary = model.current.progressSummary;
  const showCount = !stale && observationHealth === "healthy" && coverage.complete &&
    total !== null && completed !== null && Number.isSafeInteger(total) && Number.isSafeInteger(completed) &&
    total > 0 && completed >= 0 && completed <= total;
  if (!showCount && !hasWorkCaseCurrentItem(summary)) return false;

  const card = fdCreateDiv(parent, "flowdesk-panel-case-progress");
  if (showCount) {
    const ring = fdCreateDiv(card, "flowdesk-panel-ring");
    const mark = fdCreateEl(ring, "progress", {attr: { value: completed, max: total, "aria-label": "已结束的关联任务", "aria-valuetext": `共 ${total} 项，已结束 ${completed} 项` }});
    mark.textContent = `已结束 ${completed} / ${total}`;
    const display = fdCreateDiv(ring, {cls: "flowdesk-ring-value", attr: {"aria-hidden": true}});
    display.style.setProperty("--fd-angle", (360 * completed / total) + "deg");
    // Keep the count legible for large cases without drawing dozens of tiny ticks.
    if (total > 1 && total <= 12) display.style.setProperty("--fd-step", (360 / total) + "deg");
    fdCreateSpan(display, { text: `${completed} / ${total}`, cls: "flowdesk-ring-count" });
    fdCreateSpan(display, { text: "已结束" });
  }
  const content = fdCreateDiv(card, "flowdesk-panel-case-summary");
  fdCreateDiv(content, {cls: "flowdesk-panel-label", text: stale ? "上次记录" : showCount ? "关联任务进度" : "整体进展"});
  if (hasWorkCaseCurrentItem(summary)) body(content, excerpt(firstParagraph(summary), 330), renderMarkdown);
  return true;
}
