import {
  type ThreadHistorySearchHit,
  type ThreadHistorySearchInput,
  type ThreadHistorySearchResult,
  MessageId,
  OrchestrationThreadSearchSource,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { splitsSurrogatePair } from "@t3tools/shared/assistantCitations";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { findThreadSearchOccurrences } from "@t3tools/shared/threadSearch";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  indexedMessageCondition,
  plainSearchText,
  searchableThreadCondition,
} from "../orchestration-v2/messageSearchIndex.ts";
import { ThreadSearchError } from "../orchestration-v2/ThreadSearch.ts";
import { withoutWebhookUrlToken } from "../scheduledTasks/webhookUrlToken.ts";

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({
  rowid: Schema.Int,
  threadId: ThreadId,
  threadTitle: Schema.String,
  projectId: ProjectId,
  sourceProjectName: Schema.String,
  messageId: MessageId,
  occurredAt: Schema.String,
  role: OrchestrationThreadSearchSource,
  hasSearchText: Schema.Int,
  text: Schema.String,
})));

const WINDOW = 96;
const SCAN_ROWS = 4096;
const MAX_SNAPSHOTS = 64;
const SNAPSHOT_TTL_MS = 2 * 60_000;

type RankedWindow = {
  readonly key: string;
  readonly through: number;
  readonly remaining: number;
  readonly expires: number;
  readonly ids: readonly {
    readonly rowid: number;
    readonly messageId: MessageId;
    readonly threadId: ThreadId;
  }[];
};

export class ThreadFullTextSearch extends Context.Service<
  ThreadFullTextSearch,
  {
    readonly search: (
      input: ThreadHistorySearchInput,
    ) => Effect.Effect<ThreadHistorySearchResult, ThreadSearchError>;
  }
>()("lumicode/persistence/ThreadFullTextSearch") {}

function excerpt(raw: string, query: string, terms: readonly string[]) {
  // Redact before locating a match. A slice beginning inside a URL loses the prefix needed to redact it.
  const text = withoutWebhookUrlToken(raw).replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ");
  const phrase = findThreadSearchOccurrences(text, query)[0];
  const positions = phrase === undefined
    ? terms.map((term) => findThreadSearchOccurrences(text, term)[0] ?? -1)
    : [phrase];
  if (positions.includes(-1)) return null;

  const anchor = Math.min(...positions);
  let start = Math.max(0, anchor - 48);
  if (splitsSurrogatePair(text, start)) start--;
  let end = Math.min(text.length, start + 320);
  if (splitsSurrogatePair(text, end)) end--;
  const body = text.slice(start, end);
  const lead = start > 0 ? "…" : "";
  const snippet = lead + body + (end < text.length ? "…" : "");
  const ranges = (phrase === undefined ? terms : [query]).flatMap((term) => {
    const lengths: number[] = [];
    return findThreadSearchOccurrences(body, term, lengths).map((at, index) => ({
      start: lead.length + at,
      end: lead.length + at + lengths[index]!,
    }));
  });
  const matchRanges: Array<{ start: number; end: number }> = [];
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const previous = matchRanges.at(-1);
    if (previous && range.start < previous.end) previous.end = Math.max(previous.end, range.end);
    else matchRanges.push(range);
    if (matchRanges.length >= 32) break;
  }
  if (matchRanges.length === 0) return null;
  const score = (phrase !== undefined ? 4 : Math.max(...positions) - anchor < 120 ? 2 : 1)
    + (anchor === 0 ? 1 : 0) + Math.min(matchRanges.length, 4) / 10;
  return { snippet, matchRanges, score };
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // This service is made per RPC connection. Keep IDs only, and recheck the live
  // message, run, thread and project on every page, including cursor retries.
  const snapshots = new Map<number, RankedWindow>();
  const remember = (snapshot: RankedWindow) => {
    let token: number;
    do {
      const random = crypto.getRandomValues(new Uint32Array(2));
      token = (random[0]! & 0xfffff) * 0x1_0000_0000 + random[1]!;
    } while (token === 0 || snapshots.has(token));
    if (snapshots.size >= MAX_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value!);
    snapshots.set(token, snapshot);
    return { through: snapshot.through, offset: token };
  };

  const search: ThreadFullTextSearch["Service"]["search"] = Effect.fn("ThreadFullTextSearch.search")(
    function* (input: ThreadHistorySearchInput) {
      const query = input.query.trim().replace(/\s+/g, " ");
      if (!query || query.includes("\0")) return { hits: [], nextCursor: null };
      const now = yield* Clock.currentTimeMillis;
      for (const [token, snapshot] of snapshots) {
        if (snapshot.expires <= now) snapshots.delete(token);
      }
      const key = JSON.stringify([query, input.projectId, input.role]);
      // Offset zero starts a rowid window. Nonzero offsets are opaque continuations,
      // never positions in a freshly ranked query.
      const token = input.cursor?.offset ?? 0;
      const saved = snapshots.get(token);
      if (token !== 0) {
        if (!saved || saved.key !== key || saved.through !== input.cursor?.through) {
          return { hits: [], nextCursor: null };
        }
        snapshots.delete(token);
        snapshots.set(token, saved);
      }
      const terms = [...new Set(query.split(" "))];
      // Only quoted literal phrases reach MATCH. Never interpret an operator or a column selector.
      const phrases = terms.filter((term) => Array.from(term).length >= 3)
        .map((term) => `"${term.replace(/[‘’]/g, "'").replaceAll('"', '""')}"`);
      const { rows, through, floor } = yield* sql.withTransaction(Effect.gen(function* () {
        const [state] = saved ? [{ newest: saved.through, hasFts: 0 }] : yield* sql<{ newest: number; hasFts: number }>`
          SELECT COALESCE(MAX(rowid), 0) AS newest,
            EXISTS (SELECT 1 FROM sqlite_master WHERE name = 'orchestration_v2_message_search') AS "hasFts"
          FROM orchestration_v2_projection_messages
          WHERE rowid <= ${input.cursor?.through ?? Number.MAX_SAFE_INTEGER}
        `;
        const through = state?.newest ?? 0;
        const indexed = state?.hasFts === 1 && phrases.length > 0;
        const floor = indexed ? 0 : Math.max(0, through - SCAN_ROWS);
        const scanTerm = terms.toSorted((a, b) => b.length - a.length)[0]!;
        const source = indexed
          ? sql`orchestration_v2_message_search AS fts
                CROSS JOIN orchestration_v2_projection_messages AS messages ON messages.rowid = fts.rowid`
          : sql`orchestration_v2_projection_messages AS messages`;
        // A short word has no posting in a trigram index. Walk bounded rowid windows and
        // pass the oldest unexamined row back to the caller, including on an empty page.
        const readable = sql`COALESCE(messages.search_text,
          CASE WHEN json_valid(messages.payload_json) THEN json_extract(messages.payload_json, '$.text') END)`;
        // CJK and punctuation have no case. Avoid allocating a lowercase copy of every large
        // message in a short-token scan unless the term actually contains a Latin letter.
        const contains = /[a-z]/i.test(scanTerm)
          ? sql`instr(lower(${readable}), lower(${scanTerm}))`
          : sql`instr(${readable}, ${scanTerm})`;
        const narrow = saved
          ? sql`messages.rowid IN ${sql.in(saved.ids.map((item) => item.rowid))}`
          : indexed
            ? sql`fts.rowid <= ${through} AND orchestration_v2_message_search MATCH ${phrases.join(" AND ")}`
            : sql`messages.rowid BETWEEN ${floor + 1} AND ${through}
                  AND ${contains} > 0`;
        const raw = yield* sql`
          SELECT messages.rowid AS rowid, messages.message_id AS "messageId",
            messages.thread_id AS "threadId", threads.project_id AS "projectId",
            threads.title AS "threadTitle", projects.title AS "sourceProjectName",
            messages.role AS role, messages.created_at AS "occurredAt",
            messages.search_text IS NOT NULL AS "hasSearchText", ${readable} AS text
          FROM ${source}
          CROSS JOIN orchestration_v2_projection_threads AS threads ON threads.thread_id = messages.thread_id
          CROSS JOIN projection_projects AS projects ON projects.project_id = threads.project_id
          WHERE ${narrow}
            ${input.role === undefined ? sql`` : sql`AND messages.role = ${input.role}`}
            ${input.projectId === undefined ? sql`` : sql`AND threads.project_id = ${input.projectId}`}
            AND projects.deleted_at IS NULL AND ${searchableThreadCondition(sql)}
            AND ${indexedMessageCondition(sql)}
            AND messages.message_id NOT LIKE 'async-answer:%'
            AND NOT EXISTS (
              SELECT 1 FROM orchestration_v2_projection_runs AS runs
              WHERE runs.run_id = messages.run_id AND (
                runs.status = 'rolled_back' OR (runs.status = 'cancelled' AND NOT EXISTS (
                  SELECT 1 FROM orchestration_v2_projection_turn_items AS items
                  WHERE items.thread_id = messages.thread_id
                    AND items.type IN ('user_message', 'assistant_message')
                    AND json_valid(items.payload_json)
                    AND json_extract(items.payload_json, '$.messageId') = +messages.message_id
                    AND items.run_id = runs.run_id
                    AND (json_extract(items.payload_json, '$.inputIntent') IS NOT 'queued_turn'
                      OR json_extract(runs.payload_json, '$.startedAt') IS NOT NULL)
                ))
              )
            )
          ORDER BY ${indexed ? sql`fts.rowid` : sql`messages.rowid`} DESC
          LIMIT ${WINDOW + 1}
        `;
        return { rows: yield* decodeRows(raw), through, floor };
      })).pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) => new ThreadSearchError({
          operation: Schema.isSchemaError(cause) ? "decode" : "query",
          cause,
        })),
      );

      const ranked = rows.slice(0, WINDOW).flatMap(({ rowid, text, hasSearchText, ...metadata }) => {
        const match = excerpt(hasSearchText ? text : plainSearchText(text), query, terms);
        if (!match) return [];
        const { score, ...snippet } = match;
        const hit: ThreadHistorySearchHit = {
          ...metadata,
          threadTitle: withoutWebhookUrlToken(metadata.threadTitle),
          sourceProjectName: withoutWebhookUrlToken(metadata.sourceProjectName),
          ...snippet,
        };
        return [{ score, rowid, hit }];
      }).sort((a, b) =>
        b.score - a.score || b.hit.occurredAt.localeCompare(a.hit.occurredAt) || b.rowid - a.rowid,
      );
      const byRow = new Map(ranked.map((item) => [item.rowid, item]));
      const ordered = saved ? saved.ids.flatMap(({ rowid, messageId, threadId }) => {
        const item = byRow.get(rowid);
        return item && item.hit.messageId === messageId && item.hit.threadId === threadId ? [item] : [];
      }) : ranked;
      const limit = input.limit ?? 20;
      const remaining = saved?.remaining ?? rows[WINDOW]?.rowid ?? floor;
      return {
        hits: ordered.slice(0, limit).map(({ hit }) => hit),
        nextCursor: limit < ordered.length
          ? remember({
              key, through, remaining,
              expires: now + SNAPSHOT_TTL_MS,
              ids: ordered.slice(limit).map(({ rowid, hit }) => ({
                rowid, messageId: hit.messageId, threadId: hit.threadId,
              })),
            })
          : remaining > 0 ? { through: remaining, offset: 0 } : null,
      };
    },
  );
  return ThreadFullTextSearch.of({ search });
});
