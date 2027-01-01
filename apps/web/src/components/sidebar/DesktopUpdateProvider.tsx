import { withDeadline, refreshDeadline } from "~/lib/operationDeadline";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { managedUpdatesDenial } from "@t3tools/client-runtime/contract-labels";
import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { getMessages, msg, useGT, useMessages } from "gt-react";
import { createContext, type ReactNode, useState } from "react";
import { ensureLocalApi } from "../../localApi";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  canCheckForUpdate,
  getDesktopUpdateActionError,
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateInstallConfirmationMessage,
  getDesktopUpdateOffer,
  installDesktopUpdate,
  resolveDesktopUpdateButtonAction,
} from "../desktopUpdate.logic";
import { UpdateEverythingDialog, useUpdateWillInterruptTasks } from "./UpdateEverythingDialog";
import { useUpdateEverythingRun } from "./updateEverythingRun";
import { type ReportLocalUpdateError, useUpdateEverything } from "./useUpdateEverything";

const toastUpdateError: ReportLocalUpdateError = (title, description) => {
  toastManager.add(stackedThreadToast({ type: "error", title, description }));
};

export async function downloadLocalUpdate(
  bridge: DesktopBridge,
  reportError: ReportLocalUpdateError = toastUpdateError,
): Promise<string | null> {
  try {
    const result = await withDeadline(bridge.downloadUpdate(), AbortSignal.timeout(15 * 60_000));
    const actionError = getDesktopUpdateActionError(result);
    if (actionError)
      reportError((await getMessages())(msg("Could not download update")), actionError);
    return result.completed ? getDesktopUpdateDownloadedVersion(result.state) : null;
  } catch (error) {
    const m = await getMessages();
    reportError(
      m(msg("Could not start update download")),
      thrownErrorMessage(error, m) ?? m(msg("An unexpected error occurred.")),
    );
    return null;
  }
}

export async function installLocalUpdate(
  bridge: DesktopBridge,
  expectedVersion: string,
  reportError: ReportLocalUpdateError = toastUpdateError,
): Promise<boolean> {
  try {
    const result = await withDeadline(
      installDesktopUpdate(bridge, expectedVersion),
      refreshDeadline(),
    );
    if (result.completed && result.accepted) return true;
    const m = await getMessages();
    const actionError = getDesktopUpdateActionError(result, expectedVersion, m);
    if (actionError) {
      reportError(m(msg("Could not install update")), actionError);
      return false;
    }
    return result.accepted;
  } catch (error) {
    const m = await getMessages();
    reportError(
      m(msg("Could not install update")),
      thrownErrorMessage(error, m) ?? m(msg("Install failed.")),
    );
    return false;
  }
}

export async function restartForLocalUpdate(
  bridge: DesktopBridge,
  state: DesktopUpdateState,
  interruptsTasks: boolean,
) {
  const version = state.downloadedVersion;
  if (!version) return;
  if (!interruptsTasks) {
    await installLocalUpdate(bridge, version);
    return;
  }
  const m = await getMessages();
  try {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      getDesktopUpdateInstallConfirmationMessage(state, m),
      { initialFocus: "confirm" },
    );
    if (!confirmed) return;
  } catch (error) {
    toastUpdateError(
      m(msg("Could not confirm update")),
      thrownErrorMessage(error, m) ?? m(msg("Update confirmation failed.")),
    );
    return;
  }
  await installLocalUpdate(bridge, version);
}

function useUpdateControl() {
  const state = useDesktopUpdateState();
  const gt = useGT();
  const messages = useMessages();
  // The desktop updates this machine, whose policy the primary environment reports.
  const updatesDenial = managedUpdatesDenial(usePrimaryManagedPolicy(), messages);
  const [isActionPending, setIsActionPending] = useState(false);
  const [isReviewingServers, setIsReviewingServers] = useState(false);

  const localOffer = updatesDenial ? null : getDesktopUpdateOffer(state, messages);
  const action =
    state?.enabled && !updatesDenial ? resolveDesktopUpdateButtonAction(state) : "none";
  const isDownloading = state?.enabled === true && state.status === "downloading";
  const localUpdateVersion = action === "none" ? null : (localOffer?.version ?? null);
  // A ready installer stays on the version the user confirmed. Only a download refreshes the feed.
  const everything = useUpdateEverything(
    localUpdateVersion,
    undefined,
    isReviewingServers && action === "download",
  );
  const interruptsTasks = useUpdateWillInterruptTasks(
    action === "install"
      ? everything.machines
          .filter((machine) => machine.hostedByThisApp)
          .map((machine) => machine.environmentId)
      : [],
  );
  const hasServerUpdates = everything.hasUpdates && !isDownloading;
  const run = useUpdateEverythingRun();
  const isInteractionDisabled =
    isDownloading ||
    isActionPending ||
    run !== null ||
    isReviewingServers ||
    state?.status === "checking";

  const handleLocalAction = () => {
    const bridge = window.desktopBridge;
    if (!bridge || !state || updatesDenial || isInteractionDisabled) return;
    if (
      action === "none" &&
      (!canCheckForUpdate(state) || typeof bridge.checkForUpdate !== "function")
    )
      return;
    setIsActionPending(true);

    if (action === "download") {
      void downloadLocalUpdate(bridge).finally(() => setIsActionPending(false));
      return;
    }

    if (action === "install") {
      void restartForLocalUpdate(bridge, state, interruptsTasks).finally(() =>
        setIsActionPending(false),
      );
      return;
    }

    void withDeadline(bridge.checkForUpdate(), refreshDeadline())
      .then((result) => {
        if (result.checked) return;
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not check for updates`,
            description:
              updatesDenial ??
              result.state.message ??
              gt`Automatic updates are not available in this build.`,
          }),
        );
      })
      .catch((error) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not check for updates`,
            description: thrownErrorMessage(error, messages) ?? gt`Update check failed.`,
          }),
        );
      })
      .finally(() => setIsActionPending(false));
  };

  const handleAction = () => {
    if (isInteractionDisabled) return;
    if (!hasServerUpdates) {
      handleLocalAction();
      return;
    }
    setIsReviewingServers(true);
    // A newer build found while reviewing servers adds this app to the same plan.
    const bridge = window.desktopBridge;
    if (bridge && !updatesDenial && action === "none" && canCheckForUpdate(state)) {
      void settlePromise(() => withDeadline(bridge.checkForUpdate(), refreshDeadline()));
    }
  };

  const runEverything = async () => {
    if (!everything.hasUpdates && localUpdateVersion === null) return;
    const bridge = window.desktopBridge;
    setIsReviewingServers(false);
    setIsActionPending(true);
    const result = await settlePromise(() =>
      everything.run({
        ...(bridge && action === "download"
          ? {
              downloadLocal: (reportError) => downloadLocalUpdate(bridge, reportError),
            }
          : {}),
        ...(bridge && action !== "none"
          ? {
              installLocal: (reportError, version) =>
                installLocalUpdate(bridge, version, reportError),
            }
          : {}),
      }),
    );
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Update failed`,
          description: thrownErrorMessage(error, messages) ?? gt`An unexpected error occurred.`,
        }),
      );
    }
    setIsActionPending(false);
  };

  const manualVersion =
    state?.status === "manual" && !updatesDenial ? state.availableVersion : null;
  const confirmDialog = (
    <UpdateEverythingDialog
      open={isReviewingServers}
      onOpenChange={setIsReviewingServers}
      version={everything.version}
      serversOnly={localUpdateVersion === null}
      rows={everything.rows}
      notes={
        manualVersion
          ? [gt`Update LumiCode to ${{ version: manualVersion }} manually on this machine.`]
          : []
      }
      restarts={everything.restarts}
      checking={state?.status === "checking"}
      onConfirm={() => void runEverything()}
    />
  );

  return {
    confirmDialog,
    control: {
      state,
      action,
      updatesDenial,
      manualVersion,
      localOffer,
      localUpdateVersion,
      run,
      everything,
      hasServerUpdates,
      isDownloading,
      isInteractionDisabled,
      handleAction,
      handleLocalAction,
    },
  };
}

export const DesktopUpdateContext = createContext<
  ReturnType<typeof useUpdateControl>["control"] | null
>(null);

export function DesktopUpdateProvider({ children }: { readonly children: ReactNode }) {
  const { control, confirmDialog } = useUpdateControl();
  return (
    <DesktopUpdateContext value={control}>
      {children}
      {confirmDialog}
    </DesktopUpdateContext>
  );
}
