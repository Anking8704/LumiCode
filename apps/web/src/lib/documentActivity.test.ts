import { expect, it, vi } from "vite-plus/test";
import { pollWhileVisible } from "./documentActivity";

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
