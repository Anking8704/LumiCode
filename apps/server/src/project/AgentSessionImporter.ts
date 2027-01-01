import {
  DEFAULT_MODEL,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  isRuntimeModeAbove,
  AgentSessionImportProjectChangedError,
  AgentSessionImportProjectNotFoundError,
  AgentSessionScanError,
  AgentSessionSource,
  EventId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type AgentSessionImportSelectedInput,
  type AgentSessionImportSelectedResult,
  ThreadId,
  TurnItemId,
  type AgentSessionImportInput,
  type AgentSessionImportResult,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Semaphore from "effect/Semaphore";
import { sessionDigest } from "./ExternalAgentTranscriptParsers.ts";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ImportedHistory from "../orchestration-v2/importedHistory.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionMaintenance from "../orchestration-v2/ProjectionMaintenance.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as ProviderSessionRuntime from "../persistence/ProviderSessionRuntime.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentSessionScanner from "./AgentSessionScanner.ts";
import * as ProjectService from "./ProjectService.ts";

const isProjectionStoreThreadNotFoundError = Schema.is(
  ProjectionStore.ProjectionStoreThreadNotFoundError,
);

const IMPORT_EVENT_PREFIX = "agent-session-import:v2";
const CLAUDE_SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class AgentSessionUnresumableSessionError extends Schema.TaggedError<AgentSessionUnresumableSessionError>()(
  "AgentSessionUnresumableSessionError",
  {
    source: AgentSessionSource,
    providerSessionId: Schema.String,
  },
) {
  override get message(): string {
    return `Session '${this.providerSessionId}' from '${this.source}' cannot be resumed.`;
  }
}

class AgentSessionThreadProjectConflictError extends Schema.TaggedError<AgentSessionThreadProjectConflictError>()(
  "AgentSessionThreadProjectConflictError",
  {
    threadId: ThreadId,
    expectedProjectId: ProjectId,
    actualProjectId: ProjectId,
  },
) {
  override get message(): string {
    return `Imported thread '${this.threadId}' belongs to project '${this.actualProjectId}', not '${this.expectedProjectId}'.`;
  }
}

class AgentSessionThreadModifiedError extends Schema.TaggedError<AgentSessionThreadModifiedError>()(
  "AgentSessionThreadModifiedError",
  { threadId: ThreadId },
) {
  override get message(): string {
    return `Imported thread '${this.threadId}' already contains non-imported activity.`;
  }
}

// ACP imports read the history while holding the session-mutation lock, and an agent can
// leave session/resume or initialize unanswered. Longer than session/load's own deadline.
const NATIVE_HISTORY_READ_TIMEOUT = "2 minutes";

/**
 * Whether a thread bound to a native session still lacks its native history.
 * Once a turn has run, the native session also holds that turn's messages, so
 * its history can no longer be imported as run-less items.
 */
export function isNativeHistoryPending(input: {
  readonly historyOrigin: OrchestrationV2AppThread["historyOrigin"];
  readonly hasRun: boolean;
}): boolean {
  return input.historyOrigin !== "v1_import" && !input.hasRun;
}

function dateTime(value: string): DateTime.Utc {
  return DateTime.makeUnsafe(value);
}

const messageEvents = (input: {
  readonly threadId: ThreadId;
  readonly index: number;
  readonly message: ImportedHistory.ImportedHistoryMessage;
}) => ImportedHistory.importedMessageEvents({ prefix: IMPORT_EVENT_PREFIX, ...input });

function historyNoticeEvent(input: {
  readonly threadId: ThreadId;
  readonly at: DateTime.Utc;
  readonly omittedMessageCount: number;
}): OrchestrationV2DomainEvent {
  const { threadId, at, omittedMessageCount } = input;
  return {
    id: EventId.make(AgentSessionScanner.HISTORY_NOTICE_PREFIX + threadId),
    type: "turn-item.updated",
    threadId,
    occurredAt: at,
    payload: {
      id: TurnItemId.make(AgentSessionScanner.HISTORY_NOTICE_PREFIX + threadId),
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
      type: "system_notice",
      message: omittedMessageCount === 0
        ? AgentSessionScanner.RESTORED_HISTORY_NOTICE
        : `${omittedMessageCount} earlier ${omittedMessageCount === 1 ? "message was" : "messages were"} not imported. This thread keeps the first user message and the most recent history. The original session transcript is unchanged.`,
    },
  };
}

type HistoryEntry = { readonly role: string; readonly text: string };
const sameMessage = (left: HistoryEntry, right: HistoryEntry | undefined) =>
  right !== undefined && left.role === right.role && left.text === right.text;

function matchesTruncatedWindow(
  stored: readonly HistoryEntry[],
  full: readonly HistoryEntry[],
  notice: string | undefined,
) {
  const first = stored[0];
  if (!first || first.role !== "user" || stored.length < 2 || stored.length >= full.length ||
      !sameMessage(first, full.find((message) => message.role === "user"))) return false;
  // A transcript may have grown since the capped import. The old notice locates the
  // original tail even when newer turns now follow it.
  const omitted = notice === undefined ? undefined : /^(\d+) earlier /.exec(notice)?.[1];
  const offset = omitted === undefined ? full.length - stored.length : Number(omitted);
  return offset > 0 && stored.length + offset <= full.length &&
    stored.every((message, index) => index === 0 || sameMessage(message, full[index + offset]));
}

const make = Effect.gen(function* () {
  const scanner = yield* AgentSessionScanner.AgentSessionScanner;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projects = yield* ProjectService.ProjectService;
  const eventSink = yield* EventSink.EventSinkV2;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const runtimes = yield* ProviderSessionRuntime.ProviderSessionRuntimeRepository;
  const registry = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const threadCommands = yield* ThreadCommandExecutor.ThreadCommandExecutor;
  const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const ceiling = settingsService.managedPolicy?.limits?.maxRuntimeMode;
  const importThreads = Effect.fn("importAgentThreadsV2")(function* (
    input: AgentSessionImportInput | AgentSessionImportSelectedInput,
  ) {
    const project = yield* projects.getById(input.projectId).pipe(
      Effect.mapError((cause) => new AgentSessionScanError({ operation: "read-projects", cause })),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(new AgentSessionImportProjectNotFoundError({ projectId: input.projectId })),
          onSome: Effect.succeed,
        }),
      ),
    );
    if (
      input.expectedWorkspaceRoot !== undefined &&
      normalizeProjectPathForComparison(project.workspaceRoot) !==
        normalizeProjectPathForComparison(input.expectedWorkspaceRoot)
    ) {
      return yield* new AgentSessionImportProjectChangedError({ projectId: input.projectId });
    }
    // Imports run in full access, except under a policy ceiling: then in the project's default,
    // which the policy keeps under it, so imported threads never sit above the ceiling.
    const runtimeMode =
      ceiling === undefined
        ? DEFAULT_RUNTIME_MODE
        : yield* settingsService.getSettings.pipe(
            Effect.mapError(
              (cause) => new AgentSessionScanError({ operation: "read-settings", cause }),
            ),
            Effect.map((settings) => {
              const mode = resolveProjectSettings(settings, input.projectId, project).settings
                .defaultRuntimeMode;
              return isRuntimeModeAbove(mode, ceiling) ? ceiling : mode;
            }),
          );
    const selected = "ids" in input ? input : null;
    const settings = selected ? yield* settingsService.getSettings.pipe(
      Effect.mapError(cause => new AgentSessionScanError({operation:"read-settings", cause})),
    ) : null;
    const configured = settings && resolveProjectSettings(settings, input.projectId, project).settings.defaultModelSelection;
    const enabled = (id:ProviderInstanceId) => !settings || resolveProjectProviderInstanceEnabled(settings, input.projectId,id);
    const fallbackInstance = configured && enabled(configured.instanceId) ? configured.instanceId :
      ["codex","claudeAgent",...Object.keys(settings?.providerInstances ?? {})].map(id=>ProviderInstanceId.make(id)).find(enabled) ?? ProviderInstanceId.make("codex");
    const fallbackDriver = settings?.providerInstances[fallbackInstance]?.driver ?? ProviderDriverKind.make(fallbackInstance);
    const fallbackModel = configured?.instanceId === fallbackInstance ? configured.model : DEFAULT_MODEL_BY_PROVIDER[fallbackDriver] ?? DEFAULT_MODEL;
    const runtimeRows = yield* runtimes
      .list()
      .pipe(
        Effect.mapError(
          (cause) => new AgentSessionScanError({ operation: "read-projects", cause }),
        ),
      );
    // Rebuild at commit time. The user may have browsed both entry points before importing either.
    const importedSources = AgentSessionScanner.makeImportedTranscriptIndex(runtimeRows);
    // The thread's project owns its transcripts: a linked worktree import records the worktree as cwd.
    // A deleted thread's transcripts are not imported any more, so the scan reads them again.
    const completedSources = selected ? [] : (yield* Effect.forEach(runtimeRows, (runtime) => {
      const imported = AgentSessionScanner.decodeImportedTranscriptPayload(
        runtime.runtimePayload,
      ).pipe(Option.flatMapNullishOr((payload) => payload.importedTranscripts));
      if (Option.isNone(imported) || imported.value.length === 0) return Effect.succeed([]);
      return orchestrator.getThreadRecords(runtime.threadId, []).pipe(
        Effect.map(({ thread }) =>
          thread.projectId === input.projectId && thread.deletedAt === null ? imported.value : [],
        ),
        Effect.catch((cause) =>
          isProjectionStoreThreadNotFoundError(cause.cause)
            ? Effect.succeed([])
            : Effect.fail(new AgentSessionScanError({ operation: "read-projects", cause })),
        ),
      );
    })).flat();
    const skippedIds: string[] = [];
    let updatedCount = 0;
    const outcomes: Stream.Stream<AgentSessionScanner.AgentSessionRecentThread,AgentSessionScanError> = selected
      ? Stream.fromIteratorSucceed(new Set(selected.ids).values(),1).pipe(
          Stream.mapEffect(id => scanner.selectedThread(id).pipe(Effect.map(item => {
            if (!item || item.thread.omittedMessageCount > 0 || (selected.workspace==="original" && (!item.selection?.cwd ||
              normalizeProjectPathForComparison(item.selection.cwd)!==normalizeProjectPathForComparison(project.workspaceRoot)))) {
              skippedIds.push(id);
              return {_tag:"Skipped" as const};
            }
            return item;
          }))))
      : scanner.recentThreads(project.workspaceRoot, completedSources);
    const importedThreadIds = new Set<ThreadId>();
    let importedCount = 0;
    let skippedCount = 0;

    yield* Stream.runForEach(outcomes, (outcome) =>
      Effect.gen(function* () {
        if (outcome._tag === "Skipped") {
          skippedCount += 1;
          return;
        }
        const source = outcome.source;
        const sessionId = source.providerInstanceId === "customFile"
          ? sessionDigest(AgentSessionScanner.transcriptFileKey(source))
          : /^[a-zA-Z0-9_-]{1,160}$/.test(source.providerSessionId) || !selected
            ? source.providerSessionId
            : sessionDigest(source.providerSessionId);
        const threadId = importedSources.find(source)?.threadId ??
          ThreadId.make(`import:${source.providerInstanceId}:${sessionId}`);
        if (outcome._tag === "AlreadyImported") {
          importedThreadIds.add(threadId);
          return;
        }
        if (outcome._tag === "Duplicate") {
          if (importedThreadIds.has(threadId)) {
            yield* runtimes.recordImportedTranscript({ threadId, source }).pipe(Effect.ignore);
          }
          return;
        }

        const imported = yield* Effect.gen(function* () {
          const thread = outcome.thread;
          if (
            !selected && thread.source === "claudeAgent" &&
            !CLAUDE_SESSION_ID_PATTERN.test(thread.providerSessionId)
          ) {
            return yield* new AgentSessionUnresumableSessionError({
              source: thread.source,
              providerSessionId: thread.providerSessionId,
            });
          }
          const instance = settings?.providerInstances[thread.providerInstanceId];
          const validId = thread.source === "claudeAgent" || thread.source === "antigravity" || thread.source === "codebuddy"
            ? CLAUDE_SESSION_ID_PATTERN.test(thread.providerSessionId)
            : /^[a-zA-Z0-9_-]{1,160}$/.test(thread.providerSessionId);
          const matchesInstance =
            instance?.driver === thread.source ||
            (!instance && thread.providerInstanceId === thread.source) ||
            (thread.source === "codebuddy" &&
              (instance?.driver === "acpRegistry" || instance?.driver.toLowerCase() === "workbuddy"));
          const native =
            source.providerInstanceId !== "customFile" &&
            (!selected ||
              (outcome.selection?.native === true && validId && matchesInstance &&
                ["codex", "claudeAgent", "pi", "antigravity", "codebuddy"].includes(thread.source) &&
                enabled(thread.providerInstanceId)));
          const providerInstanceId = native ? thread.providerInstanceId : fallbackInstance;
          const driver = native ? instance?.driver ?? ProviderDriverKind.make(thread.source) : fallbackDriver;
          // Pi resumes by session file path; its session UUID only names the thread.
          const nativeThreadId =
            thread.source === "pi" ? source.filePath : thread.providerSessionId;
          const existing = yield* orchestrator.getThreadRecords(threadId, []).pipe(
            Effect.asSome,
            Effect.catch((cause) => isProjectionStoreThreadNotFoundError(cause.cause)
              ? Effect.succeedNone
              : Effect.fail(cause)),
          );
          const persistRuntime = runtimes.upsert(
            {
              threadId,
              providerName: driver,
              providerInstanceId,
              adapterKey: driver,
              runtimeMode,
              status: "stopped",
              lastSeenAt: thread.updatedAt,
              resumeCursor: !native ? null :
                thread.source === "claudeAgent"
                  ? { threadId, resume: thread.providerSessionId }
                  : { threadId: nativeThreadId },
              runtimePayload: { cwd: outcome.worktree?.path ?? project.workspaceRoot },
            },
            // A restored portable import must not inherit a deleted native thread's resume cursor.
            { onConflict: !native && Option.isSome(existing) && existing.value.thread.deletedAt !== null
              ? "update" : "ignore" },
          );
          if (Option.isSome(existing)) {
            if (existing.value.thread.projectId !== input.projectId) {
              return yield* new AgentSessionThreadProjectConflictError({
                threadId,
                expectedProjectId: input.projectId,
                actualProjectId: existing.value.thread.projectId,
              });
            }
            if (existing.value.thread.historyOrigin !== "v1_import") {
              return yield* new AgentSessionThreadModifiedError({ threadId });
            }
          }
          if (Option.isSome(existing) && existing.value.thread.deletedAt === null) {
            // A transcript can change after the import. A thread without runs holds only
            // imported history, so it takes the changed messages; record the transcript
            // only once the thread holds exactly its messages.
            const current = yield* threadCommands.withLock(
              threadId,
              Effect.gen(function* () {
                const records = yield* orchestrator.getThreadRecords(
                  threadId, ["messages", "runs", "turnItems"], { turnItemTypes: ["system_notice"] },
                );
                if (records.thread.deletedAt !== null || records.thread.historyOrigin !== "v1_import" ||
                    records.thread.projectId !== input.projectId) return false;
                const { runs } = records;
                // Import slots follow transcript order, even if source timestamps were out of order.
                const stored = records.messages.toSorted((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
                const marker = records.turnItems.find((item) =>
                  item.id === AgentSessionScanner.HISTORY_NOTICE_PREFIX + threadId);
                const notice = marker?.type === "system_notice" &&
                  marker.message !== AgentSessionScanner.RESTORED_HISTORY_NOTICE ? marker.message : undefined;
                const restoring = notice !== undefined && thread.omittedMessageCount === 0;
                if (selected || restoring) {
                  if (runs.length > 0 || thread.omittedMessageCount > 0 ||
                      stored.some((message, index) => message.runId !== null ||
                        message.id !== `${threadId}:${String(index).padStart(6, "0")}`)) return false;
                  const prefix = stored.every((message, index) => sameMessage(message, thread.messages[index]));
                  if ((restoring || !prefix) &&
                      !matchesTruncatedWindow(stored, thread.messages, notice)) return false;
                }
                if (runs.length > 0) {
                  // Turns run here shift positions against a capped transcript window, so match
                  // by content: only a transcript message the thread lacks counts as skipped.
                  const unmatched = new Map<string, number>();
                  for (const { role, text } of stored) {
                    const key = `${role}:${text}`;
                    unmatched.set(key, (unmatched.get(key) ?? 0) + 1);
                  }
                  const holdsAll = thread.messages.every(({ role, text }) => {
                    const key = `${role}:${text}`;
                    const left = unmatched.get(key) ?? 0;
                    unmatched.set(key, left - 1);
                    return left > 0;
                  });
                  return holdsAll ? null : false;
                }
                if (stored.length > thread.messages.length) return false;
                const changed = thread.messages.flatMap((message, index) =>
                  sameMessage(message, stored[index]) && !restoring
                    ? []
                    : messageEvents({ threadId, index, message }),
                );
                if (changed.length === 0 && stored.length === thread.messages.length) return true;
                const events = [
                  ...(thread.omittedMessageCount > 0 || restoring
                    ? [
                        historyNoticeEvent({
                          threadId,
                          at: existing.value.thread.createdAt,
                          omittedMessageCount: thread.omittedMessageCount,
                        }),
                      ]
                    : []),
                  ...changed,
                ];
                // Import event ids name a message slot, and a slot's later revisions need their own.
                yield* eventSink.write({
                  events: yield* Effect.forEach(events, (event) =>
                    Effect.map(idAllocator.allocate.event({ threadId }), (id) => ({
                      ...event,
                      id,
                    })),
                  ),
                });
                updatedCount += 1;
                return true;
              }),
            );
            if (current !== true) return current;
            yield* persistRuntime;
            yield* runtimes.recordImportedTranscript({ threadId, source });
            importedThreadIds.add(threadId);
            return null;
          }

          const model = native ? thread.model ?? DEFAULT_MODEL_BY_PROVIDER[driver] ?? DEFAULT_MODEL : fallbackModel;
          const providerThreadId = idAllocator.derive.providerThread({
            driver,
            providerInstanceId: thread.providerInstanceId,
            nativeThreadId,
          });
          const createdAt = dateTime(thread.createdAt);
          const updatedAt = dateTime(thread.updatedAt);
          const appThread: OrchestrationV2AppThread = {
            createdBy: "system",
            creationSource: "server",
            id: threadId,
            projectId: input.projectId,
            title: thread.title.trim() === "" ? "Untitled thread" : thread.title,
            providerInstanceId,
            modelSelection: { instanceId: providerInstanceId, model },
            runtimeMode,
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            branch: outcome.worktree?.branch ?? null,
            worktreePath: outcome.worktree?.path ?? null,
            linkedPullRequest: null,
            branchPullRequest: null,
            activeProviderThreadId: native ? providerThreadId : null,
            historyOrigin: "v1_import",
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: threadId,
            },
            forkedFrom: null,
            createdAt,
            updatedAt,
            archivedAt: null,
            settledOverride: "settled",
            settledAt: updatedAt,
            unsettledAt: null,
            snoozedUntil: null,
            snoozedAt: null,
            pinnedAt: null,
            pinOrderKey: null,
            activeOrderKey: null,
            lastVisitedAt: null,
            deletedAt: null,
          };
          const providerThread: OrchestrationV2ProviderThread = {
            id: providerThreadId,
            driver,
            providerInstanceId: thread.providerInstanceId,
            providerSessionId: null,
            appThreadId: threadId,
            ownerNodeId: null,
            nativeThreadRef: {
              driver,
              nativeId: nativeThreadId,
              strength: "strong",
            },
            nativeConversationHeadRef: null,
            status: "idle",
            firstRunOrdinal: null,
            lastRunOrdinal: null,
            handoffIds: [],
            forkedFrom: null,
            pendingBackgroundTasks: [],
            createdAt,
            updatedAt,
          };

          const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
            {
              id: EventId.make(`${IMPORT_EVENT_PREFIX}:thread:${threadId}:created`),
              type: "thread.created",
              threadId,
              providerInstanceId,
              occurredAt: createdAt,
              payload: appThread,
            },
            ...(thread.omittedMessageCount > 0
              ? [
                  historyNoticeEvent({
                    threadId,
                    at: createdAt,
                    omittedMessageCount: thread.omittedMessageCount,
                  }),
                ]
              : []),
            ...thread.messages.flatMap((message, index) =>
              messageEvents({ threadId, index, message }),
            ),
            ...(native ? [{
              id: EventId.make(`${IMPORT_EVENT_PREFIX}:provider-thread:${providerThreadId}`),
              type: "provider-thread.updated" as const,
              threadId,
              driver,
              providerInstanceId: thread.providerInstanceId,
              occurredAt: updatedAt,
              payload: providerThread,
            }] : []),
          ];
          // A deleted thread comes back as its transcript alone. Finish its purge, then create
          // it again in the tombstone: clients reload a thread whose replay holds a creation.
          const committed = Option.isNone(existing)
            ? yield* eventSink.write({ ...(native ? {unlessNativeThreadOwned: providerThread} : {}), events })
            : yield* threadCommands.withLock(
                threadId,
                Effect.gen(function* () {
                  yield* maintenance.purgeDeletedThread(threadId);
                  // The purge leaves a thread that a live fork still shows or that queued teardown
                  // still reads; its title marks one that ran. That teardown works by thread id,
                  // so it must not find the thread restored.
                  const kept = yield* orchestrator.getThreadRecords(threadId, []);
                  if (
                    kept.thread.deletedAt === null ||
                    kept.thread.title !== ProjectionMaintenance.DELETED_THREAD_TITLE
                  ) {
                    return null;
                  }
                  // The tombstone keeps the first import's creation event, and its id with it.
                  return yield* eventSink.write({
                    ...(native ? {unlessNativeThreadOwned: providerThread} : {}),
                    events: yield* Effect.forEach(events, (event) =>
                      Effect.map(idAllocator.allocate.event({ threadId }), (id) => ({
                        ...event,
                        id,
                      })),
                    ),
                  });
                }),
              );
          if (committed === null) return false;
          if (committed.length === 0) return null;
          yield* persistRuntime;
          yield* runtimes.recordImportedTranscript({ threadId, source });
          return true;
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not import an agent session", {
              provider: outcome.thread.source,
              sessionId: outcome.thread.providerSessionId,
              cause,
            }).pipe(Effect.as(false)),
          ),
        );
        if (imported === true) {
          importedThreadIds.add(threadId);
          importedCount += 1;
        } else if (imported === false || (selected && !importedThreadIds.has(threadId))) {
          if (outcome.selection) skippedIds.push(outcome.selection.id);
          skippedCount += 1;
        }
        if (importedThreadIds.has(threadId)) importedSources.add(threadId, source);
      }),
    );

    return { importedCount, skippedCount, threadIds:[...importedThreadIds], skippedIds, updatedCount } satisfies AgentSessionImportSelectedResult;
  });

  const selectionLock = yield* Semaphore.make(1);
  const importSelected = (input: AgentSessionImportSelectedInput) => importThreads(input).pipe(selectionLock.withPermits(1));
  const importRecentAgentThreads = (input: AgentSessionImportInput) => importThreads(input).pipe(
    selectionLock.withPermits(1),
    Effect.map(({importedCount,skippedCount})=>({importedCount,skippedCount} satisfies AgentSessionImportResult)),
  );

  /**
   * Loading a native session replays its history only into the adapter's own
   * snapshot, so copy that snapshot into the thread as run-less history. The
   * `v1_import` origin keeps it in forks and marks the import done, so a call
   * after a failed read repairs the thread and any later call does nothing.
   */
  const importNativeHistory = Effect.fn("importNativeHistoryV2")(function* (input: {
    readonly threadId: ThreadId;
    readonly workspaceRoot: string;
  }) {
    const pendingThread = Effect.map(
      orchestrator.getThreadRecords(input.threadId, ["providerThreads", "runs"]),
      (records) =>
        isNativeHistoryPending({
          historyOrigin: records.thread.historyOrigin,
          hasRun: records.runs.length > 0,
        })
          ? records
          : null,
    );
    // Thread commands write whole thread rows, so hold their lock from the
    // re-read through the write to keep both this marker and their changes.
    const commit = (messages: ReadonlyArray<ImportedHistory.ImportedHistoryMessage>) =>
      threadCommands.withLock(
        input.threadId,
        Effect.gen(function* () {
          const current = yield* pendingThread;
          if (current === null) return 0;
          yield* eventSink.write({
            events: [
              ...messages.flatMap((message, index) =>
                messageEvents({ threadId: input.threadId, index, message }),
              ),
              {
                id: EventId.make(`${IMPORT_EVENT_PREFIX}:thread:${input.threadId}:native-history`),
                type: "thread.metadata-updated",
                threadId: input.threadId,
                providerInstanceId: current.thread.providerInstanceId,
                occurredAt: yield* DateTime.now,
                payload: { ...current.thread, historyOrigin: "v1_import" },
              },
            ],
          });
          return messages.length;
        }),
      );
    const records = yield* pendingThread;
    if (records === null) return 0;
    const { thread, providerThreads } = records;
    const providerThread = providerThreads.find(
      (candidate) => candidate.appThreadId === input.threadId && candidate.nativeThreadRef !== null,
    );
    const nativeThreadId = providerThread?.nativeThreadRef?.nativeId;
    if (providerThread === undefined || nativeThreadId == null) return 0;
    const providerSessionId = yield* idAllocator.allocate.providerSession({
      providerInstanceId: providerThread.providerInstanceId,
      threadId: input.threadId,
    });
    // The registry admits this open against sign-in changes, like any other open.
    const adapter = yield* registry.get(thread.modelSelection.instanceId);
    const snapshot = yield* adapter
      .openSession({
        threadId: input.threadId,
        providerSessionId,
        modelSelection: thread.modelSelection,
        runtimePolicy: {
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          cwd: thread.worktreePath ?? input.workspaceRoot,
        },
        initialNativeThreadId: nativeThreadId,
        ...(providerThread.nativeMetadata?.itemIdentityVersion === undefined
          ? {}
          : {
              initialProviderItemIdentityVersion: providerThread.nativeMetadata.itemIdentityVersion,
            }),
      })
      .pipe(
        Effect.flatMap((session) => session.readThreadSnapshot({ providerThread })),
        Effect.timeout(NATIVE_HISTORY_READ_TIMEOUT),
        Effect.scoped,
      );
    const reasoningIds = new Set(snapshot.reasoningMessageIds);
    const messages = snapshot.messages.flatMap((message) =>
      (message.role === "user" || message.role === "assistant") && message.text.trim() !== ""
        ? [
            {
              role: reasoningIds.has(message.id) ? ("reasoning" as const) : message.role,
              text: message.text,
              createdAt: DateTime.formatIso(message.createdAt),
            },
          ]
        : [],
    );
    // Loading the session can take a while, and the thread is usable meanwhile.
    return yield* commit(messages);
  });

  return { importRecentAgentThreads, importNativeHistory, importSelected };
});

type AgentSessionImporterShape = Effect.Success<typeof make>;

export class AgentSessionImporter extends Context.Service<
  AgentSessionImporter,
  AgentSessionImporterShape
>()("t3/project/AgentSessionImporter") {}

export const layer = Layer.effect(AgentSessionImporter, make);
