import type { ServerObservability } from "@t3tools/contracts";
import {
  keepRoutineSample,
  ROUTINE_ATTRIBUTE,
  SLOW_ROUTINE_SPAN_NANOS,
} from "@t3tools/shared/routineSpan";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Tracer from "effect/Tracer";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { OtlpExporter, OtlpTracer } from "effect/observability";

const MAX_PENDING = 512;
const BATCH_SIZE = 64;
const RECOVERY_GRACE_MS = 750;
const UNSENT_KEY = "t3code:browser-traces:unsent";

type UploadPolicy = NonNullable<ServerObservability["browserTraceUpload"]>;
interface PendingSpan {
  readonly span: Tracer.Span;
  readonly endTime: bigint;
  readonly exit: Exit.Exit<unknown, unknown>;
}

export const makeBrowserTraceExporter = Effect.fnUntraced(function* (options: {
  readonly url: string;
  readonly resource: Parameters<typeof OtlpTracer.make>[0]["resource"];
  readonly exportIntervalMs: number;
  readonly subscribe: (update: (policy: UploadPolicy | null) => void) => () => void;
  readonly subscribePageHidden: (update: (hidden: boolean) => void) => () => void;
  /** Delete queued bodies left by earlier builds without reading them. */
  readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}) {
  const clock = yield* Clock.Clock;
  const connected = yield* Latch.make();
  let readyAt = 0;
  let policy: UploadPolicy | null = null;
  const unsubscribe = options.subscribe((next) => {
    if (next === null) {
      connected.closeUnsafe();
    } else if (policy === null) {
      readyAt = clock.currentTimeMillisUnsafe() + RECOVERY_GRACE_MS;
      connected.openUnsafe();
    }
    policy = next;
  });
  yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));

  let pageHidden = false;
  try {
    options.storage.removeItem(UNSENT_KEY);
  } catch {
    // Storage can be unavailable in a private window.
  }

  const whenReady = Effect.gen(function* () {
    while (true) {
      yield* connected.await;
      if (policy === null) continue;
      const remaining = readyAt - clock.currentTimeMillisUnsafe();
      if (remaining <= 0) return policy;
      yield* Effect.sleep(remaining);
    }
  });

  const prepare = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest) {
    if (pageHidden) return request;
    const current = yield* whenReady;
    if (!current.gzip || typeof CompressionStream === "undefined") return request;
    const compressed = yield* HttpClientRequest.compressBody(request, "gzip");
    // Recovery may have started during compression, even against a server without gzip.
    return (yield* whenReady).gzip ? compressed : request;
  });

  // Effect reruns request preprocessing on retry. A dropped connection can race an in-flight batch.
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequestEffect(prepare),
    HttpClient.transform((response, request) =>
      Effect.suspend(() =>
        pageHidden
          ? Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 204 })))
          : response,
      ),
    ),
  );
  const otlp = yield* OtlpTracer.make({
    url: options.url,
    resource: options.resource,
    exportInterval: Duration.infinity,
    concurrency: 1,
    maxBatchSize: BATCH_SIZE,
    maxQueueSize: MAX_PENDING,
    // The wrapper owns the shutdown deadline for both queued and in-flight spans.
    shutdownTimeout: Duration.zero,
  }).pipe(Effect.provideService(HttpClient.HttpClient, client));
  const flusher = yield* OtlpExporter.Flusher;
  const pending = yield* Latch.make();
  const important: Array<PendingSpan> = [];
  const routine: Array<PendingSpan> = [];
  let closed = false;

  const endPending = (sampleRoutineSpans: boolean, limit: number) => {
    if (sampleRoutineSpans) routine.length = 0;
    for (let i = 0; i < limit; i++) {
      const next = important.shift() ?? routine.shift();
      if (!next) break;
      next.span.end(next.endTime, next.exit);
    }
    if (important.length + routine.length === 0) pending.closeUnsafe();
  };
  const drainBatch = Effect.gen(function* () {
    endPending((yield* whenReady).sampleRoutineSpans, BATCH_SIZE);
    yield* flusher.flush;
  });
  // Finalizers run in reverse order. Stop the worker first and keep the policy subscription
  // and OTLP exporter alive until the bounded drain finishes.
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      closed = true;
      yield* flusher.flush;
      while (important.length + routine.length > 0) yield* drainBatch;
    }).pipe(Effect.interruptible, Effect.timeoutOption("3 seconds")),
  );
  const unsubscribePageHidden = options.subscribePageHidden((hidden) => {
    pageHidden = hidden;
    if (!hidden || closed) return;
    important.length = routine.length = 0;
    pending.closeUnsafe();
  });
  yield* Effect.addFinalizer(() => Effect.sync(unsubscribePageHidden));
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.gen(function* () {
        yield* pending.await;
        yield* Effect.sleep(options.exportIntervalMs);
        yield* drainBatch;
      }),
    ),
  );

  return Tracer.make({
    span(input) {
      // The queue needs only parent IDs. Do not keep an entire fiber's span ancestry alive offline.
      const span = otlp.span({
        ...input,
        parent: Option.map(input.parent, (parent) => Tracer.externalSpan(parent)),
      });
      let status = span.status;
      let hasEvents = false;
      return {
        ...input,
        _tag: "Span",
        get spanId() {
          return span.spanId;
        },
        get traceId() {
          return span.traceId;
        },
        get status() {
          return status;
        },
        get attributes() {
          return span.attributes;
        },
        attribute(key, value) {
          if (status._tag === "Started") span.attribute(key, value);
        },
        event(name, time, attributes) {
          if (status._tag === "Ended") return;
          hasEvents = true;
          span.event(name, time, attributes);
        },
        addLinks(links) {
          if (status._tag === "Started") span.addLinks(links);
        },
        end(endTime, exit) {
          if (status._tag === "Ended") return;
          const traceExit = Exit.isSuccess(exit) ? Exit.void : exit;
          status = { _tag: "Ended", startTime: input.startTime, endTime, exit: traceExit };
          if (closed || pageHidden || !span.sampled) return;
          const expendable =
            Exit.isSuccess(exit) &&
            !hasEvents &&
            endTime - input.startTime < SLOW_ROUTINE_SPAN_NANOS &&
            span.attributes.get(ROUTINE_ATTRIBUTE) === true &&
            !keepRoutineSample(span.spanId);
          if (expendable && policy?.sampleRoutineSpans) return;
          if (important.length + routine.length >= MAX_PENDING) {
            if (routine.length > 0) routine.shift();
            else if (expendable) return;
            else important.shift();
          }
          (expendable ? routine : important).push({ span, endTime, exit: traceExit });
          pending.openUnsafe();
        },
      };
    },
  });
});
