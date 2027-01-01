import type { ScopedThreadRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";

export type WorkspaceLayoutPreset = "development" | "agents" | "review";

export interface WorkspaceLayoutPresetPlan {
  readonly focusMode: boolean;
  /** Right panel surface this preset brings forward, or null when it names none. */
  readonly panel: "subagents" | "diff" | null;
  /** Whether the preset closes the current right panel without dropping its tabs. */
  readonly closePanel: boolean;
}

export interface WorkspaceSidebarController {
  readonly isOpen: () => boolean;
  readonly setOpen: (open: boolean) => void;
}

interface FocusModeLayoutSnapshot {
  readonly sidebarOpen: boolean;
  readonly rightPanelOpen: boolean;
  readonly terminalOpen: boolean;
  readonly threadRef: ScopedThreadRef | null;
}

let workspaceFocusMode = false;
let focusModeLayoutSnapshot: FocusModeLayoutSnapshot | null = null;
let sidebarController: WorkspaceSidebarController | null = null;
const workspaceFocusModeListeners = new Set<() => void>();

function workspaceDocument(): Document | null {
  return typeof document === "undefined" ? null : document;
}

function syncWorkspaceFocusModeDataset(
  enabled: boolean,
  doc: Document | null = workspaceDocument(),
) {
  const root = doc?.documentElement;
  if (!root) return;
  if (enabled) {
    root.dataset.workspaceFocus = "true";
  } else {
    delete root.dataset.workspaceFocus;
  }
}

function emitWorkspaceFocusModeChange(): void {
  for (const listener of workspaceFocusModeListeners) listener();
}

function subscribeWorkspaceFocusMode(listener: () => void): () => void {
  workspaceFocusModeListeners.add(listener);
  return () => {
    workspaceFocusModeListeners.delete(listener);
  };
}

/** Connects the mounted app sidebar so focus mode can collapse and restore it across all materials. */
export function registerWorkspaceSidebarController(
  controller: WorkspaceSidebarController,
): () => void {
  sidebarController = controller;
  return () => {
    if (sidebarController === controller) {
      sidebarController = null;
    }
  };
}

export function getWorkspaceFocusMode(): boolean {
  return workspaceFocusMode;
}

export function setWorkspaceFocusMode(
  enabled: boolean,
  options?: {
    readonly threadRef?: ScopedThreadRef | null | undefined;
    /** Defaults to true when exiting focus mode so previous sidebar/panel/terminal visibility returns. */
    readonly restoreLayout?: boolean | undefined;
  },
): void {
  syncWorkspaceFocusModeDataset(enabled);
  if (workspaceFocusMode === enabled) return;
  workspaceFocusMode = enabled;

  if (enabled) {
    const threadRef = options?.threadRef ?? null;
    const sidebarOpen = sidebarController?.isOpen() ?? false;
    const rightPanelStore = useRightPanelStore.getState();
    const rightPanelOpen =
      threadRef !== null &&
      selectThreadRightPanelState(rightPanelStore.byThreadKey, threadRef).isOpen;
    const terminalStore = useTerminalUiStateStore.getState();
    const terminalOpen =
      threadRef !== null &&
      selectThreadTerminalUiState(terminalStore.terminalUiStateByThreadKey, threadRef).terminalOpen;

    focusModeLayoutSnapshot = {
      sidebarOpen,
      rightPanelOpen,
      terminalOpen,
      threadRef,
    };

    if (sidebarOpen) {
      sidebarController?.setOpen(false);
    }
    if (rightPanelOpen && threadRef !== null) {
      rightPanelStore.close(threadRef);
    }
    if (terminalOpen && threadRef !== null) {
      terminalStore.setTerminalOpen(threadRef, false);
    }
  } else {
    const snapshot = focusModeLayoutSnapshot;
    focusModeLayoutSnapshot = null;
    if (options?.restoreLayout !== false && snapshot !== null) {
      if (snapshot.sidebarOpen) {
        sidebarController?.setOpen(true);
      }
      if (snapshot.rightPanelOpen && snapshot.threadRef !== null) {
        useRightPanelStore.getState().show(snapshot.threadRef);
      }
      if (snapshot.terminalOpen && snapshot.threadRef !== null) {
        useTerminalUiStateStore.getState().setTerminalOpen(snapshot.threadRef, true);
      }
    }
  }

  emitWorkspaceFocusModeChange();
}

/** Toggles focus mode and returns the state it switched to. */
export function toggleWorkspaceFocusMode(threadRef?: ScopedThreadRef | null): boolean {
  const next = !workspaceFocusMode;
  setWorkspaceFocusMode(next, { threadRef });
  return next;
}

export function useWorkspaceFocusMode(): boolean {
  return useSyncExternalStore(subscribeWorkspaceFocusMode, getWorkspaceFocusMode, () => false);
}

/**
 * Resolves a workspace layout preset without touching panels, so palettes and tests can inspect
 * what a preset would do. Panels keep their tabs: presets only open, activate or close the panel.
 */
export function resolveWorkspaceLayoutPreset(
  preset: WorkspaceLayoutPreset,
): WorkspaceLayoutPresetPlan {
  switch (preset) {
    case "development":
      return { focusMode: false, panel: null, closePanel: true };
    case "agents":
      return { focusMode: false, panel: "subagents", closePanel: false };
    case "review":
      return { focusMode: false, panel: "diff", closePanel: false };
  }
}

/**
 * Applies a workspace layout preset to the active thread's right panel. Focus mode exits without
 * restoring its prior snapshot so the preset's target layout wins cleanly; draft text and the
 * active thread are left untouched.
 */
export function applyWorkspaceLayoutPreset(
  preset: WorkspaceLayoutPreset,
  threadRef: ScopedThreadRef | null | undefined,
): void {
  const plan = resolveWorkspaceLayoutPreset(preset);
  setWorkspaceFocusMode(plan.focusMode, { restoreLayout: false });
  if (!threadRef) return;
  const panels = useRightPanelStore.getState();
  if (plan.panel !== null) {
    panels.open(threadRef, plan.panel);
  } else if (plan.closePanel) {
    panels.close(threadRef);
  }
}
