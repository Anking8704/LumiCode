import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react";
import { ClockIcon, SlidersHorizontalIcon } from "lucide-react";
import type { MouseEventHandler } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { textDirection } from "../../textDirection";
import { formatDayAwareTimestamp, formatFullTimestamp } from "../../timestampFormat";
import { providerClients } from "../settings/providerDriverMeta";
import { resolveSidebarThreadStatus, ThreadTopStatusLabel } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { getDisplayModelName } from "./providerIconUtils";
import { runtimeModeConfig } from "./runtimeModeConfig";
import type { ThreadDetailsUsageInput } from "./ThreadDetailsUsage";

export function ThreadDetailsSummary({
  threadRef,
  usage,
  compact,
  onCustomize,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly usage: ThreadDetailsUsageInput;
  readonly compact: boolean;
  readonly onCustomize: MouseEventHandler<HTMLButtonElement>;
}) {
  const gt = useGT();
  const m = useMessages();
  const thread = useQuietThreadShell(threadRef);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const nowMinute = useNowMinute();
  if (!thread?.title && !usage.model) return null;

  // A composer change can select a different provider for the next turn while this one runs.
  const running = threadRuntimeIsActive(thread?.runtime);
  const selection = thread?.modelSelection;
  const instanceId =
    (running ? thread?.runtime?.providerInstanceId : usage.providerInstanceId) ??
    selection?.instanceId;
  const savedModel = selection?.instanceId === instanceId ? selection?.model : null;
  const composerModel = usage.providerInstanceId === instanceId ? usage.model : null;
  const model = running ? (savedModel ?? composerModel) : (composerModel ?? savedModel);
  const provider = usage.providers.find((entry) => entry.instanceId === instanceId);
  const providerName = provider
    ? (provider.displayName ?? providerClients.get(provider.driver)?.label ?? provider.driver)
    : null;
  const selected = model && provider?.models.find((entry) => entry.slug === model);
  const modelName = selected
    ? getDisplayModelName(selected)
    : model
      ? formatModelSlugName(model)
      : null;
  const title = thread?.title || (threadRef ? gt`Thread details` : gt`New thread`);
  const state = thread ? resolveSidebarThreadStatus(thread, undefined, null, gt) : null;
  const lastRun = thread?.latestRun?.status;
  const outcome =
    lastRun === "completed"
      ? gt`Completed`
      : lastRun === "failed"
        ? gt`Failed`
        : lastRun === "interrupted"
          ? gt`Interrupted`
          : lastRun === "cancelled"
            ? gt`Cancelled`
            : lastRun === "rolled_back"
              ? gt`Rolled back`
              : null;
  const activity = thread && !running ? resolveThreadActivityTimestamp(thread) : null;
  const permission = thread && runtimeModeConfig[thread.runtimeMode];
  const customize = gt`Choose what to show`;

  return (
    <header
      data-thread-details-summary
      className={cn(
        "flex min-w-0 flex-col gap-1.5 border-b border-border/65 px-4.5 text-xs",
        compact ? "py-2" : "py-3",
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <SharedTooltipTrigger
          label={title}
          render={
            <h2
              className={cn(
                "min-w-0 flex-1 text-start text-sm/5 font-semibold text-foreground",
                compact ? "truncate" : "line-clamp-2 wrap-anywhere",
              )}
              dir={textDirection(title)}
            />
          }
        >
          {title}
        </SharedTooltipTrigger>
        <div className="-me-1 ms-auto shrink-0">
          <SharedTooltipTrigger
            label={customize}
            render={
              <Button
                variant="ghost-muted"
                size="icon-micro"
                aria-label={customize}
                aria-haspopup="menu"
                onClick={onCustomize}
              />
            }
          >
            <SlidersHorizontalIcon aria-hidden />
          </SharedTooltipTrigger>
        </div>
      </div>
      {thread && state ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 text-muted-foreground">
          {state.topStatus ? (
            <ThreadTopStatusLabel
              topStatus={state.topStatus}
              status={state.status}
              thread={thread}
            />
          ) : outcome ? (
            <span
              className={cn(
                "font-medium",
                lastRun === "completed" && "text-success-foreground",
                lastRun === "failed" && "text-error-foreground",
              )}
            >
              {outcome}
            </span>
          ) : null}
          {activity ? (
            <SharedTooltipTrigger
              label={formatFullTimestamp(activity, timestampFormat)}
              render={
                <time
                  dateTime={activity}
                  className="flex min-w-0 items-center gap-1 tabular-nums"
                />
              }
            >
              <ClockIcon aria-hidden className="size-3 shrink-0" />
              <span className="sr-only">{gt`Last activity`}</span>
              {formatDayAwareTimestamp(
                activity,
                timestampFormat,
                Date.parse(`${nowMinute}:00Z`),
                undefined,
                m,
              )}
            </SharedTooltipTrigger>
          ) : permission && !compact ? (
            <SharedTooltipTrigger
              label={m(permission.description)}
              render={<span className="flex min-w-0 items-center gap-1" />}
            >
              <permission.icon aria-hidden className="size-3 shrink-0" />
              <span className="truncate">{m(permission.label)}</span>
            </SharedTooltipTrigger>
          ) : null}
        </div>
      ) : null}
      {modelName || providerName ? (
        <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          {provider && providerName ? (
            <ProviderInstanceIcon
              driverKind={provider.driver}
              displayName={providerName}
              accentColor={provider.accentColor}
              iconClassName="size-3.5"
            />
          ) : null}
          {modelName ? (
            <SharedTooltipTrigger
              label={model ?? modelName}
              render={
                <span className="min-w-0 truncate font-medium text-foreground/90" dir="auto" />
              }
            >
              {modelName}
            </SharedTooltipTrigger>
          ) : null}
          {providerName && providerName !== modelName ? (
            <SharedTooltipTrigger
              label={providerName}
              render={<span className="ms-auto max-w-[45%] truncate" dir="auto" />}
            >
              {providerName}
            </SharedTooltipTrigger>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}
