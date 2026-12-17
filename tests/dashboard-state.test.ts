import assert from "node:assert/strict";
import test from "node:test";

import {
  collectObservedTaskPaths,
  isCurrentSnapshotRequest,
  registerInitialDashboardSync,
  resolveSnapshotEnvelopeFailure,
  resolveRefreshFailureDisplay,
  resolveDashboardContext,
  TrailingRefreshScheduler,
  validateSnapshotEnvelope,
} from "../src/dashboard-state.ts";
import * as dashboardState from "../src/dashboard-state.ts";

test("视图在 layout ready 后执行首次同步，关闭后不再执行", () => {
  let ready: (() => void) | null = null;
  let syncCount = 0;
  const cancel = registerInitialDashboardSync(
    (callback) => {
      ready = callback;
    },
    () => {
      syncCount += 1;
    }
  );

  assert.equal(syncCount, 0);
  assert.ok(ready);
  (ready as () => void)();
  assert.equal(syncCount, 1);
  cancel();
  (ready as () => void)();
  assert.equal(syncCount, 1);
});

test("活动文件解析为任务、非任务或空上下文", () => {
  assert.deepEqual(resolveDashboardContext("Tasks/A.md", ""), {
    kind: "task",
    taskPath: "Tasks/A.md",
  });
  assert.deepEqual(
    resolveDashboardContext("Notes/Session.md", "Tasks/Previous.md"),
    {
      kind: "non-task",
      activePath: "Notes/Session.md",
      previousTaskPath: "Tasks/Previous.md",
    }
  );
  assert.deepEqual(resolveDashboardContext(null, "Tasks/Previous.md"), {
    kind: "empty",
  });
});

test("观察当前 task、可选 parent 与 direct children", () => {
  assert.deepEqual(
    [
      ...collectObservedTaskPaths("Tasks/Child.md", {
        current_task: { id: "Tasks/Child.md" },
        parent: { id: "Tasks/Root.md" },
        children: [
          { id: "Tasks/Grandchild.md" },
          { id: "TaskNotes/Grandchild B.md" },
          { id: "Notes/Not a task.md" },
          { id: "Tasks/Grandchild.md" },
        ],
      }),
    ],
    [
      "Tasks/Child.md",
      "Tasks/Root.md",
      "Tasks/Grandchild.md",
      "TaskNotes/Grandchild B.md",
    ]
  );
});

test("task-centric snapshot 缺少 parent 时仍安全观察当前 task 和 children", () => {
  assert.deepEqual(
    [...collectObservedTaskPaths("Tasks/Parent.md", {
      current_task: { id: "Tasks/Parent.md" },
      parent: null,
      children: [{ id: "Tasks/Child.md" }],
    })],
    ["Tasks/Parent.md", "Tasks/Child.md"]
  );
});

test("连续调度只执行最后一次刷新，手动 flush 立即执行", () => {
  let refreshCount = 0;
  let pending: (() => void) | null = null;
  const scheduler = new TrailingRefreshScheduler(
    () => {
      refreshCount += 1;
    },
    500,
    (callback) => {
      pending = callback;
      return 1;
    },
    () => {
      pending = null;
    }
  );

  scheduler.schedule();
  scheduler.schedule();
  scheduler.schedule();
  assert.equal(refreshCount, 0);
  assert.ok(pending);
  (pending as () => void)();
  assert.equal(refreshCount, 1);

  scheduler.schedule();
  scheduler.flush();
  assert.equal(refreshCount, 2);
  assert.equal(pending, null);
});

test("新 snapshot 请求会取消旧请求，关闭视图也会取消当前请求", () => {
  const Coordinator = (
    dashboardState as typeof dashboardState & {
      SnapshotRequestAbortCoordinator?: new () => {
        begin(): AbortSignal;
        finish(signal: AbortSignal): void;
        cancel(): void;
      };
    }
  ).SnapshotRequestAbortCoordinator;

  assert.equal(typeof Coordinator, "function");
  if (!Coordinator) return;

  const coordinator = new Coordinator();
  const first = coordinator.begin();
  assert.equal(first.aborted, false);
  const second = coordinator.begin();
  assert.equal(first.aborted, true);
  assert.equal(second.aborted, false);

  coordinator.finish(first);
  assert.equal(second.aborted, false, "旧请求结束不能清除新请求");
  coordinator.cancel();
  assert.equal(second.aborted, true);
});

test("snapshot 执行设置同时限制输出大小和最长运行时间", () => {
  const createOptions = (
    dashboardState as typeof dashboardState & {
      createSnapshotExecutionOptions?: (
        cwd: string,
        signal: AbortSignal
      ) => {
        cwd: string;
        maxBuffer: number;
        timeout: number;
        signal: AbortSignal;
      };
    }
  ).createSnapshotExecutionOptions;

  assert.equal(typeof createOptions, "function");
  if (!createOptions) return;

  const signal = new AbortController().signal;
  assert.deepEqual(createOptions("/work/flowdesk", signal), {
    cwd: "/work/flowdesk",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 30_000,
    signal,
  });
});

test("请求必须同时匹配任务路径与 selection revision", () => {
  const context = { kind: "task" as const, taskPath: "Tasks/A.md" };

  assert.equal(
    isCurrentSnapshotRequest(
      { taskPath: "Tasks/A.md", selectionRevision: 3 },
      context,
      3
    ),
    true
  );
  assert.equal(
    isCurrentSnapshotRequest(
      { taskPath: "Tasks/A.md", selectionRevision: 1 },
      context,
      3
    ),
    false
  );
  assert.equal(
    isCurrentSnapshotRequest(
      { taskPath: "Tasks/B.md", selectionRevision: 3 },
      context,
      3
    ),
    false
  );
  assert.equal(
    isCurrentSnapshotRequest(
      { taskPath: "Tasks/A.md", selectionRevision: 3 },
      {
        kind: "non-task",
        activePath: "Notes/Session.md",
        previousTaskPath: "Tasks/A.md",
      },
      3
    ),
    false
  );
});

test("首次打开 task 会形成可加载上下文，切到非 task 后不再接受旧请求", () => {
  const firstTask = resolveDashboardContext("Tasks/A.md", "");
  assert.deepEqual(firstTask, { kind: "task", taskPath: "Tasks/A.md" });
  assert.equal(
    isCurrentSnapshotRequest(
      { taskPath: "Tasks/A.md", selectionRevision: 1 },
      firstTask,
      1
    ),
    true
  );

  const nonTask = resolveDashboardContext("Notes/Session.md", "Tasks/A.md");
  assert.equal(nonTask.kind, "non-task");
  assert.equal(
    isCurrentSnapshotRequest(
      { taskPath: "Tasks/A.md", selectionRevision: 1 },
      nonTask,
      2
    ),
    false
  );
});

test("旧 root-centric schema 3 缺少 model marker 时加载 fail-closed", () => {
  assert.equal(
    validateSnapshotEnvelope(
      { snapshot_schema_version: 3, task_tree: {} },
      "Tasks/A.md"
    ),
    "Snapshot model 不受支持：需要 task-centric；请求 Tasks/A.md，实际 model 未提供。"
  );
  assert.equal(
    validateSnapshotEnvelope(
      {
        snapshot_schema_version: 3,
        snapshot_model: "task-centric",
        source_task_id: "Tasks/A.md",
      },
      "Tasks/A.md"
    ),
    null
  );
});

test("stale 只复用同一 task，跨 task 刷新失败清空旧 snapshot", () => {
  const taskA = {
    taskPath: "Tasks/A.md",
    snapshot: { source_task_id: "Tasks/A.md" },
    loadedAt: "12:00:00",
    staleReason: "",
  };

  assert.equal(
    resolveRefreshFailureDisplay(taskA, "Tasks/B.md", "B 刷新失败"),
    null
  );
  assert.deepEqual(
    resolveRefreshFailureDisplay(taskA, "Tasks/A.md", "A 刷新失败"),
    { ...taskA, staleReason: "A 刷新失败" }
  );
});

test("同一 task 的 schema、model 或 source mismatch 必须清空旧 snapshot", () => {
  const taskA = {
    taskPath: "Tasks/A.md",
    snapshot: { source_task_id: "Tasks/A.md" },
    loadedAt: "12:00:00",
    staleReason: "",
  };
  const invalidSnapshots = [
    {
      snapshot_schema_version: 2,
      snapshot_model: "task-centric",
      source_task_id: "Tasks/A.md",
    },
    {
      snapshot_schema_version: 3,
      snapshot_model: "root-centric",
      source_task_id: "Tasks/A.md",
    },
    {
      snapshot_schema_version: 3,
      snapshot_model: "task-centric",
      source_task_id: "Tasks/B.md",
    },
  ];

  for (const snapshot of invalidSnapshots) {
    const outcome = resolveSnapshotEnvelopeFailure(
      taskA,
      "Tasks/A.md",
      snapshot
    );
    assert.ok(outcome.error);
    assert.equal(outcome.displayState, null);
  }
});

test("schema 4 envelope 严格校验 source identity 与完整 protocol", () => {
  // 判定层拆除后 producer 只产这五个 protocol 字段，不再产 legacy_policy。
  const valid = {
    snapshot_schema_version: 4,
    snapshot_model: "task-centric",
    source: { task_id: "Tasks/A.md" },
    protocol: {
      producer_protocol_version: 4,
      task_contract_schema: "flowdesk.task-contract/4",
      evidence_contract_schema: "flowdesk.evidence-contract/1",
      evidence_record_schema: "flowdesk.evidence-record/1",
      review_record_schema: "flowdesk.review-record/1",
    },
  };
  assert.equal(validateSnapshotEnvelope(valid, "Tasks/A.md"), null);
  const failedObservation = { ...valid, observation: { source_identity_match: false } };
  assert.equal(validateSnapshotEnvelope({
    ...failedObservation, diagnostics: [{ code: "current_task_observation_failed" }],
  }, "Tasks/A.md"), null);

  for (const snapshot of [
    { ...valid, source: { task_id: "Tasks/B.md" } },
    { ...failedObservation, diagnostics: [{ code: "source_identity_mismatch" }] },
    { ...valid, source_task_id: "Tasks/A.md", source: {} },
    { ...valid, protocol: { ...valid.protocol, producer_protocol_version: 3 } },
    { ...valid, protocol: { ...valid.protocol, review_record_schema: undefined } },
  ]) {
    assert.ok(validateSnapshotEnvelope(snapshot, "Tasks/A.md"));
  }
});

test("schema 3 envelope 仅保留 explicit legacy_v3 路径", () => {
  assert.equal(
    validateSnapshotEnvelope(
      {
        snapshot_schema_version: 3,
        snapshot_model: "task-centric",
        source_task_id: "Tasks/A.md",
      },
      "Tasks/A.md"
    ),
    null
  );
});

test("schema 4 仅接受 producer 明示的 legacy_v3 protocol", () => {
  const legacy = {
    snapshot_schema_version: 4,
    snapshot_model: "task-centric",
    source: { task_id: "Tasks/A.md" },
    protocol: {
      producer_protocol_version: 4,
      task_contract_schema: "legacy_v3",
      evidence_contract_schema: null,
      evidence_record_schema: null,
      review_record_schema: null,
      legacy_policy: "explicit_legacy_v3",
    },
  };
  assert.equal(validateSnapshotEnvelope(legacy, "Tasks/A.md"), null);
  assert.ok(
    validateSnapshotEnvelope(
      {
        ...legacy,
        protocol: { ...legacy.protocol, legacy_policy: "silent_fallback" },
      },
      "Tasks/A.md"
    )
  );
});
