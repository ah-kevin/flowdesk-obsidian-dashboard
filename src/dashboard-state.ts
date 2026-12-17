export type DashboardContext =
  | { kind: "task"; taskPath: string }
  | { kind: "non-task"; activePath: string; previousTaskPath: string }
  | { kind: "empty" };

export interface SnapshotRequestIdentity {
  taskPath: string;
  selectionRevision: number;
}

export interface RefreshDisplayState<TSnapshot> {
  taskPath: string;
  snapshot: TSnapshot;
  loadedAt: string;
  staleReason: string;
}

export type RefreshFailureKind = "recoverable" | "invalid-envelope";

interface SnapshotEnvelope {
  snapshot_schema_version?: unknown;
  snapshot_model?: unknown;
  source_task_id?: unknown;
  source?: { task_id?: unknown };
  observation?: { source_identity_match?: unknown };
  diagnostics?: ReadonlyArray<{ code?: unknown }>;
  protocol?: {
    producer_protocol_version?: unknown;
    task_contract_schema?: unknown;
    evidence_contract_schema?: unknown;
    evidence_record_schema?: unknown;
    review_record_schema?: unknown;
    legacy_policy?: unknown;
  };
}

interface ObservedTaskSnapshot {
  current_task?: { id?: string };
  parent?: { id?: string } | null;
  children?: Array<{ id?: string }>;
}

type ScheduleTimer = (callback: () => void, delayMs: number) => unknown;
type CancelTimer = (handle: unknown) => void;

const MAX_SNAPSHOT_BUFFER = 8 * 1024 * 1024;
const SNAPSHOT_TIMEOUT_MS = 30_000;

export function createSnapshotExecutionOptions(
  cwd: string,
  signal: AbortSignal
): {
  cwd: string;
  maxBuffer: number;
  timeout: number;
  signal: AbortSignal;
} {
  return {
    cwd,
    maxBuffer: MAX_SNAPSHOT_BUFFER,
    timeout: SNAPSHOT_TIMEOUT_MS,
    signal,
  };
}

export class SnapshotRequestAbortCoordinator {
  private controller: AbortController | null = null;

  begin(): AbortSignal {
    this.cancel();
    this.controller = new AbortController();
    return this.controller.signal;
  }

  finish(signal: AbortSignal): void {
    if (this.controller?.signal === signal) {
      this.controller = null;
    }
  }

  cancel(): void {
    this.controller?.abort();
    this.controller = null;
  }
}

export function registerInitialDashboardSync(
  registerLayoutReady: (callback: () => void) => void,
  sync: () => void
): () => void {
  let active = true;
  registerLayoutReady(() => {
    if (active) {
      sync();
    }
  });
  return () => {
    active = false;
  };
}

export function isTaskPath(filePath: string): boolean {
  return (
    filePath.endsWith(".md") &&
    (filePath.startsWith("Tasks/") || filePath.startsWith("TaskNotes/"))
  );
}

export function resolveDashboardContext(
  activePath: string | null,
  previousTaskPath: string
): DashboardContext {
  if (!activePath) {
    return { kind: "empty" };
  }
  if (isTaskPath(activePath)) {
    return { kind: "task", taskPath: activePath };
  }
  return { kind: "non-task", activePath, previousTaskPath };
}

export function isCurrentSnapshotRequest(
  request: SnapshotRequestIdentity,
  context: DashboardContext,
  selectionRevision: number
): boolean {
  return (
    context.kind === "task" &&
    request.taskPath === context.taskPath &&
    request.selectionRevision === selectionRevision
  );
}

export function collectObservedTaskPaths(
  currentTaskPath: string,
  snapshot?: ObservedTaskSnapshot | null
): Set<string> {
  const paths = new Set<string>();
  if (isTaskPath(currentTaskPath)) {
    paths.add(currentTaskPath);
  }
  const observed = [
    snapshot?.current_task,
    snapshot?.parent,
    ...(snapshot?.children ?? []),
  ];
  for (const task of observed) {
    if (task?.id && isTaskPath(task.id)) {
      paths.add(task.id);
    }
  }
  return paths;
}

export function validateSnapshotEnvelope(
  value: unknown,
  requestedTaskPath: string
): string | null {
  const snapshot =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as SnapshotEnvelope)
      : {};
  const schemaVersion = snapshot.snapshot_schema_version;
  if (schemaVersion !== 3 && schemaVersion !== 4) {
    return `Snapshot schema 不受支持：需要 3（legacy_v3）或 4；请求 ${requestedTaskPath}，实际 schema ${formatEnvelopeValue(schemaVersion)}。`;
  }
  if (snapshot.snapshot_model !== "task-centric") {
    return `Snapshot model 不受支持：需要 task-centric；请求 ${requestedTaskPath}，实际 model ${formatEnvelopeValue(snapshot.snapshot_model)}。`;
  }
  const sourceTaskId =
    schemaVersion === 4 ? snapshot.source?.task_id : snapshot.source_task_id;
  if (sourceTaskId !== requestedTaskPath) {
    return `Snapshot source identity 不匹配：请求 ${requestedTaskPath}，返回 ${formatEnvelopeValue(sourceTaskId)}。`;
  }
  if (schemaVersion === 4) {
    // Core retains the requested path when TaskNotes returns a conflicting id/path pair.
    if (
      snapshot.observation?.source_identity_match === false &&
      Array.isArray(snapshot.diagnostics) &&
      snapshot.diagnostics.some(diagnostic => diagnostic?.code === "source_identity_mismatch")
    ) {
      return `Snapshot source identity 不匹配，TaskNotes 返回的身份与请求 ${requestedTaskPath} 冲突。`;
    }
    // 判定层拆除后 producer 不再产 legacy_policy，因此它只作为显式 legacy 路径的
    // 附加标记，不能作为标准 v4 protocol 的必要条件——否则任何 v4 任务都打不开。
    // 本判定必须与 snapshot-model.ts 的 normalizeProtocol 语义保持一致。
    const protocol = snapshot.protocol;
    const v4ProtocolValid =
      protocol?.producer_protocol_version === 4 &&
      protocol.task_contract_schema === "flowdesk.task-contract/4" &&
      protocol.evidence_contract_schema === "flowdesk.evidence-contract/1" &&
      protocol.evidence_record_schema === "flowdesk.evidence-record/1" &&
      protocol.review_record_schema === "flowdesk.review-record/1";
    const legacyProtocolValid =
      protocol?.producer_protocol_version === 4 &&
      protocol.task_contract_schema === "legacy_v3" &&
      protocol.evidence_contract_schema === null &&
      protocol.evidence_record_schema === null &&
      protocol.review_record_schema === null &&
      protocol.legacy_policy === "explicit_legacy_v3";
    if (!v4ProtocolValid && !legacyProtocolValid) {
      return `Snapshot protocol 不受支持：请求 ${requestedTaskPath} 必须使用完整 SDD v4 protocol。`;
    }
  }
  return null;
}

export function resolveRefreshFailureDisplay<TSnapshot>(
  displayState: RefreshDisplayState<TSnapshot> | null,
  requestedTaskPath: string,
  staleReason: string,
  failureKind: RefreshFailureKind = "recoverable"
): RefreshDisplayState<TSnapshot> | null {
  if (failureKind === "invalid-envelope") {
    return null;
  }
  return displayState?.taskPath === requestedTaskPath
    ? { ...displayState, staleReason }
    : null;
}

export function resolveSnapshotEnvelopeFailure<TSnapshot>(
  displayState: RefreshDisplayState<TSnapshot> | null,
  requestedTaskPath: string,
  snapshot: unknown
): {
  error: string | null;
  displayState: RefreshDisplayState<TSnapshot> | null;
} {
  const error = validateSnapshotEnvelope(snapshot, requestedTaskPath);
  return {
    error,
    displayState: error
      ? resolveRefreshFailureDisplay(
          displayState,
          requestedTaskPath,
          error,
          "invalid-envelope"
        )
      : displayState,
  };
}

function formatEnvelopeValue(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "未提供";
}

export class TrailingRefreshScheduler {
  private timer: unknown | null = null;

  constructor(
    private callback: () => void,
    private delayMs = 500,
    private scheduleTimer: ScheduleTimer = (callback, delayMs) =>
      globalThis.setTimeout(callback, delayMs),
    private cancelTimer: CancelTimer = (handle) =>
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>)
  ) {}

  schedule(): void {
    this.cancel();
    this.timer = this.scheduleTimer(() => {
      this.timer = null;
      this.callback();
    }, this.delayMs);
  }

  flush(): void {
    this.cancel();
    this.callback();
  }

  cancel(): void {
    if (this.timer === null) {
      return;
    }
    this.cancelTimer(this.timer);
    this.timer = null;
  }
}
