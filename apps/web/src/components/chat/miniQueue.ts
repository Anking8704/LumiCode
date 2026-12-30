import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import type { DraftId } from "../../composerDraftStore";
import { isLatestRunSettled } from "../../session-logic";

type WaitingThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "updatedAt"
  | "archivedAt"
  | "deletedAt"
  | "settledAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingGuestMessageCount"
  | "interactionMode"
  | "latestRun"
  | "runtime"
  | "hasActionableProposedPlan"
>;

function priority(thread: WaitingThread) {
  if (thread.hasPendingApprovals) return 4;
  if (thread.hasPendingUserInput) return 3;
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return 2;
  return thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan &&
    isLatestRunSettled(thread.latestRun, thread.runtime)
    ? 1
    : 0;
}

export function waitingThreads(threads: readonly WaitingThread[], environmentId: EnvironmentId) {
  // pendingSubagentRequest rolls the same request up to ancestors. Only queue its owner.
  return threads
    .filter(
      (t) =>
        t.environmentId === environmentId &&
        !t.deletedAt &&
        !t.archivedAt &&
        !t.settledAt &&
        priority(t),
    )
    .sort(
      (a, b) =>
        priority(b) - priority(a) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.id.localeCompare(b.id),
    )
    .map((t) => t.id);
}

export type MiniQueueOrigin =
  | { kind: "server"; threadId: ThreadId }
  | { kind: "draft"; draftId: DraftId; threadId: ThreadId };

export type MiniQueue = {
  environmentId: EnvironmentId;
  origin: MiniQueueOrigin;
  target: ThreadId;
  order: ThreadId[];
};

export function queueProgress(queue: MiniQueue, waiting: readonly ThreadId[]) {
  const order = [...new Set([...queue.order, ...waiting])];
  const index = order.indexOf(queue.target);
  const next = [...order.slice(index + 1), ...order.slice(0, index)].find((id) =>
    waiting.includes(id),
  );
  return {
    index: index + 1,
    total: order.length,
    order,
    next,
    resolved: !waiting.includes(queue.target),
  };
}
