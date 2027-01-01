import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import {
  applyWorkspaceLayoutPreset,
  getWorkspaceFocusMode,
  registerWorkspaceSidebarController,
  resolveWorkspaceLayoutPreset,
  setWorkspaceFocusMode,
  toggleWorkspaceFocusMode,
} from "./workspaceFocusMode";

function stubDocument() {
  const dataset: Record<string, string | undefined> = {};
  vi.stubGlobal("document", { documentElement: { dataset } } as unknown as Document);
  return dataset;
}

afterEach(() => {
  setWorkspaceFocusMode(false, { restoreLayout: false });
  vi.unstubAllGlobals();
  useRightPanelStore.setState({ byThreadKey: {} });
  useTerminalUiStateStore.setState({ terminalUiStateByThreadKey: {} });
});

describe("workspace focus mode", () => {
  it("toggles state and mirrors it onto the document root dataset", () => {
    const dataset = stubDocument();
    expect(getWorkspaceFocusMode()).toBe(false);
    expect(dataset.workspaceFocus).toBeUndefined();

    expect(toggleWorkspaceFocusMode()).toBe(true);
    expect(getWorkspaceFocusMode()).toBe(true);
    expect(dataset.workspaceFocus).toBe("true");

    // Idempotent writes keep the attribute while the mode stays enabled.
    setWorkspaceFocusMode(true);
    expect(dataset.workspaceFocus).toBe("true");

    setWorkspaceFocusMode(false);
    expect(getWorkspaceFocusMode()).toBe(false);
    expect(dataset.workspaceFocus).toBeUndefined();
    expect("workspaceFocus" in dataset).toBe(false);

    toggleWorkspaceFocusMode();
    expect(dataset.workspaceFocus).toBe("true");
    toggleWorkspaceFocusMode();
    expect("workspaceFocus" in dataset).toBe(false);
  });

  it("clears the attribute when turned off after mounting with focus mode enabled", () => {
    const dataset = stubDocument();
    setWorkspaceFocusMode(true);
    expect(dataset.workspaceFocus).toBe("true");
    toggleWorkspaceFocusMode();
    expect(dataset.workspaceFocus).toBeUndefined();
    expect(getWorkspaceFocusMode()).toBe(false);
  });

  it("still updates state when no document is available", () => {
    expect(toggleWorkspaceFocusMode()).toBe(true);
    expect(getWorkspaceFocusMode()).toBe(true);
    setWorkspaceFocusMode(false);
    expect(getWorkspaceFocusMode()).toBe(false);
  });

  it("resolves workspace layout presets without mutating panels", () => {
    expect(resolveWorkspaceLayoutPreset("development")).toEqual({
      focusMode: false,
      panel: null,
      closePanel: true,
    });
    expect(resolveWorkspaceLayoutPreset("agents")).toEqual({
      focusMode: false,
      panel: "subagents",
      closePanel: false,
    });
    expect(resolveWorkspaceLayoutPreset("review")).toEqual({
      focusMode: false,
      panel: "diff",
      closePanel: false,
    });
  });

  it("applies layout presets to the active thread's right panel without dropping tabs", () => {
    const dataset = stubDocument();
    const ref = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("thread"));

    setWorkspaceFocusMode(true);
    applyWorkspaceLayoutPreset("agents", ref);
    let panelState = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
    expect(getWorkspaceFocusMode()).toBe(false);
    expect(dataset.workspaceFocus).toBeUndefined();
    expect(panelState.isOpen).toBe(true);
    expect(panelState.activeSurfaceId).toBe("subagents");

    applyWorkspaceLayoutPreset("review", ref);
    panelState = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
    expect(panelState.isOpen).toBe(true);
    expect(panelState.activeSurfaceId).toBe("diff");
    expect(panelState.surfaces.map((surface) => surface.id)).toEqual(["subagents", "diff"]);

    setWorkspaceFocusMode(true);
    applyWorkspaceLayoutPreset("development", ref);
    panelState = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
    expect(getWorkspaceFocusMode()).toBe(false);
    expect(panelState.isOpen).toBe(false);
    // Closing the panel keeps its tabs for the next preset or manual reopen.
    expect(panelState.surfaces.map((surface) => surface.id)).toEqual(["subagents", "diff"]);
  });

  it("exits focus mode for a preset even when no active thread exists", () => {
    stubDocument();
    setWorkspaceFocusMode(true);
    applyWorkspaceLayoutPreset("review", null);
    expect(getWorkspaceFocusMode()).toBe(false);
    expect(useRightPanelStore.getState().byThreadKey).toEqual({});
  });

  it("collapses sidebar, right panel, and terminal on focus entry and restores them on exit", () => {
    stubDocument();
    const ref = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("thread"));
    let sidebarOpen = true;
    const unregister = registerWorkspaceSidebarController({
      isOpen: () => sidebarOpen,
      setOpen: (next) => {
        sidebarOpen = next;
      },
    });
    try {
      useRightPanelStore.getState().open(ref, "diff");
      useTerminalUiStateStore.getState().setTerminalOpen(ref, true);

      expect(toggleWorkspaceFocusMode(ref)).toBe(true);
      expect(sidebarOpen).toBe(false);
      expect(
        selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).isOpen,
      ).toBe(false);
      expect(
        selectThreadTerminalUiState(
          useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
          ref,
        ).terminalOpen,
      ).toBe(false);

      expect(toggleWorkspaceFocusMode(ref)).toBe(false);
      expect(sidebarOpen).toBe(true);
      expect(
        selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).isOpen,
      ).toBe(true);
      expect(
        selectThreadTerminalUiState(
          useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
          ref,
        ).terminalOpen,
      ).toBe(true);
    } finally {
      unregister();
    }
  });

  it("lets a layout preset win over the prior focus snapshot when exiting focus mode", () => {
    stubDocument();
    const ref = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("thread"));
    let sidebarOpen = true;
    const unregister = registerWorkspaceSidebarController({
      isOpen: () => sidebarOpen,
      setOpen: (next) => {
        sidebarOpen = next;
      },
    });
    try {
      useRightPanelStore.getState().open(ref, "diff");
      useTerminalUiStateStore.getState().setTerminalOpen(ref, true);

      setWorkspaceFocusMode(true, { threadRef: ref });
      applyWorkspaceLayoutPreset("development", ref);

      expect(getWorkspaceFocusMode()).toBe(false);
      expect(
        selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).isOpen,
      ).toBe(false);
      expect(
        selectThreadTerminalUiState(
          useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
          ref,
        ).terminalOpen,
      ).toBe(false);
    } finally {
      unregister();
    }
  });
});
