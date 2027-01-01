import { minuteTick, secondTick } from "@t3tools/client-runtime/clock";
import { expect, it, vi } from "vite-plus/test";
import { pollWhileVisible, subscribeOnFrame, subscribeWhileActive } from "./documentActivity";

it("coalesces streamed paints, cancels pending frames on blur and catches up on return", () => {
  let focused = true;
  const doc = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    hasFocus: () => focused,
  });
  const frames = new Map<number, FrameRequestCallback>();
  const view = Object.assign(new EventTarget(), {
    document: doc,
    requestAnimationFrame: (fn: FrameRequestCallback) => {
      frames.set(1, fn);
      return 1;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  });
  vi.stubGlobal("document", doc);
  let emit: (() => void) | undefined;
  const paint = vi.fn();
  const dispose = subscribeOnFrame(
    view as unknown as Window,
    (listener) => {
      emit = listener;
      return () => {
        emit = undefined;
      };
    },
    paint,
  );
  try {
    emit?.();
    emit?.();
    emit?.();
    expect(paint).not.toHaveBeenCalled();
    frames.get(1)?.(1);
    frames.clear();
    expect(paint).toHaveBeenCalledOnce();
    emit?.();
    focused = false;
    view.dispatchEvent(new Event("blur"));
    expect(frames.size).toBe(0);
    expect(emit).toBeUndefined();
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    focused = true;
    view.dispatchEvent(new Event("focus"));
    expect(paint).toHaveBeenCalledOnce();
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(paint).toHaveBeenCalledTimes(2);
    emit?.();
    dispose();
    expect(frames.size).toBe(0);
  } finally {
    dispose();
    vi.unstubAllGlobals();
  }
});

it("removes both display clocks while blurred and resynchronizes after a long pause", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
  let focused = true;
  const doc = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    hasFocus: () => focused,
  });
  const view = Object.assign(new EventTarget(), { document: doc });
  vi.stubGlobal("document", doc);
  const tick = vi.fn();
  const stop = [secondTick, minuteTick].map((clock) =>
    subscribeWhileActive(view as unknown as Window, clock.subscribe, tick),
  );
  try {
    expect(vi.getTimerCount()).toBe(2);
    focused = false;
    view.dispatchEvent(new Event("blur"));
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1_800_000);
    expect(tick).not.toHaveBeenCalled();
    focused = true;
    view.dispatchEvent(new Event("focus"));
    expect(tick).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(2);
    expect(secondTick.getSnapshot()).toEqual(Date.now());
    expect(minuteTick.getSnapshot()).toEqual("2026-01-01T10:30");
  } finally {
    for (const release of stop) release();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("stops the poll timer while hidden and revalidates once on becoming visible", () => {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", { setInterval, clearInterval });
  const refresh = vi.fn();
  const dispose = pollWhileVisible(refresh, 1000);
  try {
    vi.advanceTimersByTime(5000);
    expect(refresh).not.toHaveBeenCalled();
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(refresh).toHaveBeenCalledTimes(2);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(4000);
    expect(refresh).toHaveBeenCalledTimes(2);
    dispose();
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
