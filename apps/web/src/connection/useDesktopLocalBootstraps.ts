import { useAtomValue } from "@effect/atom-react";
import type { DesktopBridge, DesktopEnvironmentBootstrap } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { createDesktopBootstrapsReader, type DesktopBootstrapsRead } from "./desktopLocal";

type Snapshot = readonly DesktopEnvironmentBootstrap[];
type TopologyBridge = Pick<DesktopBridge, "getLocalEnvironmentBootstraps"> & {
  getLocalEnvironmentBootstrapsAsync?: () => Promise<Snapshot>;
  onLocalEnvironmentBootstrapsChanged?: (listener: () => void) => () => void;
};
type Listener = (read: DesktopBootstrapsRead) => void;

export function createDesktopBootstrapSource(
  bridge: TopologyBridge | undefined,
  page: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">,
) {
  const subscribers = new Set<Listener>();
  let entries: Snapshot = [];
  const reader = createDesktopBootstrapsReader(() => ({ getLocalEnvironmentBootstraps: () => entries }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | undefined;
  let latest: DesktopBootstrapsRead | undefined;
  let revision = 0;
  let inFlight = false;
  const schedule = () => {
    clearTimeout(timer);
    if (bridge && subscribers.size && page.visibilityState === "visible") {
      timer = setTimeout(refresh, 60_000);
    }
  };
  const refresh = () => {
    const requested = ++revision;
    if (inFlight || !subscribers.size) return;
    inFlight = true;
    void (async () => {
      let read: DesktopBootstrapsRead;
      try {
        const next = bridge?.getLocalEnvironmentBootstrapsAsync
          ? await bridge.getLocalEnvironmentBootstrapsAsync()
          : bridge?.getLocalEnvironmentBootstraps() ?? [];
        if (requested !== revision) return;
        entries = next;
        read = reader.readResult();
      } catch (cause) {
        read = { _tag: "Failure", cause };
      } finally {
        inFlight = false;
        if (requested !== revision) refresh();
        else schedule();
      }
      if (requested !== revision) return;
      latest = read;
      for (const listener of subscribers) listener(read);
    })();
  };
  const visibility = () => {
    clearTimeout(timer);
    if (page.visibilityState === "visible") refresh();
  };
  return (listener: Listener) => {
    subscribers.add(listener);
    if (subscribers.size === 1) {
      unsubscribe = bridge?.onLocalEnvironmentBootstrapsChanged?.(refresh);
      if (bridge) page.addEventListener("visibilitychange", visibility);
      refresh();
    } else if (latest) listener(latest);
    return () => {
      subscribers.delete(listener);
      if (subscribers.size) return;
      revision++;
      unsubscribe?.();
      page.removeEventListener("visibilitychange", visibility);
      clearTimeout(timer);
      latest = undefined;
    };
  };
}

let shared: ReturnType<typeof createDesktopBootstrapSource> | undefined;
export function subscribeDesktopBootstraps(listener: Listener) {
  shared ??= createDesktopBootstrapSource(window.desktopBridge, document);
  return shared(listener);
}

const desktopLocalBootstrapsAtom = Atom.make((get) => {
  let initial: Snapshot = [];
  let starting = true;
  const stop = subscribeDesktopBootstraps((read) => {
    if (read._tag !== "Success") return;
    if (starting) initial = read.secondaries;
    else get.setSelf(read.secondaries);
  });
  get.addFinalizer(stop);
  starting = false;
  return initial;
}).pipe(Atom.withLabel("desktop-local-bootstraps"));

export function useDesktopLocalBootstraps(): ReadonlyArray<DesktopEnvironmentBootstrap> {
  return useAtomValue(desktopLocalBootstrapsAtom);
}
