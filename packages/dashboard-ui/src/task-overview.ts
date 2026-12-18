import { fdCreateDiv, fdCreateEl, fdSetText } from "./dom.js";
import type { DashboardViewModel, SnapshotBodySection, SnapshotSource } from "./snapshot-model.js";
import { createTaskCurrentProgress } from "./task-current-progress.js";
import { excerpt, firstParagraph, formatDisplayTime } from "./reading-presentation.js";
import type { NavigationModifiers } from "./task-navigation.js";
export function latestRecord(records: SnapshotBodySection[]): SnapshotBodySection | null {
    if (!records.length)
        return null;
    if (records.length === 1)
        return records[0];
    if (records.some(r => !Number.isInteger(r.source?.line_start) || Number(r.source?.line_start) < 1))
        return null;
    const ordered = [...records].sort((a, b) => Number(a.source!.line_start) - Number(b.source!.line_start));
    if (ordered[ordered.length - 1].source?.line_start === ordered[ordered.length - 2].source?.line_start)
        return null;
    return ordered[ordered.length - 1];
}
export type TaskPanelReadingMode = "open" | "active" | "blocked" | "done" | "cancel" | "unknown";

export function taskPanelReadingMode(model: DashboardViewModel): TaskPanelReadingMode {
    if (!model.observation.isTrustworthy || model.observation.isStale)
        return "unknown";
    const { status, statusIsCompleted, isBlocked } = model.currentTask;
    const token = status.trim().toLowerCase();
    if (statusIsCompleted === true)
        return token === "done" ? "done" : token === "cancel" ? "cancel" : "unknown";
    if (statusIsCompleted !== false || token === "done" || token === "cancel")
        return "unknown";
    if (isBlocked || token === "blocked")
        return "blocked";
    if (token === "in-progress" || token === "running")
        return "active";
    return token === "open" ? "open" : "unknown";
}

export function readTaskOverviewProgress(model: DashboardViewModel) {
    return createTaskCurrentProgress(model.content, {
        statusIsCompleted: model.currentTask.statusIsCompleted,
        observedAt: model.observation.generatedAt,
        observationHealthy: model.observation.isTrustworthy && !model.observation.isStale
            && !model.diagnostics.some(diagnostic => /truncat|body_omitted|progress_omitted|response_too_large/i.test(diagnostic.code)),
    });
}

export function renderChildCounts(container: HTMLElement, model: DashboardViewModel): void {
    if (!model.currentTask.hasChildren) return;
    const ended = model.children.filter(child => child.subtreeTerminal === true).length;
    const gap = model.children.some(child => child.subtreeTerminal === null) ? " · 含未知状态" : "";
    fdCreateDiv(container, {
        cls: "flowdesk-overview-rollup",
        text: `直接子任务：成功 ${model.rollup.childrenTrustedDone}/${model.children.length} · 已结束 ${ended}/${model.children.length}${gap}`,
    });
}

export function renderTaskOverview(container: HTMLElement, model: DashboardViewModel, dependencies: {
    renderMarkdown(text: string, el: HTMLElement, taskId: string): Promise<void>;
    openSource(taskId: string, source: SnapshotSource, heading: string, text: string, event?: NavigationModifiers): Promise<void>;
    showSourceActions?: boolean;
}): HTMLElement {
    const healthy = model.observation.isTrustworthy && !model.observation.isStale;
    const current = readTaskOverviewProgress(model);
    const card = fdCreateDiv(container, { cls: "flowdesk-task-overview flowdesk-dashboard-section" });
    fdCreateDiv(card, { cls: "flowdesk-dashboard-section-title", text: model.currentTask.statusIsCompleted === true ? "结果概览" : model.currentTask.isBlocked ? "当前工作 · 有阻塞" : "当前工作" });
    const markdown = (parent: HTMLElement, text: string, cls: string, field?: string) => {
        const el = fdCreateDiv(parent, { cls: `${cls} markdown-rendered`, attr: field ? { "data-current-field": field } : {} });
        void dependencies.renderMarkdown(text, el, model.currentTask.id).catch(() => fdSetText(el, text));
    };
    renderChildCounts(card, model);
    if (!healthy)
        fdCreateDiv(card, { cls: "flowdesk-overview-gap", text: "当前观测不完整或已过期；以下内容仅供查阅，刷新后再判断当前工作。" });
    if (model.currentTask.statusIsCompleted === true) {
        for (const [kind, label, records] of [["result", "执行结果摘录", model.content.records.execution], ["verification", "验证记录摘录", model.content.records.verification]] as const) {
            const row = fdCreateDiv(card, { cls: `flowdesk-overview-${kind}` });
            fdCreateDiv(row, { cls: "flowdesk-summary-label", text: label });
            const record = latestRecord(records);
            if (record) {
                markdown(row, excerpt(firstParagraph(record.text)), "flowdesk-overview-excerpt");
                if (record.timestamp)
                    fdCreateDiv(row, { cls: "flowdesk-muted", text: `记录时间：${formatDisplayTime(record.timestamp)}`, attr: { title: record.timestamp } });
            }
            else
                fdCreateDiv(row, { cls: "flowdesk-muted", text: records.length ? "无法确认最近一轮；请展开工作记录。" : "未提供记录；可读取 API 原文。" });
        }
        fdCreateDiv(card, { cls: "flowdesk-muted", text: "完成时间：未提供准确字段；记录时间独立显示。验证摘录不代表新增验收结论。" });
    }
    else {
        const progress = fdCreateDiv(card, { cls: "flowdesk-overview-progress" });
        if (current.progress)
            markdown(progress, excerpt(firstParagraph(current.progress)), "flowdesk-overview-excerpt");
        else
            fdCreateDiv(progress, { cls: "flowdesk-muted", text: "当前进展未确认，请查看记录或读取 API 原文。" });
        if (current.next !== null) {
            const next = fdCreateDiv(card, { cls: "flowdesk-overview-next" });
            fdCreateDiv(next, { cls: "flowdesk-summary-label", text: "下一步" });
            markdown(next, excerpt(current.next), "flowdesk-overview-excerpt");
        }
        if (model.currentTask.isBlocked)
            fdCreateDiv(card, { cls: "flowdesk-overview-gap", text: `TaskNotes 标记为阻塞${model.currentTask.blockedBy.length ? `；关联：${model.currentTask.blockedBy.join("、")}` : ""}` });
    }
    const progressPanel = fdCreateDiv(card, { cls: "flowdesk-task-current-progress" });
    const record = fdCreateEl(progressPanel, "details", { cls: "flowdesk-overview-history", attr: { "data-disclosure-key": "overview-progress" } });
    fdCreateEl(record, "summary", { text: current.status === "historical" ? "最近 Progress（历史）" : current.status === "current" ? "查看完整进展与下一步" : current.progress ? "Progress 片段（当前性未确认）" : "当前 Progress：unknown" });
    if (current.timestamp)
        fdCreateDiv(record, { cls: "flowdesk-muted", text: `事件时间：${formatDisplayTime(current.timestamp)} · snapshot 生成于 ${formatDisplayTime(model.observation.generatedAt)}`, attr: { title: `${current.timestamp} · ${model.observation.generatedAt}` } });
    // Full original text remains in the expandable reading view. Only the top excerpt is bounded.
    for (const [field, text] of [["progress", current.progress], ["next", current.next]] as const)
        if (text !== null)
            markdown(record, text, "flowdesk-contract-scope-markdown", field);
    for (const gap of current.gaps) {
        fdCreateDiv(record, { cls: "flowdesk-muted", text: gap });
        if (current.status === "unknown")
            fdCreateDiv(card, { cls: "flowdesk-overview-gap", text: gap });
    }
    if (current.source && dependencies.showSourceActions) {
        const source = fdCreateEl(record, "button", { cls: "flowdesk-content-source", text: "打开 Progress 原文" });
        const original = model.content.domainSections.find(s => s.level === 2 && s.heading === "Progress");
        source.addEventListener("click", event => { void dependencies.openSource(model.currentTask.id, current.source!, "Progress", original?.text ?? "", event); });
    }
    return card;
}
