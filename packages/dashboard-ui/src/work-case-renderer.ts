import { fdAddClass, fdCreateDiv, fdCreateEl, fdCreateSpan, fdRemoveClass, fdSetText } from "./dom.js";
import { isShortPanelText, panelIcon } from "./panel-elements.js";
import { createResumePresentation } from "./resume-presentation.js";
import { createContinuationCard } from "./continuation-card.js";
import { excerpt, firstParagraph, formatDisplayTime } from "./reading-presentation.js";
import { beijingProgressTime } from "./progress-time.js";
import type { CoreResolution } from "./host-types.js";
import type { SnapshotSource } from "./snapshot-model.js";
import { formatEntityStatus, formatReferenceLabel } from "./entity-presentation.js";
import type { WorkCaseRenderState } from "./host-types.js";
import type { WorkCaseSourceRange, WorkCaseViewModel } from "./work-case-model.js";
import type { TaskNavigationOrigin, NavigationModifiers } from "./task-navigation.js";
import { CaseReferenceList } from "./case-reference-list.js";
import type { DashboardAction } from "./host-types.js";
import { parseQuotedProgress, renderProgressEvents } from "./progress-history.js";
import { caseTaskBranches, type CaseTaskBranch, createWorkCasePresentation, hasWorkCaseCurrentItem, type WorkCasePresentation, type WorkCaseTaskPresentation, } from "./work-case-presentation.js";

export const CORE_SOURCE_LABEL = {
  fixed: "固定路径",
  "claude-installed": "Claude 安装登记",
  "codex-cache": "Codex 缓存候选",
} satisfies Record<CoreResolution["source"], string>;

type WorkCaseSectionPresentation = WorkCasePresentation["sections"][number];
type TaskObservation = "current" | "partial" | "stale";

function hasCompleteTaskCounts(model: WorkCaseViewModel): boolean {
    const { coverage, observationHealth, counts: { total, completed }, items } = model.tasks;
    return observationHealth === "healthy" && coverage.complete && total === items.length &&
        completed !== null && Number.isSafeInteger(completed) && completed >= 0 && completed <= total;
}

function latestProgressTime(progress: WorkCaseViewModel["recentProgress"]): string | undefined {
    let latest: string | undefined;
    for (const { timestamp } of progress) {
        if (!timestamp) continue;
        // Older progress rows contain a Beijing display time without an offset.
        const instant = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(timestamp)
            ? timestamp.replace(" ", "T") + ":00+08:00" : timestamp;
        if (beijingProgressTime(instant) && (!latest || Date.parse(instant) > Date.parse(latest))) latest = instant;
    }
    return latest;
}

export interface WorkCaseRendererDependencies {
    /** Codex reads complete section groups in a compact panel; Obsidian retains its source excerpts. */
    fullSections?: boolean;
    caseKind?: "execution" | "background";
    canPreviewTask?(id: string): boolean;
    refresh(): Promise<void> | void;
    openTask(taskPath: string, origin: TaskNavigationOrigin, event?: NavigationModifiers): Promise<void> | void;
    openCaseSource(casePath: string, source: WorkCaseSourceRange, event?: NavigationModifiers): Promise<void> | void;
    openRelated(target: string, casePath: string, event?: NavigationModifiers): Promise<void> | void;
    copyText?(text: string): Promise<void>;
    openTaskSource?(taskPath: string, source: SnapshotSource, event?: NavigationModifiers): Promise<void>;
    renderMarkdown?(text: string, element: HTMLElement, sourcePath: string): Promise<void>;
    coreInfo?(): CoreResolution | null;
    openSettings?(): void;
    openActions?(title: string, actions: DashboardAction[]): void;
    openContent?(title: string, render: (container: HTMLElement) => void): void;
    editCase?(casePath: string, event?: NavigationModifiers): Promise<void> | void;
    icon?(element: HTMLElement, name: string): void;
}
export class WorkCaseDashboardRenderer {
    private readonly taskChoices = new Map<string, {
        selected: Set<string>;
        known: Set<string>;
    }>();
    private readonly referenceList = new CaseReferenceList();
    constructor(private readonly dependencies: WorkCaseRendererDependencies) { }
    snapshotReadingChoices(): unknown[] { return this.referenceList.snapshot(); }
    restoreReadingChoices(value: unknown): void { this.referenceList.restoreSnapshot(value); }
    reset(container: HTMLElement): void {
        this.referenceList.deactivate();
        fdRemoveClass(container, "flowdesk-case-dashboard");
        fdRemoveClass(container, "flowdesk-case-reading");
    }
    render(container: HTMLElement, state: WorkCaseRenderState): void {
        this.referenceList.deactivate();
        fdAddClass(container, "flowdesk-case-dashboard");
        const compact = this.dependencies.fullSections === true;
        if (compact) fdAddClass(container, "flowdesk-case-reading");
        if (!state.model) {
            this.renderShell(container, state);
            return;
        }
        const presentation = createWorkCasePresentation(state.model, { compact });
        if (compact) {
            this.renderPanel(container, state, presentation);
            return;
        }
        this.renderHeader(container, state, presentation);
        this.renderObservation(container, state, presentation);
        this.renderCurrent(container, state, presentation);
        this.renderTasks(container, presentation);
        this.renderRelated(container, state, presentation);
        this.renderProgress(container, state, presentation);
        this.renderSections(container, state, presentation);
        this.renderTechnicalContext(container, presentation);
        this.renderDiagnostics(container, presentation);
    }
    private renderPanel(container: HTMLElement, state: WorkCaseRenderState, presentation: WorkCasePresentation): void {
        const model = state.model!;
        const header = fdCreateDiv(container, "flowdesk-case-header");
        const top = fdCreateDiv(header, "flowdesk-case-header-top");
        const kind = fdCreateSpan(top, "flowdesk-session-kind");
        panelIcon(kind, "case");
        fdCreateSpan(kind, { text: this.dependencies.caseKind === "background" ? "背景 Case" : this.dependencies.caseKind === "execution" ? "执行 Case" : "Case" });
        const status = formatEntityStatus("case", model.workCase.status);
        fdCreateSpan(top, { cls: "flowdesk-case-status is-" + status.tone, text: status.label, attr: { title: status.raw || "未记录" } });
        this.renderTitle(fdCreateEl(header, "h2", "flowdesk-case-heading"), state, presentation);
        for (const badge of presentation.header.badges) fdCreateSpan(header, { cls: "flowdesk-case-badge", text: badge });

        const stale = Boolean(state.staleReason || state.error);
        const complete = hasCompleteTaskCounts(model);
        const tasks: TaskObservation = stale ? "stale" : complete ? "current" : "partial";
        const goal = presentation.sections.find(group => group.key === "goal");
        if (goal?.items.length)
            this.renderRecordGroup(container, state, goal, !stale && isShortPanelText(goal.items.map(item => item.text), 82), true);
        this.renderPanelCurrent(container, state, tasks);
        this.renderTasks(container, presentation, tasks);
        const records = fdCreateDiv(container, "flowdesk-case-record");
        const limits: Partial<Record<WorkCaseSectionPresentation["key"], number>> = {
            decisions: 90, definitionOfDone: 98, outcome: 82,
        };
        for (const group of presentation.sections) {
            if (!group.items.length || group.key === "goal" ||
                (group.key === "blockers" && !group.items.some(item => hasWorkCaseCurrentItem(item.text)))) continue;
            const limit = limits[group.key];
            const open = !stale && limit !== undefined && isShortPanelText(group.items.map(item => item.text), limit);
            this.renderRecordGroup(records, state, group, open, false);
        }
        this.renderProgress(records, state, presentation);
        this.renderRelated(records, state, presentation);
        this.renderBackgroundSections(records, state);
        const observation = this.renderObservation(container, state, presentation, tasks);
        this.renderMetadata(observation, state, presentation);
        this.renderTaskCounts(observation, presentation, complete ? tasks : "partial");
        this.renderTechnicalContext(observation, presentation);
        this.renderDiagnostics(container, presentation);
    }
    private renderPanelCurrent(container: HTMLElement, state: WorkCaseRenderState, tasks: TaskObservation): void {
        const model = state.model!;
        const fields = [
            ["blockers", "story-stop", "当前阻塞", "block", "上次记录的风险与阻塞"],
            ["progressSummary", "story-now", "当前进展", null, "上次观测进展全文"],
            ["next", "story-next", model.workCase.status === "parked" ? "下次继续" : "下一步", "next", "上次记录的下一步"],
            ["pending", "story-ask", "待确认", "ask", "上次记录的待处理事项"],
        ] as const;
        const current = fdCreateDiv(container, "flowdesk-case-current reading-current");
        this.renderCurrentWarning(current, state);
        if (tasks !== "current") {
            fdCreateDiv(current, { cls: "flowdesk-case-stale-warning", text: state.staleReason || state.error || "关联读取不完整，仅显示已读取的任务。" });
        }
        for (const [key, cls, label, icon, historicalLabel] of fields) {
            const value = model.current[key];
            if (!hasWorkCaseCurrentItem(value) || value.trim() === "未记录") continue;
            if (tasks === "stale" || (tasks === "partial" && key === "next")) {
                const history = panelFold(current, key === "next" ? "flowdesk-case-next" : "flowdesk-case-current-full",
                    "current:" + key, tasks === "stale" ? historicalLabel : "案卷记录的下一步（待核）");
                this.markdown(history, value, state.casePath, "flowdesk-case-current-original");
                continue;
            }
            const section = fdCreateEl(current, "section", "story " + cls);
            const head = fdCreateDiv(section, "story-head");
            if (icon) panelIcon(head, icon, 15);
            fdCreateSpan(head, { text: label });
            if (key === "progressSummary") {
                const latest = latestProgressTime(model.recentProgress);
                if (latest) fdCreateEl(head, "time", {
                    cls: "story-time", text: "最近记录 " + formatDisplayTime(latest),
                    attr: { datetime: latest, title: "最近一条进展 · 北京时间" },
                });
            }
            this.markdown(section, value, state.casePath, "story-body");
        }
        if (!current.children.length) current.hidden = true;
    }
    private renderObservation(container: HTMLElement, state: WorkCaseRenderState, presentation: WorkCasePresentation, tasks?: TaskObservation): HTMLElement {
        const compact = this.dependencies.fullSections === true;
        const health = tasks && tasks !== "current" && presentation.tasks.health === "healthy" ? "degraded" : presentation.tasks.health;
        const observation = fdCreateEl(container, "details", {
            cls: `flowdesk-case-observation is-${state.staleReason ? "degraded" : health}`,
            attr: { title: state.casePath, "data-disclosure-key": "case-source" },
        });
        const core = state.coreInfo;
        const format = state.model?.current.formatStatus;
        let observationLabel = compact ? "读取信息" : "来源读取完整";
        if (state.staleReason || (compact && state.error)) observationLabel = "旧数据";
        else if (health !== "healthy") observationLabel = "关联读取不完整";
        else if (format === "partial" || format === "unparsed") observationLabel = "当前进展需核对";
        fdCreateEl(observation, "summary", { text: `${observationLabel}${core && !compact ? ` · Core ${core.version}` : ""}` });
        const coreDetails = core ? `\n${compact ? `Core ${core.version} · ` : ""}${CORE_SOURCE_LABEL[core.source]} · ${core.root}` : "";
        fdCreateDiv(observation, { cls: "flowdesk-muted", text: `Work Case schema 1 · ${state.loading ? "刷新中 · 上次读取" : "读取于"} ${formatDisplayTime(state.loadedAt)} · ${state.casePath}${coreDetails}` });
        if (!compact && (state.error || state.staleReason)) {
            fdCreateDiv(container, {
                cls: "flowdesk-case-stale-warning",
                text: state.staleReason || state.error,
            });
        }
        return observation;
    }
    private renderShell(container: HTMLElement, state: WorkCaseRenderState): void {
        const header = fdCreateDiv(container, { cls: "flowdesk-case-header" });
        if (!this.dependencies.fullSections) fdCreateDiv(header, { cls: "flowdesk-case-kicker", text: "WORK CASE" });
        fdCreateDiv(header, { cls: "flowdesk-case-title", text: caseTitle(state.casePath) });
        const refresh = fdCreateEl(header, "button", {
            cls: "flowdesk-case-refresh",
            text: state.loading ? "读取中" : "刷新",
            attr: { "aria-label": state.loading ? "Work Case 读取中" : "刷新 Work Case" },
        });
        refresh.disabled = state.loading;
        refresh.addEventListener("click", () => void this.dependencies.refresh());
        fdCreateDiv(container, {
            cls: state.error ? "flowdesk-case-error" : "flowdesk-case-empty",
            text: state.error || (state.loading ? "正在读取 Work Case snapshot..." : "尚未读取 Work Case snapshot。"),
        });
        if (state.error && this.dependencies.openSettings) {
            const button = fdCreateEl(container, "button", { text: "打开 Dashboard 设置" });
            button.addEventListener("click", () => this.dependencies.openSettings?.());
        }
    }
    private renderHeader(container: HTMLElement, state: WorkCaseRenderState, presentation: WorkCasePresentation): void {
        const header = fdCreateDiv(container, { cls: "flowdesk-case-header" });
        const top = fdCreateDiv(header, { cls: "flowdesk-case-header-top" });
        fdCreateDiv(top, { cls: "flowdesk-case-kicker", text: "工作案卷" });
        const actions = fdCreateDiv(top, { cls: "flowdesk-header-actions" });
        const refresh = fdCreateEl(actions, "button", {
            cls: "flowdesk-case-refresh",
            text: state.loading ? "读取中" : "刷新",
            attr: { "aria-label": state.loading ? "Work Case 读取中" : "刷新 Work Case" },
        });
        refresh.disabled = state.loading;
        refresh.addEventListener("click", () => void this.dependencies.refresh());
        const more = fdCreateEl(actions, "button", { cls: "flowdesk-more-actions", text: "⋯", attr: { "aria-label": "更多操作", "data-focus-key": "case-more" } });
        more.addEventListener("click", () => this.dependencies.openActions?.("更多操作", [
            { label: "复制交接上下文", run: () => this.dependencies.copyText?.(createContinuationCard(state.model!, { staleReason: state.staleReason, selectedTaskIds: [...this.selectedTasks(state)] }).text) },
            { label: "查看交接上下文", run: () => this.dependencies.openContent?.("交接上下文", container => this.renderResume(container, state)) },
            { label: "复制完整恢复资料", run: () => this.dependencies.copyText?.(this.fullResumeText(state)) },
            { label: "查看原文件", run: event => this.dependencies.openRelated(state.casePath, state.casePath, event) },
        ]));
        this.renderTitle(header, state, presentation);
        this.renderMetadata(header, state, presentation);
    }
    private renderTitle(header: HTMLElement, state: WorkCaseRenderState, presentation: WorkCasePresentation): void {
        const title = fdCreateEl(header, "button", { cls: "flowdesk-case-title flowdesk-case-title-link", text: presentation.header.title });
        title.addEventListener("click", event => { void this.dependencies.openRelated(state.casePath, state.casePath, event); });
    }
    private renderMetadata(header: HTMLElement, state: WorkCaseRenderState, presentation: WorkCasePresentation): void {
        const metadata = fdCreateDiv(header, { cls: "flowdesk-case-metadata" });
        if (!this.dependencies.fullSections) fdCreateSpan(metadata, { cls: "flowdesk-case-status", text: presentation.header.status, attr: { title: state.model?.workCase.status || "未记录" } });
        if (presentation.header.project !== "未关联 Project") {
            const project = fdCreateEl(metadata, "button", {
                cls: "flowdesk-case-related-link",
                text: formatReferenceLabel(presentation.header.project),
                attr: { title: presentation.header.project },
            });
            project.addEventListener("click", event => void this.dependencies.openRelated(presentation.header.project, state.casePath, event));
        }
        else {
            fdCreateSpan(metadata, { cls: "flowdesk-case-muted", text: presentation.header.project });
        }
        fdCreateSpan(metadata, {
            cls: "flowdesk-case-date",
            text: formatDisplayTime(presentation.header.dateTooltip),
            attr: { title: presentation.header.dateTooltip },
        });
        if (!this.dependencies.fullSections) {
            for (const badge of presentation.header.badges) {
                fdCreateSpan(metadata, { cls: "flowdesk-case-badge", text: badge });
            }
        }
    }
    private renderTechnicalContext(container: HTMLElement, presentation: WorkCasePresentation): void {
        if (!presentation.header.recoveryContext.length)
            return;
        const details = fdCreateEl(container, "details", { cls: "flowdesk-case-recovery" });
        fdCreateEl(details, "summary", { text: "技术详情" });
        for (const item of presentation.header.recoveryContext) {
            const row = fdCreateDiv(details, { cls: "flowdesk-case-recovery-row" });
            fdCreateSpan(row, { cls: "flowdesk-case-label", text: item.label });
            fdCreateSpan(row, { cls: "flowdesk-case-long-value", text: item.value });
        }
    }
    private renderCurrentWarning(container: HTMLElement, state: WorkCaseRenderState): void {
        const status = state.model?.current.formatStatus;
        if (!status) return;
        const message = {
            nonstandard: "已兼容读取旧格式。下次更新时请保留字段后的冒号。",
            partial: "部分进展未能识别，请核对案卷的 Current 原文。",
            unparsed: "进展已有记录，但未能解析。请查看案卷的 Current 原文。",
        }[status];
        fdCreateDiv(container, { cls: "flowdesk-case-current-warning", text: message });
    }
    private renderCurrent(container: HTMLElement, state: WorkCaseRenderState, presentation: WorkCasePresentation): void {
        const section = createSection(container, state.staleReason ? "上次观测进展" : "当前进展", "flowdesk-case-current");
        this.renderCurrentWarning(section, state);
        if (state.model?.current.formatStatus === "unparsed") return;
        const grid = fdCreateDiv(section, { cls: "flowdesk-case-short-grid" });
        for (const item of presentation.current) {
            const card = fdCreateDiv(grid, { cls: `flowdesk-case-current-card is-${item.key}` });
            fdCreateDiv(card, { cls: "flowdesk-case-label", text: state.staleReason && item.key === "next" ? "上次记录的下一步" : item.label });
            const short = excerpt(firstParagraph(item.value), 420);
            this.markdown(card, short, state.casePath, "flowdesk-case-current-value");
            if (short !== item.value.trim()) {
                const full = fdCreateEl(card, "details", { cls: "flowdesk-case-current-full", attr: { "data-disclosure-key": `current:${item.key}` } });
                fdCreateEl(full, "summary", { text: "展开全文" });
                this.markdown(full, item.value, state.casePath, "flowdesk-case-current-original");
            }
        }
    }
    private markdown(parent: HTMLElement, text: string, sourcePath: string, cls: string): void {
        const body = fdCreateDiv(parent, { cls: `${cls} markdown-rendered` });
        if (this.dependencies.renderMarkdown)
            void this.dependencies.renderMarkdown(text, body, sourcePath).catch(() => fdSetText(body, text));
        else
            fdSetText(body, text);
    }
    private renderTasks(container: HTMLElement, presentation: WorkCasePresentation, tasks?: TaskObservation): void {
        const compact = this.dependencies.fullSections === true;
        const { health, primary, history, completedLabel, progressPercent } = presentation.tasks;
        const observed = primary.length + history.length;
        const empty = tasks === "current" && observed === 0;
        const count = tasks === "current" ? (empty ? "暂无关联任务" : "已结束 " + completedLabel)
            : tasks === "stale" ? "上次记录" : tasks === "partial" ? "读取不完整" : undefined;
        const section = createSection(container, "关联任务", "flowdesk-case-tasks", count);
        if (empty) {
            fdAddClass(section, "empty-tasks");
            return;
        }
        if (tasks === "current" && progressPercent !== null) {
            const track = fdCreateDiv(section, { cls: "read-track", attr: { "aria-hidden": true } });
            fdCreateDiv(track).style.width = progressPercent + "%";
        }
        if (!compact) {
            fdCreateDiv(section, { cls: "flowdesk-case-task-summary", text: health === "healthy"
                ? `已结束 ${completedLabel} 个关联任务` : "关联任务尚未完整读取；以下仅展示已观察条目。" });
        }
        if (presentation.tasks.driftWarning && (!compact || tasks === "current")) {
            fdCreateDiv(section, { cls: "flowdesk-case-drift", text: presentation.tasks.driftWarning });
        }
        if (!observed) {
            fdCreateDiv(section, {
                cls: "flowdesk-case-empty",
                text: !compact && health === "healthy" ? "没有关联任务。" : "任务数据暂不可用，Case 主体仍可阅读。",
            });
            return;
        }
        const roots = caseTaskBranches([...primary, ...history]);
        this.renderTaskGroups(section, roots, tasks);
        if (!compact) this.renderTaskCounts(section, presentation);
    }
    private renderTaskGroups(section: HTMLElement, roots: CaseTaskBranch[], tasks?: TaskObservation): void {
        const compact = this.dependencies.fullSections === true;
        const groups = [{ container: section, branches: roots, parent: "", folded: false }];
        while (groups.length) {
            const { container, branches, parent, folded } = groups.pop()!;
            const current = branches.filter(branch => folded || !branch.historical);
            const history = folded ? [] : branches.filter(branch => branch.historical);
            const renderList = (target: HTMLElement, rows: CaseTaskBranch[], inHistory: boolean) => {
                const list = fdCreateDiv(target, { cls: "flowdesk-case-task-list" });
                for (const { task, children } of rows) {
                    this.renderTask(list, task);
                    if (!children.length) continue;
                    const group = fdCreateDiv(list, {
                        cls: "flowdesk-case-task-children",
                        attr: { role: "group", "aria-label": task.title + " 的子任务" },
                    });
                    groups.push({ container: group, branches: children, parent: task.id, folded: inHistory });
                }
            };
            if (current.length) renderList(container, current, folded);
            if (!history.length) continue;
            const size = history.reduce((sum, branch) => sum + branch.size, 0);
            const details = fdCreateEl(container, "details", {
                cls: "flowdesk-case-task-history",
                attr: { "data-disclosure-key": parent ? "case-task-history:" + parent : "case-task-history" },
            });
            const label = !compact || history.some(branch => branch.task.archived) ? "已结束 / 已归档" : "已结束的任务";
            const summary = fdCreateEl(details, "summary", { text: compact ? label : `${label} · ${size}` });
            if (tasks === "current") fdCreateSpan(summary, { cls: "flowdesk-case-section-count", text: `${size} 项` });
            renderList(details, history, true);
        }
    }
    private renderTaskCounts(section: HTMLElement, presentation: WorkCasePresentation, tasks?: TaskObservation): void {
        const compact = this.dependencies.fullSections === true;
        const counts = fdCreateEl(section, "details", {
            cls: "flowdesk-case-task-counts",
            attr: compact ? { "data-disclosure-key": "case-task-counts" } : undefined,
        });
        fdCreateEl(counts, "summary", { text: tasks === "stale" ? "上次观测的状态统计" : "状态统计" });
        if (tasks === "partial") {
            fdCreateDiv(counts, { cls: "flowdesk-muted", text: "关联任务读取不完整，无法确认状态统计。" });
            return;
        }
        const grid = fdCreateDiv(counts, { cls: "flowdesk-case-count-grid" });
        for (const count of presentation.tasks.counts) {
            const item = fdCreateDiv(grid, { cls: "flowdesk-case-count" });
            fdCreateDiv(item, { cls: "flowdesk-case-count-value", text: count.value });
            fdCreateDiv(item, { cls: "flowdesk-case-label", text: count.label });
        }
        if (presentation.tasks.byStatus.length) {
            const statuses = fdCreateDiv(counts, { cls: "flowdesk-case-status-list" });
            for (const item of presentation.tasks.byStatus)
                fdCreateSpan(statuses, { cls: "flowdesk-case-status-chip", text: `${formatEntityStatus("task", item.status).label} ${item.count}`, attr: { title: item.status } });
        }
    }
    private renderTask(container: HTMLElement, task: WorkCaseTaskPresentation): void {
        const compact = this.dependencies.fullSections === true;
        const action = compact ? (this.dependencies.canPreviewTask?.(task.id) ? "预览任务正文" : "查看任务引用") : "打开任务";
        const accessibleRelations = task.relationRoles
            .map((role) => (role === "parent" ? "父任务" : "子任务"))
            .join("、");
        const row = fdCreateEl(container, "button", {
            cls: `flowdesk-case-task-row is-${task.tone}`,
            attr: {
                "aria-label": `${action}：${task.title}${accessibleRelations ? `；关系：${accessibleRelations}` : ""}`,
                ...(compact ? { type: "button", "data-focus-key": `case-task:${task.id}` } : {}),
            },
        });
        if (compact) {
            const tone = formatEntityStatus("task", task.status, task.statusIsCompleted).tone;
            const icon = task.tone === "blocked" ? "block"
                : task.tone === "completed" && tone === "healthy" ? "ok"
                : task.tone === "active" && tone === "running" ? "dot" : "empty";
            fdAddClass(row, "has-" + icon);
            panelIcon(row, icon, 17);
        }
        const content = fdCreateEl(row, compact ? "span" : "div", { cls: "flowdesk-case-task-content" });
        const title = fdCreateEl(content, compact ? "span" : "div", { cls: "flowdesk-case-task-title" });
        if (task.relationRoles.length) {
            const roles = fdCreateSpan(title, { cls: "flowdesk-case-task-roles" });
            for (const role of task.relationRoles) {
                fdCreateSpan(roles, {
                    cls: `flowdesk-case-task-role is-${role}`,
                    text: role === "parent" ? "父" : "子",
                    attr: {
                        "aria-label": role === "parent" ? "父任务" : "子任务",
                    },
                });
            }
        }
        fdCreateSpan(title, { cls: "flowdesk-case-task-title-text", text: task.title });
        if (!compact) {
            row.setAttribute("title", task.associationSource === "legacy" ? "案卷中的旧任务引用" : "通过 Case 标签关联");
            const notes = [task.associationSource === "legacy" && "旧引用", task.archived && "已归档"].filter(Boolean);
            if (notes.length) fdCreateDiv(content, { cls: "flowdesk-case-task-meta", text: notes.join(" · ") });
        }
        const status = formatEntityStatus("task", task.status, compact ? task.statusIsCompleted : undefined).label;
        const compactStatus = task.tone === "archived" ? "已归档" : task.tone === "blocked" ? "已阻塞" : status;
        fdCreateSpan(row, {
            cls: "flowdesk-case-task-status",
            text: compact ? compactStatus : status,
            attr: { title: compact ? [status, task.associationSource === "legacy" ? "旧引用" : ""].filter(Boolean).join(" · ") : task.status },
        });
        if (compact) panelIcon(fdCreateSpan(row, { cls: "flowdesk-case-task-arrow", attr: { "aria-hidden": "true" } }), "arrow", 15);
        row.addEventListener("click", event => void this.dependencies.openTask(task.id, "work-case", event));
    }
    private renderProgress(container: HTMLElement, state: WorkCaseRenderState, presentation: WorkCasePresentation): void {
        const recent = presentation.recentProgress.slice(0, 3);
        const short = this.dependencies.fullSections === true && !state.staleReason && !state.error
            && recent.length <= 2 && isShortPanelText(recent.map(item => item.text), 94, 2)
            && !recent.some(item => item.text.trim() === state.model?.current.progressSummary?.trim());
        const section = this.dependencies.fullSections
            ? panelFold(container, "flowdesk-case-recent-progress read-fold case-recent", "case-progress", "进展记录", short)
            : createSection(container, "最近进展", "flowdesk-case-recent-progress");
        if (!presentation.recentProgress.length) {
            fdCreateDiv(section, { cls: "flowdesk-case-empty", text: "未记录结构化 Progress。" });
            if (!this.dependencies.fullSections || !state.caseContent?.sections.some(item => item.heading === "Progress" && item.text.trim())) return;
        }
        const list = fdCreateDiv(section, { cls: "flowdesk-case-progress-list" });
        for (const [index, item] of recent.entries()) {
            const row = fdCreateDiv(list, { cls: `flowdesk-case-progress-item${index === 0 ? " is-latest" : ""}` });
            const meta = fdCreateSpan(row, { cls: "flowdesk-case-progress-meta" });
            if (item.timestamp)
                fdCreateSpan(meta, { cls: "flowdesk-case-progress-time", text: formatDisplayTime(item.timestamp), attr: { title: item.timestamp } });
            if (index === 0 && !this.dependencies.fullSections)
                fdCreateSpan(meta, { cls: "flowdesk-case-progress-latest", text: "最新" });
            this.markdown(row, item.text, state.casePath, "flowdesk-case-progress-text");
        }
        const history = fdCreateEl(section, "button", { cls: "flowdesk-case-progress-history", text: "查看全部进展 →" });
        history.addEventListener("click", () => this.dependencies.openContent?.("全部进展", container => {
            const progress = state.caseContent?.sections.filter(item => item.heading === "Progress") ?? [];
            const events = progress.length === 1 ? parseQuotedProgress(progress[0].text) : null;
            if (events)
                renderProgressEvents(container, events, (text, element) => this.markdown(element, text, state.casePath, ""), true);
            else {
                fdCreateDiv(container, { cls: "flowdesk-muted", text: "完整进展未能整理；以下保留可读取的原文，不代表完整历史。" });
                for (const item of progress)
                    this.markdown(container, item.text, state.casePath, "flowdesk-log-body");
                if (!progress.length)
                    for (const item of state.model!.recentProgress)
                        this.markdown(container, item.text, state.casePath, "flowdesk-log-body");
            }
        }));
    }
    private renderSections(container: HTMLElement, state: WorkCaseRenderState, presentation: WorkCasePresentation): void {
        const section = createSection(container, "案卷内容", "flowdesk-case-record");
        const primaryKeys = ["goal", "blockers", "outcome"] as const;
        const secondaryKeys = ["decisions", "discoveries"] as const;
        const moreKeys = ["candidatePatterns", "definitionOfDone"] as const;
        const byKey = new Map(presentation.sections.map((group) => [group.key, group]));
        const selectVisible = (keys: readonly WorkCaseSectionPresentation["key"][]): WorkCaseSectionPresentation[] => keys
            .map((key) => byKey.get(key))
            .filter((group): group is WorkCaseSectionPresentation => Boolean(group && group.items.length));
        const primary = selectVisible(primaryKeys);
        const secondary = selectVisible(secondaryKeys);
        const moreGroups = selectVisible(moreKeys);
        if (!primary.length && !secondary.length && !moreGroups.length) {
            fdCreateDiv(section, { cls: "flowdesk-case-empty", text: "暂无案卷内容。" });
            return;
        }
        const grid = fdCreateDiv(section, { cls: "flowdesk-case-section-grid" });
        for (const group of primary) {
            this.renderRecordGroup(grid, state, group, false, true);
        }
        for (const group of secondary) {
            this.renderRecordGroup(grid, state, group, false, false);
        }
        if (moreGroups.length) {
            const more = fdCreateEl(grid, "details", { cls: "flowdesk-case-record-more" });
            const itemCount = moreGroups.reduce((total, group) => total + group.items.length, 0);
            fdCreateEl(more, "summary", { text: `更多案卷内容 · ${itemCount}` });
            const moreGrid = fdCreateDiv(more, { cls: "flowdesk-case-record-more-grid" });
            for (const group of moreGroups) {
                this.renderRecordGroup(moreGrid, state, group, false, false);
            }
        }
    }
    private renderBackgroundSections(container: HTMLElement, state: WorkCaseRenderState): void {
        const labels = new Map([["Summary", "摘要"], ["Context", "背景"], ["Current", "当前记录"]]);
        const entries = (state.caseContent?.sections ?? [])
            .filter(item => labels.has(item.heading) && item.text.trim())
            .sort((a, b) => a.source.lineStart - b.source.lineStart);
        if (!entries.length) return;
        const section = fdCreateDiv(container, "flowdesk-case-background");
        for (const [index, item] of entries.entries()) {
            const details = fdCreateEl(section, "details", {cls: "flowdesk-case-record-group", attr: {"data-disclosure-key": "case-background:" + item.heading + ":" + index}});
            fdCreateEl(details, "summary", { text: labels.get(item.heading) });
            this.markdown(details, item.text, state.casePath, "flowdesk-case-record-text");
        }
    }
    private renderRecordGroup(container: HTMLElement, state: WorkCaseRenderState, group: WorkCaseSectionPresentation, open: boolean, primary: boolean): void {
        const labels: Record<string, string> = { goal: "目标", decisions: "关键决定", discoveries: "发现", blockers: "风险与阻塞记录", outcome: "结果", candidatePatterns: "经验候选", definitionOfDone: "完成条件" };
        const details = fdCreateEl(container, "details", { cls: `flowdesk-case-record-group is-${group.key}${primary ? " is-primary" : ""}`, attr: { "data-disclosure-key": `case-record:${group.key}` } });
        details.open = open;
        if (this.dependencies.fullSections) {
            fdAddClass(details, "read-fold");
            if (group.key === "goal") fdAddClass(details, "case-purpose");
        }
        const label = this.dependencies.fullSections && group.key === "goal" ? "案卷目标" : labels[group.key] ?? group.label;
        const count = this.dependencies.fullSections && group.items.length === 1 ? "" : ` · ${group.items.length}`;
        fdCreateEl(details, "summary", { text: label + count });
        if (this.dependencies.fullSections) {
            for (const item of group.items) {
                const part = fdCreateDiv(details, { cls: "flowdesk-case-record-entry" });
                const heading = item.heading.trim();
                if (heading.toLowerCase() !== group.label.toLowerCase() && heading !== label && heading !== labels[group.key]) {
                    fdCreateDiv(part, { cls: "flowdesk-case-record-heading", text: heading });
                }
                this.markdown(part, item.text, state.casePath, "flowdesk-case-record-text");
            }
            return;
        }
        // Source order and an explicit excerpt, without inventing event chronology from prose.
        const item = group.items[0];
        if (!item)
            return;
        fdCreateDiv(details, { cls: "flowdesk-case-record-heading", text: "原文摘录" });
        this.markdown(details, excerpt(firstParagraph(item.text), 480), state.casePath, "flowdesk-case-record-text");
    }
    private renderRelated(container: HTMLElement, state: WorkCaseRenderState, presentation: WorkCasePresentation): void {
        if (!presentation.related.length)
            return;
        const compact = this.dependencies.fullSections === true;
        const simple = compact && presentation.related.reduce((count, group) => count + group.targets.length, 0) <= 3;
        const section = compact
            ? panelFold(container, simple ? "flowdesk-case-related read-fold few-refs" : "flowdesk-case-related",
                "case-related", "相关资料", simple && !state.staleReason && !state.error)
            : createSection(container, "精选入口", "flowdesk-case-related");
        if (!compact || this.dependencies.editCase) {
            const edit = fdCreateEl(section, "button", { cls: "flowdesk-edit-entries", text: "编辑入口", attr: { "aria-label": "编辑精选入口" } });
            edit.addEventListener("click", event => { void this.dependencies.editCase?.(state.casePath, event); });
        }
        this.referenceList.render(section, state.casePath, presentation.related, {
            simple,
            open: (target, event) => this.dependencies.openRelated(target, state.casePath, event),
            icon: this.dependencies.icon ?? (compact ? element => panelIcon(element, "file") : undefined),
        });
    }
    private selectedTasks(state: WorkCaseRenderState): Set<string> {
        const ids = new Set(state.model!.tasks.items.filter(task => task.statusIsCompleted !== true).map(task => task.id)), previous = this.taskChoices.get(state.casePath);
        const selected = new Set(previous ? [...previous.selected].filter(id => ids.has(id)) : ids);
        for (const id of ids)
            if (!previous?.known.has(id))
                selected.add(id);
        this.taskChoices.set(state.casePath, { selected, known: ids });
        while (this.taskChoices.size > 20)
            this.taskChoices.delete(this.taskChoices.keys().next().value!);
        return selected;
    }
    private fullResumeText(state: WorkCaseRenderState): string {
        const presentation = createResumePresentation(state.model!.resumeBundle, state.model!), independent = state.caseContent;
        const caseLines = independent?.error ? [`Case独立原文读取失败：${independent.error}`] : independent ? [`Case独立原文读取时间：${independent.readAt}`, ...independent.sections.filter(section => section.heading !== "Progress").map(section => `${section.heading}（vault-file ${section.source.lineStart}–${section.source.lineEnd}）：\n${section.text}`)] : ["Case独立原文未读取；Context/Summary需查看整张Case。"];
        return [presentation.summary, `本地snapshot读取时间：${state.loadedAt}`, state.staleReason ? `旧观测：${state.staleReason}` : "", ...caseLines].filter(Boolean).join("\n\n");
    }
    private renderResume(container: HTMLElement, state: WorkCaseRenderState): void {
        if (!state.model)
            return;
        fdAddClass(container, "flowdesk-case-dashboard");
        const presentation = createResumePresentation(state.model.resumeBundle, state.model);
        const section = createSection(container, "交接上下文", "flowdesk-case-resume");
        const summary = this.fullResumeText(state);
        const active = state.model.tasks.items.filter(t => t.statusIsCompleted !== true);
        const selected = this.selectedTasks(state);
        const short = fdCreateEl(section, "details", { cls: "flowdesk-continuation-preview", attr: { "data-disclosure-key": "continuation-preview" } });
        fdCreateEl(short, "summary", { text: "查看交接上下文" });
        const content = fdCreateEl(short, "pre", { cls: "flowdesk-continuation-text" });
        const size = fdCreateDiv(section, { cls: "flowdesk-muted" });
        const update = () => {
            const card = createContinuationCard(state.model!, { staleReason: state.staleReason, selectedTaskIds: [...selected] });
            fdSetText(content, card.text);
            fdSetText(size, `${(card.bytes / 1024).toFixed(1)} KB · ${card.bytes > card.targetBytes ? "超过目标，准确 ID 和缺口保留" : "摘录版"} · 完整数据保留`);
            return card;
        };
        update();
        if (active.length) {
            const choices = fdCreateEl(section, "details", { cls: "flowdesk-continuation-choices", attr: { "data-disclosure-key": "continuation-choices" } });
            fdCreateEl(choices, "summary", { text: `选择接续 Task · ${active.length}` });
            for (const task of active) {
                const label = fdCreateEl(choices, "label", { cls: "flowdesk-continuation-choice" });
                const input = fdCreateEl(label, "input", { attr: { type: "checkbox", "aria-label": `接续材料包含：${task.title}` } });
                input.checked = selected.has(task.id);
                fdCreateSpan(label, { text: task.title });
                input.addEventListener("change", () => { input.checked ? selected.add(task.id) : selected.delete(task.id); update(); });
            }
        }
        const actions = fdCreateDiv(section, { cls: "flowdesk-continuation-actions" });
        const copyShort = fdCreateEl(actions, "button", { cls: "flowdesk-case-copy-continuation mod-cta", text: "复制继续工作卡" });
        copyShort.addEventListener("click", () => { void this.dependencies.copyText?.(update().text); });
        const full = fdCreateEl(section, "details", { cls: "flowdesk-case-recovery", attr: { "data-disclosure-key": "full-resume" } });
        fdCreateEl(full, "summary", { text: "完整恢复资料与来源" });
        fdCreateDiv(full, { cls: "flowdesk-muted", text: `本地 snapshot 读取时间：${formatDisplayTime(state.loadedAt)}；完整恢复资料不替代 Case/Task 原文。` });
        const fullText = fdCreateEl(full, "pre", { cls: "flowdesk-continuation-text" });
        full.addEventListener("toggle", () => { if (full.open)
            fdSetText(fullText, summary); });
        for (const task of presentation.tasks) {
            const sources = fdCreateEl(full, "details", { cls: "flowdesk-case-recovery" });
            fdCreateEl(sources, "summary", { text: `Task来源与完整原文：${task.title} · ${task.status}` });
            const taskOriginal = fdCreateEl(sources, "button", { text: "打开完整Task原文" });
            taskOriginal.addEventListener("click", event => { void this.dependencies.openTask(task.id, "child", event); });
            for (const source of task.sources) {
                const button = fdCreateEl(sources, "button", { text: `查看来源任务：${source.field} · API details ${source.line_start}–${source.line_end}` });
                button.addEventListener("click", event => { void this.dependencies.openTaskSource?.(task.id, { ...source }, event); });
            }
        }
        const copy = fdCreateEl(actions, "button", { cls: "flowdesk-case-copy-resume", text: "复制完整恢复资料" });
        copy.addEventListener("click", () => { void this.dependencies.copyText?.(summary); });
        const instructions = fdCreateEl(full, "button", { text: "复制继续工作步骤" });
        instructions.addEventListener("click", () => { void this.dependencies.copyText?.(`继续工作上下文（只读，不自动执行任何Task）\n${summary}\n\n明确选择要继续的准确Task ID；已完成项保留结果，不重新执行。`); });
        const history = fdCreateEl(full, "button", { text: "复制原会话标识与查看步骤" });
        history.addEventListener("click", () => { void this.dependencies.copyText?.(`原生历史指针：${JSON.stringify(presentation.history)}\n历史指针不是执行接手授权。当前没有已验证的公开自动历史入口；回原宿主按准确标识查看。`); });
    }
    private renderDiagnostics(container: HTMLElement, presentation: WorkCasePresentation): void {
        if (!presentation.diagnostics.length)
            return;
        const details = fdCreateEl(container, "details", { cls: "flowdesk-case-diagnostics" });
        fdCreateEl(details, "summary", { text: `解析与观察诊断 · ${presentation.diagnostics.length}` });
        for (const diagnostic of presentation.diagnostics) {
            const row = fdCreateDiv(details, { cls: `flowdesk-case-diagnostic is-${diagnostic.severity}` });
            fdCreateDiv(row, { cls: "flowdesk-case-diagnostic-code", text: diagnostic.code });
            fdCreateDiv(row, { cls: "flowdesk-case-diagnostic-message", text: diagnostic.message });
            fdCreateDiv(row, { cls: "flowdesk-case-diagnostic-path", text: diagnostic.path });
        }
    }
}
function panelFold(container: HTMLElement, cls: string, key: string, label: string, open = false): HTMLDetailsElement {
    const details = fdCreateEl(container, "details", { cls, attr: { "data-disclosure-key": key } });
    fdCreateEl(details, "summary", { text: label });
    details.open = open;
    return details;
}

function createSection(container: HTMLElement, title: string, className: string, count?: string): HTMLElement {
    const compact = container.classList.contains("flowdesk-case-reading");
    const section = fdCreateEl(container, compact ? "section" : "div", { cls: `flowdesk-case-section ${className}` });
    const heading = fdCreateEl(section, compact ? "h3" : "div", { cls: "flowdesk-case-section-title", text: title });
    if (count) fdCreateSpan(heading, { cls: "flowdesk-case-section-count", text: count });
    return section;
}

function caseTitle(casePath: string): string {
    const name = casePath.split("/").pop() || casePath;
    return name.replace(/\.md$/i, "");
}
