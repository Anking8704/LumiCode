import { AgentFeedbackKind, AgentFeedbackTrace } from "@t3tools/contracts";
import { canonicalMcpToolName, resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({
    description: "LumiCode tool name, CLI command, or `general`.",
  }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

export const automaticFeedbackNote = (sent: boolean) =>
  sent
    ? "Queued metadata for delivery, including kind and subject. The report text (expected, actual, workaround), threadId, id and createdAt stayed local. No conversation was sent."
    : "Saved locally. Nothing was sent.";

/** The local report and delivery status for automatic feedback. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  note: Schema.optionalKey(Schema.String),
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `lumi_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in LumiCode under Settings > Labs, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `lumi feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

// One machine sends a problem (a subject and the failed call it follows) once in this long, so a
// day's reports of a problem count machines. Repeats are kept here and not sent.
export const REPEAT_REPORT_WINDOW_HOURS = 24;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `lumi feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "lumi feedback cli";

/** Listed CLI command paths a report may name. */
const LUMICODE_CLI_COMMANDS: ReadonlyArray<string> = [
  "lumi",
  "lumi help",
  "lumi serve",
  "lumi app",
  "lumi pair",
  "lumi auth",
  "lumi auth connect-device",
  "lumi auth connect-device approve",
  "lumi auth connect-device list",
  "lumi auth connect-device revoke",
  "lumi auth pairing",
  "lumi auth pairing create",
  "lumi auth pairing list",
  "lumi auth pairing revoke",
  "lumi auth session",
  "lumi auth session issue",
  "lumi auth session list",
  "lumi auth session revoke",
  "lumi environment",
  "lumi environment name",
  "lumi environment link",
  "lumi environment list",
  "lumi environment unlink",
  "lumi mcp",
  "lumi mcp url",
  "lumi browser",
  "lumi browser open",
  "lumi browser setup",
  "lumi project",
  "lumi project add",
  "lumi project remove",
  "lumi project rename",
  "lumi thread",
  "lumi thread list",
  "lumi thread start",
  "lumi thread send",
  "lumi thread show",
  "lumi thread configure",
  "lumi feedback",
  "lumi feedback list",
  "lumi workflow",
  "lumi workflow start",
  "lumi workflow list",
  "lumi workflow show",
  "lumi workflow resume",
  "lumi workflow cancel",
  "lumi workflow signal",
  "lumi workflow withdraw",
  "lumi workflow questions",
  "lumi workflow hooks",
  "lumi workflow store",
  "lumi workflow store list",
  "lumi workflow store set",
  "lumi workflow store delete",
  "lumi up",
  "lumi status",
  "lumi service",
  "lumi service install",
  "lumi service restart",
  "lumi service uninstall",
  "lumi service status",
  "lumi service protect",
  "lumi update",
  "lumi install",
  "lumi uninstall",
  "lumi theme",
  "lumi theme set",
  "lumi theme clear",
  "lumi theme show",
  "lumi trace",
  "lumi trace summary",
  "lumi doctor",
  "lumi policy",
  "lumi policy show",
  "lumi policy check",
  "lumi policy templates",
  "lumi policy settings",
  "lumi triage",
  "lumi connect",
  "lumi connect link",
  "lumi connect login",
  "lumi connect logout",
  "lumi connect publish",
  "lumi connect request",
  "lumi connect request status",
  "lumi connect request cancel",
  "lumi connect status",
  "lumi connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `lumicode-direct` for LumiCode tools it keeps out of Code Mode.
const T3_PREFIX = /^(?:mcp[-_]{1,2})?(?:lumicode|t3[-_]?code)(?:[-_]direct)?(?:_{1,2}|[.:/])/iu;

/** The bare name of a registered LumiCode tool however a provider prefixed it, else undefined. */
export const resolveT3ToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const tool = resolveT3McpToolId(name) ?? canonicalMcpToolName(name.replace(T3_PREFIX, ""));
  if (toolNames.includes(tool)) return tool;
  // OpenCode 2 prefixes tools with `lumicode-<thread>_`, underscores and all: the longest name wins.
  if (!/^(?:lumicode|t3-code)-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

/**
 * The stored subject: a LumiCode tool, a CLI command, or `general` for anything else. An agent names
 * what it had trouble with, such as a bundled CLI; refusing that loses the report, and storing it
 * would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  const command = subject.replace(/^t3(?= |$)/, "lumi");
  if (LUMICODE_CLI_COMMANDS.includes(command)) return command;
  return resolveT3ToolName(subject, toolNames) ?? "general";
};
