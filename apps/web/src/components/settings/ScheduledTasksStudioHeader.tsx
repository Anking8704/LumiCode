import type { EnvironmentId, ProjectId, ScheduledTask } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CalendarClockIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useNowSecond } from "../../hooks/useNowSecond";
import { PlaybooksStudioTrigger } from "../playbooks/PlaybooksStudioTrigger";
import { scheduledClock, scheduledTaskOverview } from "./scheduledTasksSettings.logic";

function Countdown({ at }: { at: number }) {
  const left = at - useNowSecond();
  return (
    <span className="shrink-0 text-sm font-medium tabular-nums">
      {left <= 0 ? <T>Due now</T> : scheduledClock(left)}
    </span>
  );
}

export function ScheduledTasksStudioHeader({ tasks, environmentId, projectId }: {
  tasks: readonly ScheduledTask[];
  environmentId: EnvironmentId | undefined;
  projectId: ProjectId | undefined;
}) {
  const gt = useGT();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const overview = scheduledTaskOverview(tasks, now);
  return (
    <section aria-label={gt`Scheduled task overview`} className="space-y-3 rounded-xl border border-border/70 bg-muted/25 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-2">
          <CalendarClockIcon className="size-4 shrink-0 text-muted-foreground" />
          {overview.next ? (
            <>
              <span className="shrink-0 text-sm font-medium"><T>Next run</T></span>
              <Countdown at={overview.next.at} />
              <span className="truncate text-xs text-muted-foreground" title={overview.next.title}>
                {overview.next.title}
              </span>
            </>
          ) : <span className="text-sm text-muted-foreground"><T>No upcoming runs</T></span>}
        </div>
        <PlaybooksStudioTrigger schedule disabled={!environmentId}
          {...(environmentId ? { environmentId } : {})} {...(projectId ? { projectId } : {})} />
      </div>
      <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
        <div className="flex items-baseline gap-2">
          <dt><T>Enabled</T></dt>
          <dd className="text-sm font-semibold tabular-nums text-foreground">{overview.enabled}</dd>
        </div>
        <div className="flex items-baseline gap-2">
          <dt><T>Paused</T></dt>
          <dd className="text-sm font-semibold tabular-nums text-foreground">{overview.paused}</dd>
        </div>
        <div className="ms-auto flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <dt><T>Latest run per task in the last 24 hours</T></dt>
          <dd className="font-medium tabular-nums text-success-foreground">{gt`${{ count: overview.succeeded }} succeeded`}</dd>
          <dd className="font-medium tabular-nums text-destructive-foreground">{gt`${{ count: overview.failed }} failed`}</dd>
        </div>
      </dl>
    </section>
  );
}
