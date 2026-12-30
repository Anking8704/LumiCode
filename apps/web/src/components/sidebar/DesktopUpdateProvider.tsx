import { withDeadline, refreshDeadline } from "~/lib/operationDeadline";
import { useAtomValue } from "@effect/atom-react";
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
import { providerUpdateCheckFailedAtom, useCheckProviderUpdates } from "../ProviderUpdatesAction";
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
  const [providerCheck, setProviderCheck] = useState<"button" | "dialog" | null>(null);
  const isCheckingProviders = providerCheck === "button";
  const [isConfirmingEverything, setIsConfirmingEverything] = useState(false);

  const localOffer = updatesDenial ? null : getDesktopUpdateOffer(state, messages);
  const action =
    state?.enabled && !updatesDenial ? resolveDesktopUpdateButtonAction(state) : "none";
  const isDownloading = state?.enabled === true && state.status === "downloading";
  const localUpdateVersion = action === "none" ? null : (localOffer?.version ?? null);
  // A ready installer stays on the version the user confirmed. Only a download refreshes the feed.
  const everything = useUpdateEverything(
    localUpdateVersion,
    undefined,
    isConfirmingEverything && action === "download",
  );
  const checkProviderUpdates = useCheckProviderUpdates();
  const providerCheckFailed = useAtomValue(providerUpdateCheckFailedAtom);
  const interruptsTasks = useUpdateWillInterruptTasks(
    action === "install"
      ? everything.machines
          .filter((machine) => machine.hostedByThisApp)
          .map((machine) => machine.environmentId)
      : [],
  );
  const runsEverything = everything.hasUpdates && !isDownloading;
  // A local update alone still confirms through the dialog when it would leave servers behind.
  const confirmsEverything =
    runsEverything ||
    (localUpdateVersion !== null &&
      !isDownloading &&
      everything.rows.some((row) => row.skipped !== null));
  const run = useUpdateEverythingRun();
  const isInteractionDisabled =
    isDownloading ||
    isActionPending ||
    run !== null ||
    isConfirmingEverything ||
    isCheckingProviders ||
    state?.status === "checking";
  const handleAction = () => {
    const bridge = window.desktopBridge;
    if (isInteractionDisabled) return;

    if (confirmsEverything) {
      setIsConfirmingEverything(true);
      // Machines that still cache an older latest version add their rows while the dialog is open.
      setProviderCheck("dialog");
      // With no app update on offer, a newer build found now adds this app's row too.
      const appCheck =
        bridge && action === "none" && canCheckForUpdate(state)
          ? withDeadline(bridge.checkForUpdate(), refreshDeadline())
          : undefined;
      void Promise.allSettled([appCheck, checkProviderUpdates({ quiet: true })]).then(() =>
        setProviderCheck(null),
      );
      return;
    }

    handleLocalAction();
  };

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

    const appCheck = withDeadline(bridge.checkForUpdate(), refreshDeadline())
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
      });
    setProviderCheck("button");
    const providersChecked = checkProviderUpdates().finally(() => setProviderCheck(null));
    void Promise.allSettled([appCheck, providersChecked]).then(() => setIsActionPending(false));
  };

  const runEverything = async () => {
    if (!everything.hasUpdates && localUpdateVersion === null) return;
    const bridge = window.desktopBridge;
    setIsConfirmingEverything(false);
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
          title: gt`Could not update everything`,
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
      open={isConfirmingEverything}
      onOpenChange={setIsConfirmingEverything}
      version={everything.version}
      serversOnly={localUpdateVersion === null}
      providerCount={everything.providerCount}
      rows={everything.rows}
      notes={
        manualVersion
          ? [gt`Update LumiCode to ${{ version: manualVersion }} manually on this machine.`]
          : []
      }
      restarts={everything.restarts}
      checking={providerCheck === "dialog"}
      onConfirm={() => void runEverything()}
    />
  );

  return {
    confirmDialog,
    control: {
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
