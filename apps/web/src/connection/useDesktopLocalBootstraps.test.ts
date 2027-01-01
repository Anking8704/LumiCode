import { describe, expect, it, vi } from "vite-plus/test";
import { createDesktopBootstrapSource } from "./useDesktopLocalBootstraps";

describe("desktop topology", () => {
  it("shares an async read, follows pushes even while hidden and calibrates only when visible", async () => {
    vi.useFakeTimers();
    try {
      const page = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
      let push = () => {};
      const off = vi.fn();
      const sync = vi.fn(() => []);
      const read = vi.fn(async () => []);
      const subscribe = createDesktopBootstrapSource({
        getLocalEnvironmentBootstraps: sync,
        getLocalEnvironmentBootstrapsAsync: read,
        onLocalEnvironmentBootstrapsChanged: (notify) => { push = notify; return off; },
      }, page);
      const next = vi.fn();
      const stop = subscribe(next);
      const stopOther = subscribe(vi.fn());
      await vi.advanceTimersByTimeAsync(59_999);
      expect(read).toHaveBeenCalledTimes(1);
      expect(sync).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(read).toHaveBeenCalledTimes(2);
      page.visibilityState = "hidden";
      page.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(read).toHaveBeenCalledTimes(2);
      push();
      await vi.advanceTimersByTimeAsync(0);
      expect(next).toHaveBeenCalledTimes(3);
      page.visibilityState = "visible";
      page.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
      expect(read).toHaveBeenCalledTimes(4);
      stopOther();
      expect(off).not.toHaveBeenCalled();
      stop();
      expect(off).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
