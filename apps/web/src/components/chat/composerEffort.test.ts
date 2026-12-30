import { describe, expect, it } from "vite-plus/test";
import { effortChoices, effortPosition, effortSliderChoices } from "./composerEffort";

describe("composer effort choices", () => {
  const states = { on: "开", off: "关" };
  it("keeps the provider order, full help and ids, excluding prompt-only levels", () => {
    const options = [
      { id: "low", label: "Low" },
      { id: "hi", label: "Extra High", description: "More reasoning", isDefault: true },
      { id: "ultrathink", label: "Ultrathink" },
    ];
    const control = {
      id: "custom",
      label: "Thinking",
      type: "select" as const,
      role: "reasoning" as const,
      options,
      promptInjectedValues: ["ultrathink"],
    };
    const rows = effortChoices(control, "hi", states);
    expect(rows.map((row) => [row.value, row.selected, row.tabStop])).toEqual([
      ["low", false, false],
      ["hi", true, true],
    ]);
    expect(effortSliderChoices(rows).map((row) => row.level)).toEqual(["low", "xhigh"]);
    expect(rows[1]).toMatchObject(options[1]!);
    expect(
      effortChoices(control, "ultrathink", states).map((row) => [row.selected, row.tabStop]),
    ).toEqual([
      [false, true],
      [false, false],
    ]);
  });

  it("preserves boolean values and localizes their labels", () => {
    const choices = effortChoices(
      { type: "boolean", id: "thinking", label: "Thinking", currentValue: false },
      null,
      states,
    );
    expect(effortSliderChoices(choices).map((row) => [row.value, row.level])).toEqual([
      [false, "off"],
      [true, "high"],
    ]);
    expect(choices.map((row) => [row.label, row.value, row.selected])).toEqual([
      ["开", true, false],
      ["关", false, true],
    ]);
  });

  it("keeps named tiers and spreads provider-specific levels across the slider", () => {
    const tiers = (ids: string[]) =>
      effortSliderChoices(
        effortChoices(
          {
            type: "select",
            id: "effort",
            label: "Effort",
            options: ids.map((id) => ({ id, label: id })),
          },
          null,
          states,
        ),
      ).map((choice) => choice.level);
    expect(
      tiers(["Minimal", "Low", "Medium", "High", "extra_high", "Max", "Ultra", "Persistent"]),
    ).toEqual(["off", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]);
    expect(tiers(["high", "low", "none"])).toEqual(["off", "low", "high"]);
    for (let count = 2; count <= 7; count++) {
      const levels = tiers(Array.from({ length: count }, (_, i) => String(i)));
      expect(levels[0]).toBe("low");
      expect(levels.at(-1)).toBe("persistent");
      expect(new Set(levels).size).toBe(count);
    }
  });

  it("clamps captured drags and snaps to the nearest available level", () => {
    expect(effortPosition(-30, 240, 7)).toEqual({ fraction: 0, index: 0 });
    expect(effortPosition(270, 240, 7)).toEqual({ fraction: 1, index: 6 });
    expect(effortPosition(120, 240, 7)).toEqual({ fraction: 0.5, index: 3 });
    expect(effortPosition(119, 240, 2).index).toBe(0);
    expect(effortPosition(121, 240, 2).index).toBe(1);
    expect(effortPosition(160, 240, 5).index).toBe(3);
  });
});
