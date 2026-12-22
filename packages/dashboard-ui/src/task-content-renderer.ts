import { fdCreateDiv, fdCreateEl, fdCreateSpan, fdSetAttr, fdSetText } from "./dom.js";
import { createTaskReadingSections, type TaskContent } from "./task-content.js";
import type { DashboardViewModel, SnapshotBodySection, SnapshotContractItem } from "./snapshot-model.js";
import { excerpt, firstParagraph, formatDisplayTime } from "./reading-presentation.js";
import { latestRecord, readTaskOverviewProgress, renderChildCounts, taskPanelReadingMode } from "./task-overview.js";
import { readProgressSection, renderProgressEvents } from "./progress-history.js";
import { bindProgressDisclosure } from "./progress-disclosure.js";
import type { NavigationModifiers } from "./task-navigation.js";
import { isShortPanelText, panelNext, panelNotice } from "./panel-elements.js";
import { displayTimedHeading } from "./progress-time.js";
const recordTitle = (heading: string): string => displayTimedHeading(heading)
    .replace(/^Execution Result/, "执行结果")
    .replace(/^Verification Result/, "验证结果")
    .replace(/^Delivery Record/, "交付记录");
export class TaskContentRenderer {
    constructor(private readonly dependencies: {
        renderMarkdown(text: string, element: HTMLElement, taskPath: string): Promise<void>;
        openSource(taskPath: string, section: SnapshotBodySection, event?: NavigationModifiers): Promise<void>;
        showSourceActions?: boolean;
        panelModel?: DashboardViewModel;
        panelOriginalStale?: boolean;
        historyContainer?: HTMLElement;
        signal?: AbortSignal;
        trackRender?(promise: Promise<void>): void;
    }) { }
    render(container: HTMLElement, content: TaskContent): void {
        const panel = this.dependencies.panelModel;
        const mode = panel?.currentTask.id === content.taskId ? taskPanelReadingMode(panel) : "unknown";
        const expandShort = panel?.currentTask.id === content.taskId && panel.observation.isTrustworthy
            && !panel.observation.isStale && !this.dependencies.panelOriginalStale;
        const chapters = panel ? fdCreateDiv(container, { cls: "flowdesk-panel-task-reading", attr: { "data-layout-region": "main" } }) : container;
        const body = (parent: HTMLElement, text: string) => {
            const element = fdCreateDiv(parent, { cls: "flowdesk-contract-scope-markdown markdown-rendered" });
            void this.dependencies.renderMarkdown(text, element, content.taskId).catch(() => fdSetText(element, text));
        };
        const source = (parent: HTMLElement, section: SnapshotBodySection) => {
            if (!this.dependencies.showSourceActions)
                return;
            const row = fdCreateDiv(parent, { cls: "flowdesk-source-actions" });
            const button = fdCreateEl(row, "button", { cls: "flowdesk-content-source", text: "在原文查看", attr: { "aria-label": `${section.source ? "打开这一条原文" : "打开任务原文"}：${displayTimedHeading(section.heading)}` } });
            button.addEventListener("click", event => { void this.dependencies.openSource(content.taskId, section, event); });
            if (section.source) {
                const details = fdCreateEl(row, "details", { cls: "flowdesk-source-details", attr: { "data-disclosure-key": `source:${section.heading}:${section.source.line_start ?? "unknown"}` } });
                fdCreateEl(details, "summary", { text: "来源" });
                const line = section.source.line_start, reliable = typeof line === "number" && Number.isInteger(line) && line > 0;
                fdCreateDiv(details, { cls: "flowdesk-muted", text: `${displayTimedHeading(section.source.section ?? section.heading)}${reliable ? ` · API details 第 ${line} 行` : " · API details 行位置未知"}` });
            }
        };
        const disclosure = (parent: HTMLElement, title: string, key: string, cls = "flowdesk-contract-item-details") => {
            const element = fdCreateEl(parent, "details", { cls, attr: { "data-disclosure-key": key } });
            fdCreateEl(element, "summary", { text: title, attr: { "data-focus-key": `disclosure:${key}` } });
            return element;
        };
        const reading = createTaskReadingSections(content);
        const markdown = (text: string, element: HTMLElement) =>
            this.dependencies.renderMarkdown(text, element, content.taskId).catch(() => fdSetText(element, text));
        const goal = panel ? excerpt(firstParagraph(content.goal)) : "";
        if (goal)
            body(fdCreateDiv(chapters, "flowdesk-panel-task-goal"), goal);
        if (panel && panel.currentTask.id === content.taskId)
            renderChildCounts(chapters, panel);
        if (panel && mode === "active") {
            const current = readTaskOverviewProgress(panel);
            const progress = fdCreateEl(chapters, "section", { cls: "flowdesk-panel-task-focus" });
            const event = fdCreateDiv(progress, "flowdesk-panel-task-event");
            const header = fdCreateDiv(event, "flowdesk-panel-task-row");
            fdCreateEl(header, "h3", { text: "当前进展" });
            if (current.status === "current" && current.progress) {
                if (current.timestamp)
                    fdCreateEl(header, "time", { text: formatDisplayTime(current.timestamp).replace(/^今天 /, ""), attr: { datetime: current.timestamp, title: current.timestamp } });
                body(event, current.progress);
                if (current.next !== null)
                    panelNext(progress, current.next, markdown);
            }
            else {
                fdCreateDiv(event, { cls: "flowdesk-muted", text: "当前进展未确认，可查看进展记录或原文。" });
            }
        }
        if (panel && (mode === "blocked" || mode === "cancel")) {
            const focus = fdCreateEl(chapters, "section", { cls: "flowdesk-panel-task-focus" });
            if (mode === "cancel")
                fdCreateEl(focus, "h3", { text: "取消原因" });
            if (mode === "blocked" && panel.currentTask.blockedBy.length)
                fdCreateDiv(focus, { cls: "flowdesk-muted", text: `阻塞依赖：${panel.currentTask.blockedBy.join("、")}` });
            const domains = reading.sections.filter(({ kind }) => kind === "domain").map(({ section }) => section);
            const groups = mode === "blocked" ? [
                { title: "阻塞记录", key: "blockers", names: /^(?:Blockers?|阻塞(?:说明|原因|记录)?)(?: \(.*\))?$/i },
                { title: "待定事项", key: "pending", names: /^(?:Pending Decisions?|待定(?:事项)?|待(?:决策|确认))(?: \(.*\))?$/i },
            ] : [
                { title: "原因记录", key: "cancellation", names: /^(?:Cancellation(?: Reason)?|Cancel(?:l?ed)? Reason|取消(?:原因|说明))(?: \(.*\))?$/i },
            ];
            const recorded = groups.map(group => ({
                ...group, records: domains.filter(section => group.names.test(section.heading)),
            })).filter(group => group.records.length);
            for (const group of recorded) {
                const latest = latestRecord(group.records);
                if (mode === "blocked" && latest && !latest.source?.truncated && !latest.source?.omitted && latest.text.trim()) {
                    panelNotice(focus, group.key === "pending" ? "pending" : "blocked", latest.text, markdown);
                    source(focus, latest);
                    continue;
                }
                const detail = disclosure(focus, group.title, `panel:${group.key}`);
                detail.open = true;
                if (!latest || latest.source?.truncated === true || latest.source?.omitted === true) {
                    fdCreateDiv(detail, { cls: "flowdesk-muted", text: "当前快照无法确认最近的完整记录，可查看历史原文。" });
                    continue;
                }
                body(detail, latest.text);
                source(detail, latest);
            }
            if (!recorded.length && (mode === "cancel" || !panel.currentTask.blockedBy.length))
                fdCreateDiv(focus, { cls: "flowdesk-muted", text: mode === "cancel" ? "当前快照未提供取消原因。" : "当前快照未提供阻塞说明。" });
        }
        const results = mode === "done" ? fdCreateEl(chapters, "section", { cls: "flowdesk-panel-task-results" }) : chapters;
        if (mode === "done")
            fdCreateEl(results, "h3", { text: "结果概览" });

        if (panel && content.steps.trim()) {
            const steps = fdCreateEl(chapters, "section", { cls: "flowdesk-panel-task-steps" });
            const header = fdCreateDiv(steps, "flowdesk-panel-task-row");
            fdCreateEl(header, "h3", { text: "执行清单" });
            const list = fdCreateDiv(steps, "flowdesk-contract-scope-markdown markdown-rendered");
            // Count only checkboxes emitted by the Markdown renderer, never examples inside code.
            const rendered = markdown(content.steps, list).then(() => {
                const boxes = Array.from(list.querySelectorAll("input")).filter(input => input.type === "checkbox" && input.disabled);
                if (boxes.length) {
                    const checked = boxes.filter(box => box.checked).length;
                    fdCreateSpan(header, { text: `已勾选 ${checked} / ${boxes.length}` });
                }
            });
            this.dependencies.trackRender?.(rendered);
        }
        const renderAcceptance = () => {
            if (!content.acceptance.length)
                return;
            const checked = content.acceptance.filter(item => item.checked === true).length;
            const title = panel ? `验收标准 · 原文已勾选 ${checked}/${content.acceptance.length}` : "验收标准";
            const group = disclosure(chapters, title, "acceptance", "flowdesk-acceptance-group");
            group.open = !panel || (expandShort && isShortPanelText(
                content.acceptance.map(item => item.text ?? item.label ?? ""), 96));
            if (!panel)
                fdCreateDiv(group, { cls: "flowdesk-muted", text: "仅显示原文记录；勾选不代表验证通过。修改请在任务原文进行。" });
            const list = fdCreateEl(group, "ul", { cls: "flowdesk-acceptance-list" });
            for (const item of content.acceptance) {
                const row = fdCreateEl(list, "li", { cls: "flowdesk-acceptance-item" });
                const marked = item.checked === true ? "原文已勾选" : item.checked === false ? "原文未勾选" : "原文无勾选标记";
                fdCreateSpan(row, { cls: `flowdesk-acceptance-marker is-${item.checked === true ? "checked" : item.checked === false ? "unchecked" : "plain"}`, text: item.checked === true ? "✓" : item.checked === false ? "○" : "•", attr: { "aria-label": marked, title: marked } });
                body(row, item.text ?? item.label ?? "");
            }
            source(group, { heading: "验收", level: 2, text: "" });
        };
        if (mode === "active")
            renderAcceptance();
        const fullGoal = panel && goal === content.goal.trim() ? "" : content.goal;
        const specificationSections = mode === "open"
            ? [["目标", fullGoal], ["范围", content.scopeText], ["背景", content.why]]
            : [["目标", fullGoal], ["背景", content.why], ["范围", content.scopeText]];
        if (!panel)
            specificationSections.push(["执行清单", content.steps]);
        if (!panel || specificationSections.some(([, text]) => text) || (!goal && !content.steps.trim())) {
            const specification = disclosure(chapters, "任务说明", "task-specification", "flowdesk-task-specification");
            specification.open = !panel || (expandShort && isShortPanelText(
                [content.goal, content.scopeText, content.why], 80));
            for (const [heading, text] of specificationSections) {
                if (!text)
                    continue;
                const section = fdCreateDiv(specification, { cls: "flowdesk-specification-section" });
                fdCreateEl(section, "h3", { text: heading });
                body(section, text);
            }
            if (!content.goal && !content.why && !content.scopeText && !content.steps)
                fdCreateDiv(specification, { cls: "flowdesk-muted", text: panel ? "未提供任务说明，可在下方核对来源。" : "未提供任务说明；可从任务标题打开原文件。" });
            source(specification, { heading: "任务说明", level: 2, text: content.goal });
        }
        const items = (heading: string, entries: SnapshotContractItem[]) => {
            if (!entries.length)
                return;
            const group = disclosure(chapters, `${heading} · ${entries.length} 条`, `list:${heading}`);
            for (const item of entries) {
                const entry = fdCreateDiv(group, { cls: "flowdesk-specification-section" });
                body(entry, item.text ?? item.label ?? "");
            }
            source(group, { heading, level: 2, text: "" });
        };
        if (mode === "open")
            renderAcceptance();
        items("需求", content.requirements);
        items("场景", content.scenarios);
        if (mode !== "active" && mode !== "open")
            renderAcceptance();
        if (!reading.orderComplete)
            fdCreateDiv(chapters, { cls: "flowdesk-muted", text: "部分段落无可靠位置，完整顺序请查看原文件。" });
        for (const [kind, title] of [["execution", "执行结果"], ["verification", "验证结果"], ["delivery", "交付记录"]] as const) {
            const records = content.records[kind];
            if (!records.length) {
                if (mode === "done")
                    fdCreateDiv(results, { cls: "flowdesk-muted", text: `当前快照未提供${title}。` });
                continue;
            }
            const latest = latestRecord(records);
            const complete = latest && (!panel || (latest.source?.truncated !== true && latest.source?.omitted !== true));
            const result = disclosure(results, complete ? `最近${title} · 摘录` : `${title} · 最近记录未确认`, `result:${kind}`, "flowdesk-contract-item-details flowdesk-record-round");
            result.open = mode === "done" && Boolean(complete);
            if (complete) {
                if (!panel)
                    fdCreateDiv(result, { cls: "flowdesk-muted", text: "最近一条结果的首段摘录；全文和历轮结果保留在过程记录。" });
                body(result, excerpt(firstParagraph(latest.text)));
                source(result, latest);
            }
            else
                fdCreateDiv(result, { cls: "flowdesk-muted", text: "无法确认最近一轮；完整结果保留在过程记录。" });
        }
        const progress = readProgressSection(content.domainSections);
        const historyContainer = this.dependencies.historyContainer ?? chapters;
        if (progress) {
            const log = panel ? disclosure(historyContainer, `进展记录 · ${progress.events.length} 条`, "panel-progress-history") : historyContainer;
            if (panel)
                (log as HTMLDetailsElement).open = mode === "cancel";
            const section = fdCreateEl(log, "section", { cls: "flowdesk-progress-log" });
            const heading = fdCreateDiv(section, { cls: "flowdesk-log-heading" });
            if (!panel)
                fdCreateEl(heading, "h3", { text: "进度日志" });
            const count = fdCreateSpan(heading, { cls: "flowdesk-muted", text: `最近 ${Math.min(3, progress.events.length)} 条 · 摘录` });
            const all = disclosure(section, `查看全部进度记录（${progress.events.length} 条）`, "all-progress", "flowdesk-log-all");
            const full = fdCreateDiv(all, { cls: "flowdesk-log-full", attr: { "data-reading-scroll-key": "progress-history", role: "region", "aria-label": "完整进度记录", tabindex: "0" } });
            const entries = fdCreateDiv(full, { cls: "flowdesk-log-full-entries" });
            const more = fdCreateEl(full, "button", { cls: "flowdesk-log-more", attr: { "data-focus-key": "progress-history-more" } });
            let shown = 0, busy = false, loading: Promise<void> | undefined;
            const caption = (expanded: boolean) => fdSetText(count, expanded ? `已显示 ${shown}/${progress.events.length} 条 · 原文` : `最近 ${Math.min(3, progress.events.length)} 条 · 摘录`);
            const load = (desired = Math.max(12, Number(full.getAttribute("data-reading-items")) || 0)) => {
                if (this.dependencies.signal?.aborted)
                    return;
                if (busy)
                    return loading;
                if (shown >= progress.events.length)
                    return;
                const end = Math.min(progress.events.length, Math.max(shown, desired)), jobs: Array<{
                    text: string;
                    element: HTMLElement;
                }> = [];
                if (end === shown)
                    return;
                renderProgressEvents(entries, progress.events.slice(progress.events.length - end, progress.events.length - shown), (text, element) => jobs.push({ text, element }), true);
                shown = end;
                fdSetAttr(full, "data-reading-items", String(shown));
                busy = true;
                more.disabled = true;
                caption(all.open);
                fdSetText(more, `加载更早记录（剩余 ${progress.events.length - shown} 条）`);
                more.hidden = shown === progress.events.length;
                const render = (async () => {
                    try {
                        for (const job of jobs) {
                            if (this.dependencies.signal?.aborted)
                                return;
                            try {
                                await this.dependencies.renderMarkdown(job.text, job.element, content.taskId);
                            }
                            catch {
                                if (!this.dependencies.signal?.aborted)
                                    fdSetText(job.element, job.text);
                            }
                        }
                    }
                    finally {
                        busy = false;
                        more.disabled = Boolean(this.dependencies.signal?.aborted);
                    }
                })();
                loading = render;
                this.dependencies.trackRender?.(render);
                return render;
            };
            more.addEventListener("click", () => load(shown + 12));
            const recent = fdCreateDiv(section, { cls: "flowdesk-log-recent" });
            renderProgressEvents(recent, progress.events.slice(-3), markdown, false);
            bindProgressDisclosure(all, all.querySelectorAll("summary")[0], recent, full, progress.events.length, { signal: this.dependencies.signal, ensureHistory: () => load(), onChange: caption });
        }
        const remaining = reading.sections.filter(item => item.section !== progress?.section);
        if (!remaining.length)
            return;
        const history = disclosure(historyContainer, `其他过程资料（${remaining.length} 段）`, "process-records", "flowdesk-contract-item-details flowdesk-process-records");
        fdCreateDiv(history, { cls: "flowdesk-muted", text: "按原文顺序连续保留正文、历史进度与历轮结果。" });
        for (const { kind, section: original } of remaining) {
            const entry = fdCreateDiv(history, { cls: "flowdesk-process-entry", attr: { "data-record-kind": kind } });
            fdCreateEl(entry, original.level === 3 ? "h3" : "h2", { text: recordTitle(original.heading) });
            body(entry, original.text);
        }
        source(history, { heading: "过程记录", level: 2, text: "" });
    }
}
