import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  canHideHostPressureUntilClear,
  type HostPressureHide,
  HostPressureDismissals,
  hideHostPressure,
  macOSMemoryMessage,
  shownHostPressureKinds,
} from "@t3tools/client-runtime/host-pressure-dismissals";
import {
  type EnvironmentId,
  HOST_PRESSURE_KINDS,
  type HostPressure,
  type HostPressureAgent,
  type HostPressureKind,
  type ResourceTelemetrySnapshot,
  hostPressureRanking,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, plural, part } from "gt-react";
import { CalendarClockIcon, CircleCheckIcon, ClockIcon, MemoryStickIcon, EraserIcon, TriangleAlertIcon } from "lucide-react";
import { memo, useEffect, useId, useState } from "react";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { releaseIdleMemory, type MemoryProfile } from "../../lib/memoryBudget";
import { useResourceTelemetry } from "../../lib/resourceTelemetryState";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { cn } from "../../lib/utils";
import { memoryWithPreviewGuests, physicalMemoryPercent, type PreviewProcesses } from "../settings/ResourceTelemetryDiagnostics.logic";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { formatBytes } from "../../lib/formatBytes";
import { useQuietThreadShell, useServerConfigs } from "../../state/entities";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useForceStopThread } from "../chat/useForceStopThread";
import { Button, InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

type GT = ReturnType<typeof useGT>;
type Strained = {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly pressure: HostPressure;
  /** Visible warnings, most actionable first. */
  readonly kinds: ReadonlyArray<HostPressureKind>;
};

const DISMISSALS_KEY = "t3code:host-pressure-dismissals";

export const SidebarHostPressureWarning = memo(function SidebarHostPressureWarning() {
  const gt = useGT();
  const dismissLabelId = useId();
  const configs = useServerConfigs();
  const localId = useAtomValue(localEnvironmentIdAtom);
  const pressures = useAtomValue(environmentHostPressureAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const [open, setOpen] = useState(false);
  const [dismissals, setDismissals] = useLocalStorage(DISMISSALS_KEY, [], HostPressureDismissals);
  // A timed hide ends on the minute it is due.
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const strained = [...configs].flatMap(([environmentId, config]): ReadonlyArray<Strained> => {
    const pressure = pressures.get(environmentId);
    // A disconnected machine's last sample is stale, not a current warning.
    const connected = presentations.get(environmentId)?.connection.phase === "connected";
    if (!connected || pressure === undefined) return [];
    const kinds = shownHostPressureKinds(dismissals, { environmentId, pressure }, now);
    return kinds.length > 0
      ? [{ environmentId, label: config.environment.label, pressure, kinds }]
      : [];
  });
  const only = strained.length === 1 ? strained[0]! : null;
  const live = (id: EnvironmentId) => presentations.get(id)?.connection.phase === "connected";
  const target = only?.environmentId ?? (localId && live(localId) ? localId :
    [...configs.keys()].find(live) ?? null);
  const pressure = target ? pressures.get(target) : undefined;
  const memory = pressure?.memorySnapshot;
  const percent = physicalMemoryPercent(memory);
  const alert = strained.length > 0;
  const severe = strained.some((entry) => entry.kinds.some((kind) => entry.pressure[kind] === "severe"));
  const title = memory && percent !== null
    ? gt`Memory · ${{ percent }}% used · ${{ available: formatBytes(memory.availableMemoryBytes) }} available`
    : gt`Memory`;
  // One icon in the footer utility row, so warnings never shift the thread list above.
  const fullTitle =
    !alert ? title : only === null ? machinesTitle(gt, strained) : kindTitle(gt, only.kinds[0]!, only.label);
  // The click time, not the minute tick, so an hour is a full hour.
  const hide = (choice: HostPressureHide) => {
    setOpen(false);
    setDismissals((current) => hideHostPressure(current, strained, choice, Date.now()));
  };
  const canHideUntilClear = canHideHostPressureUntilClear(strained);
  return (
    <SidebarMenuItem className="ms-auto shrink-0 [[data-sidebar-update]+&]:ms-0 @max-[14.5rem]:[[data-sidebar-update]+&]:-ms-0.5">
      <Popover open={open} onOpenChange={setOpen}>
        <SharedTooltipTrigger
          render={
            <PopoverTrigger
              render={
                <SidebarMenuButton
                  size="icon"
                  type="button"
                  aria-label={fullTitle}
                  data-host-pressure={alert ? strained.map((entry) => entry.environmentId).join(" ") : undefined}
                  data-memory-pressure={pressure?.memory ?? "unknown"}
                />
              }
            />
          }
          label={fullTitle}
        >
          <span aria-hidden className={cn("relative inline-flex h-5 w-4 flex-col items-center justify-center gap-0.5",
            severe ? "text-destructive-foreground motion-safe:animate-pulse motion-safe:[animation-iteration-count:3]" :
            alert || pressure?.memory === "elevated" ? "text-warning-foreground" : "text-muted-foreground")}>
            {alert ? <TriangleAlertIcon className="size-3.5" /> : <MemoryStickIcon className="size-3.5" />}
            {percent !== null && (
              <span className="h-0.5 w-4 overflow-hidden rounded-full bg-current/20">
                <span className="block h-full rounded-full bg-current" style={{ width: `${percent}%` }} />
              </span>
            )}
          </span>
        </SharedTooltipTrigger>
        <PopoverPopup side="top" align="end" padding="none" width="md">
          <div className="max-h-[min(80dvh,var(--available-height))] overflow-y-auto p-4">
            <div className="mb-3 flex items-center gap-2">
              <MemoryStickIcon aria-hidden className="size-4 text-muted-foreground" />
              <PopoverTitle><T>Memory</T></PopoverTitle>
              {target && <span className="ms-auto truncate text-2xs text-muted-foreground">{configs.get(target)?.environment.label}</span>}
            </div>
            {open && <LiveMemoryDashboard environmentId={target} pressure={pressure} />}
            {alert && <div className="mt-4 border-t border-border/60 pt-3">
          {only === null ? (
            <MachinesDetails strained={strained} />
          ) : (
            <>
              <KindExplanations
                kinds={only.kinds}
                pressure={only.pressure}
                machineName={only.label}
              />
              <AgentList environmentId={only.environmentId} pressure={only.pressure} />
            </>
          )}
          <div
            role="group"
            aria-labelledby={dismissLabelId}
            className="mt-3 border-t border-border/60 pt-2"
          >
            <p id={dismissLabelId} className="text-xs text-muted-foreground">
              <T>Dismiss notice</T>
            </p>
            <div className="-mx-2 mt-1 flex flex-col">
              {canHideUntilClear ? (
                <Button variant="ghost" size="compact" onClick={() => hide("untilClear")}>
                  <CircleCheckIcon />
                  <span className="me-auto">
                    <T>Until it clears</T>
                  </span>
                </Button>
              ) : null}
              <Button variant="ghost" size="compact" onClick={() => hide("hour")}>
                <ClockIcon />
                <span className="me-auto">
                  <T>For 1 hour</T>
                </span>
              </Button>
              <Button variant="ghost" size="compact" onClick={() => hide("tomorrow")}>
                <CalendarClockIcon />
                <span className="me-auto">
                  <T>Until tomorrow</T>
                </span>
              </Button>
            </div>
          </div>
            </div>}
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
});

function LiveMemoryDashboard(props: { environmentId: EnvironmentId | null; pressure: HostPressure | undefined }) {
  const telemetry = useResourceTelemetry(props.environmentId);
  return <MemoryDashboard {...props} snapshot={telemetry.data} pending={telemetry.isPending} />;
}

function usePreviewProcesses(environmentId: EnvironmentId | null, snapshot: ResourceTelemetrySnapshot | null) {
  const localId = useAtomValue(localEnvironmentIdAtom);
  const [local, setLocal] = useState<PreviewProcesses>();
  const renderers = snapshot?.processes.filter((row) => row.category === "electron-renderer")
    .map((row) => row.identity.pid).join(",");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Electron owns guest identities, request them only when the open dashboard sees renderer turnover
  useEffect(() => {
    const bridge = window.desktopBridge as { getPreviewProcessIds?: () => Promise<PreviewProcesses> } | undefined;
    if (!renderers || !localId || localId !== environmentId || !bridge?.getPreviewProcessIds) return;
    let active = true;
    void bridge.getPreviewProcessIds().then(
      (ids) => { if (active) setLocal(ids); },
      () => { if (active) setLocal(undefined); },
    );
    return () => { active = false; };
  }, [localId, environmentId, renderers]);
  return localId && localId === environmentId ? local : undefined;
}

export function MemoryDashboard(props: {
  environmentId: EnvironmentId | null;
  pressure: HostPressure | undefined;
  snapshot: ResourceTelemetrySnapshot | null;
  pending: boolean;
  expanded?: boolean;
}) {
  const gt = useGT();
  const { pressure, snapshot } = props;
  const memory = pressure?.memorySnapshot;
  const local = usePreviewProcesses(props.environmentId, snapshot);
  const totals = memoryWithPreviewGuests(snapshot?.memoryBreakdown, snapshot?.processes ?? [], local);
  const percent = physicalMemoryPercent(memory);
  const level = pressure?.memory;
  const tint = level === "severe" ? "bg-destructive" : level === "elevated" ? "bg-warning" : "bg-primary";
  const rows = [
    ["main", gt`Desktop shell`],
    ["renderer", gt`Renderers`],
    ["server", gt`Server`],
    ["agents", gt`Model CLIs`],
    ["preview", gt`Preview pages`],
  ] as const;
  return (
    <div className={cn("grid min-w-0 gap-4 text-xs", props.expanded && "md:grid-cols-2 md:gap-x-8")} data-memory-dashboard="">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="font-medium"><T>Physical memory</T></span>
          {level && <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
            <span className={cn("size-1.5 rounded-full", level === "none" ? "bg-success" : tint)} />
            {level === "severe" ? gt`Severe pressure` : level === "elevated" ? gt`Elevated pressure` : gt`Normal`}
          </span>}
        </div>
        {memory && percent !== null ? (
          <>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-1 tabular-nums">
              <span><span className="text-lg font-medium tracking-tight">{formatBytes(memory.totalMemoryBytes - memory.availableMemoryBytes)}</span>
                <span className="text-muted-foreground"> / {formatBytes(memory.totalMemoryBytes)}</span>
              </span>
              <span className="font-medium">{percent}%</span>
            </div>
            <div role="meter" aria-label={gt`Physical memory`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-foreground/10">
              <div className={cn("h-full rounded-full", tint)} style={{ width: `${percent}%` }} />
            </div>
            <div className="mt-2 flex flex-wrap justify-between gap-1 text-2xs text-muted-foreground tabular-nums">
              <span>{gt`${{ available: formatBytes(memory.availableMemoryBytes) }} available`}</span>
              {memory.commit && <span title={gt`Committed memory`}>
                {gt`Commit ${{ percent: Math.round(memory.commit.usedBytes * 100 / memory.commit.limitBytes) }}%`}
              </span>}
            </div>
          </>
        ) : <p className="mt-2 text-muted-foreground"><T>Memory readings unavailable</T></p>}
      </div>
      <div className={cn("min-w-0", props.expanded && "md:row-span-2")}>
        <div className="mb-2 flex items-center justify-between gap-2 font-medium tabular-nums">
          <span><T>LumiCode resident memory</T></span>
          <span>{totals && totals.totalBytes > 0 ? formatBytes(totals.totalBytes) : "—"}</span>
        </div>
        {totals && totals.totalBytes > 0 ? (
          <dl className="grid gap-1.5">
            {rows.map(([key, label]) => (
              <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(2rem,28%)_4.75rem] items-center gap-2">
                <dt className="wrap-anywhere text-muted-foreground">{label}</dt>
                <dd className="contents">
                  <span aria-hidden className="h-1 overflow-hidden rounded-full bg-foreground/8">
                    <span className="block h-full rounded-full bg-primary/70" style={{ width: `${totals[key] * 100 / totals.totalBytes}%` }} />
                  </span>
                  <span className="text-end tabular-nums">{formatBytes(totals[key])}</span>
                </dd>
              </div>
            ))}
          </dl>
        ) : <p className="text-2xs text-muted-foreground">
          {props.pending ? gt`Reading processes…` : gt`Process readings unavailable`}
        </p>}
      </div>
      <MemoryControls />
    </div>
  );
}

function MemoryControls() {
  const gt = useGT();
  const profile = useClientSettings((settings) => settings.memoryBudgetProfile);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const options: readonly [MemoryProfile, string][] = [
    ["auto", gt`Auto`], ["saver", gt`16 GB saver`], ["fast", gt`Fast switching`],
  ];
  const change = async (value: MemoryProfile) => {
    setBusy(true);
    setFeedback(null);
    try {
      await updateClientSettings({ memoryBudgetProfile: value });
    } catch {
      setFeedback(gt`Could not save the memory profile. Try again.`);
    } finally {
      setBusy(false);
    }
  };
  const release = async () => {
    setBusy(true);
    try {
      const { total, incomplete } = await releaseIdleMemory();
      setFeedback(incomplete ? gt`Some items could not be released. Released ${{ count: total }}.`
        : total === 0 ? gt`No idle items to release`
        : gt`Idle items released · ${{ count: total }}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="min-w-0 border-t border-border/60 pt-3">
      <div className="mb-2 font-medium"><T>Memory profile</T></div>
      <div role="group" aria-label={gt`Memory profile`} className="flex flex-wrap items-stretch gap-1 rounded-lg bg-foreground/5 p-1">
        {options.map(([value, label]) => (
          <button key={value} type="button" disabled={busy} aria-pressed={profile === value}
            onClick={() => void change(value)}
            className="min-h-7 flex-auto cursor-pointer rounded-md px-1.5 py-1 text-2xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default aria-pressed:bg-popover aria-pressed:text-foreground aria-pressed:shadow-sm">
            {label}
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-1.5">
        <Button size="sm-multiline" variant="outline" disabled={busy} onClick={() => void release()}>
          <EraserIcon aria-hidden /><T>Release idle memory</T>
        </Button>
        <p role="status" className="text-center text-2xs leading-relaxed text-muted-foreground">
          {feedback ?? gt`Running tasks and terminals stay open.`}
        </p>
      </div>
    </div>
  );
}

/** Overload covers both CPU and storage stalls, which share one title. */
const titleGroup = (kind: HostPressureKind) => (kind === "io" ? "cpu" : kind);
const startsTitleGroup = (kinds: ReadonlyArray<HostPressureKind>, index: number) =>
  index === 0 || titleGroup(kinds[index]!) !== titleGroup(kinds[index - 1]!);

function machinesTitle(gt: GT, strained: ReadonlyArray<Strained>): string {
  const count = strained.length;
  const groups = new Set(strained.map((entry) => titleGroup(entry.kinds[0]!)));
  if (groups.size > 1) return gt`${{ count }} machines need attention`;
  switch ([...groups][0]!) {
    case "memory":
      return gt`${{ count }} machines are low on memory`;
    case "disk":
      return gt`${{ count }} machines are almost out of disk space`;
    default:
      return gt`${{ count }} machines are overloaded`;
  }
}

function kindTitle(gt: GT, kind: HostPressureKind, name: string | null): string {
  switch (kind) {
    case "memory":
      return name === null ? gt`Low on memory` : gt`${{ name }} is low on memory`;
    case "disk":
      return name === null
        ? gt`Almost out of disk space`
        : gt`${{ name }} is almost out of disk space`;
    case "cpu":
    case "io":
      return name === null ? gt`Machine overloaded` : gt`${{ name }} is overloaded`;
  }
}

/** Without a single machine's reading, the disk explanation leaves out the free space. */
function kindExplanation(gt: GT, kind: HostPressureKind, pressure: HostPressure | null): string {
  switch (kind) {
    case "memory":
      return gt`Agents keep waiting while the system frees up memory, so they may stop responding. Stopping the largest agent helps the rest.`;
    case "disk":
      return pressure === null || pressure.diskFreeBytes === null
        ? gt`Agents fail once the disk is full. Remove worktrees you no longer need.`
        : gt`${{ free: formatBytes(pressure.diskFreeBytes) }} left where LumiCode keeps its data and worktrees. Agents fail once it is full. Remove worktrees you no longer need.`;
    case "cpu":
      return gt`Work waits for a free CPU most of the time, so agents and builds run slowly.`;
    case "io":
      return gt`Work waits on disk reads and writes most of the time, so agents run slowly.`;
  }
}

function KindExplanations(props: {
  readonly kinds: ReadonlyArray<HostPressureKind>;
  readonly pressure: HostPressure | null;
  readonly machineName: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  return props.kinds.map((kind, index) => (
    <div key={kind} className={index === 0 ? undefined : "mt-3"}>
      {startsTitleGroup(props.kinds, index) ? (
        <PopoverTitle>
          <span className="wrap-anywhere">{kindTitle(gt, kind, props.machineName)}</span>
        </PopoverTitle>
      ) : null}
      <p className="mt-1 max-w-64 text-2xs text-muted-foreground">
        {kind === "memory" && props.pressure?.macOSMemory
          ? m(macOSMemoryMessage(props.pressure.macOSMemory, formatBytes))
          : kindExplanation(gt, kind, props.pressure)}
      </p>
    </div>
  ));
}

/** Each problem is explained once; each machine then lists its own problems and agents. */
function MachinesDetails(props: { readonly strained: ReadonlyArray<Strained> }) {
  const gt = useGT();
  const m = useMessages();
  const kinds = HOST_PRESSURE_KINDS.filter((kind) =>
    props.strained.some((entry) => entry.kinds.includes(kind)),
  );
  return (
    <>
      <KindExplanations kinds={kinds} pressure={null} machineName={null} />
      {props.strained.map((entry) => (
        <section key={entry.environmentId} className="mt-3 border-t border-border/60 pt-2">
          <p className="truncate text-xs font-medium">{entry.label}</p>
          {kinds.length > 1 ? (
            <p className="mt-0.5 text-2xs text-muted-foreground">
              {[...new Set(entry.kinds.map((kind) => kindTitle(gt, kind, null)))].join(" · ")}
            </p>
          ) : null}
          {entry.kinds.includes("memory") && entry.pressure.macOSMemory ? (
            <p className="mt-1 text-2xs text-muted-foreground">
              {m(macOSMemoryMessage(entry.pressure.macOSMemory, formatBytes))}
            </p>
          ) : null}
          <AgentList environmentId={entry.environmentId} pressure={entry.pressure} />
        </section>
      ))}
    </>
  );
}

function AgentList(props: {
  readonly environmentId: EnvironmentId;
  readonly pressure: HostPressure;
}) {
  const rankedBy = hostPressureRanking(props.pressure);
  if (props.pressure.heaviestAgents.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-col gap-1">
      {props.pressure.heaviestAgents.map((agent, index) => (
        <HostPressureAgentRow
          key={agent.threadId ?? `${agent.agent}:${index}`}
          environmentId={props.environmentId}
          agent={agent}
          rankedBy={rankedBy}
        />
      ))}
    </ul>
  );
}

/** Memory or cores, whichever the server ranked agents by. */
export function hostPressureAgentUsage(
  gt: GT,
  agent: HostPressureAgent,
  rankedBy: "memory" | "cpu",
): string {
  return rankedBy === "memory" || agent.cpuCores === null
    ? formatBytes(agent.memoryBytes)
    : gt`${plural(
        { count: agent.cpuCores },
        {
          one: part`${{ count: agent.cpuCores }} core`,
          other: part`${{ count: agent.cpuCores }} cores`,
        },
      )}`;
}

function HostPressureAgentRow(props: {
  readonly environmentId: EnvironmentId;
  readonly agent: HostPressureAgent;
  readonly rankedBy: "memory" | "cpu";
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const threadId = props.agent.threadId;
  const threadRef = threadId === null ? null : scopeThreadRef(props.environmentId, threadId);
  const thread = useQuietThreadShell(threadRef);
  const forceStop = useForceStopThread(props.environmentId);
  const name =
    thread?.title ??
    (threadId === null ? gt`${{ agent: props.agent.agent }} (shared)` : props.agent.agent);
  return (
    <li className="flex min-w-0 items-center gap-2 text-xs">
      {threadRef === null ? (
        <span className="min-w-0 flex-1 truncate">{name}</span>
      ) : (
        <span className="min-w-0 flex-1 truncate *:max-w-full">
          <InlineButton
            onClick={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(threadRef),
              })
            }
          >
            <span className="truncate">{name}</span>
          </InlineButton>
        </span>
      )}
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {hostPressureAgentUsage(gt, props.agent, props.rankedBy)}
      </span>
      {threadId !== null && forceStop.canForceStop ? (
        <InlineButton
          tone="muted"
          disabled={forceStop.stoppingThreadId === threadId}
          onClick={() => void forceStop.forceStopThread(threadId)}
        >
          {forceStop.stoppingThreadId === threadId ? <T>Force stopping...</T> : <T>Force stop</T>}
        </InlineButton>
      ) : null}
    </li>
  );
}
