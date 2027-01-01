import { threadKey } from "@t3tools/client-runtime/state/entities";
import { deriveThreadSubagentsOverview } from "@t3tools/client-runtime/state/thread-subagents";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useHiddenThreadKeys } from "../../state/entities";
import { AgentElapsed } from "./AgentElapsed";
import { toSubagentElapsedInput } from "./threadSubagentsPanel.logic";

export function SquadStrip({
  environmentId,
  onOpen,
  ...input
}: Parameters<typeof deriveThreadSubagentsOverview>[0] & {
  environmentId: EnvironmentId;
  onOpen: (thread: ThreadId, environment?: EnvironmentId) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const hidden = useHiddenThreadKeys();
  const { primaryRows } = deriveThreadSubagentsOverview({
    ...input,
    includeEarlier: false,
    resolve,
    isThreadHidden: (threadId) => hidden.has(threadKey({ environmentId, threadId })),
  });
  const chips = primaryRows.flatMap((row) => {
    if (!row.active) return [];
    const remote = row.subagent?.remoteChild;
    const id = remote?.threadId ?? row.childThreadId;
    if (!id) return [];
    const title =
      row.childShell?.title?.trim() ||
      row.subagent?.title?.trim() ||
      row.subagent?.prompt.trim() ||
      gt`Subagent`;
    return [
      <button
        type="button"
        key={row.key}
        onClick={() => onOpen(id, remote?.environmentId)}
        className="flex h-6 max-w-52 shrink-0 items-center gap-1.5 rounded-full border border-border/60 bg-background/60 px-2 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          aria-hidden
          className={`size-1.5 shrink-0 rounded-full ${row.status === "waiting" ? "bg-warning" : "bg-success motion-safe:animate-pulse"}`}
        />
        <span className="truncate">{title}</span>
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
          <AgentElapsed
            agent={toSubagentElapsedInput({
              ...row,
              startedAt: row.startedAt ?? row.childShell?.latestRunStartedAt ?? null,
              completedAt: row.completedAt ?? row.childShell?.latestRunCompletedAt ?? null,
            })}
          />
        </span>
      </button>,
    ];
  });
  if (!chips.length) return null;
  return (
    <nav
      aria-label={gt`Subagent status`}
      className="flex min-w-0 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/50 bg-muted/25 px-3 py-1 backdrop-blur-md [scrollbar-width:none]"
    >
      {chips}
    </nav>
  );
}
