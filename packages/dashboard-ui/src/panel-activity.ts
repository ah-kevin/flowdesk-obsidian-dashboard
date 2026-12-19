import { fdCreateDiv, fdCreateEl, fdCreateSpan } from "./dom.js";

export interface ActivityObservation {
  state: "working" | "idle" | "waiting" | "interrupted" | "ended" | "error" | "stale" | "unknown";
  at?: string;
}

export interface PanelActivity {
  current?: ActivityObservation;
  workers?: Array<ActivityObservation & { label: string }>;
}

const labels: Record<ActivityObservation["state"], string> = {
  working: "工作中",
  idle: "空闲",
  waiting: "可能需确认",
  interrupted: "已中断",
  ended: "会话已结束",
  error: "出错",
  stale: "观测已过期",
  unknown: "未观察到",
};

function observation(parent: HTMLElement, item: ActivityObservation) {
  const state = Object.prototype.hasOwnProperty.call(labels, item.state) ? item.state : "unknown";
  fdCreateSpan(parent, { cls: "flowdesk-activity-state", text: labels[state], attr: { "data-state": state } });
  if (!item.at) return;
  const time = new Date(item.at);
  if (!Number.isFinite(time.getTime())) return;
  const today = time.toDateString() === new Date().toDateString();
  const local = time.toLocaleString("zh-CN", {
    ...(today ? {} : { year: "numeric", month: "numeric", day: "numeric" }),
    hour: "2-digit", minute: "2-digit", hour12: false,
  });
  fdCreateEl(parent, "time", { text: local, attr: { datetime: time.toISOString(), title: time.toLocaleString("zh-CN") } });
}

/** Freshness is classified by the host. Keep the observation time visible even when collapsed. */
export function renderPanelActivity(parent: HTMLElement, activity?: PanelActivity): void {
  const workers = activity?.workers?.slice(0, 6) ?? [];
  if (!activity?.current && !workers.length) return;
  const panel = workers.length
    ? fdCreateEl(parent, "details", "flowdesk-panel-activity")
    : fdCreateDiv(parent, "flowdesk-panel-activity");
  const header = workers.length ? fdCreateEl(panel, "summary") : panel;
  if (activity?.current) {
    fdCreateSpan(header, { text: "最近观测", attr: { title: "当前会话最近观测" } });
    observation(header, activity.current);
  }
  if (!workers.length) return;
  const current = header.textContent;
  const group = fdCreateSpan(header, { cls: "flowdesk-activity-count", attr: { title: "直属 Worker" } });
  fdCreateSpan(group, { text: "Worker " + workers.length });
  const attention = workers.filter(({ state }) =>
    state === "waiting" || state === "error" || state === "interrupted").length;
  if (attention) {
    fdCreateSpan(group, {
      cls: "flowdesk-activity-attention", text: attention + " 待核",
      attr: { title: "可能需确认、出错或已中断的直属 Worker" },
    });
  }
  header.setAttribute("aria-label", [
    activity?.current && "当前会话" + current,
    "直属 Worker " + workers.length,
    attention && attention + " 待核",
  ].filter(Boolean).join("，"));
  for (const worker of workers) {
    const row = fdCreateDiv(panel, "flowdesk-activity-worker");
    fdCreateEl(row, "bdi", { text: worker.label });
    observation(row, worker);
  }
}
