import { fdCreateDiv, fdCreateEl, fdCreateSpan } from "./dom.js";
import { formatEntityStatus, formatReferenceLabel } from "./entity-presentation.js";
import { excerpt, firstParagraph } from "./reading-presentation.js";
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

/** Summarize only the observations already supplied by the host. */
export function renderAssociationOverview(container: HTMLElement, data: Overview, actions: {
  open(view: "task" | "case"): void;
  renderMarkdown(text: string, el: HTMLElement): Promise<void>;
}): void {
  const layout = fdCreateDiv(container, "flowdesk-dashboard-layout flowdesk-association-overview");
  const project = data.case?.dashboard?.workCase.project;
  const role = data.role === "orchestrator" ? "主控" : data.role === "worker" ? "Worker" : "";
  const identity = [project && formatReferenceLabel(project), role].filter(Boolean).join(" · ");
  if (identity) fdCreateDiv(layout, {cls: "flowdesk-muted", text: identity});

  function section(type: "task" | "case", entity: Entity<DashboardViewModel | WorkCaseViewModel>) {
    const area = fdCreateEl(layout, "section", {cls: "flowdesk-association-section", attr: {"data-layout-region": "main"}});
    const label = type === "task" ? "当前 Task" : entity.kind === "background" ? "背景 Case" : "执行 Case";
    const info = fdCreateDiv(area, "flowdesk-association-line");
    fdCreateSpan(info, {text: label});
    const task = entity.dashboard && "currentTask" in entity.dashboard ? entity.dashboard.currentTask : undefined;
    const state = formatEntityStatus(type, task?.status ?? entity.status ?? null, task?.statusIsCompleted);
    if (entity.status || task?.status) fdCreateSpan(info, {text: state.label, attr: {"data-tone": state.tone}});
    const title = entity.title || formatReferenceLabel(entity.id);
    const heading = fdCreateEl(area, "h2");
    const action = fdCreateEl(heading, "button", {cls: "flowdesk-association-open", text: title,
      attr: {type: "button", "aria-label": `查看${label}，${title}`}});
    action.addEventListener("click", () => actions.open(type));
    if (entity.availability !== "available" || !entity.dashboard) {
      fdCreateDiv(area, {cls: "flowdesk-session-warning", text: "来源暂不可读取，仍可查看引用。"});
    }
    return area;
  }

  function line(area: HTMLElement, label: string, text?: string | null) {
    if (!text?.trim()) return;
    fdCreateDiv(area, {text: label, cls: "flowdesk-association-label"});
    const paragraph = fdCreateDiv(area, "markdown-rendered");
    const summary = excerpt(firstParagraph(text), 330);
    void actions.renderMarkdown(summary, paragraph).catch(() => { paragraph.textContent = summary; });
  }

  const concerns: string[] = [];
  const task = data.task;
  if (task) {
    const area = section("task", task);
    const model = task.dashboard;
    if (model && task.availability === "available") {
      const mode = taskPanelReadingMode(model);
      if (task.staleReason || mode === "unknown") {
        concerns.push("暂时无法确认任务的当前进展，请查看 Task 详情。");
      } else if (mode === "done") {
        const result = latestRecord(model.content.records.execution);
        const complete = result && !result.source?.omitted && !result.source?.truncated;
        line(area, "结果概览", complete ? result.text : "请在 Task 中核对完整记录。");
      } else if (mode === "active") {
        const progress = readTaskOverviewProgress(model);
        if (progress.status === "current") {
          line(area, "当前进展", progress.progress);
          line(area, "下一步", progress.next);
        } else {
          concerns.push("任务进展的时间或来源待核实。");
        }
      } else if (mode === "blocked") {
        const blockers = model.currentTask.blockedBy;
        concerns.push(blockers.length ? "任务受阻，依赖 " + blockers.map(formatReferenceLabel).join("、") : "任务受阻，请查看阻塞记录。");
      } else if (mode === "open") {
        line(area, "目标", model.content.goal);
      }
    }
  }

  const work = data.case;
  if (work) {
    const area = section("case", work);
    const model = work.dashboard;
    if (model && work.availability === "available") {
      line(area, work.staleReason ? "上次记录" : "整体进展", model.current.progressSummary);
      const tasks = model.tasks;
      const {completed, total} = tasks.counts;
      if (!work.staleReason && tasks.observationHealth === "healthy" && tasks.coverage.complete &&
          completed !== null && total !== null && total > 0 && completed <= total) {
        const row = fdCreateDiv(area, "flowdesk-association-line");
        fdCreateSpan(row, {text: "关联任务"});
        fdCreateSpan(row, {text: `已结束 ${completed} / ${total}`});
        fdCreateEl(area, "progress", {attr: {value: completed, max: total, "aria-label": "已结束的关联任务"}});
      } else if (!tasks.coverage.complete || tasks.observationHealth !== "healthy") {
        concerns.push("关联任务统计不完整，请核对 Case。");
      }
      if (!work.staleReason) {
        for (const note of [model.current.blockers, model.current.pending]) {
          if (hasWorkCaseCurrentItem(note)) concerns.push(note.trim());
        }
      }
    }
  }
  if (concerns.length) {
    const section = fdCreateEl(layout, "section", "flowdesk-association-attention");
    fdCreateEl(section, "h3", {text: "需要关注"});
    const list = fdCreateEl(section, "ul");
    for (const text of new Set(concerns)) {
      const row = fdCreateEl(list, "li");
      const summary = excerpt(firstParagraph(text), 240);
      void actions.renderMarkdown(summary, row).catch(() => { row.textContent = summary; });
    }
  }
}
