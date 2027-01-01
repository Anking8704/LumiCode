import { assert, it } from "@effect/vitest";
import { ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as History from "./ScheduledTaskHistory.ts";

const id = ScheduledTaskId.make("scheduled-task:review");
const at = "2026-01-01T00:00:00.000Z";
const done = "2026-01-01T00:00:07.000Z";
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
    task_id: id,
    title: "review",
    prompt: "Check the diff",
    enabled: 1,
    schedule_json: '{"type":"interval","everyMs":60000}',
    project_id: "p",
    thread_id: null,
    workspace_strategy_json: '{"type":"root"}',
    model_selection_json: '{"instanceId":"codex","model":"gpt-5"}',
    runtime_mode: "full-access",
    interaction_mode: "default",
    created_by: "user",
    creation_source: "web",
    created_at: "2025-12-01T00:00:00.000Z",
    updated_at: at,
    next_run_at: null,
    last_run_at: at,
    last_run_status: "succeeded",
    last_run_error: null,
    run_count: 1,
  })}`;
  return sql;
});

it.effect("resolves a timed fire, its execution thread and its true completion independently of task edits", () =>
  Effect.gen(function* () {
    const sql = yield* seed;
    yield* sql`INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, payload_json
    ) VALUES ('t', 'p', 'Review', 'codex', 'default', 'default', ${at}, ${at}, '{}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_runs (
      run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json
    ) VALUES ('r', 't', 0, 'codex', 'completed', ${at}, ${done}, '{}')`;
    const messageId = `scheduled-task-message:${id}:1767225600000:manual`;
    yield* sql`INSERT INTO orchestration_v2_projection_messages (
      message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json
    ) VALUES
      (${messageId}, 't', 'r', 'user', 0, ${at}, ${at}, ${JSON.stringify({ scheduledTaskId: id, text: "check" })}),
      (${messageId + ":other"}, 't', 'r', 'user', 0, ${at}, ${at}, '{"scheduledTaskId":"other","text":"other"}'),
      ('reply', 't', 'r', 'assistant', 0, ${done}, ${done}, '{"text":"All   clear"}')`;
    const [timing] = yield* sql<{ completion: string | null }>`
      SELECT ${History.latestCompletion(sql)} AS completion FROM scheduled_tasks WHERE task_id = ${id}
    `;
    assert.equal(timing?.completion, done);
    const result = yield* History.list(id);
    assert.deepEqual(result.runs, [{
      startedAt: at, completedAt: done, status: "succeeded", trigger: "manual",
      threadId: ThreadId.make("t"), summary: "All clear", error: null,
    }]);
    yield* sql`UPDATE scheduled_tasks SET last_run_queued = 1, pending_outcome_message_id = ${messageId}`;
    const pending = yield* History.list(id);
    assert.equal(pending.runs[0]?.status, "queued");
    assert.isNull(pending.runs[0]?.completedAt);
    assert.isNull(pending.runs[0]?.summary);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("retains failed dispatches without exposing webhook credentials or fabricating a thread", () =>
  Effect.gen(function* () {
    const sql = yield* seed;
    const failure = {
      id, startedAt: "2025-12-30T00:00:00.000Z", completedAt: "2025-12-30T00:00:01.000Z",
      trigger: "scheduled" as const, error: "bad /api/hooks/task/secret_value",
    };
    yield* History.rememberDispatchFailure(sql, failure);
    yield* History.rememberDispatchFailure(sql, failure);
    const result = yield* History.list(id);
    assert.equal(result.runs.length, 2);
    assert.equal(result.runs[1]?.status, "failed");
    assert.isNull(result.runs[1]?.threadId);
    assert.equal(result.runs[1]?.error, "bad /api/hooks/task/[withheld]");
    yield* sql`UPDATE scheduled_tasks SET last_run_at = ${failure.startedAt},
      last_run_status = 'failed', last_run_error = 'redacted' WHERE task_id = ${id}`;
    const timings = yield* History.failureCompletions(sql);
    assert.equal(timings[0]?.completed_at, failure.completedAt);
    assert.equal((yield* History.list(id)).runs.length, 1);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
