import { describe, expect, it } from "vite-plus/test";
import { ClientSettingsSchema } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import {
  canHibernatePreview,
  createTimelineCache,
  onReleaseIdleMemory,
  releaseIdleMemory,
  resolveMemoryBudget,
} from "./memoryBudget";

describe("memory budgets", () => {
  it("defaults older settings to automatic and tightens each cache on small hosts or pressure", () => {
    const decode = Schema.decodeSync(ClientSettingsSchema);
    expect(decode({}).memoryBudgetProfile).toBe("auto");
    for (const profile of ["auto", "fast", "saver"] as const) {
      expect(decode({ memoryBudgetProfile: profile }).memoryBudgetProfile).toBe(profile);
      const [normal, elevated, severe] = (["none", "elevated", "severe"] as const).map((level) => resolveMemoryBudget(profile, level));
      expect(normal!.timelineBytes).toBeGreaterThan(elevated!.timelineBytes);
      expect(elevated!.timelineBytes).toBeGreaterThan(severe!.timelineBytes);
      expect(severe!.terminal.maxBytes).toBeLessThan(normal!.terminal.maxBytes);
      expect(severe!.snapshotIdleMs).toBeLessThan(normal!.snapshotIdleMs);
      expect(elevated!.workerLimit).toBe(2);
      expect(severe!).toMatchObject({ workerLimit: 1, workerIdleMs: 20_000 });
    }
    expect(resolveMemoryBudget("auto", "none", 16 * 1024 ** 3)).toEqual(resolveMemoryBudget("saver", "none"));
    expect(resolveMemoryBudget("auto", "none", 32 * 1024 ** 3).hiddenDrawers).toBe(6);
    expect(resolveMemoryBudget("fast", "none").hiddenDrawers).toBe(10);
    expect(resolveMemoryBudget("saver", "severe").hiddenDrawers).toBe(1);
  });

  it("evicts a large idle transcript before small ones, keeping the current and popped-out threads", () => {
    const cache = createTimelineCache();
    const budget = { ...resolveMemoryBudget("fast", "none"), timelineBytes: 1500 };
    const shown = (key: string) => key === "popout";
    cache.remember("popout", ["keep"], budget, shown);
    cache.remember("small", ["tiny"], budget, shown);
    cache.remember("large", [{ message: { text: "x".repeat(2000) } }], budget, shown);
    cache.remember("active", ["keep"], budget, shown);
    expect(cache.get("large")).toBeUndefined();
    expect(cache.get("small")).toEqual(["tiny"]);
    expect(cache.trim(budget, (key) => shown(key) || key === "active", true)).toBe(1);
    expect(cache.get("active")).toEqual(["keep"]);
    expect(cache.get("popout")).toEqual(["keep"]);
  });

  it("coalesces releases, counts only actual work, and isolates a failed participant", async () => {
    const off = [
      onReleaseIdleMemory("timelines", () => 3),
      onReleaseIdleMemory("workers", () => 0),
      onReleaseIdleMemory("previews", async () => 1),
      onReleaseIdleMemory("buffers", () => { throw new Error("detached"); }),
    ];
    try {
      const first = releaseIdleMemory();
      expect(releaseIdleMemory()).toBe(first);
      expect(await first).toMatchObject({ total: 4, incomplete: true, counts: { timelines: 3, workers: 0, previews: 1 } });
    } finally {
      for (const dispose of off) dispose();
    }
    expect((await releaseIdleMemory()).total).toBe(0);
  });

  it("protects each live guest activity even after prolonged invisibility", () => {
    const idle = { idleMs: 180_001, thresholdMs: 180_000, visible: false, automated: false, activity: false,
      recording: false, playing: false, loading: false, pictureInPicture: false };
    expect(canHibernatePreview(idle)).toBe(true);
    expect(canHibernatePreview({ ...idle, thresholdMs: null })).toBe(false);
    expect(canHibernatePreview({ ...idle, idleMs: 29_999, thresholdMs: 30_000 })).toBe(false);
    for (const guard of ["visible", "automated", "activity", "recording", "playing", "loading", "pictureInPicture"]) {
      expect(canHibernatePreview({ ...idle, [guard]: true })).toBe(false);
    }
  });
});
