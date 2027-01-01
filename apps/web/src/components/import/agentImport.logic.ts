import {
  AGENT_SESSION_SELECTION_LIMIT,
  type AgentSessionSource,
  type AgentSessionSummary,
  type ProjectId,
} from "@t3tools/contracts";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";

export const IMPORT_SOURCE_NAMES: Record<AgentSessionSource, string> = {
  codex: "Codex",
  claudeAgent: "Claude Code",
  antigravity: "反重力 Antigravity",
  codebuddy: "CodeBuddy",
  cursor: "Cursor",
  geminiCli: "Gemini CLI",
  opencode: "OpenCode",
  pi: "Pi",
  customFile: "本地文件",
};

export const IMPORT_SOURCES = (Object.keys(IMPORT_SOURCE_NAMES) as AgentSessionSource[]).filter(
  (source) => source !== "customFile",
);

export interface ImportProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
}

export function sameWorkspace(cwd: string | null, project: ImportProject | undefined) {
  return Boolean(cwd && project &&
    normalizeProjectPathForComparison(cwd) === normalizeProjectPathForComparison(project.workspaceRoot));
}

export function filterSessions(
  sessions: readonly AgentSessionSummary[],
  query: string,
  source: AgentSessionSource | null,
  project?: ImportProject,
) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return sessions.filter((session) => {
    if (source && session.source !== source) return false;
    if (project && !sameWorkspace(session.cwd, project)) return false;
    if (!words.length) return true;
    const text = [session.title, session.model, session.cwd, IMPORT_SOURCE_NAMES[session.source]]
      .join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function toggleSession(selected: ReadonlySet<string>, id: string) {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else if (next.size < AGENT_SESSION_SELECTION_LIMIT) next.add(id);
  return next;
}

export function importTargets(
  selected: readonly AgentSessionSummary[],
  projects: readonly ImportProject[],
  target: ImportProject | undefined,
  original: boolean,
) {
  const groups = new Map<ImportProject, string[]>();
  for (const session of selected) {
    const project = original ? projects.find((entry) => sameWorkspace(session.cwd, entry)) : target;
    if (!project) return null;
    const ids = groups.get(project) ?? [];
    ids.push(session.id);
    groups.set(project, ids);
  }
  return groups;
}
