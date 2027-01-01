import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentShell } from "../state/shell";
import { workspaceConnections } from "../state/workspace";

export const lastSyncAtom = Atom.family((_id:EnvironmentId) =>
  Atom.make<number | null>(null).pipe(Atom.keepAlive),
);

export function installSyncTimes() {
  const watchers = new Map<EnvironmentId, () => void>();
  const unsubscribe = appAtomRegistry.subscribe(workspaceConnections.environmentsAtom, hosts => {
    const enabled = new Set(hosts.filter(h=>h.isEnabled).map(h=>h.environmentId));
    for (const [id, release] of watchers) {
      if (enabled.has(id)) continue;
      release();
      watchers.delete(id);
      appAtomRegistry.set(lastSyncAtom(id),null);
    }
    for (const id of enabled) {
      if (watchers.has(id)) continue;
      let previous = "";
      watchers.set(id, appAtomRegistry.subscribe(environmentShell.stateValueAtom(id), shell => {
        if (shell.status !== "live" || Option.isNone(shell.snapshot)) {
          previous = "";
          return;
        }
        const revision = shell.generation + "/" + shell.snapshot.value.snapshotSequence;
        if (revision === previous) return;
        previous = revision;
        appAtomRegistry.set(lastSyncAtom(id), Date.now());
      }, {immediate:true}));
    }
  }, {immediate:true});
  return () => {
    unsubscribe();
    for (const release of watchers.values()) release();
  };
}
