import { useAtomValue } from "@effect/atom-react";
import { msg, T, useGT, useMessages } from "gt-react";
import { type ReactNode, useSyncExternalStore } from "react";

import { subscribeWhileActive } from "~/lib/documentActivity";
import { useOwnerWindow } from "~/lib/ownerWindow";
import type { MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { environmentUpdateStatesAtom } from "~/state/server";
import { desktopUpdatePercent } from "../desktopUpdate.logic";
import { DesktopUpdateProgress, desktopUpdateSurface } from "./DesktopUpdateSurface";
import { useServerUpdate } from "../ServerUpdateAction";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  describeUpdateCapsule,
  formatUpdateElapsed,
  RUN_STATUS_LABELS,
  resolveRestoredRetry,
  resolveUpdateRunMachineStatus,
  type UpdateEverythingMachine,
  type UpdateEverythingRun,
  type UpdateRunLocalState,
  type UpdateRunMachineView,
} from "./updateEverything.logic";
import {
  dismissSettledUpdateRunMachines,
  postponeUpdateRestart,
  retryFailedUpdateRunServers,
} from "./updateEverythingRun";

function useNow(intervalMs: number | null): number {
  const view = useOwnerWindow();
  const step = intervalMs ?? 60_000;
  const subscribe = (onChange: () => void) => {
    if (intervalMs === null) return () => {};
    return subscribeWhileActive(
      view,
      (notify) => {
        const timer = view.setInterval(notify, intervalMs);
        return () => view.clearInterval(timer);
      },
      onChange,
    );
  };
  return useSyncExternalStore(subscribe, () => Math.floor(Date.now() / step) * step);
}

function useUpdateRunMachineViews(
  run: UpdateEverythingRun,
  current: ReadonlyArray<UpdateEverythingMachine>,
): ReadonlyArray<UpdateRunMachineView> {
  const m = useMessages();
  const updateStates = useAtomValue(
    environmentUpdateStatesAtom(
      environmentIdsKey(run.machines.map(({ environmentId }) => environmentId)),
    ),
  );
  return run.machines.map((machine, index) => ({
    machine,
    status: resolveUpdateRunMachineStatus(machine, updateStates[index]!),
    restoredRetry: resolveRestoredRetry(machine, current, m),
  }));
}

function restartSecondsLeft(run: UpdateEverythingRun, now: number): number | null {
  return run.phase === "countdown" && run.restartAt !== null
    ? Math.max(0, Math.ceil((run.restartAt - now) / 1000))
    : null;
}

function localStatusLabel(
  run: UpdateEverythingRun,
  local: UpdateRunLocalState,
  now: number,
  resolve: MessageResolver,
) {
  const seconds = restartSecondsLeft(run, now);
  if (seconds !== null) return resolve(msg`restarts in ${{ seconds }}s`);
  if (run.phase === "installing") return resolve(msg("restarting"));
  if (local?.status === "downloading") {
    return local.percent === null
      ? resolve(msg("downloading"))
      : resolve(msg`downloading ${{ percent: Math.floor(local.percent) }}%`);
  }
  return resolve(msg("restarts after the servers"));
}

export function SidebarUpdateCapsule({
  run,
  current,
  local,
  icon,
  onRestart,
}: {
  readonly run: UpdateEverythingRun;
  /** Every server as it is now, to rebuild the retry of a row restored after a relaunch. */
  readonly current: ReadonlyArray<UpdateEverythingMachine>;
  readonly local: UpdateRunLocalState;
  readonly icon: ReactNode;
  readonly onRestart?: () => Promise<void>;
}) {
  const machines = useUpdateRunMachineViews(run, current);
  const hasActiveMachine = machines.some(({ status }) => status !== "done" && status !== "failed");
  const now = useNow(run.phase === "countdown" ? 1_000 : hasActiveMachine ? 10_000 : null);
  const gt = useGT();
  const m = useMessages();
  const view = describeUpdateCapsule(run, machines, local, now, m);
  const updateServer = useServerUpdate();
  const failed = machines.some(({ status }) => status === "failed");
  const settled = !hasActiveMachine && run.localVersion === null;
  const restartSeconds = restartSecondsLeft(run, now);
  const tone =
    view.tone !== "default"
      ? "error"
      : restartSeconds !== null || run.phase === "installing"
        ? "downloaded"
        : "everything";
  const progress = local?.status === "downloading" ? desktopUpdatePercent(local.percent) : null;

  const cancellable =
    run.cancel && run.phase !== "installing" && run.phase !== "countdown" && !settled;
  const oldest = machines
    .filter(({ status }) => status !== "done" && status !== "failed")
    .toSorted((a, b) => a.machine.startedAt - b.machine.startedAt)[0];
  const actionLabel = cancellable
    ? gt`Cancel`
    : view.action === "later"
      ? gt`Later`
      : view.action === "retry"
        ? gt`Retry`
        : gt`Dismiss`;
  const runAction = () => {
    if (cancellable) run.cancel?.();
    else if (view.action === "later") postponeUpdateRestart();
    else if (view.action === "retry") {
      retryFailedUpdateRunServers(
        updateServer,
        new Map(
          machines.flatMap(({ machine, restoredRetry }) =>
            restoredRetry === null ? [] : [[machine.environmentId, restoredRetry] as const],
          ),
        ),
        m,
      );
    } else dismissSettledUpdateRunMachines();
  };

  return (
    <Popover>
      <div className={cn(desktopUpdateSurface(tone), "relative flex w-full flex-col gap-2 p-2.5")}>
        <div className="flex min-w-0 items-center gap-2">
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={
                  view.slow ? `${view.label} ${view.slow.status} ${view.slow.elapsed}` : view.label
                }
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md text-left text-xs font-semibold outline-hidden tabular-nums after:absolute after:inset-0 after:rounded-xl hover:text-(--notice-ink) focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
              />
            }
          >
            <span className="shrink-0 text-(--notice-ink)">{icon}</span>
            <span className="min-w-0 wrap-anywhere">
              {view.label}
              {!view.slow && oldest && run.phase !== "countdown" && run.phase !== "installing" ? (
                <span className="block text-2xs font-normal text-muted-foreground">
                  {m(RUN_STATUS_LABELS[oldest.status])} ·{" "}
                  {formatUpdateElapsed(now - oldest.machine.startedAt, m)}
                </span>
              ) : null}
              {view.slow ? (
                <span className="text-warning-foreground">
                  {" "}
                  · {view.slow.status} {view.slow.elapsed}
                </span>
              ) : null}
              {progress !== null &&
              machines.some(({ status }) => status !== "done" && status !== "failed") ? (
                <span className="font-bold text-(--notice-ink)"> · {progress}%</span>
              ) : null}
            </span>
          </PopoverTrigger>
          {cancellable || view.action !== null ? (
            <div className="relative">
              <Button
                size="xs"
                variant={tone === "downloaded" ? "success" : "outline"}
                onClick={runAction}
              >
                {actionLabel}
              </Button>
            </div>
          ) : null}
        </div>
        {local?.status === "downloading" ? <DesktopUpdateProgress percent={progress} /> : null}
      </div>
      <PopoverPopup side="top" align="end" padding="compact" width="sm">
        <div className="flex flex-col gap-1 text-xs">
          {run.localVersion !== null ? (
            <div className="flex items-center justify-between gap-3">
              <span>
                <T>This app</T>
              </span>
              <span className="text-muted-foreground tabular-nums">
                {localStatusLabel(run, local, now, m)}
              </span>
            </div>
          ) : onRestart ? (
            <div className="flex items-center justify-between gap-3">
              <span>
                <T>This app</T>
              </span>
              <Button size="xs" variant="success" onClick={() => void onRestart()}>
                <T>Restart to update</T>
              </Button>
            </div>
          ) : null}
          {machines.map(({ machine, status }) => (
            <div key={machine.environmentId} className="flex min-w-0 flex-col">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate">{machine.label}</span>
                <span
                  className={cn(
                    "shrink-0 tabular-nums",
                    status === "failed" ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {m(RUN_STATUS_LABELS[status])}
                  {status !== "done" && status !== "failed"
                    ? ` ${formatUpdateElapsed(now - machine.startedAt, m)}`
                    : ""}
                </span>
              </div>
              {machine.failure !== null ? (
                <span className="break-words text-muted-foreground">{machine.failure}</span>
              ) : null}
            </div>
          ))}
          {cancellable || view.action !== null ? (
            <div className="mt-1 flex justify-end gap-1">
              <Button size="xs" variant="outline" onClick={runAction}>
                {actionLabel}
              </Button>
              {settled && failed && view.action !== "dismiss" ? (
                <Button size="xs" variant="ghost" onClick={dismissSettledUpdateRunMachines}>
                  <T>Dismiss</T>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
