import { secondTick } from "@t3tools/client-runtime/clock";
import { useSyncExternalStore } from "react";
import { useOwnerWindow } from "../lib/ownerWindow";
import { subscribeWhileActive } from "../lib/documentActivity";

export function useSecondSubscription() {
  const view = useOwnerWindow();
  return (notify: () => void) => subscribeWhileActive(view, secondTick.subscribe, notify);
}

export function useNowSecond(): number {
  const subscribe = useSecondSubscription();
  return useSyncExternalStore(subscribe, secondTick.getSnapshot, secondTick.getSnapshot);
}
