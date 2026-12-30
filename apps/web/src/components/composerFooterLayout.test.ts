import { describe, expect, it } from "vite-plus/test";
import { resolveRestingComposerControlsLayout } from "./composerFooterLayout";

describe("progressive composer controls", () => {
  const measurement = {
    gap: 4,
    naturalFixedWidth: 140,
    minimumFixedWidth: 80,
    blockWidths: [80, 140],
    iconOnlyBlockWidths: [40, 60],
    overflowWidth: 24,
  };

  it("keeps the effort suffix visible while the model name can shrink", () => {
    const input = { ...measurement, effortWidth: 160 };
    expect(resolveRestingComposerControlsLayout({ ...input, hostWidth: 268 }).showEffort).toBe(
      true,
    );
    expect(resolveRestingComposerControlsLayout({ ...input, hostWidth: 267 })).toMatchObject({
      showEffort: false,
      iconOnlyCount: 2,
      hiddenCount: 0,
      visible: true,
    });
  });

  it("settles through fractional label-width changes at each threshold", () => {
    for (const hostWidth of [368, 288, 248]) {
      let previous = resolveRestingComposerControlsLayout({ ...measurement, hostWidth });
      for (let index = 0; index < 10; index += 1) {
        const next = resolveRestingComposerControlsLayout({
          ...measurement,
          hostWidth,
          previous,
          naturalFixedWidth: 140 + (index % 2) * 0.5,
        });
        if (index > 1) expect(next).toEqual(previous);
        previous = next;
      }
    }
  });
});
