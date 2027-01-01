import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { createThreadListPartitioner, partitionThreadList } from "./threadList.ts";

function shell(id: string, snoozedUntil: string | null): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("refreshes only changed shelves and matches a full sort after moves, returns and wakes", () => {
    const partition = createThreadListPartitioner<EnvironmentThreadShell>();
    const now = "2026-04-10T12:00:00.000Z";
    const threads = ["b", "a", "c", "d", "e"].map((id) => ({
      ...shell(id, null),
      createdAt: now,
      latestRun: null,
    }));
    let returnAt: number | undefined;
    const input = {
      threads,
      now,
      workingShelfEnabled: true,
      isWorking: (row: EnvironmentThreadShell) => row.id === "d" || row.id === "e",
      inboxReturnAt: (row: EnvironmentThreadShell) => (row.id === "b" ? returnAt : undefined),
    };
    const initial = partition(input);
    const updated = { ...input, threads: [{ ...threads[0]!, title: "new" }, ...threads.slice(1)] };
    const renamed = partition(updated);
    expect(renamed).toEqual(partitionThreadList(updated));
    expect(renamed.workingThreads).toBe(initial.workingThreads);
    expect(renamed.activeThreads[1]?.title).toBe("new");
    expect(initial.activeThreads[1]?.title).toBe("b");
    returnAt = Date.parse(now) + 3000;
    expect(partition(updated)).toEqual(partitionThreadList(updated));
    const snoozed = {
      ...input,
      threads: [
        ...threads.slice(0, 2),
        { ...threads[2]!, snoozedUntil: "2026-04-11T00:00:00.000Z" },
        ...threads.slice(3),
      ],
    };
    for (const changed of [
      snoozed,
      { ...snoozed, now: "2026-04-12T00:00:00.000Z" },
      { ...input, sortActiveBySend: true },
      { ...input, workingShelfEnabled: false },
      { ...input, threads: threads.toReversed() },
    ]) {
      expect(partition(changed)).toEqual(partitionThreadList(changed));
    }
  });

  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });
});
