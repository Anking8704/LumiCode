import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadHistorySearchResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Sqlite from "./Sqlite.ts";
import * as ThreadFullTextSearch from "./ThreadFullTextSearch.ts";

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = "2026-10-01T00:00:00.000Z";
  for (const id of ["alpha", "beta"]) {
    yield* sql`
      INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
      VALUES (${id}, ${id}, ${id}, '[]', ${at}, ${at})
    `;
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (${id}, ${id}, 'Investigate', 'codex', 'default', 'default', ${at}, ${at}, '{}')
    `;
  }
  const insert = (id: string, thread: string, role: string, text: string, streaming = 0) => sql`
    INSERT INTO orchestration_v2_projection_messages (
      message_id, thread_id, role, streaming, created_at, updated_at, payload_json
    ) VALUES (${id}, ${thread}, ${role}, ${streaming}, ${at}, ${at}, ${JSON.stringify({ text })})
  `;
  yield* insert("a", "alpha", "user", '⚠️ 错误 "E_FAIL" at src/api.ts:42');
  yield* insert("b", "alpha", "assistant", '错误 "E_FAIL" /api/hooks/task/secret_value');
  yield* insert("c", "alpha", "assistant", "错误 E_FAIL", 1);
  yield* insert("d", "beta", "assistant", "错误 E_FAIL");
  return { sql, insert, search: (yield* ThreadFullTextSearch.make).search };
});

it.effect("searches literal stack punctuation, short CJK and role filters without exposing tokens", () =>
  Effect.gen(function* () {
    const { search } = yield* seed;
    const result = yield* search({ query: '"e_fail" src/api.ts:42' });
    assert.isTrue(Schema.is(ThreadHistorySearchResult)(result));
    const hit = result.hits[0]!;
    assert.deepEqual(hit.matchRanges.map(({ start, end }) => hit.snippet.slice(start, end)), [
      '"E_FAIL"', "src/api.ts:42",
    ]);
    const filtered = yield* search({ query: "错误", projectId: ProjectId.make("alpha"), role: "assistant" });
    assert.deepEqual(filtered.hits.map((item) => item.messageId), ["b"]);
    assert.isFalse(filtered.hits[0]!.snippet.includes("secret_value"));
    assert.deepEqual((yield* search({ query: "secret_value" })).hits, []);
    assert.deepEqual((yield* search({ query: '" OR *: -NEAR(' })).hits, []);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("pages individual messages in the same thread and keeps a newly arrived message off page two", () =>
  Effect.gen(function* () {
    const { search, insert, sql } = yield* seed;
    const input = { query: "E_FAIL", projectId: ProjectId.make("alpha"), limit: 1 };
    const page = yield* search(input);
    assert.isNotNull(page.nextCursor);
    yield* insert("later", "alpha", "user", "E_FAIL");
    const next = yield* search({ ...input, cursor: page.nextCursor! });
    assert.deepEqual([...page.hits, ...next.hits].map((hit) => hit.messageId).sort(), ["a", "b"]);
    assert.isNull(next.nextCursor);
    yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at = created_at WHERE thread_id = 'alpha'`;
    assert.deepEqual((yield* search(input)).hits, []);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("continues a two-character CJK scan across sparse row ids and empty windows", () =>
  Effect.gen(function* () {
    const { search, sql } = yield* seed;
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages (
        rowid, message_id, thread_id, role, streaming, created_at, updated_at, payload_json
      ) VALUES (
        8500, 'recent', 'alpha', 'user', 0, '2026-10-02T00:00:00.000Z',
        '2026-10-02T00:00:00.000Z', '{"text":"unrelated"}'
      )
    `;
    const input = { query: "错误", projectId: ProjectId.make("alpha") };
    const first = yield* search(input);
    assert.deepEqual(first.hits, []);
    assert.isNotNull(first.nextCursor);
    const older = yield* search({ ...input, cursor: first.nextCursor! });
    assert.deepEqual(older.hits.map((hit) => hit.messageId).sort(), ["a", "b"]);
    assert.isNull(older.nextCursor);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("freezes a ranked window when an existing assistant message finishes streaming", () =>
  Effect.gen(function* () {
    const { search, sql } = yield* seed;
    const input = { query: "E_FAIL", projectId: ProjectId.make("alpha"), limit: 1 };
    const first = yield* search(input);
    const cursor = first.nextCursor!;
    const [streaming] = yield* sql<{ id: number }>`
      SELECT rowid AS id FROM orchestration_v2_projection_messages WHERE message_id = 'c' AND streaming = 1
    `;
    assert.isAtMost(streaming!.id, cursor.through);
    yield* sql`
      UPDATE orchestration_v2_projection_messages
      SET streaming = 0, payload_json = '{"text":"E_FAIL E_FAIL E_FAIL"}'
      WHERE message_id = 'c'
    `;
    assert.deepEqual((yield* search(input)).hits.map((hit) => hit.messageId), ["c"]);
    const second = yield* search({ ...input, cursor });
    assert.deepEqual([...first.hits, ...second.hits].map((hit) => hit.messageId).sort(), ["a", "b"]);
    assert.isNull(second.nextCursor);
    assert.deepEqual((yield* search({ ...input, cursor, role: "user" })).hits, []);
    assert.deepEqual((yield* search({ ...input, cursor, query: "错误" })).hits, []);
    const other = yield* ThreadFullTextSearch.make;
    assert.deepEqual((yield* other.search({ ...input, cursor })).hits, []);
    yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = created_at WHERE thread_id = 'alpha'`;
    assert.deepEqual((yield* search({ ...input, cursor })).hits, []);
    yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = NULL WHERE thread_id = 'alpha'`;
    yield* TestClock.adjust("3 minutes");
    assert.deepEqual(yield* search({ ...input, cursor }), { hits: [], nextCursor: null });
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
