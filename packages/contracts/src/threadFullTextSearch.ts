import * as Schema from "effect/Schema";

import { IsoDateTime, MessageId, NonNegativeInt, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { OrchestrationThreadSearchSource, THREAD_SEARCH_QUERY_MAX_LENGTH } from "./threadSearch.ts";

// Anchor each ranked window to the same message even when new messages arrive between pages.
const ThreadHistoryCursor = Schema.Struct({
  through: NonNegativeInt,
  offset: NonNegativeInt,
});

export const ThreadHistorySearchInput = Schema.Struct({
  query: TrimmedNonEmptyString.check(Schema.isMaxLength(THREAD_SEARCH_QUERY_MAX_LENGTH)),
  projectId: Schema.optionalKey(ProjectId),
  role: Schema.optionalKey(OrchestrationThreadSearchSource),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
  cursor: Schema.optionalKey(ThreadHistoryCursor),
});
export type ThreadHistorySearchInput = typeof ThreadHistorySearchInput.Type;

export const ThreadHistorySearchHit = Schema.Struct({
  threadId: ThreadId,
  threadTitle: Schema.String,
  projectId: ProjectId,
  messageId: MessageId,
  role: OrchestrationThreadSearchSource,
  snippet: Schema.String.check(Schema.isMaxLength(360)),
  /** Half-open UTF-16 offsets relative to the displayed snippet, including any ellipsis. */
  matchRanges: Schema.Array(Schema.Struct({ start: NonNegativeInt, end: NonNegativeInt })),
  occurredAt: IsoDateTime,
  sourceProjectName: Schema.optionalKey(Schema.String),
});
export type ThreadHistorySearchHit = typeof ThreadHistorySearchHit.Type;

export const ThreadHistorySearchResult = Schema.Struct({
  hits: Schema.Array(ThreadHistorySearchHit),
  nextCursor: Schema.NullOr(ThreadHistoryCursor),
});
export type ThreadHistorySearchResult = typeof ThreadHistorySearchResult.Type;
