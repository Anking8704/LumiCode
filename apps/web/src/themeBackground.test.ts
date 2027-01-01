import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

const query = vi.hoisted(() => vi.fn());
vi.mock(
  import("@t3tools/client-runtime/state/runtime"),
  () =>
    ({
      executeAtomQuery: query,
    }) as never,
);
vi.mock(import("./state/primaryEnvironment"), async () => {
  const { Atom } = await import("effect/reactivity");
  return { localEnvironmentIdAtom: Atom.make(EnvironmentId.make("host")) } as never;
});
const published = vi.hoisted(() => ({
  atom: null as unknown as import("effect/reactivity").Atom.Writable<ReadonlyArray<{
    id: string;
    background: string;
  }> | null>,
}));
vi.mock(import("./state/server"), async () => {
  const { Atom } = await import("effect/reactivity");
  published.atom = Atom.make<ReadonlyArray<{ id: string; background: string }> | null>(null);
  return { themeServerEnvironmentThemesAtom: published.atom } as never;
});
vi.mock(import("./state/session"), async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentSession: {
      preparedConnectionValueAtom: Atom.family(() =>
        Atom.make({ _tag: "Some", value: { httpBaseUrl: "https://example.com/" } }),
      ),
    },
  } as never;
});
vi.mock(
  import("./state/assets"),
  () =>
    ({
      assetEnvironment: { createUrl: vi.fn() },
    }) as never,
);

import { appAtomRegistry } from "./rpc/atomRegistry";
import { applyThemeBackground, startThemeBackground } from "./themeBackground";
import { invalidateCustomThemes } from "./themePalette";

const BACKGROUND = "--theme-background-image";
const image = new Blob(["image"], { type: "image/png" });
const offline = () => Promise.reject(new TypeError("Failed to fetch"));
const loaded = async () => ({ ok: true, blob: async () => image });

function setup(storage: Record<string, string> = {}) {
  vi.useFakeTimers();
  const properties = new Map<string, string>();
  const browser = Object.assign(new EventTarget(), {
    localStorage: { getItem: (key: string) => storage[key] ?? null },
  });
  vi.stubGlobal("window", browser);
  invalidateCustomThemes();
  vi.stubGlobal("document", {
    documentElement: {
      dataset: { themeId: "nightfall" },
      classList: { toggle: () => false },
      style: {
        setProperty: (name: string, value: string) => properties.set(name, value),
        removeProperty: (name: string) => properties.delete(name),
      },
    },
  });
  query.mockResolvedValue({ _tag: "Success", value: { relativeUrl: "/background.png" } });
  const fetchBackground = vi.fn<() => Promise<unknown>>(offline);
  vi.stubGlobal("fetch", fetchBackground);
  appAtomRegistry.set(published.atom, [
    { id: "nightfall", background: "revision-1" },
    { id: "frostveil", background: "v6" },
  ]);
  const stop = startThemeBackground();
  return {
    properties,
    browser,
    fetchBackground,
    stop,
    [Symbol.dispose]() {
      stop();
      applyThemeBackground(undefined);
      vi.unstubAllGlobals();
      invalidateCustomThemes();
      vi.useRealTimers();
    },
  };
}

describe("theme backgrounds", () => {
  it("mounts all bundled pairs synchronously without a theme server and clears them on switch", () => {
    using t = setup();
    appAtomRegistry.set(published.atom, null);
    const { dataset } = document.documentElement;
    for (const id of ["frostveil", "sakura-mist", "rinko-nocturne"]) {
      applyThemeBackground(id);
      const base = import.meta.env.BASE_URL + "wallpapers/" + id;
      expect(t.properties.get(BACKGROUND)).toBe('url("' + base + '.jpg")');
      expect(t.properties.get(BACKGROUND + "-day")).toBe('url("' + base + '-day.jpg")');
      expect(dataset.themeBackground).toBe("true");
      expect(dataset.themeBackgroundDay).toBe("true");
    }
    applyThemeBackground("cyber-terminal");
    expect(t.properties.size).toBe(0);
    expect(dataset.themeBackground).toBeUndefined();
    expect(dataset.themeBackgroundDay).toBeUndefined();
    expect(t.fetchBackground).not.toHaveBeenCalled();
  });

  it("lets a published Rinko pair override the bundle until it is removed", async () => {
    using t = setup();
    t.fetchBackground.mockImplementation(loaded);
    applyThemeBackground("rinko-nocturne");
    expect(t.properties.get(BACKGROUND)).toContain("wallpapers/rinko-nocturne.jpg");
    appAtomRegistry.set(published.atom, [{ id: "rinko-nocturne", background: "custom" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.properties.get(BACKGROUND)).toContain("blob:");
    expect(t.properties.get(BACKGROUND + "-day")).toContain("blob:");
    appAtomRegistry.set(published.atom, []);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.properties.get(BACKGROUND)).toContain("wallpapers/rinko-nocturne.jpg");
    expect(t.properties.get(BACKGROUND + "-day")).toContain("wallpapers/rinko-nocturne-day.jpg");
  });

  it("keeps the base image when the day artwork is missing", async () => {
    using t = setup();
    t.fetchBackground
      .mockImplementationOnce(loaded)
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    applyThemeBackground("frostveil");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.fetchBackground).toHaveBeenCalledTimes(2);
    expect(t.properties.has(BACKGROUND)).toBe(true);
    expect(t.properties.has("--theme-background-image-day")).toBe(false);
  });

  it("reuses both images on mode changes and clears them together", async () => {
    using t = setup();
    t.fetchBackground.mockImplementation(loaded);
    applyThemeBackground("frostveil");
    await vi.advanceTimersByTimeAsync(0);
    applyThemeBackground("frostveil");
    expect(t.fetchBackground).toHaveBeenCalledTimes(2);
    expect(t.properties.has("--theme-background-image-day")).toBe(true);
    applyThemeBackground(undefined);
    expect(t.properties.size).toBe(0);
  });

  it("retries a failed download after 1, 2, 4 and 8 seconds", async () => {
    using t = setup();
    t.fetchBackground
      .mockImplementationOnce(async () => new Response(null, { status: 503 }))
      .mockImplementationOnce(offline)
      .mockImplementationOnce(offline)
      .mockImplementationOnce(offline)
      .mockImplementation(loaded);

    applyThemeBackground("nightfall");
    await vi.advanceTimersByTimeAsync(0);
    for (const [delay, attempts] of [
      [1_000, 1],
      [2_000, 2],
      [4_000, 3],
      [8_000, 4],
    ] as const) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(t.fetchBackground).toHaveBeenCalledTimes(attempts);
      expect(t.properties.has(BACKGROUND)).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(t.fetchBackground).toHaveBeenCalledTimes(5);
    expect(t.properties.get(BACKGROUND)).toMatch(/^url\("blob:/);
  });
});
