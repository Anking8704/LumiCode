import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  memoryWithPreviewGuests,
  physicalMemoryPercent,
  formatCpuPercent,
  formatCpuTime,
  formatDurationMicros,
  formatDurationSeconds,
} from "./ResourceTelemetryDiagnostics.logic";

const runtime = vi.hoisted(() => ({ formattingLocale: "en" as string | undefined }));
vi.mock("../../i18n/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../i18n/runtime")>()),
  getFormattingLocale: () => runtime.formattingLocale,
}));

afterEach(() => {
  runtime.formattingLocale = "en";
});

describe("memory readings", () => {
  it("moves guest RSS exactly once and rejects foreign PID tables", () => {
    const summary = { main: 100, server: 30, agents: 40, renderer: 150, preview: 0, totalBytes: 320 };
    const processes = [
      { identity: { pid: 4, startTimeMs: 1 }, category: "electron-main", residentBytes: 100 },
      { identity: { pid: 5, startTimeMs: 2 }, category: "electron-renderer", residentBytes: 65 },
    ] as const;
    expect(memoryWithPreviewGuests(summary, processes, { mainPid: 4, guests: [5, 5] }))
      .toEqual({ ...summary, renderer: 85, preview: 65 });
    expect(memoryWithPreviewGuests(summary, processes, { mainPid: 1, guests: [5] })).toBe(summary);
    expect(physicalMemoryPercent({ availableMemoryBytes: 2, totalMemoryBytes: 16 })).toBe(88);
    expect(physicalMemoryPercent(undefined)).toBeNull();
  });
});

describe("formatCpuPercent", () => {
  it("uses the app language's decimal separator", () => {
    runtime.formattingLocale = "de";
    expect(formatCpuPercent(12.34)).toBe("12,3");
  });

  it("keeps toFixed rounding and skips digit grouping", () => {
    expect(formatCpuPercent(0.15)).toBe((0.15).toFixed(1));
    expect(formatCpuPercent(1234.56)).toBe("1234.6");
  });
});

describe("formatCpuTime", () => {
  it("uses the app language's decimal separator", () => {
    runtime.formattingLocale = "de";
    expect(formatCpuTime(1.5)).toBe("1,50s");
    expect(formatCpuTime(150)).toBe("2,50m");
  });

  it("drops whole-number decimals and picks the unit after rounding", () => {
    expect(formatCpuTime(12)).toBe("12s");
    expect(formatCpuTime(59.97)).toBe("1m");
    expect(formatCpuTime(5_400)).toBe("1.50h");
  });
});

describe("duration formatters", () => {
  it("uses the app language's decimal separator", () => {
    runtime.formattingLocale = "de";
    expect(formatDurationMicros(1_500)).toBe("1,50 ms");
    expect(formatDurationSeconds(2.25)).toBe("2,25");
  });

  it("drops whole-number decimals", () => {
    expect(formatDurationMicros(2_000)).toBe("2 ms");
    expect(formatDurationMicros(1_999_999)).toBe("2 s");
  });
});
