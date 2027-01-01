import type { ThreadSubagentOverviewRow } from "@t3tools/client-runtime/state/thread-subagents";
import {
  ThreadId,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItemStatus,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  countSubagentDeckSummary,
  filterAndPrioritizeSubagentRows,
} from "./threadSubagentsPanel.logic";

const approvalShell = {
  lineage: { relationshipToParent: "subagent", parentThreadId: null, sideChat: false },
  creationSource: "app",
  activityRunStatus: "running",
  status: "running",
  pendingRuntimeRequest: { kind: "approval", userOnly: false },
  pendingBackgroundTasks: [],
} as unknown as OrchestrationV2ThreadShell;

function row(
  key: string,
  status: OrchestrationV2TurnItemStatus,
  overrides: Partial<ThreadSubagentOverviewRow> = {},
): ThreadSubagentOverviewRow {
  const active = status === "pending" || status === "running" || status === "waiting";
  return {
    key,
    depth: 0,
    parentThreadId: ThreadId.make("parent"),
    childThreadId: null,
    subagent: null,
    rawSubagent: null,
    childShell: null,
    workflowGroup: null,
    stopTarget: null,
    status,
    active,
    subtreeActive: active,
    childCount: 0,
    startedAt: null,
    completedAt: null,
    updatedAt: null,
    sortTimeMs: 0,
    ...overrides,
  };
}

describe("subagent deck summary", () => {
  it("counts attention rows from waiting status and pending approval requests separately from active work", () => {
    const rows = [
      row("done-1", "completed"),
      row("run-1", "running"),
      row("fail-1", "failed"),
      row("wait-1", "waiting"),
      row("done-2", "completed"),
      row("ask-1", "running", { childShell: approvalShell }),
      row("run-2", "running"),
      row("stop-1", "cancelled"),
    ];

    expect(countSubagentDeckSummary(rows)).toEqual({
      total: 8,
      active: 2,
      attention: 2,
      failed: 1,
      completed: 2,
    });
  });

  it("treats a parked idle agent as waiting for user attention", () => {
    const parked = row("parked-1", "idle", {
      rawSubagent: { parked: true } as unknown as ThreadSubagentOverviewRow["rawSubagent"],
    });
    expect(countSubagentDeckSummary([parked])).toEqual({
      total: 1,
      active: 0,
      attention: 1,
      failed: 0,
      completed: 0,
    });
  });
});

describe("subagent deck filtering and prioritization", () => {
  const rows = [
    row("done-1", "completed"),
    row("run-1", "running"),
    row("fail-1", "failed"),
    row("wait-1", "waiting"),
    row("done-2", "completed"),
    row("ask-1", "running", { childShell: approvalShell }),
    row("run-2", "running"),
    row("stop-1", "cancelled"),
  ];

  it("orders all rows as attention, failed, active, then settled while staying stable within a group", () => {
    expect(filterAndPrioritizeSubagentRows(rows, "all").map((entry) => entry.key)).toEqual([
      "wait-1",
      "ask-1",
      "fail-1",
      "run-1",
      "run-2",
      "done-1",
      "done-2",
      "stop-1",
    ]);
  });

  it("filters to each deck status while preserving original order", () => {
    expect(filterAndPrioritizeSubagentRows(rows, "active").map((entry) => entry.key)).toEqual([
      "run-1",
      "run-2",
    ]);
    expect(filterAndPrioritizeSubagentRows(rows, "attention").map((entry) => entry.key)).toEqual([
      "wait-1",
      "ask-1",
    ]);
    expect(filterAndPrioritizeSubagentRows(rows, "failed").map((entry) => entry.key)).toEqual([
      "fail-1",
    ]);
    expect(filterAndPrioritizeSubagentRows(rows, "completed").map((entry) => entry.key)).toEqual([
      "done-1",
      "done-2",
    ]);
  });

  it("does not mutate the input rows", () => {
    const snapshot = rows.map((entry) => entry.key);
    filterAndPrioritizeSubagentRows(rows, "all");
    expect(rows.map((entry) => entry.key)).toEqual(snapshot);
  });

  it("preserves parent-child subtrees when prioritizing all rows and flattens depth in filtered views", () => {
    const nestedRows = [
      row("done-root", "completed", { depth: 0 }),
      row("parent-b", "running", { depth: 0 }),
      row("child-b1", "failed", { depth: 1 }),
      row("parent-a", "running", { depth: 0 }),
      row("child-a1", "waiting", { depth: 1 }),
    ];

    const prioritized = filterAndPrioritizeSubagentRows(nestedRows, "all");
    expect(prioritized.map((entry) => `${entry.key}:${entry.depth}`)).toEqual([
      "parent-a:0",
      "child-a1:1",
      "parent-b:0",
      "child-b1:1",
      "done-root:0",
    ]);

    const attentionOnly = filterAndPrioritizeSubagentRows(nestedRows, "attention");
    expect(attentionOnly.map((entry) => `${entry.key}:${entry.depth}`)).toEqual(["child-a1:0"]);

    const failedOnly = filterAndPrioritizeSubagentRows(nestedRows, "failed");
    expect(failedOnly.map((entry) => `${entry.key}:${entry.depth}`)).toEqual(["child-b1:0"]);
  });
});
