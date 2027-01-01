import { describe, expect, it } from "vite-plus/test";

import {
  scheduledClock,
  scheduledRunDuration,
  scheduledTaskOverview,
  validateScheduledTasksSearch,
} from "./scheduledTasksSettings.logic";

describe("scheduled task studio", () => {
  it("uses the nearest enabled trigger and counts only terminal results in the last day", () => {
    const now = Date.parse("2026-10-01T12:00:00.000Z");
    const task = {
      enabled: true,
      title: "lint",
      nextRunAt: "2026-10-01T12:30:00.000Z",
      lastRunAt: "2026-10-01T09:00:00.000Z",
      lastRunStatus: "succeeded" as const,
    };
    expect(scheduledTaskOverview([
      task,
      { ...task, title: "blocked", blockedByPolicy: "policy", nextRunAt: task.lastRunAt, lastRunAt: null },
      { ...task, enabled: false, nextRunAt: task.lastRunAt, lastRunStatus: "failed" },
      { ...task, lastRunAt: "2026-09-30T11:59:59.999Z" },
      { ...task, lastRunQueued: true },
      { ...task, title: "deploy", lastRunInProgress: true, nextRunAt: "2026-10-01T12:05:00.000Z" },
    ], now)).toEqual({
      enabled: 5, paused: 1, succeeded: 1, failed: 1,
      next: { title: "deploy", at: now + 300_000 },
    });
    expect(scheduledTaskOverview([], now).next).toBeNull();
  });

  it("rounds remaining time up and never fabricates missing or negative durations", () => {
    expect(scheduledClock(1)).toBe("00:00:01");
    expect(scheduledClock(90_061_000)).toBe("25:01:01");
    const start = "2026-10-01T12:00:00.000Z";
    const end = "2026-10-01T12:02:03.000Z";
    expect(scheduledRunDuration(start, end)).toBe("00:02:03");
    expect(scheduledRunDuration(end, start)).toBeNull();
    expect(scheduledRunDuration(start, undefined)).toBeNull();
  });

  it("preserves an opaque playbook key and strips draft fields from the route", () => {
    expect(validateScheduledTasksSearch({ playbook: "draft-id", prompt: "private" }))
      .toEqual({ playbook: "draft-id" });
    expect(validateScheduledTasksSearch({})).toEqual({});
  });
});
