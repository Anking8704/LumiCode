import type { AgentSessionSource, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { create } from "zustand";

export interface AgentImportDialogOptions {
  readonly projectId?: ProjectId;
  readonly initialSource?: AgentSessionSource;
  readonly environmentId?: EnvironmentId;
}

interface DialogState {
  request: AgentImportDialogOptions | null;
  generation: number;
  hosts: number;
}

export const useAgentImportDialog = create<DialogState>(() => ({
  request: null,
  generation: 0,
  hosts: 0,
}));

export function openAgentImportDialog(options: AgentImportDialogOptions = {}) {
  useAgentImportDialog.setState((state) => ({ request: options, generation: state.generation + 1 }));
}

export function closeAgentImportDialog() {
  useAgentImportDialog.setState({ request: null });
}

// The empty state can host the dialog before the global workspace shell is mounted.
export function registerAgentImportHost() {
  useAgentImportDialog.setState((state) => ({ hosts: state.hosts + 1 }));
  return () => {
    useAgentImportDialog.setState((state) => ({ hosts: state.hosts - 1 }));
  };
}
