import { Spinner } from "~/components/ui/spinner";
import { useNavigate } from "@tanstack/react-router";
import { useEnvironments, useEnvironmentProviders } from "~/state/environments";
import { useEnvironmentsWithScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { providerUpdateDeadline, refreshDeadline, withDeadline } from "~/lib/operationDeadline";
import {
  ArrowRightIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  DownloadIcon,
  PackageIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState, type CSSProperties } from "react";

import { serverEnvironment } from "../../state/server";
import {
  isProviderUpdateActive,
  getProviderUpdateReminder,
  getProviderUpdateSidebarPillView,
  type ProviderUpdateSnapshot,
  type ProviderUpdateSidebarPillView,
} from "../ProviderUpdateLaunchNotification.logic";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import { Popover, PopoverClose, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

// Matches the pill's `duration-180` class.
const PROVIDER_UPDATE_PILL_EXIT_MS = 180;

const PROVIDER_UPDATE_PILL_STYLES = {
  loading:
    "bg-sidebar-control-surface text-sidebar-foreground group-has-[button[data-provider-update-main]:hover]/provider-update:bg-sidebar-row-hover",
  success:
    "bg-sidebar-control-surface text-sidebar-foreground group-has-[button[data-provider-update-main]:hover]/provider-update:bg-sidebar-row-hover",
  warning:
    "bg-warning/12 text-warning group-has-[button[data-provider-update-main]:hover]/provider-update:bg-warning/18",
  error:
    "bg-destructive/12 text-destructive group-has-[button[data-provider-update-main]:hover]/provider-update:bg-destructive/18",
} as const;

const PROVIDER_UPDATE_PILL_PROGRESS_STYLES = {
  success: "bg-foreground/8",
  warning: "bg-warning/14",
  error: "bg-destructive/14",
} as const;

function latestProviderCheckedAt(
  providers: ReadonlyArray<Pick<ServerProvider, "checkedAt">>,
): string | undefined {
  return providers.reduce<string | undefined>(
    (latest, provider) =>
      latest === undefined || provider.checkedAt > latest ? provider.checkedAt : latest,
    undefined,
  );
}

const DismissedUpdates = Schema.Array(Schema.String);

function ProviderUpdateReminder({
  snapshots,
  manageable,
  onUpdate,
}: {
  readonly snapshots: ReadonlyArray<ProviderUpdateSnapshot>;
  readonly manageable: ReadonlySet<EnvironmentId>;
  readonly onUpdate: (targets: ReadonlyArray<ProviderUpdateSnapshot>) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const wide = useMediaQuery("(min-width: 800px)");
  const [dismissed, dismiss] = useLocalStorage(
    "lumicode:dismissed-provider-updates",
    [],
    DismissedUpdates,
  );
  const reminder = getProviderUpdateReminder(snapshots, manageable, dismissed);
  if (!reminder) return null;
  const { items, signature } = reminder;
  const first = items[0]!;
  const automatic = items.filter(({ canUpdate }) => canUpdate);
  const title =
    items.length === 1
      ? first.latest
        ? gt`${{ provider: first.name }} ${{ version: first.latest }} available`
        : gt`Update available for ${{ provider: first.name }}`
      : gt`Provider updates · ${{ count: items.length }}`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-provider-update-reminder=""
            className="surface-glass group/notice mx-(--sidebar-row-content-inset) flex min-h-8 min-w-0 cursor-pointer items-center gap-2 rounded-full border border-sidebar-border/80 px-3 py-1.5 text-left text-xs font-medium text-sidebar-foreground shadow-xs inset-shadow-2xs inset-shadow-(color:--glass-edge) outline-none hover:border-ring/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:border-ring/60 motion-safe:transition-[border-color,box-shadow] pointer-coarse:min-h-11"
          />
        }
      >
        <PackageIcon
          aria-hidden
          className="size-4 shrink-0 [--notice-ink:var(--fv-start,var(--primary))] text-(--notice-ink)"
        />
        <span className="min-w-0 flex-1 truncate tabular-nums">{title}</span>
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:group-hover/notice:translate-x-0.5 max-[800px]:-rotate-90"
        />
      </PopoverTrigger>
      <PopoverPopup
        side={wide ? "right" : "top"}
        align={wide ? "end" : "start"}
        sideOffset={wide ? 26 : 8}
        width="md"
        padding="none"
        touchBackdrop
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-1">
          <PopoverTitle>{gt`Provider updates`}</PopoverTitle>
          <PopoverClose
            render={<Button variant="ghost-muted" size="icon-xs-pill" aria-label={gt`Close`} />}
          >
            <XIcon aria-hidden />
          </PopoverClose>
        </div>
        <ul className="mx-4 divide-y divide-border/60">
          {items.map((item) => (
            <li key={item.key} className="flex items-center gap-3 py-3">
              <ProviderInstanceIcon
                driverKind={item.provider.driver}
                displayName={item.name}
                acpRegistryIconUrl={item.provider.iconUrl}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{item.name}</span>
                  <span className="max-w-1/2 truncate rounded-md bg-foreground/6 px-1.5 py-0.5 text-2xs text-muted-foreground">
                    {item.label}
                  </span>
                </div>
                <div
                  className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs wrap-anywhere text-muted-foreground tabular-nums"
                  dir="ltr"
                >
                  {item.current ?? gt`Unknown`}
                  <ArrowRightIcon aria-hidden className="size-3 shrink-0" />
                  <span className="font-medium [--notice-ink:var(--fv-start,var(--primary))] text-(--notice-ink)">
                    {item.latest ?? gt`Latest`}
                  </span>
                </div>
                {!item.canUpdate && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.requiresPermission
                      ? gt`Provider management permission required`
                      : gt`Manual update required`}
                  </p>
                )}
              </div>
              {item.canUpdate ? (
                <PopoverClose
                  render={<Button size="compact" variant="outline" />}
                  aria-label={gt`Update ${{ provider: item.name }}`}
                  onClick={() => onUpdate([item])}
                >
                  {gt`Update`}
                </PopoverClose>
              ) : (
                <PopoverClose
                  render={<Button size="compact" variant="ghost" />}
                  onClick={() =>
                    void navigate({
                      to: "/settings/providers",
                      search: {
                        environmentId: item.environmentId,
                        instanceId: item.provider.instanceId,
                      },
                    })
                  }
                >
                  {gt`Go to settings`}
                </PopoverClose>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-foreground/3 px-3 py-2.5">
          <Button
            size="compact"
            variant="ghost-muted"
            onClick={() => dismiss(signature)}
          >{gt`Dismiss for now`}</Button>
          {automatic.length > 0 && (
            <PopoverClose render={<Button size="compact" />} onClick={() => onUpdate(automatic)}>
              <DownloadIcon aria-hidden />
              {gt`Update all providers`}
            </PopoverClose>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function SidebarProviderUpdatePill() {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const byEnvironment = useEnvironmentProviders();
  const manageable = useEnvironmentsWithScope(environments, AuthProvidersManageScope);
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider);
  const [submitted, setSubmitted] = useState<ReadonlyArray<ProviderUpdateSnapshot>>([]);
  const startUpdates = (targets: ReadonlyArray<ProviderUpdateSnapshot>) => {
    setSubmitted(targets);
    void Promise.allSettled(
      targets.map(async (target) => {
        const { environmentId, provider } = target;
        const signal = providerUpdateDeadline();
        try {
          await withDeadline(
            updateProvider(
              {
                environmentId,
                input: { provider: provider.driver, instanceId: provider.instanceId },
              },
              { signal },
            ),
            signal,
          );
        } finally {
          setSubmitted((current) => current.filter((pending) => pending !== target));
        }
      }),
    );
  };
  const snapshots = environments.flatMap(({ environmentId, label, connection }) =>
    connection.phase === "connected"
      ? (byEnvironment.get(environmentId) ?? []).map((provider) => ({
          environmentId,
          label,
          // Cover the round trip to the first queued/running snapshot, never a newer result.
          provider:
            !isProviderUpdateActive(provider) &&
            submitted.some(
              (pending) =>
                pending.environmentId === environmentId &&
                pending.provider.instanceId === provider.instanceId &&
                pending.provider.updateState?.finishedAt === provider.updateState?.finishedAt,
            )
              ? {
                  ...provider,
                  updateState: {
                    status: "queued" as const,
                    startedAt: null,
                    finishedAt: null,
                    output: null,
                    message: null,
                  },
                }
              : provider,
        }))
      : [],
  );
  const providers = snapshots.map(({ provider }) => provider);
  const active = snapshots.filter(({ provider }) => isProviderUpdateActive(provider));
  const cancellable = active.filter(({ environmentId }) => manageable.has(environmentId));
  const running = active.filter(({ provider }) => provider.updateState?.status === "running");
  const queued = active.length - running.length;
  const progress = [
    running.length ? `${gt`Updating`} ${running.length}` : null,
    queued ? `${gt`Queued`} ${queued}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const details = active
    .map(
      ({ label, provider }) =>
        `${label} · ${provider.displayName ?? provider.driver} · ${provider.updateState?.message ?? ""}`,
    )
    .join("\n");
  const [dismissedKeys, setDismissedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [renderedView, setRenderedView] = useState<ProviderUpdateSidebarPillView | null>(null);
  const [pendingView, setPendingView] = useState<ProviderUpdateSidebarPillView | null>(null);
  const [exitingKey, setExitingKey] = useState<string | null>(null);
  const [dismissAfterExitKeys, setDismissAfterExitKeys] = useState<ReadonlyArray<string>>([]);
  const [visibleAfterIso, setVisibleAfterIso] = useState<string | undefined>();
  const effectiveVisibleAfterIso = visibleAfterIso ?? latestProviderCheckedAt(providers);
  const view = getProviderUpdateSidebarPillView(
    providers,
    {
      ...(effectiveVisibleAfterIso !== undefined
        ? { visibleAfterIso: effectiveVisibleAfterIso }
        : {}),
      dismissedKeys,
    },
    messages,
  );

  if (visibleAfterIso === undefined && effectiveVisibleAfterIso !== undefined) {
    setVisibleAfterIso(effectiveVisibleAfterIso);
  }

  const openProviderSettings = () => {
    void navigate({ to: "/settings/providers" });
  };
  const displayedView = renderedView?.key === view?.key ? view : (renderedView ?? view);
  const dismissAfterVisibleMs = displayedView?.dismissAfterVisibleMs;
  const viewKey = displayedView?.key ?? null;
  const showDismissProgress =
    dismissAfterVisibleMs !== undefined &&
    displayedView?.tone !== "loading" &&
    exitingKey !== viewKey;

  const startExit = (
    key: string,
    nextView: ProviderUpdateSidebarPillView | null,
    dismissKeys: ReadonlyArray<string> = [],
  ) => {
    if (exitingKey === key) {
      return;
    }
    setPendingView(nextView);
    setExitingKey(key);
    setDismissAfterExitKeys(dismissKeys);
  };

  if (exitingKey === null) {
    if (!renderedView) {
      if (view) {
        setRenderedView(view);
      }
    } else if (!view) {
      startExit(renderedView.key, null);
    } else if (view.key !== renderedView.key) {
      if (view.tone === "loading") setRenderedView(view);
      else startExit(renderedView.key, view);
    }
  }

  const exitAfterVisible = useEffectEvent((key: string) =>
    startExit(key, null, displayedView?.dismissKeys),
  );

  const finishExit = useEffectEvent(() => {
    if (dismissAfterExitKeys.length > 0) {
      setDismissedKeys((previous) => new Set([...previous, ...dismissAfterExitKeys]));
    }
    setRenderedView(pendingView);
    setPendingView(null);
    setExitingKey(null);
    setDismissAfterExitKeys([]);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fallback timer that finishes the exit if the CSS transition never ends
  useEffect(() => {
    if (exitingKey === null) return;
    // A cancelled or skipped CSS transition must not keep a hidden spinner mounted.
    const timeoutId = window.setTimeout(finishExit, PROVIDER_UPDATE_PILL_EXIT_MS);
    return () => window.clearTimeout(timeoutId);
  }, [exitingKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer that dismisses the pill after it has been visible for dismissAfterVisibleMs
  useEffect(() => {
    if (!dismissAfterVisibleMs || !viewKey) {
      return;
    }
    if (exitingKey === viewKey) {
      return;
    }
    const timeoutId = window.setTimeout(() => {
      exitAfterVisible(viewKey);
    }, dismissAfterVisibleMs);

    return () => window.clearTimeout(timeoutId);
  }, [dismissAfterVisibleMs, exitingKey, viewKey]);

  if (!displayedView) {
    return (
      <ProviderUpdateReminder
        snapshots={snapshots}
        manageable={manageable}
        onUpdate={startUpdates}
      />
    );
  }

  return (
    <div
      className={`group/provider-update relative mx-(--sidebar-row-content-inset) flex min-h-7 shrink-0 items-center overflow-hidden rounded-lg text-2xs leading-4 font-medium transform-gpu transition-all duration-180 ease-drawer will-change-transform ${
        PROVIDER_UPDATE_PILL_STYLES[displayedView.tone]
      } ${
        exitingKey === displayedView.key
          ? "pointer-events-none translate-y-1.5 opacity-0"
          : "translate-y-0 opacity-100"
      }`}
    >
      {showDismissProgress ? (
        <div
          key={displayedView.key}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 w-full origin-left scale-x-0 transition-transform duration-(--provider-update-pill-dismiss-ms) ease-linear starting:scale-x-100 border-r border-current/15 inset-shadow-2xs inset-shadow-white/8 ${
            PROVIDER_UPDATE_PILL_PROGRESS_STYLES[displayedView.tone]
          }`}
          style={
            {
              "--provider-update-pill-dismiss-ms": `${dismissAfterVisibleMs}ms`,
            } as CSSProperties
          }
        />
      ) : null}
      <div className="pointer-events-none absolute inset-0 rounded-lg transition-colors" />
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-label={
              displayedView.tone === "loading" && details ? details : displayedView.description
            }
            data-provider-update-main
            className="relative z-[1] flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
            onClick={openProviderSettings}
          >
            {displayedView.tone === "loading" ? (
              <Spinner size="sm" className="shrink-0" />
            ) : displayedView.tone === "success" ? (
              <CircleCheckIcon className="size-3.5 shrink-0" />
            ) : displayedView.tone === "error" ? (
              <TriangleAlertIcon className="size-3.5 shrink-0" />
            ) : (
              <DownloadIcon className="size-3.5 shrink-0" />
            )}
            <span className="min-w-0 wrap-break-word">
              {displayedView.tone === "loading" && progress ? progress : displayedView.title}
            </span>
          </button>
        }
        label={displayedView.tone === "loading" && details ? details : displayedView.description}
      />
      {displayedView.tone === "loading" && cancellable.length > 0 ? (
        <button
          type="button"
          className="relative z-[1] me-1 shrink-0 rounded-md px-2 py-1 text-xs font-medium hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() =>
            void Promise.allSettled(
              cancellable.map(({ environmentId, provider }) =>
                updateProvider(
                  {
                    environmentId,
                    input: {
                      provider: provider.driver,
                      instanceId: provider.instanceId,
                      targetVersion: "cancel",
                    },
                  },
                  { signal: refreshDeadline() },
                ),
              ),
            )
          }
        >
          {cancellable.length > 1 ? gt`Cancel all` : gt`Cancel`}
        </button>
      ) : null}
      {displayedView.dismissible && (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              aria-label={gt`Dismiss provider update notice`}
              className="relative z-[1] mr-1 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md opacity-70 outline-none hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => startExit(displayedView.key, null, displayedView.dismissKeys)}
            >
              <XIcon className="size-3.5 shrink-0" />
            </button>
          }
          label={
            <>
              <T>Dismiss until provider status changes</T>
            </>
          }
        />
      )}
    </div>
  );
}
