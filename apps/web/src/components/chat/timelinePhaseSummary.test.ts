import { describe, expect, it } from "vite-plus/test";
import type { WorkLogEntry } from "../../session-logic";
import { summarizeTimelinePhases } from "./timelinePhaseSummary";

function entry(id: string, fields: Partial<WorkLogEntry>): WorkLogEntry {
  return { id, createdAt: "2026-01-01T00:00:00Z", label: id, tone: "tool", ...fields };
}

describe("timeline phase summary", () => {
  it("keeps an earlier failure visible while a later check runs, without summing overlap", () => {
    const result = summarizeTimelinePhases([
      entry("a", { command: "npm test", itemType: "command_execution", toolLifecycleStatus: "failed" }),
      entry("b", { itemType: "reasoning", detail: "exit code 1", createdAt: "invalid" }),
      entry("c", { command: "pnpm lint", itemType: "command_execution", createdAt: "2026-01-01T00:00:03Z", toolLifecycleStatus: "inProgress" }),
    ], undefined, "c");
    expect(result.phases).toEqual([
      { kind: "verify", count: 2, running: true, stopped: false, failed: true },
    ]);
    expect(result.durationMs).toBe(3000);
  });

  it("deduplicates absolute and relative Windows paths but retains distinct same-name files", () => {
    const result = summarizeTimelinePhases([
      entry("read", { requestKind: "file-read", changedFiles: ["src/index.ts", "lib/index.ts"] }),
      entry("edit", { itemType: "file_change", changedFiles: ["C:\\Repo\\src\\Index.ts", "app.ts", "data:image/png;base64,AAAA"] }),
    ], "C:\\Repo");
    expect(result.files).toEqual(["C:\\Repo\\src\\Index.ts", "C:\\Repo\\lib\\index.ts", "C:\\Repo\\app.ts"]);
    expect(result.phases.map((phase) => phase.kind)).toEqual(["read", "edit"]);
    expect(result.durationMs).toBeNull();
  });
});
