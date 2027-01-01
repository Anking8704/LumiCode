import { describe, expect, it } from "vite-plus/test";
import type { RightPanelSurface } from "../rightPanelStore";
import { clampSplitRatio, resolveSplitPair, singleTabCompanion, splitBounds } from "./splitWorkspace.logic";

const diff = { id: "diff", kind: "diff" } as const;
const browser = { id: "browser:a", kind: "preview", resourceId: "a" } as const;
const agents = { id: "subagents", kind: "subagents" } as const;
const surfaces: readonly RightPanelSurface[] = [browser, agents, diff];

describe("split workspace", () => {
  it("offers a permitted companion from one tab and reuses already open tabs", () => {
    const both = { diffAvailable: true, filesAvailable: true };
    expect(singleTabCompanion([browser], both)).toBe("diff");
    expect(singleTabCompanion([diff], both)).toBe("files");
    expect(singleTabCompanion([diff], { ...both, filesAvailable: false })).toBeNull();
    expect(singleTabCompanion(surfaces, both)).toBeNull();
  });

  it("moves focus without moving panes and replaces only the focused pane on a third tab", () => {
    const initial = resolveSplitPair(surfaces, diff, "thread", null);
    expect(initial).toMatchObject({ activeSlot: 0, partnerId: browser.id });
    const focused = resolveSplitPair(surfaces, browser, "thread", initial);
    expect(focused).toMatchObject({ activeSlot: 1, partnerId: diff.id });
    const replaced = resolveSplitPair(surfaces, agents, "thread", focused);
    expect(replaced).toMatchObject({ activeSlot: 1, partnerId: diff.id });
    expect(resolveSplitPair([agents], agents, "thread", replaced)).toBeNull();
    expect(resolveSplitPair(surfaces, agents, "another", replaced)?.activeSlot).toBe(0);
  });

  it("never mounts two subscribers to the window's preview actions", () => {
    expect(resolveSplitPair([browser, { kind: "preview", id: "browser:b", resourceId: "b" }], browser, null, null)).toBeNull();
  });

  it("respects both pane minima when restoring a ratio on a smaller monitor", () => {
    expect(splitBounds("columns", 380, 600)).toBeNull();
    const bounds = splitBounds("columns", 540, 600)!;
    expect(clampSplitRatio(0.2, bounds) * (540 - 8)).toBeCloseTo(244);
    expect(splitBounds("rows", 380, 600)).not.toBeNull();
  });
});
