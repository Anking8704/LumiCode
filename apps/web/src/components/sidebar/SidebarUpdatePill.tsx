import { type DesktopUpdateState } from "@t3tools/contracts";
import { desktopDownloadPage } from "@t3tools/shared/cliRelease";
import * as Schema from "effect/Schema";
import { ArrowUpCircleIcon, DownloadIcon, RotateCwIcon, TriangleAlertIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { type ComponentProps, type ReactNode, use, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import {
  canCheckForUpdate,
  getArm64IntelBuildWarningDescription,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateDisabledReason,
  getDesktopUpdateIdleTooltip,
  isDesktopUpdateButtonDisabled,
  manualUpdateGuidance,
  resolveDesktopUpdateButtonAction,
  shouldShowArm64IntelBuildWarning,
} from "../desktopUpdate.logic";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Popover,
  PopoverCreateHandle,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "../ui/popover";
import { SidebarMenuItem } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  DesktopUpdateStatusIcon,
  type DesktopUpdateStatusIconState,
  shouldContinueDesktopUpdateCheckAnimation,
  shouldShowDesktopUpdateCheckIcon,
} from "./DesktopUpdateStatusIcon";
import { desktopUpdateSurface, DesktopUpdateProgress } from "./DesktopUpdateSurface";
import { SidebarUpdateReleaseNotes } from "./SidebarUpdateReleaseNotes";
import { SidebarUpdateCapsule } from "./SidebarUpdateCapsule";
import type { UpdateEverythingRun, UpdateRunLocalState } from "./updateEverything.logic";
import {
  clearSavedUpdateEverythingResult,
  saveUpdateEverythingResult,
} from "./updateEverythingRun";

import { DesktopUpdateContext, installLocalUpdate } from "./DesktopUpdateProvider";

type SidebarUpdatePopoverChangeDetails = Parameters<
  NonNullable<ComponentProps<typeof Popover>["onOpenChange"]>
>[1];
type SidebarUpdatePopoverHandle = ReturnType<typeof PopoverCreateHandle>;

function shouldUseSidebarUpdateReleaseNotesPopover(
  showUpdateDetails: boolean,
  state: DesktopUpdateState | null,
): boolean {
  return showUpdateDetails && (state?.releaseNotes.length ?? 0) > 0;
}

function handleSidebarUpdateReleaseNotesPopoverOpenChange(
  _open: boolean,
  details: Pick<SidebarUpdatePopoverChangeDetails, "reason" | "cancel">,
): void {
  if (details.reason === "trigger-press") details.cancel();
}

function openSidebarUpdateReleaseNotesPopoverOnForwardTab(
  event: { readonly key: string; readonly shiftKey: boolean },
  handle: Pick<SidebarUpdatePopoverHandle, "open">,
  triggerId: string,
): void {
  if (event.key !== "Tab" || event.shiftKey) return;
  // Hover-open popovers do not manage focus. Promote this one before native Tab runs.
  flushSync(() => handle.open(triggerId));
}

function resolveSidebarUpdatePresentation({
  action,
  showsEverything,
  run,
  isDownloading,
  showCheckIcon,
}: {
  readonly action: ReturnType<typeof resolveDesktopUpdateButtonAction>;
  readonly showsEverything: boolean;
  readonly run: UpdateEverythingRun | null;
  readonly isDownloading: boolean;
  readonly showCheckIcon: boolean;
}) {
  const showUpdateDetails = action !== "none" || showsEverything || run !== null || isDownloading;
  const iconStatus: DesktopUpdateStatusIconState = showCheckIcon
    ? "checking"
    : isDownloading
      ? "downloading"
      : run !== null
        ? run.localVersion !== null && action === "install"
          ? "downloaded"
          : "everything"
        : showsEverything
          ? "everything"
          : action === "install"
            ? "downloaded"
            : action === "download"
              ? "available"
              : "idle";

  return {
    iconStatus,
    showUpdateDetails,
    showUpdateIconState: showUpdateDetails && !showCheckIcon,
  } as const;
}

export function SidebarUpdateArchitectureWarning() {
  return isElectron ? <SidebarUpdateArchitectureWarningContent /> : null;
}

function SidebarUpdateArchitectureWarningContent() {
  const state = useDesktopUpdateState();
  const messages = useMessages();
  const visible = shouldShowArm64IntelBuildWarning(state);
  const description =
    state && visible ? getArm64IntelBuildWarningDescription(state, messages) : null;

  if (!visible || !description) return null;

  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>
        <T>Intel build on Apple Silicon</T>
      </AlertTitle>
      <AlertDescription>{description}</AlertDescription>
    </Alert>
  );
}

function ManualUpdateNotice({
  version,
  channel,
}: {
  version: string;
  channel: DesktopUpdateState["channel"];
}) {
  const gt = useGT();
  const messages = useMessages();
  const [dismissed, dismiss] = useLocalStorage("t3code:dismissed-manual-update", "", Schema.String);
  if (dismissed === version) return null;
  const title = gt`Update ${{ version }} available`;
  return (
    <SidebarMenuItem data-sidebar-update="" className="ms-auto shrink-0">
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="warning-outline"
              size="icon-sm-pill"
              aria-label={gt`Manual update required`}
            />
          }
        >
          <ArrowUpCircleIcon />
        </PopoverTrigger>
        <PopoverPopup side="top" align="end" width="md">
          <PopoverTitle>{title}</PopoverTitle>
          <p className="mt-2 text-sm text-muted-foreground">{messages(manualUpdateGuidance)}</p>
          <div className="mt-3 flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => dismiss(version)}>
              <T>Dismiss</T>
            </Button>
            <Button
              size="sm"
              onClick={() => void ensureLocalApi().shell.openExternal(desktopDownloadPage(channel))}
            >
              <T>Open downloads</T>
            </Button>
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}

export function SidebarUpdatePill() {
  const control = use(DesktopUpdateContext);
  return control ? <SidebarUpdateControl {...control} /> : null;
}

function SidebarUpdateControl({
  state,
  action,
  updatesDenial,
  providerCheckFailed,
  isCheckingProviders,
  manualVersion,
  localOffer,
  localUpdateVersion,
  run,
  everything,
  runsEverything,
  confirmsEverything,
  isDownloading,
  isInteractionDisabled: busy,
  handleAction,
}: NonNullable<React.ContextType<typeof DesktopUpdateContext>>) {
  const gt = useGT();
  const messages = useMessages();
  const [checkAnimationKey, setCheckAnimationKey] = useState(0);
  const [releaseNotesPopoverHandle] = useState(() => PopoverCreateHandle());
  const suppressReleaseNotesFocusOpen = useRef(false);
  const releaseNotesPopupRef = useRef<HTMLDivElement>(null);
  const releaseNotesTriggerId = useId();
  const downloadLabelId = useId();
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  const updateStatus = state?.enabled ? state.status : undefined;
  const [isCheckAnimationLatched, setIsCheckAnimationLatched] = useState(
    () => !prefersReducedMotion && updateStatus === "checking",
  );
  const [latchInputs, setLatchInputs] = useState({ prefersReducedMotion, updateStatus });
  if (
    latchInputs.prefersReducedMotion !== prefersReducedMotion ||
    latchInputs.updateStatus !== updateStatus
  ) {
    setLatchInputs({ prefersReducedMotion, updateStatus });
    if (prefersReducedMotion) {
      setIsCheckAnimationLatched(false);
    } else if (updateStatus === "checking") {
      setIsCheckAnimationLatched(true);
    }
  }

  const isRunningEverything = run !== null;
  const showCheckIcon = shouldShowDesktopUpdateCheckIcon({
    isAnimationLatched: isCheckAnimationLatched,
    isChecking: updateStatus === "checking" || isCheckingProviders,
    prefersReducedMotion,
  });
  const { iconStatus, showUpdateDetails, showUpdateIconState } = resolveSidebarUpdatePresentation({
    action,
    showsEverything: runsEverything,
    run,
    isDownloading,
    showCheckIcon,
  });
  const idleTooltip =
    !showUpdateDetails && !showCheckIcon
      ? getDesktopUpdateIdleTooltip(state, updatesDenial, messages)
      : null;
  const tooltip = runsEverything
    ? everything.summary
    : showUpdateDetails
      ? state
        ? getDesktopUpdateButtonTooltip(state, messages)
        : gt`Update available`
      : showCheckIcon
        ? gt`Checking for updates…`
        : (idleTooltip?.title ?? gt`Check for updates`);
  const disabled = showCheckIcon
    ? true
    : runsEverything
      ? false
      : showUpdateDetails
        ? isDesktopUpdateButtonDisabled(state)
        : !canCheckForUpdate(state);
  const isInteractionDisabled = disabled || busy;
  const showReleaseNotesPopover =
    !isRunningEverything && shouldUseSidebarUpdateReleaseNotesPopover(showUpdateDetails, state);

  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [releaseNotesTriggerFocusVisible, setReleaseNotesTriggerFocusVisible] = useState(false);
  // Release notes close when they stop applying, and open when they start
  // applying while the trigger already holds keyboard focus.
  const [releaseNotesShownBefore, setReleaseNotesShownBefore] = useState(showReleaseNotesPopover);
  if (releaseNotesShownBefore !== showReleaseNotesPopover) {
    setReleaseNotesShownBefore(showReleaseNotesPopover);
    setReleaseNotesOpen(showReleaseNotesPopover && releaseNotesTriggerFocusVisible);
  }

  const handleCheckAnimationIteration = () => {
    setIsCheckAnimationLatched(
      shouldContinueDesktopUpdateCheckAnimation({
        isChecking: updateStatus === "checking" || isCheckingProviders,
        prefersReducedMotion,
      }),
    );
  };

  const canRetryUpdateCheck =
    isElectron &&
    state?.enabled === true &&
    (state.status === "error" || providerCheckFailed) &&
    getDesktopUpdateDisabledReason(state, updatesDenial, messages) === null;

  const retryCheck = canRetryUpdateCheck && !showCheckIcon && !showUpdateDetails;
  const cardStatus =
    localOffer?.status ?? (retryCheck ? "error" : runsEverything ? "everything" : null);
  const cardLabel = localOffer?.label ?? (runsEverything ? gt`Review updates` : gt`Retry`);
  let control: ReactNode = null;
  if (canRetryUpdateCheck || showUpdateDetails || showCheckIcon) {
    const statusIcon = (
      <DesktopUpdateStatusIcon
        key={showCheckIcon ? checkAnimationKey : iconStatus}
        downloadPercent={state?.downloadPercent ?? null}
        isCheckAnimating={showCheckIcon && !prefersReducedMotion}
        onCheckAnimationIteration={handleCheckAnimationIteration}
        status={!showCheckIcon && !run && cardStatus ? cardStatus : iconStatus}
      />
    );

    if (run !== null) {
      const local: UpdateRunLocalState =
        run.localVersion === null
          ? null
          : state?.status === "downloading"
            ? { status: "downloading", percent: state.downloadPercent }
            : { status: "waiting" };
      control = (
        <SidebarMenuItem
          data-sidebar-update=""
          data-local-update=""
          className="order-first min-w-0 basis-full"
        >
          <SidebarUpdateCapsule
            run={run}
            current={everything.machines}
            local={local}
            icon={statusIcon}
            {...(run.localVersion === null &&
            action === "install" &&
            localUpdateVersion !== null &&
            window.desktopBridge
              ? {
                  onRestart: async () => {
                    saveUpdateEverythingResult({
                      localVersion: localUpdateVersion,
                      updatedServers: 0,
                      updatedProviders: 0,
                      failures: [],
                      restarting: [],
                    });
                    if (!(await installLocalUpdate(window.desktopBridge!, localUpdateVersion))) {
                      clearSavedUpdateEverythingResult();
                    }
                  },
                }
              : {})}
          />
        </SidebarMenuItem>
      );
    } else {
      const updateButton = (
        <button
          type="button"
          aria-label={
            localOffer && !runsEverything
              ? undefined
              : idleTooltip?.detail
                ? gt`${{ tooltip }}: ${{ detail: idleTooltip.detail }}`
                : tooltip
          }
          aria-labelledby={localOffer?.status === "downloading" ? downloadLabelId : undefined}
          aria-disabled={isInteractionDisabled || undefined}
          className={cn(
            "inline-flex items-center outline-hidden ring-ring transition-colors focus-visible:ring-2 focus-visible:ring-inset",
            cardStatus
              ? cn(
                  desktopUpdateSurface(cardStatus),
                  "group/update w-full flex-col gap-2 p-2.5 text-left",
                  !isInteractionDisabled &&
                    "hover:border-(--notice-ink)/80 hover:shadow-lg hover:shadow-(color:--notice-accent)/25 motion-safe:transition-[border-color,box-shadow]",
                )
              : cn(
                  "size-8 justify-center rounded-full",
                  showUpdateIconState
                    ? "bg-sidebar-control-surface text-sidebar-foreground"
                    : "text-(--sidebar-icon-color)",
                  !isInteractionDisabled &&
                    "hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                  disabled && !showUpdateIconState && "opacity-60",
                ),
            isInteractionDisabled ? "cursor-default" : "cursor-pointer",
          )}
          onClick={() => {
            if (isInteractionDisabled) return;
            if (action === "none" && !confirmsEverything && !prefersReducedMotion) {
              setIsCheckAnimationLatched(true);
              setCheckAnimationKey((key) => key + 1);
            }
            handleAction();
          }}
          onBlur={() => {
            suppressReleaseNotesFocusOpen.current = false;
            setReleaseNotesTriggerFocusVisible(false);
          }}
          onFocus={(event) => {
            const focusVisible = event.currentTarget.matches(":focus-visible");
            setReleaseNotesTriggerFocusVisible(focusVisible);
            if (!showReleaseNotesPopover || !focusVisible) return;
            if (suppressReleaseNotesFocusOpen.current) {
              suppressReleaseNotesFocusOpen.current = false;
              return;
            }
            flushSync(() => releaseNotesPopoverHandle.open(releaseNotesTriggerId));
          }}
          onKeyDown={(event) => {
            if (!showReleaseNotesPopover) return;
            openSidebarUpdateReleaseNotesPopoverOnForwardTab(
              event,
              releaseNotesPopoverHandle,
              releaseNotesTriggerId,
            );
          }}
        >
          {cardStatus ? (
            <>
              <span id={downloadLabelId} className="flex w-full min-w-0 items-center gap-2">
                <span className="shrink-0 text-(--notice-ink)">{statusIcon}</span>
                <span className="min-w-0 flex-1 text-sm leading-4 font-semibold wrap-anywhere tabular-nums">
                  {localOffer ? (
                    <>LumiCode {localOffer.version}</>
                  ) : retryCheck ? (
                    gt`Update failed`
                  ) : (
                    gt`Update available`
                  )}
                </span>
                {cardStatus === "downloaded" || (cardStatus === "error" && action === "install") ? (
                  <span
                    aria-hidden
                    className="rounded-full bg-(--notice-accent)/16 px-1.5 py-0.5 text-2xs font-semibold text-(--notice-ink)"
                  >
                    {cardStatus === "downloaded"
                      ? gt({ context: "downloaded update status" })`Ready`
                      : gt`Retry`}
                  </span>
                ) : null}
                {localOffer?.status === "downloading" ? (
                  <span className="max-w-1/2 text-right text-sm font-bold wrap-anywhere text-(--notice-ink) tabular-nums">
                    <span className="sr-only">{localOffer.label}</span>
                    <span aria-hidden>
                      {localOffer.percent === null ? gt`Downloading…` : `${localOffer.percent}%`}
                    </span>
                  </span>
                ) : null}
              </span>
              {localOffer?.status === "downloading" ? (
                <DesktopUpdateProgress percent={localOffer.percent} />
              ) : (
                <span className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-(--notice-ink) px-2 py-1.5 text-center text-xs font-semibold text-(--notice-contrast) shadow-xs group-hover/update:brightness-110 motion-safe:transition-[filter,scale] motion-safe:group-active/update:scale-[0.98]">
                  {cardStatus === "available" ? (
                    <DownloadIcon aria-hidden className="size-3.5" />
                  ) : null}
                  {cardStatus === "downloaded" || cardStatus === "error" ? (
                    <RotateCwIcon aria-hidden className="size-3.5" />
                  ) : null}
                  {cardLabel}
                </span>
              )}
            </>
          ) : (
            statusIcon
          )}
        </button>
      );

      control = (
        <SidebarMenuItem
          data-sidebar-update=""
          data-local-update={cardStatus ? "" : undefined}
          className={
            cardStatus
              ? "order-first min-w-0 basis-full"
              : "ms-auto shrink-0 [[data-sidebar-update]+&]:ms-0"
          }
        >
          <Popover
            handle={releaseNotesPopoverHandle}
            open={releaseNotesOpen && showReleaseNotesPopover}
            triggerId={releaseNotesTriggerId}
            onOpenChange={(open, details) => {
              if (open && !showReleaseNotesPopover) {
                details.cancel();
                return;
              }
              handleSidebarUpdateReleaseNotesPopoverOpenChange(open, details);
              if (!details.isCanceled) setReleaseNotesOpen(open);
            }}
          >
            <Tooltip disabled={showReleaseNotesPopover}>
              <TooltipTrigger
                id={releaseNotesTriggerId}
                render={
                  <PopoverTrigger
                    {...(!showReleaseNotesPopover
                      ? {
                          "aria-controls": undefined,
                          "aria-expanded": undefined,
                          "aria-haspopup": undefined,
                        }
                      : {})}
                    closeDelay={150}
                    handle={releaseNotesPopoverHandle}
                    id={releaseNotesTriggerId}
                    openOnHover={showReleaseNotesPopover}
                    render={updateButton}
                  />
                }
              />
              {!showReleaseNotesPopover ? (
                <TooltipPopup
                  align="center"
                  side="top"
                  variant={showUpdateDetails ? "glass" : "default"}
                >
                  {idleTooltip?.detail ? (
                    <div className="text-left">
                      <div className="font-medium">{idleTooltip.title}</div>
                      <div className="text-muted-foreground">{idleTooltip.detail}</div>
                    </div>
                  ) : (
                    <span className="whitespace-pre-line">{tooltip}</span>
                  )}
                </TooltipPopup>
              ) : null}
            </Tooltip>
            {showReleaseNotesPopover && state ? (
              <PopoverPopup
                align="center"
                aria-label={gt`Update release notes`}
                initialFocus={false}
                onKeyDownCapture={(event) => {
                  if (
                    event.key === "Escape" &&
                    releaseNotesPopupRef.current?.contains(document.activeElement)
                  ) {
                    suppressReleaseNotesFocusOpen.current = true;
                  }
                }}
                ref={releaseNotesPopupRef}
                side="top"
                tooltipStyle
              >
                <SidebarUpdateReleaseNotes shell={window.desktopBridge} state={state} />
              </PopoverPopup>
            ) : null}
          </Popover>
        </SidebarMenuItem>
      );
    }
  }

  return (
    <>
      {manualVersion && state && !run ? (
        <ManualUpdateNotice version={manualVersion} channel={state.channel} />
      ) : null}
      {control}
    </>
  );
}
