import { minuteTick } from "@t3tools/client-runtime/clock";
import { useSyncExternalStore } from "react";
import { useOwnerWindow } from "../lib/ownerWindow";
import { subscribeWhileActive } from "../lib/documentActivity";

export function useNowMinute(): string {
  const view = useOwnerWindow();
  const subscribe = (notify: () => void) =>
    subscribeWhileActive(view, minuteTick.subscribe, notify);
  return useSyncExternalStore(subscribe, minuteTick.getSnapshot, minuteTick.getSnapshot);
}
