import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const AgentSessionSource = Schema.Literals(["claudeAgent", "codex", "pi", "antigravity", "codebuddy", "cursor", "geminiCli", "opencode", "customFile"]);
export type AgentSessionSource = typeof AgentSessionSource.Type;

export const AgentSessionImportSource = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
  filePath: TrimmedNonEmptyString,
  size: NonNegativeInt,
  mtimeMs: Schema.NullOr(Schema.Number),
  device: Schema.Number,
  // A decimal string keeps file IDs above 2^53 (common on NTFS) exact. Older
  // records stored a number.
  inode: Schema.NullOr(Schema.Union([Schema.String, Schema.Number])),
  birthtimeMs: Schema.NullOr(Schema.Number),
});
export type AgentSessionImportSource = typeof AgentSessionImportSource.Type;

export const AgentSessionScanInput = Schema.Struct({});
export type AgentSessionScanInput = typeof AgentSessionScanInput.Type;

export const AgentSessionProjectGit = Schema.Struct({
  remoteKey: Schema.NullOr(Schema.String),
  repository: Schema.NullOr(Schema.String),
});
export type AgentSessionProjectGit = typeof AgentSessionProjectGit.Type;

export const AgentSessionProjectCandidate = Schema.Struct({
  path: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  projectId: Schema.optional(ProjectId),
  sources: Schema.Array(AgentSessionSource),
  threadCount: NonNegativeInt,
  lastActiveAt: Schema.NullOr(IsoDateTime),
  alreadyImported: Schema.Boolean,
  git: Schema.optionalKey(Schema.NullOr(AgentSessionProjectGit)),
});
export type AgentSessionProjectCandidate = typeof AgentSessionProjectCandidate.Type;

export const AgentSessionScanResult = Schema.Struct({
  candidates: Schema.Array(AgentSessionProjectCandidate),
  scannedAt: IsoDateTime,
  truncated: Schema.optional(Schema.Boolean),
});
export type AgentSessionScanResult = typeof AgentSessionScanResult.Type;

export const AgentSessionImportInput = Schema.Struct({
  projectId: ProjectId,
  expectedWorkspaceRoot: Schema.optional(TrimmedNonEmptyString),
});
export type AgentSessionImportInput = typeof AgentSessionImportInput.Type;

export class AgentSessionImportProjectNotFoundError extends Schema.TaggedError<AgentSessionImportProjectNotFoundError>()(
  "AgentSessionImportProjectNotFoundError",
  { projectId: ProjectId },
) {
  override get message(): string {
    return `Project '${this.projectId}' does not exist.`;
  }
}

export class AgentSessionImportProjectChangedError extends Schema.TaggedError<AgentSessionImportProjectChangedError>()(
  "AgentSessionImportProjectChangedError",
  { projectId: ProjectId },
) {
  override get message(): string {
    return `Project '${this.projectId}' changed directories. Scan for projects again before importing history.`;
  }
}

export const AgentSessionImportResult = Schema.Struct({
  importedCount: NonNegativeInt,
  skippedCount: NonNegativeInt,
});
export type AgentSessionImportResult = typeof AgentSessionImportResult.Type;

export class AgentSessionScanError extends Schema.TaggedError<AgentSessionScanError>()(
  "AgentSessionScanError",
  {
    operation: Schema.Literals(["read-settings", "read-projects"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to scan agent sessions during ${this.operation}.`;
  }
}

const SessionHandle = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
export const AGENT_SESSION_SELECTION_LIMIT = 100;

export const AgentSessionSummary = Schema.Struct({
  id: SessionHandle,
  source: AgentSessionSource,
  title: TrimmedNonEmptyString,
  model: Schema.NullOr(Schema.String),
  cwd: Schema.NullOr(Schema.String),
  messageCount: NonNegativeInt,
  updatedAt: IsoDateTime,
  importedThreadId: Schema.NullOr(ThreadId),
  alreadyImported: Schema.Boolean,
});
export type AgentSessionSummary = typeof AgentSessionSummary.Type;

// Handles are issued by the server. Only explicit path inspection accepts a filesystem path.
export const AgentSessionBrowseInput = Schema.Struct({
  source: Schema.optionalKey(AgentSessionSource),
  cursor: Schema.optionalKey(SessionHandle),
});
export type AgentSessionBrowseInput = typeof AgentSessionBrowseInput.Type;

export const AgentSessionBrowseResult = Schema.Struct({
  sessions: Schema.Array(AgentSessionSummary),
  nextCursor: Schema.NullOr(SessionHandle),
  truncated: Schema.Boolean,
  skippedCount: NonNegativeInt,
});
export type AgentSessionBrowseResult = typeof AgentSessionBrowseResult.Type;

export const AgentSessionInspectPathInput = Schema.Struct({
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
});
export type AgentSessionInspectPathInput = typeof AgentSessionInspectPathInput.Type;
export const AgentSessionInspectPathResult = AgentSessionBrowseResult;
export type AgentSessionInspectPathResult = typeof AgentSessionInspectPathResult.Type;

export const AgentSessionPreviewInput = Schema.Struct({ id: SessionHandle });
export type AgentSessionPreviewInput = typeof AgentSessionPreviewInput.Type;
export const AgentSessionPreviewResult = Schema.Struct({
  available: Schema.Boolean,
  messages: Schema.Array(Schema.Struct({
    role: Schema.Literals(["user", "assistant"]),
    text: Schema.String,
    createdAt: IsoDateTime,
    clipped: Schema.Boolean,
  })),
  omittedMessageCount: NonNegativeInt,
});
export type AgentSessionPreviewResult = typeof AgentSessionPreviewResult.Type;

export const AgentSessionImportSelectedInput = Schema.Struct({
  ...AgentSessionImportInput.fields,
  ids: Schema.Array(SessionHandle).check(Schema.isMinLength(1), Schema.isMaxLength(AGENT_SESSION_SELECTION_LIMIT)),
  workspace: Schema.optionalKey(Schema.Literals(["project", "original"])),
});
export type AgentSessionImportSelectedInput = typeof AgentSessionImportSelectedInput.Type;

export const AgentSessionImportSelectedResult = Schema.Struct({
  ...AgentSessionImportResult.fields,
  threadIds: Schema.Array(ThreadId),
  skippedIds: Schema.Array(SessionHandle),
  updatedCount: NonNegativeInt,
});
export type AgentSessionImportSelectedResult = typeof AgentSessionImportSelectedResult.Type;
