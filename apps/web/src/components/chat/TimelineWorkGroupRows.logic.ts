import { toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { type M, msg } from "gt-react";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { isCompleteTurnItemRow } from "@t3tools/client-runtime/state/threads";
import { deriveTimelineEntriesFromVisibleTurnItems, type WorkLogEntry } from "../../session-logic";
import type { TimelineRow } from "./timelineRowContext";

type ToggleRow = Extract<TimelineRow, { kind: "work-toggle" }>;
type QuietItems = readonly ThreadStructureVisibleTurnItem[];
const positionsBySnapshot = new WeakMap<QuietItems, Map<string, number>>();
const groups = new WeakMap<ToggleRow, { items: QuietItems; entries: WorkLogEntry[] }>();

// Collapsed headers only carry the first id, last ordinal and visible count.
// If history has gaps or a visibility filter removed calls, keep the supplied summary.
export function collapsedGroupEntries(row: ToggleRow, items: QuietItems): WorkLogEntry[] {
  if (!items.length || row.historyEndOrdinal === undefined || row.summaryKind === "reasoning") return [];
  let positions = positionsBySnapshot.get(items);
  if (!positions) {
    positions = new Map();
    for (const [index, { item }] of items.entries()) positions.set(item.id, index);
    positionsBySnapshot.set(items, positions);
  }
  const first = positions.get(row.groupId.slice("work-group:".length));
  if (first === undefined) return [];
  const last = first + row.hiddenCount - 1;
  if (items[last]?.item.ordinal !== row.historyEndOrdinal) return [];
  const cached = groups.get(row);
  if (cached?.items.every((item, index) => item === items[first + index])) return cached.entries;
  const group = items.slice(first, last + 1);
  if (group.some(({ item }) => item.runId !== row.runId || item.type === "assistant_message")) return [];
  const entries = deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems: group.filter(isCompleteTurnItemRow),
    optimisticMessages: [],
  }).flatMap((entry) => entry.kind === "work" ? [entry.entry] : []);
  if (entries.length + group.filter(({ item }) => item.type === "reasoning").length !== row.hiddenCount) return [];
  groups.set(row, { items: group, entries });
  return entries;
}

export function formatWorkingTimerNow(
  startIso: string,
  environmentId: EnvironmentId,
  m: M,
): string {
  const startedAtMs = Date.parse(startIso);
  if (!Number.isFinite(startedAtMs)) {
    return m(msg`${{ seconds: 0 }}s`);
  }

  const elapsedSeconds = Math.max(
    0,
    Math.floor((toServerClock(environmentId, Date.now()) - startedAtMs) / 1000),
  );
  if (elapsedSeconds < 60) {
    return m(msg`${{ seconds: elapsedSeconds }}s`);
  }

  return formatDuration(elapsedSeconds * 1_000, m);
}
