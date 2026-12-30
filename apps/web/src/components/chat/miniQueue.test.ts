import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { waitingThreads, queueProgress } from "./miniQueue";

it("includes children once, sorts approvals before questions, and skips resolved or foreign threads", () => {
  const environmentId = EnvironmentId.make("local");
  const base = {
    environmentId,
    id: ThreadId.make("main"),
    archivedAt: null,
    latestRun: null,
    runtime: null,
    deletedAt: null,
    settledAt: null,
    updatedAt: "2026-12-29",
    hasPendingApprovals: false,
    hasPendingUserInput: true,
    interactionMode: "default" as const,
    hasActionableProposedPlan: false,
  };
  const child = {
    ...base,
    id: ThreadId.make("child"),
    lineage: { parentThreadId: base.id },
    updatedAt: "2026-12-20",
    hasPendingApprovals: true,
  };
  const older = { ...child, id: ThreadId.make("older"), updatedAt: "2026-12-01" };
  const order = waitingThreads(
    [
      base,
      older,
      { ...child, environmentId: EnvironmentId.make("remote") },
      { ...base, archivedAt: "yesterday" },
      { ...child, settledAt: "today" },
      { ...child, deletedAt: "now" },
      child,
    ],
    environmentId,
  );
  expect(order).toEqual([child.id, older.id, base.id]);
  const queue = {
    environmentId,
    origin: { kind: "server" as const, threadId: base.id },
    order,
    target: child.id,
  };
  expect(queueProgress(queue, [base.id])).toMatchObject({
    index: 1,
    total: 3,
    resolved: true,
    next: base.id,
  });
  expect(queueProgress({ ...queue, target: base.id }, [base.id, child.id]).next).toBe(child.id);
  expect(queueProgress(queue, [])).toMatchObject({ resolved: true, next: undefined });
});
