import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import { hasCloudPublicConfig } from "../cloud/publicConfig";
import {
  dispatchCommandPalette,
  useCommandPaletteMount,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { ComposerHandleContext } from "../composerHandleContext";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { ThreadContextDragGhost } from "./chat/ThreadContextDragGhost";
import type { CommandPaletteReturnContext } from "./CommandPalette.logic";
import { finishCustomSnooze, useCustomSnoozeRequest } from "./customSnoozeDialogStore";
import { DialogWindow } from "./DialogWindow";
import { registerAgentImportHost, useAgentImportDialog } from "./import/agentImportDialogStore";
import { mcpAppDialogRequestAtom } from "./mcp/useInAnotherAppDialogStore";
import { closeProviderPerksDialog, useProviderPerksDialog } from "./perks/providerPerksDialog";
import { usePlaybooksStudio } from "./playbooks/playbooksStore";
import { useDesktopDropBox } from "./dropbox/desktopDropBoxStore";
import { CommandDialog } from "./ui/command";

const LazyCustomSnoozeDialog = lazy(() =>
  import("./CustomSnoozeDialog").then((module) => ({ default: module.CustomSnoozeDialog })),
);
const LazyUseInAnotherAppDialog = lazy(() =>
  import("./mcp/UseInAnotherAppDialog").then((module) => ({
    default: module.UseInAnotherAppDialog,
  })),
);
const LazyConnectOnboardingDialog = lazy(() =>
  import("./cloud/ConnectOnboardingDialog").then((module) => ({
    default: module.ConnectOnboardingDialog,
  })),
);
const LazyCommandPaletteDialog = lazy(() =>
  import("./CommandPalette").then((module) => ({ default: module.CommandPaletteDialog })),
);
const LazyAgentConversationImportDialog = lazy(() =>
  import("./import/AgentConversationImportDialog").then((module) => ({
    default: module.AgentConversationImportDialog,
  })),
);
const LazyPlaybooksStudioDialog = lazy(() =>
  import("./playbooks/PlaybooksStudioDialog").then((module) => ({
    default: module.PlaybooksStudioDialog,
  })),
);
const LazyDesktopDropBoxDialog = lazy(() => import("./dropbox/DesktopDropBoxDialog"));
const LazyProviderPerksHubDialog = lazy(() =>
  import("./perks/ProviderPerksHubDialog").then((module) => ({
    default: module.ProviderPerksHubDialog,
  })),
);

export function ConnectOnboardingDialogHost() {
  if (!hasCloudPublicConfig()) return null;
  return (
    <Suspense fallback={null}>
      <LazyConnectOnboardingDialog />
    </Suspense>
  );
}

/** Keeps the 3,700-line palette & settings search out of initial startup until first open. */
export function CommandPaletteHost({ children }: { children: ReactNode }) {
  useCommandPaletteMount();
  const state = useCommandPaletteStore();
  const [everOpened, setEverOpened] = useState(state.open);
  if (state.open && !everOpened) {
    setEverOpened(true);
  }
  const setOpen = (open: boolean) => dispatchCommandPalette({ _tag: "SetOpen", open });
  const openChildSearch = (mode: "files" | "content", context: CommandPaletteReturnContext) =>
    dispatchCommandPalette({ _tag: "OpenChildSearch", mode, context });
  const composerHandleRef = useRef<ChatComposerHandle | null>(null);

  return (
    <ComposerHandleContext value={composerHandleRef}>
      <ThreadContextDragGhost />
      <CommandDialog
        open={state.open}
        onOpenChange={(open, eventDetails) => {
          if (!open && eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
            eventDetails.cancel();
            return;
          }
          if (!open && eventDetails.reason === "escape-key" && state.mode !== "command") {
            eventDetails.cancel();
            dispatchCommandPalette({ _tag: "BackToCommand" });
            return;
          }
          setOpen(open);
        }}
      >
        <div className="contents" inert={state.open}>
          {children}
        </div>
        {everOpened ? (
          <Suspense fallback={null}>
            <LazyCommandPaletteDialog
              mode={state.mode}
              session={state.session}
              openIntent={state.openIntent}
              setOpen={setOpen}
              openChildSearch={openChildSearch}
              initialContext={state.restoredSearch}
            />
          </Suspense>
        ) : null}
      </CommandDialog>
      {/* Inside ComposerHandleContext so "Add to current draft" sees the active composer,
          and outside CommandDialog so it is never hidden behind CommandDialog's inert tree. */}
      <PlaybooksStudioDialogHost />
      <ProviderPerksHubDialogHost />
      <DesktopDropBoxDialogHost />
    </ComposerHandleContext>
  );
}

export function CustomSnoozeDialogHost() {
  const request = useCustomSnoozeRequest((state) => state.request);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves any pending snooze request promise with null when the dialog host unmounts
  useEffect(() => () => finishCustomSnooze(null), []);
  if (!request) return null;
  return (
    <DialogWindow onWindowClosed={() => finishCustomSnooze(null)}>
      <Suspense fallback={null}>
        <LazyCustomSnoozeDialog />
      </Suspense>
    </DialogWindow>
  );
}

/** Hosted once at the root, so Cmd-K and Settings can open it from anywhere. */
export function UseInAnotherAppDialogHost() {
  const request = useAtomValue(mcpAppDialogRequestAtom);
  if (request === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyUseInAnotherAppDialog requested={request.environmentId} />
    </Suspense>
  );
}

/** Hosted once at the root so Empty State, Sidebar, and Cmd-K can open it before first Cmd-K press. */
export function AgentConversationImportDialogHost() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- claims root ownership so fallback mounts stay dormant
  useEffect(() => registerAgentImportHost(), []);
  const open = useAgentImportDialog((state) => state.request !== null);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <LazyAgentConversationImportDialog />
    </Suspense>
  );
}

/** Hosted once at the root so Settings, Sidebar, and Cmd-K can open it before first Cmd-K press. */
export function PlaybooksStudioDialogHost() {
  const open = usePlaybooksStudio((state) => state.request !== null);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <LazyPlaybooksStudioDialog />
    </Suspense>
  );
}

function ProviderPerksHubDialogHost() {
  const open = useProviderPerksDialog((state) => state.request !== null);
  if (!open) return null;
  return (
    <DialogWindow onWindowClosed={closeProviderPerksDialog}>
      <Suspense fallback={null}>
        <LazyProviderPerksHubDialog />
      </Suspense>
    </DialogWindow>
  );
}

function DesktopDropBoxDialogHost() {
  const open = useDesktopDropBox((state) => state.open);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <LazyDesktopDropBoxDialog />
    </Suspense>
  );
}
