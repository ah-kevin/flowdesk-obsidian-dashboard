import { fdCreateDiv, fdCreateEl, fdCreateSpan } from "./dom.js";
import { formatEntityStatus, formatReferenceLabel } from "./entity-presentation.js";
import { excerpt, firstParagraph } from "./reading-presentation.js";
import { panelCaseProgress, panelIcon, panelNext, panelNotice } from "./panel-elements.js";
import type { DashboardViewModel } from "./snapshot-model.js";
import { latestRecord, readTaskOverviewProgress, taskPanelReadingMode } from "./task-overview.js";
import { hasWorkCaseCurrentItem } from "./work-case-presentation.js";
import type { WorkCaseViewModel } from "./work-case-model.js";

interface Entity<T> {
  id: string;
  title?: string;
  status?: string;
  kind?: "background" | "execution";
  availability: "available" | "unavailable";
  staleReason?: string;
  dashboard?: T;
}

interface Overview {
  task?: Entity<DashboardViewModel>;
  case?: Entity<WorkCaseViewModel>;
  role?: string | null;
}

type Page = "task" | "case";

/** Only display observations supplied for this panel. No inferred project from a path. */
export function panelIdentity(project?: string | null, role?: string | null): string {
  const actor = role === "orchestrator" ? "主控" : role === "worker" ? "Worker" : role === "ordinary" ? "普通会话" : "";
  return [project && formatReferenceLabel(project), actor].filter(Boolean).join(" · ");
}

export function renderPanelHeading(parent: HTMLElement, type: Page,
    entity: Entity<DashboardViewModel | WorkCaseViewModel>, open?: () => void) {
  const header = fdCreateDiv(parent, { cls: "flowdesk-session-heading", attr: {"data-entity": type} });
  const label = type === "task" ? "当前任务" : entity.kind === "background" ? "背景 Case" : "执行 Case";
  const row = fdCreateDiv(header, "flowdesk-association-line");
  const kind = fdCreateSpan(row, "flowdesk-session-kind");
  panelIcon(kind, type, 17);
  fdCreateSpan(kind, { text: label });
  const model = entity.dashboard && "currentTask" in entity.dashboard ? entity.dashboard : undefined;
  const raw = entity.status || model?.currentTask.status;
  if (raw) {
    // Preserve the observed status on the raw Task if it differs from the snapshot.
    const blocked = model && model.currentTask.status === raw && taskPanelReadingMode(model) === "blocked";
    const state = formatEntityStatus(type, blocked ? "blocked" : raw, model?.currentTask.statusIsCompleted);
    fdCreateSpan(row, { cls: "flowdesk-session-task-status", text: state.label,
      attr: { "data-tone": state.tone, title: raw } });
  }
  const title = entity.title || formatReferenceLabel(entity.id);
  const heading = fdCreateEl(header, "h2", "flowdesk-session-title flowdesk-task-title");
  const aria = (type === "task" ? "当前 Task" : label) + "，" + title;
  if (open) {
    const action = fdCreateEl(heading, "button", { cls: "flowdesk-association-open", text: title,
      attr: {type: "button", "aria-label": "查看" + aria} });
    panelIcon(action, "arrow");
    action.addEventListener("click", open);
  } else {
    heading.textContent = title;
    heading.setAttribute("aria-label", aria);
  }
}

/** Warnings precede the current task. Never promote an old observation into a reminder. */
export function renderAssociationOverview(container: HTMLElement, data: Overview, actions: {
  open(view: Page): void;
  renderMarkdown(text: string, el: HTMLElement): Promise<void>;
}): void {
  const layout = fdCreateDiv(container, "flowdesk-dashboard-layout flowdesk-association-overview");
  const attention = fdCreateDiv(layout, "flowdesk-association-attention");
  const seen = new Set<string>();
  const {renderMarkdown} = actions;
  function notice(target: Page, kind: "pending" | "blocked" | "warning", text: string) {
    if (seen.has(text)) return;
    seen.add(text);
    panelNotice(attention, kind, excerpt(firstParagraph(text), 240), renderMarkdown,
      () => actions.open(target), target === "case" ? "Case" : "Task");
  }

  function section(type: Page, entity: Entity<DashboardViewModel | WorkCaseViewModel>) {
    const area = fdCreateEl(layout, "section", {cls: "flowdesk-association-section", attr: {"data-entity": type, "data-layout-region": "main"}});
    renderPanelHeading(area, type, entity, () => actions.open(type));
    if (entity.availability !== "available" || !entity.dashboard) {
      fdCreateDiv(area, {cls: "flowdesk-session-warning", text: "来源暂不可读取，仍可查看引用。"});
    }
    return area;
  }

  function line(area: HTMLElement, text?: string | null, label?: string) {
    if (!text?.trim()) return;
    if (label) fdCreateDiv(area, {text: label, cls: "flowdesk-association-label"});
    const paragraph = fdCreateDiv(area, "markdown-rendered");
    const summary = excerpt(firstParagraph(text), 330);
    void renderMarkdown(summary, paragraph).catch(() => { paragraph.textContent = summary; });
  }

  const task = data.task;
  if (task) {
    const area = section("task", task);
    const model = task.dashboard;
    if (model && task.availability === "available") {
      const mode = taskPanelReadingMode(model);
      if (task.staleReason || mode === "unknown") {
        notice("task", "warning", "暂时无法确认任务的当前进展，请查看 Task 详情。");
      } else if (mode === "done") {
        const result = latestRecord(model.content.records.execution);
        const complete = result && !result.source?.omitted && !result.source?.truncated;
        line(area, complete ? result.text : "请在 Task 中核对完整记录。", "结果概览");
      } else if (mode === "active") {
        const progress = readTaskOverviewProgress(model);
        if (progress.status === "current") {
          line(area, progress.progress);
          if (progress.next) panelNext(area, excerpt(firstParagraph(progress.next), 330), renderMarkdown);
        } else {
          notice("task", "warning", "任务进展的时间或来源待核实。");
        }
      } else if (mode === "blocked") {
        const blockers = model.currentTask.blockedBy;
        notice("task", "blocked", blockers.length ? "任务受阻，依赖 " + blockers.map(formatReferenceLabel).join("、") : "任务受阻，请查看阻塞记录。");
        line(area, model.content.goal);
      } else if (mode === "open") {
        line(area, model.content.goal, "目标");
      }
    }
  }

  const work = data.case;
  if (work) {
    const area = section("case", work);
    const model = work.dashboard;
    if (model && work.availability === "available") {
      panelCaseProgress(area, model, Boolean(work.staleReason), renderMarkdown);
      const {tasks, current} = model;
      if (!tasks.coverage.complete || tasks.observationHealth !== "healthy") {
        notice("case", "warning", "关联任务统计不完整，请核对 Case。");
      }
      if (!work.staleReason) {
        if (hasWorkCaseCurrentItem(current.blockers)) notice("case", "blocked", current.blockers.trim());
        if (hasWorkCaseCurrentItem(current.pending)) notice("case", "pending", current.pending.trim());
      }
    }
  }
  if (!seen.size) attention.remove();
}
