import type { EnvironmentId, ModelSelection, ProjectId, ScopedProjectRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { getLocalStorageItem, useLocalStorage } from "../../hooks/useLocalStorage";
import { PlaybookLibrary, type Playbook } from "./playbooks.logic";

export interface PlaybooksStudioOptions {
  readonly projectId?: ProjectId;
  readonly environmentId?: EnvironmentId;
  readonly schedule?: boolean;
}

interface ScheduleSeed extends ScopedProjectRef {
  readonly key: string;
  readonly title: string;
  readonly prompt: string;
  readonly modelSelection: ModelSelection | null;
}

export const usePlaybooksStudio = create<{
  request: PlaybooksStudioOptions | null;
  generation: number;
  scheduleSeed: ScheduleSeed | null;
}>(() => ({ request: null, generation: 0, scheduleSeed: null }));

export function openPlaybooksStudioDialog(options: PlaybooksStudioOptions = {}) {
  usePlaybooksStudio.setState((state) => ({ request: options, generation: state.generation + 1 }));
}

export function closePlaybooksStudioDialog() {
  usePlaybooksStudio.setState({ request: null });
}

const EMPTY: readonly Playbook[] = [];
const STORAGE_KEY = "lumicode:playbooks:v1";
const sameLibrary = Schema.toEquivalence(PlaybookLibrary);

export function usePlaybookLibrary() {
  const [saved, setSaved] = useLocalStorage(STORAGE_KEY, EMPTY, PlaybookLibrary);
  // The shared storage hook logs quota and privacy-mode failures. Keep the user's editor
  // open in those cases and read the newest library before applying a cross-tab edit.
  function persist(change: (books: readonly Playbook[]) => readonly Playbook[]) {
    try {
      const next = change(getLocalStorageItem(STORAGE_KEY, PlaybookLibrary) ?? EMPTY);
      setSaved(next);
      const actual = getLocalStorageItem(STORAGE_KEY, PlaybookLibrary);
      return actual !== null && sameLibrary(next, actual);
    } catch {
      return false;
    }
  }
  return [saved, persist] as const;
}
