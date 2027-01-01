import {
  reportedScheduledRunStatus, ScheduledTaskError, ScheduledTaskRunRecord, type ScheduledTaskId,
  type ScheduledTaskRunStatus, type ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { withoutWebhookUrlToken } from "./webhookUrlToken.ts";

const HISTORY_LIMIT = 50;
const decodeRecords = Schema.decodeUnknownEffect(Schema.Array(ScheduledTaskRunRecord));
const preview = (value: string | null) =>
  typeof value === "string" ? withoutWebhookUrlToken(value).replace(/\s+/g, " ").trim().slice(0, 320) || null : null;

const hasFailureLog = (sql: SqlClient.SqlClient) => sql`
  SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'scheduled_task_dispatch_failures'
`.pipe(Effect.map((rows) => rows.length > 0));

// The scheduler stores only the latest dispatch error. An unsuccessful launch has no
// message or run to read later. Keep just those exceptions, never prompts or webhook bodies.
export const rememberDispatchFailure = Effect.fn("ScheduledTaskHistory.rememberDispatchFailure")(
  function* (sql: SqlClient.SqlClient, failure: {
    id: ScheduledTaskId;
    startedAt: string;
    completedAt: string;
    trigger: "manual" | "scheduled" | "webhook";
    error: string;
  }) {
    yield* sql`
      CREATE TABLE IF NOT EXISTS scheduled_task_dispatch_failures (
        task_id TEXT NOT NULL REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE,
        started_at TEXT NOT NULL, completed_at TEXT NOT NULL,
        trigger_kind TEXT NOT NULL, error TEXT,
        PRIMARY KEY (task_id, started_at)
      ) WITHOUT ROWID
    `;
    yield* sql`
      INSERT OR REPLACE INTO scheduled_task_dispatch_failures
        (task_id, started_at, completed_at, trigger_kind, error)
      VALUES (${failure.id}, ${failure.startedAt}, ${failure.completedAt}, ${failure.trigger}, ${preview(failure.error)})
    `;
    yield* sql`
      DELETE FROM scheduled_task_dispatch_failures WHERE task_id = ${failure.id}
        AND started_at <= (
          SELECT started_at FROM scheduled_task_dispatch_failures
          WHERE task_id = ${failure.id} ORDER BY started_at DESC LIMIT 1 OFFSET ${HISTORY_LIMIT}
        )
    `;
  },
  Effect.catch(() => Effect.logWarning("Could not record scheduled dispatch failure")),
);

// Only requested when a failed task has no execution thread. A stale auxiliary log
// must never prevent the user from managing the tasks themselves.
export const failureCompletions = Effect.fn("ScheduledTaskHistory.failureCompletions")(
  function* (sql: SqlClient.SqlClient) {
    if (!(yield* hasFailureLog(sql))) return [];
    return yield* sql<{ task_id: string; started_at: string; completed_at: string }>`
      SELECT failures.task_id, failures.started_at, failures.completed_at
      FROM scheduled_tasks AS tasks
      CROSS JOIN scheduled_task_dispatch_failures AS failures
        ON tasks.task_id = failures.task_id AND tasks.last_run_at = failures.started_at
      WHERE tasks.last_run_status = 'failed' AND failures.started_at >= tasks.created_at
    `;
  },
  (effect) => effect.pipe(NodeSqliteClient.readOnly, Effect.catch(() => Effect.succeed([]))),
);

// The fire key is stable across retries. Seek at most the two possible timed message ids
// or the webhook id when listing tasks, independent of the number of earlier runs.
export function latestCompletion(sql: SqlClient.SqlClient) {
  return sql`CASE WHEN scheduled_tasks.last_run_at IS NOT NULL THEN (
    SELECT runs.completed_at
    FROM orchestration_v2_projection_messages AS messages
    JOIN orchestration_v2_projection_runs AS runs ON runs.run_id = messages.run_id
    WHERE messages.message_id IN (
      'scheduled-task-message:' || scheduled_tasks.task_id || ':' ||
        CAST(round(unixepoch(scheduled_tasks.last_run_at, 'subsec') * 1000) AS INTEGER) || ':scheduled',
      'scheduled-task-message:' || scheduled_tasks.task_id || ':' ||
        CAST(round(unixepoch(scheduled_tasks.last_run_at, 'subsec') * 1000) AS INTEGER) || ':manual',
      'scheduled-task-message:' || scheduled_tasks.task_id || ':webhook:' ||
        scheduled_tasks.last_run_webhook_delivery_id
    )
    LIMIT 1
  ) END`;
}

interface Occurrence {
  readonly messageId: string;
  readonly sentAt: string;
  readonly threadId: ThreadId | null;
  readonly completedAt: string | null;
  readonly status: string | null;
  readonly summary: string | null;
  readonly error: string | null;
}

function projectedStatus(status: string | null): ScheduledTaskRunRecord["status"] {
  switch (status) {
    case "completed": return "succeeded";
    case "queued": return "queued";
    case "cancelled":
    case "rolled_back":
    case "interrupted":
    case "failed": return "failed";
    case "preparing":
    case "starting":
    case "running":
    case "waiting": return "running";
    default: return "unknown";
  }
}

export const list = Effect.fn("ScheduledTaskHistory.list")(function* (id: ScheduledTaskId) {
  const sql = yield* SqlClient.SqlClient;
  const prefix = `scheduled-task-message:${id}:`;
  const { task, rows, failures } = yield* sql.withTransaction(Effect.gen(function* () {
    const [task] = yield* sql<{
      created_at: string;
      last_run_at: string | null;
      last_run_status: ScheduledTaskRunStatus;
      last_run_queued: number;
      pending_outcome_message_id: string | null;
      last_run_webhook_delivery_id: string | null;
      last_run_error: string | null;
    }>`
      SELECT created_at, last_run_at, last_run_status, last_run_queued,
        pending_outcome_message_id, last_run_webhook_delivery_id, last_run_error
      FROM scheduled_tasks WHERE task_id = ${id}
    `;
    if (!task) return yield* new ScheduledTaskError({ message: "Schedule task not found.", taskId: id });

    // The primary key range bounds reads to this task. Verify the stored id too, as ids
    // can themselves contain colons. Fetch replies and errors only for the displayed rows.
    const rows = yield* sql<Occurrence>`
      WITH recent AS MATERIALIZED (
        SELECT message_id, thread_id, run_id, created_at
        FROM orchestration_v2_projection_messages
        WHERE message_id >= ${prefix} AND message_id < ${`scheduled-task-message:${id};`}
          AND role = 'user' AND created_at >= ${task.created_at}
          AND json_valid(payload_json) AND json_extract(payload_json, '$.scheduledTaskId') = ${id}
        ORDER BY created_at DESC, message_id DESC LIMIT ${HISTORY_LIMIT}
      )
      SELECT recent.message_id AS "messageId", recent.created_at AS "sentAt",
        threads.thread_id AS "threadId", runs.status, runs.completed_at AS "completedAt",
        CASE WHEN runs.status = 'completed' THEN (
          SELECT json_extract(reply.payload_json, '$.text')
          FROM orchestration_v2_projection_messages AS reply
          WHERE reply.run_id = recent.run_id AND reply.thread_id = recent.thread_id
            AND reply.role = 'assistant' AND reply.streaming = 0 AND json_valid(reply.payload_json)
          ORDER BY reply.created_at DESC, reply.message_id DESC LIMIT 1
        ) END AS summary,
        CASE WHEN runs.status = 'failed' THEN (
          SELECT json_extract(item.payload_json, '$.failure.message')
          FROM orchestration_v2_projection_turn_items AS item
          WHERE item.run_id = recent.run_id AND item.type = 'error' AND item.status = 'failed'
            AND json_valid(item.payload_json) AND json_valid(runs.payload_json)
            AND item.node_id = json_extract(runs.payload_json, '$.rootNodeId')
          ORDER BY item.updated_at DESC, item.ordinal DESC LIMIT 1
        ) END AS error
      FROM recent
      LEFT JOIN orchestration_v2_projection_threads AS threads
        ON threads.thread_id = recent.thread_id AND threads.deleted_at IS NULL
      LEFT JOIN orchestration_v2_projection_runs AS runs
        ON runs.run_id = recent.run_id AND runs.thread_id = threads.thread_id
    `;
    const failures = (yield* hasFailureLog(sql)) ? yield* sql<{
      startedAt: string; completedAt: string; trigger: ScheduledTaskRunRecord["trigger"]; error: string | null;
    }>`
      SELECT started_at AS "startedAt", completed_at AS "completedAt", trigger_kind AS "trigger", error
      FROM scheduled_task_dispatch_failures WHERE task_id = ${id} AND started_at >= ${task.created_at}
      ORDER BY started_at DESC LIMIT ${HISTORY_LIMIT}
    ` : [];
    return { task, rows, failures };
  })).pipe(NodeSqliteClient.readOnly);

  const records: ScheduledTaskRunRecord[] = [];
  const last = task.last_run_at;
  const lastStatus = task.last_run_status;
  const reported = reportedScheduledRunStatus({
    lastRunStatus: lastStatus,
    lastRunQueued: task.last_run_queued === 1,
    lastRunInProgress: task.pending_outcome_message_id !== null,
  });
  const currentStatus: ScheduledTaskRunRecord["status"] = reported === "never" ? "unknown" : reported;
  for (const row of rows) {
    const key = row.messageId.slice(prefix.length);
    const timed = /^(\d+):(manual|scheduled)$/.exec(key);
    const timestamp = timed ? Option.getOrNull(DateTime.make(Number(timed[1]))) : null;
    const trigger = timed?.[2] === "manual" ? "manual" : timed ? "scheduled"
      : key.startsWith("webhook:") ? "webhook" : "unknown";
    const startedAt = timestamp ? DateTime.formatIso(timestamp) : row.sentAt;
    const latest = last !== null && (last === startedAt || task.pending_outcome_message_id === row.messageId ||
      (task.last_run_webhook_delivery_id !== null && key === `webhook:${task.last_run_webhook_delivery_id}`));
    const failure = failures.find((record) => record.startedAt === startedAt);
    const status = failure ? "failed" : latest ? currentStatus : projectedStatus(row.status);
    records.push({
      startedAt: latest && last !== null ? last : startedAt,
      completedAt: status === "running" || status === "queued"
        ? null : failure?.completedAt ?? row.completedAt,
      threadId: row.threadId,
      status,
      trigger,
      summary: status === "succeeded" ? preview(row.summary) : null,
      error: status === "failed"
        ? preview(failure?.error ?? (latest ? task.last_run_error : null) ?? row.error ?? row.status) : null,
    });
  }
  for (const failure of failures) {
    if (records.some((record) => record.startedAt === failure.startedAt)) continue;
    records.push({ ...failure, status: "failed", threadId: null, summary: null });
  }
  if (last && lastStatus !== "never" && !records.some((record) => record.startedAt === last)) {
    records.push({
      startedAt: last, completedAt: null, threadId: null, status: currentStatus,
      trigger: task.last_run_webhook_delivery_id === null ? "unknown" : "webhook",
      summary: null, error: preview(task.last_run_error),
    });
  }
  const newest = records.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, HISTORY_LIMIT);
  return { runs: yield* decodeRecords(newest) };
}, (effect, id) => effect.pipe(Effect.mapError((cause) =>
  cause instanceof ScheduledTaskError ? cause
    : new ScheduledTaskError({ message: "Could not read scheduled task history.", taskId: id, cause }),
)));
