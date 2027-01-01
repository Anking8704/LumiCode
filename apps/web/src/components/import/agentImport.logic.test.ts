import { describe, expect, it } from "vite-plus/test";
import {
  AgentSessionSource,
  AGENT_SESSION_SELECTION_LIMIT,
  ProjectId,
  type AgentSessionSummary,
} from "@t3tools/contracts";
import {
  filterSessions, IMPORT_SOURCE_NAMES, importTargets, toggleSession,
} from "./agentImport.logic";
import {
  closeAgentImportDialog, openAgentImportDialog, registerAgentImportHost, useAgentImportDialog,
} from "./agentImportDialogStore";

const project = { id: ProjectId.make("p1"), title: "Studio", workspaceRoot: "/work/studio" };
const other = { id: ProjectId.make("p2"), title: "Other", workspaceRoot: "/work/other" };
const example: AgentSessionSummary = {
  id: "s1", source: "antigravity", title: "改进对话搜索", model: "Gemini",
  cwd: project.workspaceRoot, messageCount: 20, updatedAt: "2026-11-01T12:00:00Z",
  importedThreadId: null, alreadyImported: false,
};
const sessions = [
  example,
  { ...example, id: "s2", source: "codex" as const, cwd: other.workspaceRoot },
  { ...example, id: "s3", cwd: null },
];

describe("conversation import studio", () => {
  it("filters by title, model, source and exact project together", () => {
    expect(filterSessions(sessions, "反重力 GEMINI 搜索", null, project)).toEqual([example]);
    expect(filterSessions(sessions, "other", "codex")).toEqual([sessions[1]]);
    expect(filterSessions(sessions, "", "antigravity")).toHaveLength(2);
    expect(filterSessions(sessions, "", null, { ...project, workspaceRoot: "/work" })).toEqual([]);
    expect(Object.keys(IMPORT_SOURCE_NAMES).sort()).toEqual([...AgentSessionSource.literals].sort());
  });

  it("allows missing directories for explicit targets and groups verified original projects", () => {
    expect(importTargets(sessions, [project,other], project, false)).toEqual(new Map([[project,["s1","s2","s3"]]]));
    expect(importTargets(sessions, [project,other], project, true)).toBeNull();
    expect(importTargets(sessions.slice(0,2), [project,other], project, true)).toEqual(
      new Map([[project,["s1"]],[other,["s2"]]]),
    );
  });

  it("keeps hidden selections and enforces the same batch limit as the contract", () => {
    const first = toggleSession(new Set(), "s1");
    const second = toggleSession(first, "s2");
    expect([...first]).toEqual(["s1"]);
    expect([...toggleSession(second, "s1")]).toEqual(["s2"]);
    const full = new Set(Array.from({ length: AGENT_SESSION_SELECTION_LIMIT }, (_, i) => String(i)));
    expect(toggleSession(full, "extra").size).toBe(AGENT_SESSION_SELECTION_LIMIT);
    expect(toggleSession(full, "0").size).toBe(AGENT_SESSION_SELECTION_LIMIT - 1);
  });

  it("opens with the requested project and source and releases the global host", () => {
    const release = registerAgentImportHost();
    try {
      openAgentImportDialog({ projectId: project.id, initialSource: "codebuddy" });
      expect(useAgentImportDialog.getState()).toMatchObject({
        hosts: 1, request: { projectId: project.id, initialSource: "codebuddy" },
      });
    } finally {
      closeAgentImportDialog();
      release();
    }
    expect(useAgentImportDialog.getState()).toMatchObject({ request: null, hosts: 0 });
  });
});
