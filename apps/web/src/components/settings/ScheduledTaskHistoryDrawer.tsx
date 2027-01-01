import { Link } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import {
  WS_METHODS, reportedScheduledRunStatus, type EnvironmentId, type ScheduledTask,
  type ScheduledTaskRunRecord,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, RefreshCwIcon, RotateCcwIcon } from "lucide-react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useClientSettings } from "../../hooks/useSettings";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import { scheduledRunDuration } from "./scheduledTasksSettings.logic";

const history = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:scheduled-task-history",
  tag: WS_METHODS.scheduledTasksRunHistory,
  staleTimeMs: 0,
  idleTtlMs: 0,
  refreshTrigger: ({ environmentId, input }) => Atom.make((get) => {
    const list = get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
    if (list._tag !== "Success") return null;
    const task = list.value.tasks.find((item) => item.id === input.id);
    return task ? JSON.stringify([task.lastRunAt, task.runCount, reportedScheduledRunStatus(task)]) : null;
  }),
});

export function ScheduledTaskRunBadge({ status }: {
  status: ScheduledTaskRunRecord["status"] | "never";
}) {
  const gt = useGT();
  const labels = {
    running: gt({ context: "scheduled task run status" })`Running`,
    queued: gt({ context: "scheduled task run status" })`Queued`,
    failed: gt({ context: "scheduled task run status" })`Failed`,
    succeeded: gt`Succeeded`,
    unknown: gt`Status unavailable`,
    never: gt`Never run`,
  };
  return (
    <Badge variant={status === "succeeded" ? "success" : status === "failed" ? "error"
      : status === "running" ? "info" : "outline"}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {labels[status]}
    </Badge>
  );
}

export function ScheduledTaskHistoryDrawer({ task, environmentId, canRun, onRun, onClose }: {
  task: ScheduledTask;
  environmentId: EnvironmentId;
  canRun: boolean;
  onRun: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const format = useClientSettings((settings) => settings.timestampFormat);
  const query = useEnvironmentQuery(history({ environmentId, input: { id: task.id } }));
  const triggers = { manual: gt`Manual`, scheduled: gt`Scheduled`, webhook: gt`Webhook`, unknown: null };
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetPopup variant="inset">
        <SheetHeader>
          <SheetTitle><T>Run history</T></SheetTitle>
          <SheetDescription>{task.title}</SheetDescription>
        </SheetHeader>
        <div className="flex items-center justify-between gap-2 border-y border-border/60 px-6 py-2">
          <span className="text-xs text-muted-foreground"><T>50 most recent runs</T></span>
          <Button variant="ghost-muted" size="icon-sm" aria-label={gt`Refresh run history`}
            disabled={query.isPending} onClick={query.refresh}><RefreshCwIcon /></Button>
        </div>
        <ScrollArea className="min-h-0 flex-1" scrollFade>
          <div className="px-6 py-2">
            {query.error ? (
              <div role="alert" className="py-4 text-sm text-destructive wrap-anywhere">
                <p><T>Couldn’t load run history.</T></p>
                <p>{query.error}</p>
              </div>
            ) : !query.data ? (
              <p role="status" className="py-4 text-sm text-muted-foreground"><T>Loading run history…</T></p>
            ) : !query.data.runs.length ? (
              <p className="py-4 text-sm text-muted-foreground"><T>This task has no recorded runs.</T></p>
            ) : null}
            <ol className="divide-y divide-border/60" aria-live="polite">
              {query.data?.runs.map((run) => {
                const duration = scheduledRunDuration(run.startedAt, run.completedAt);
                const threadId = run.threadId;
                return (
                  <li key={`${run.startedAt}:${run.threadId ?? run.trigger}`} className="space-y-2 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <ScheduledTaskRunBadge status={run.status} />
                      <span className="text-xs text-muted-foreground">{triggers[run.trigger]}</span>
                      {duration && <span className="ms-auto text-xs tabular-nums text-muted-foreground">
                        {gt`Duration ${{ duration }}`}
                      </span>}
                    </div>
                    <time dateTime={run.startedAt} className="block text-sm font-medium tabular-nums">
                      {formatDateTimeTimestamp(run.startedAt, format)}
                    </time>
                    {run.error ? (
                      <p className="text-sm text-destructive wrap-anywhere" dir="auto">{run.error}</p>
                    ) : run.summary ? (
                      <p className="text-sm text-muted-foreground wrap-anywhere" dir="auto">{run.summary}</p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-3">
                      {threadId && (
                        <Link to="/$environmentId/$threadId"
                          params={buildThreadRouteParams(scopeThreadRef(environmentId, threadId))}
                          className="inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
                          <T>Open thread</T><ArrowUpRightIcon className="size-3.5" />
                        </Link>
                      )}
                      {run.status === "failed" && task.schedule.type !== "webhook" && (
                        <Button variant="outline" size="sm" disabled={!canRun} onClick={onRun}
                          title={gt`Run this task again with its current settings`}>
                          <RotateCcwIcon /><T>Run again</T>
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </ScrollArea>
      </SheetPopup>
    </Sheet>
  );
}
