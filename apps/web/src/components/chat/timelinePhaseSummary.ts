import {
  type ToolGroupSummaryKind,
  toolGroupAction,
  workEntryDisplayIndicatesToolFailure,
} from "@t3tools/client-runtime/work-log/presentation";
import { collectToolFilePaths } from "@t3tools/shared/toolActivity";
import { isWindowsAbsolutePath, resolveWorkspaceFilePath } from "@t3tools/shared/path";
import * as DateTime from "effect/DateTime";
import { formatWorkspaceRelativePath } from "../../filePathDisplay";
import type { WorkLogEntry } from "../../session-logic";

type PhaseKind = "read" | "edit" | "verify" | "web" | "agent" | "other";

export interface TimelinePhase {
  kind: PhaseKind;
  count: number;
  failed: boolean;
  running: boolean;
  stopped: boolean;
}

export function phaseKind(action: ToolGroupSummaryKind, entry?: WorkLogEntry): PhaseKind {
  const item = entry?.structuredPayload;
  if (
    action === "agent-tool" ||
    action === "thread-create" ||
    entry?.itemType === "subagent" ||
    (item?.type === "notification" &&
      (item.source.kind === "subagent" || item.source.kind === "delegated_task")) ||
    (item?.type === "dynamic_tool" &&
      /(?:^|[_.:/])(?:spawn_agent|wait_agent|send_message|delegate_task|task_status|task_cancel|followup_task|list_agents|interrupt_agent|agent)$/i.test(item.toolName ?? ""))
  ) return "agent";

  switch (action) {
    case "read":
    case "file-search":
    case "code-search":
      return "read";
    case "edit":
      return "edit";
    case "search":
    case "browser":
      return "web";
    case "command": {
      const command = entry?.command?.trim() ?? "";
      if (/^(?:cat|rg|grep|find|ls|head|tail|sed|less|Get-Content|Get-ChildItem|Select-String|git\s+(?:diff|log|status|show))\b/i.test(command)) {
        return "read";
      }
      return /(?:^|[\s/:\\])(?:tests?|test\.[\w-]+|check|lint|typecheck|build|vitest|jest|pytest|tsc|effect-tsgo|playwright|eslint|oxlint|clippy)(?:$|[\s.:;&])/i.test(command)
        ? "verify"
        : "other";
    }
    default:
      return "other";
  }
}

export function workEntryEndMs(entry: WorkLogEntry): number | null {
  const item = entry.structuredPayload ?? entry.projectedItem?.item;
  if (!item || entry.toolLifecycleStatus === "inProgress") return null;
  return DateTime.toEpochMillis(item.completedAt ?? item.updatedAt);
}

export function summarizeTimelinePhases(
  entries: readonly WorkLogEntry[],
  workspaceRoot?: string,
  activeEntryId?: string,
) {
  const phases = new Map<PhaseKind, TimelinePhase>();
  const files = new Map<string, string>();
  const windows = workspaceRoot !== undefined && (isWindowsAbsolutePath(workspaceRoot) || workspaceRoot.startsWith("//"));
  let startedAt: string | undefined;
  let first = Infinity;
  let last = -Infinity;
  for (const entry of entries) {
    if (entry.itemType === "reasoning") continue;
    const action = toolGroupAction(entry);
    const kind = phaseKind(action, entry);
    const phase = phases.get(kind) ?? { kind, count: 0, failed: false, stopped: false, running: false };
    phase.count++;
    phase.failed ||= workEntryDisplayIndicatesToolFailure(entry);
    phase.stopped ||= entry.toolLifecycleStatus === "stopped" || entry.toolLifecycleStatus === "declined";
    phase.running ||= activeEntryId !== undefined &&
      (entry.toolLifecycleStatus === "inProgress" || entry.id === activeEntryId);
    phases.set(kind, phase);

    const start = Date.parse(entry.createdAt);
    if (start < first) {
      first = start;
      startedAt = entry.createdAt;
    }
    if (Number.isFinite(start)) last = Math.max(last, start);
    const end = workEntryEndMs(entry);
    if (end !== null) last = Math.max(last, end);

    const item = entry.structuredPayload;
    const paths = entry.changedFiles?.length
      ? entry.changedFiles
      : entry.viewedImagePath
        ? [entry.viewedImagePath]
        : kind === "read" || kind === "edit"
          ? collectToolFilePaths(item?.type === "dynamic_tool" ? { input: item.input } : entry.toolData)
          : [];
    for (const rawPath of paths) {
      const path = rawPath.trim();
      if (!path || /^(?:data|blob|https?):/i.test(path)) continue;
      const relative = formatWorkspaceRelativePath(path, workspaceRoot);
      const key = windows ? relative.toLowerCase() : relative;
      if (!files.has(key) || path.startsWith("/") || isWindowsAbsolutePath(path)) {
        files.set(key, workspaceRoot ? resolveWorkspaceFilePath(path, workspaceRoot) : path);
      }
    }
  }
  return {
    phases: Array.from(phases.values()),
    files: Array.from(files.values()),
    startedAt,
    durationMs: last > first ? last - first : null,
  };
}
