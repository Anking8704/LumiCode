import {
  downloadFileWithParallelRanges,
  ParallelDownloadError,
  type ParallelDownloadOptions,
  type ParallelDownloadProgress,
  type ParallelRangeFetcher,
} from "@t3tools/shared/parallelDownload";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { HttpClient } from "effect/http";

// A scope per request also closes bodies rejected before the first read.
function makeEffectRangeFetcher(
  http: HttpClient.HttpClient,
  run: typeof Effect.runPromise,
): ParallelRangeFetcher {
  const client = HttpClient.withScope(http);
  return (url, { headers, signal, onResponse, onChunk }) =>
    run(
      Effect.gen(function* () {
        const response = yield* client.get(url, { headers });
        const read = yield* Effect.tryPromise({
          try: async () => onResponse({ status: response.status, headers: response.headers }),
          catch: (cause) => cause,
        }).pipe(Effect.uninterruptible);
        if (!read) return;
        yield* Stream.runForEach(response.stream, (chunk) =>
          // Do not close the file while an offset write is still in flight.
          Effect.tryPromise({
            try: async () => onChunk(chunk),
            catch: (cause) => cause,
          }).pipe(Effect.uninterruptible),
        );
      }).pipe(Effect.scoped),
      { signal },
    );
}

export const downloadWithEffectHttpClient = Effect.fn("provider.downloadWithEffectHttpClient")(
  function* (
    http: HttpClient.HttpClient,
    options: Omit<ParallelDownloadOptions, "fetcher" | "signal" | "onProgress"> & {
      readonly onProgress: (progress: ParallelDownloadProgress) => Effect.Effect<void>;
    },
  ) {
    const run = Effect.runPromiseWith(yield* Effect.context<never>());
    let pending: ReturnType<typeof downloadFileWithParallelRanges> | undefined;
    return yield* Effect.tryPromise({
      try: (signal) => {
        pending = downloadFileWithParallelRanges({
          ...options,
          signal,
          fetcher: makeEffectRangeFetcher(http, run),
          onProgress: (progress) => run(options.onProgress(progress), { signal }),
        });
        return pending;
      },
      catch: (cause) =>
        cause instanceof ParallelDownloadError
          ? cause
          : new ParallelDownloadError("NETWORK", "Download interrupted.", { cause }),
    }).pipe(
      // tryPromise aborts its signal on interruption. Drain cleanup before staging is removed.
      Effect.onInterrupt(() =>
        Effect.promise(async () => {
          await pending?.catch(() => {});
        }),
      ),
    );
  },
);
