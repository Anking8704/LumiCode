import type { EnvironmentId } from "@t3tools/contracts";
import { create } from "zustand";

export interface ProviderPerksDialogOptions {
  readonly focusPerkId?: string;
  readonly environmentId?: EnvironmentId;
}

export const useProviderPerksDialog = create<{
  request: ProviderPerksDialogOptions | null;
  generation: number;
}>(() => ({ request: null, generation: 0 }));

export function openProviderPerksDialog(options: ProviderPerksDialogOptions = {}) {
  useProviderPerksDialog.setState((state) => ({
    request: options,
    generation: state.generation + 1,
  }));
}

export function closeProviderPerksDialog() {
  useProviderPerksDialog.setState({ request: null });
}
