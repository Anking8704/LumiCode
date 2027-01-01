// oxlint-disable effecttsgo/node-builtin-import -- Offset-based chunk writes and incremental hashing require Node fs/crypto.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

export interface ParallelDownloadProgress {
  readonly downloadedBytes: number;
  readonly totalBytes: number | null;
  readonly bytesPerSecond: number;
}

export interface ParallelDownloadHashSpec {
  readonly algorithm: "sha256" | "sha512";
  readonly digest: string;
  readonly encoding?: "hex" | "base64";
}

export interface ParallelRangeResponseInfo {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly url?: string;
}

export type ParallelRangeFetcher = (
  url: string,
  options: {
    readonly headers?: Readonly<Record<string, string>>;
    readonly signal: AbortSignal;
    readonly onResponse: (info: ParallelRangeResponseInfo) => Promise<boolean> | boolean;
    readonly onChunk: (chunk: Uint8Array) => Promise<void> | void;
  },
) => Promise<void>;

export interface ParallelDownloadOptions {
  readonly url: string;
  readonly destinationPath: string;
  readonly maxBytes: number;
  readonly expectedBytes?: number | null;
  readonly expectedHash?: ParallelDownloadHashSpec;
  readonly headers?: Readonly<Record<string, string>>;
  readonly concurrency?: number;
  readonly chunkBytes?: number;
  readonly chunkIdleTimeoutMs?: number;
  readonly maxChunkRetries?: number;
  readonly progressIntervalMs?: number;
  readonly signal?: AbortSignal;
  readonly fetcher?: ParallelRangeFetcher;
  readonly onProgress?: (progress: ParallelDownloadProgress) => void | Promise<void>;
}

export interface ParallelDownloadResult {
  readonly downloadedBytes: number;
  readonly totalBytes: number | null;
  readonly usedParallelRanges: boolean;
  readonly digest?: string;
}

export type ParallelDownloadErrorCode =
  | "ABORTED"
  | "HTTP_STATUS"
  | "SIZE_EXCEEDED"
  | "SIZE_MISMATCH"
  | "CHECKSUM_MISMATCH"
  | "FILESYSTEM"
  | "RANGE_FAILED"
  | "NETWORK";

export class ParallelDownloadError extends Error {
  readonly code: ParallelDownloadErrorCode;
  readonly httpStatus: number | undefined;

  constructor(
    code: ParallelDownloadErrorCode,
    message: string,
    options?: { readonly httpStatus?: number; readonly cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "ParallelDownloadError";
    this.code = code;
    this.httpStatus = options?.httpStatus;
  }
}

const DEFAULT_CHUNK_BYTES = 4 * 1024 * 1024;
const DEFAULT_CHUNK_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_CHUNK_RETRIES = 5;
const DEFAULT_PROGRESS_INTERVAL_MS = 250;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function formatDownloadSpeedProgress(
  label: string,
  progress: ParallelDownloadProgress,
): string {
  const downloadedMb = (progress.downloadedBytes / (1024 * 1024)).toFixed(1);
  const sizePart =
    progress.totalBytes !== null && progress.totalBytes > 0
      ? `${downloadedMb} MB / ${(progress.totalBytes / (1024 * 1024)).toFixed(1)} MB`
      : `${downloadedMb} MB`;
  const speedPart =
    progress.bytesPerSecond >= 1024 * 1024
      ? ` · ${(progress.bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`
      : progress.bytesPerSecond >= 1024
        ? ` · ${Math.round(progress.bytesPerSecond / 1024)} KB/s`
        : "";
  return `${label} (${sizePart}${speedPart})`;
}

function chooseConcurrency(totalBytes: number, requested?: number): number {
  if (requested !== undefined) {
    return Math.max(1, Math.min(16, Math.floor(requested)));
  }
  if (totalBytes >= 32 * 1024 * 1024) return 12;
  if (totalBytes >= 8 * 1024 * 1024) return 8;
  return 4;
}

function parseContentRange(
  header: string | undefined,
): { readonly start: number; readonly end: number; readonly total: number } | null {
  if (!header) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/iu.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    !Number.isSafeInteger(total) ||
    start < 0 ||
    end < start ||
    total <= end
  ) {
    return null;
  }
  return { start, end, total };
}

function parseContentLength(header: string | undefined): number | null {
  if (!header) return null;
  const parsed = Number(header.trim());
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function normalizeHeaders(headers: Headers): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  headers.forEach((value, key) => {
    result[key.toLowerCase()] = value;
  });
  return result;
}

export function stripCrossOriginSensitiveHeaders(
  headers: Readonly<Record<string, string>> | undefined,
  fromUrl: URL,
  toUrl: URL,
): Record<string, string> | undefined {
  if (!headers) return undefined;
  if (fromUrl.origin === toUrl.origin) return { ...headers };
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower === "authorization" || lower === "cookie" || lower === "proxy-authorization") {
      continue;
    }
    next[key] = value;
  }
  return next;
}

export function makeFetchRangeFetcher(
  fetchFn: (url: string, init: RequestInit) => Promise<Response> = globalThis.fetch,
  options?: {
    readonly allowInsecureHttp?: boolean;
    readonly validateUrl?: (url: URL) => boolean;
  },
): ParallelRangeFetcher {
  return async (initialUrl, { headers, signal, onResponse, onChunk }) => {
    let currentUrl = new URL(initialUrl);
    let currentHeaders = headers ? { ...headers } : undefined;
    let response: Response | undefined;
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      if (!options?.allowInsecureHttp && currentUrl.protocol !== "https:") {
        throw new ParallelDownloadError(
          "NETWORK",
          `Refusing non-HTTPS download URL: ${currentUrl.protocol}`,
        );
      }
      if (options?.validateUrl && !options.validateUrl(currentUrl)) {
        throw new ParallelDownloadError(
          "NETWORK",
          `Blocked untrusted download host: ${currentUrl.host}`,
        );
      }
      try {
        response = await fetchFn(currentUrl.toString(), {
          method: "GET",
          ...(currentHeaders ? { headers: currentHeaders } : {}),
          redirect: "manual",
          signal,
        });
      } catch (error) {
        if (signal.aborted) {
          throw new ParallelDownloadError("ABORTED", "Download cancelled.", { cause: error });
        }
        if (error instanceof ParallelDownloadError) throw error;
        throw new ParallelDownloadError(
          "NETWORK",
          error instanceof Error ? error.message : "Download request failed.",
          { cause: error },
        );
      }
      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location || hops === MAX_REDIRECTS) {
          throw new ParallelDownloadError("HTTP_STATUS", `Redirect failed (${response.status}).`, {
            httpStatus: response.status,
          });
        }
        const nextUrl = new URL(location, currentUrl);
        currentHeaders = stripCrossOriginSensitiveHeaders(currentHeaders, currentUrl, nextUrl);
        currentUrl = nextUrl;
        continue;
      }
      break;
    }
    if (!response) {
      throw new ParallelDownloadError("NETWORK", "No HTTP response received.");
    }
    const reader = response.body?.getReader();
    const cancelRead = () => {
      void reader?.cancel(signal.reason).catch(() => {});
    };
    signal.addEventListener("abort", cancelRead, { once: true });
    try {
      signal.throwIfAborted();
      const shouldRead = await onResponse({
        status: response.status,
        headers: normalizeHeaders(response.headers),
        url: response.url || currentUrl.toString(),
      });
      if (!shouldRead || !reader) return;
      while (true) {
        let readResult: Awaited<ReturnType<typeof reader.read>>;
        try {
          readResult = await reader.read();
        } catch (error) {
          if (signal.aborted) {
            throw new ParallelDownloadError("ABORTED", "Download cancelled.", { cause: error });
          }
          if (error instanceof ParallelDownloadError) throw error;
          throw new ParallelDownloadError(
            "NETWORK",
            error instanceof Error ? error.message : "Download stream failed.",
            { cause: error },
          );
        }
        const { done, value } = readResult;
        signal.throwIfAborted();
        if (done) break;
        if (value && value.byteLength > 0) {
          await onChunk(value);
        }
      }
    } finally {
      signal.removeEventListener("abort", cancelRead);
      await reader?.cancel().catch(() => {});
    }
  };
}

export async function hashFileDigest(
  filePath: string,
  algorithm: "sha256" | "sha512",
  encoding: "hex" | "base64" = "hex",
  signal?: AbortSignal,
): Promise<{ readonly bytes: number; readonly digest: string }> {
  const hash = NodeCrypto.createHash(algorithm);
  let bytes = 0;
  const stream = NodeFS.createReadStream(filePath, { highWaterMark: 256 * 1024, signal });
  for await (const chunk of stream) {
    bytes += chunk.byteLength;
    hash.update(chunk);
  }
  return { bytes, digest: hash.digest(encoding) };
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new ParallelDownloadError("ABORTED", "Download cancelled.");
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ParallelDownloadError("ABORTED", "Download cancelled."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function linkAbortController(parent?: AbortSignal): {
  readonly controller: AbortController;
  readonly dispose: () => void;
} {
  const controller = new AbortController();
  if (!parent) return { controller, dispose: () => {} };
  if (parent.aborted) {
    controller.abort(parent.reason);
    return { controller, dispose: () => {} };
  }
  const onAbort = () => controller.abort(parent.reason);
  parent.addEventListener("abort", onAbort, { once: true });
  return {
    controller,
    dispose: () => parent.removeEventListener("abort", onAbort),
  };
}

export async function downloadFileWithParallelRanges(
  options: ParallelDownloadOptions,
): Promise<ParallelDownloadResult> {
  const fetcher = options.fetcher ?? makeFetchRangeFetcher();
  const chunkBytes = Math.max(256 * 1024, options.chunkBytes ?? DEFAULT_CHUNK_BYTES);
  const chunkIdleTimeoutMs = options.chunkIdleTimeoutMs ?? DEFAULT_CHUNK_IDLE_TIMEOUT_MS;
  const maxChunkRetries = Math.max(1, options.maxChunkRetries ?? DEFAULT_MAX_CHUNK_RETRIES);
  const progressIntervalMs = options.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS;
  const parentSignal = options.signal;

  if (parentSignal?.aborted) {
    throw new ParallelDownloadError("ABORTED", "Download cancelled.");
  }

  const runState: {
    fileHandle: NodeFSP.FileHandle | null;
    completed: boolean;
    mode: "undecided" | "single" | "parallel" | "retry-plain";
    remainingWorkPromise: Promise<void> | null;
  } = {
    fileHandle: null,
    completed: false,
    mode: "undecided",
    remainingWorkPromise: null,
  };
  let downloadedBytes = 0;
  let totalBytes: number | null = options.expectedBytes ?? null;
  let usedParallelRanges = false;
  let createdFile = false;
  const startedAt = Date.now();
  let lastProgressAt = 0;

  const reportProgress = (force = false) => {
    if (!options.onProgress) return;
    const now = Date.now();
    if (!force && lastProgressAt > 0 && now - lastProgressAt < progressIntervalMs) {
      return;
    }
    lastProgressAt = now;
    const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
    return options.onProgress({
      downloadedBytes,
      totalBytes,
      bytesPerSecond: downloadedBytes / elapsedSec,
    });
  };

  const toFilesystemError = (error: unknown, fallbackMessage: string, signal?: AbortSignal) => {
    if (signal?.aborted) {
      return new ParallelDownloadError("ABORTED", "Download cancelled.", { cause: error });
    }
    if (error instanceof ParallelDownloadError) return error;
    return new ParallelDownloadError(
      "FILESYSTEM",
      error instanceof Error ? error.message : fallbackMessage,
      { cause: error },
    );
  };

  const ensureFileOpen = async (preallocateBytes?: number) => {
    try {
      if (!runState.fileHandle) {
        runState.fileHandle = await NodeFSP.open(options.destinationPath, "wx", 0o600);
        createdFile = true;
      }
      if (preallocateBytes !== undefined && preallocateBytes > 0) {
        await runState.fileHandle.truncate(preallocateBytes);
      }
      return runState.fileHandle;
    } catch (error) {
      throw toFilesystemError(
        error,
        "Could not open or preallocate the download destination.",
        parentSignal,
      );
    }
  };

  const writeAt = async (chunk: Uint8Array, position: number) => {
    const fh = await ensureFileOpen();
    let offset = 0;
    try {
      while (offset < chunk.byteLength) {
        const { bytesWritten } = await fh.write(
          chunk,
          offset,
          chunk.byteLength - offset,
          position + offset,
        );
        if (bytesWritten === 0) throw new Error("Could not write the downloaded file.");
        offset += bytesWritten;
      }
    } catch (error) {
      throw toFilesystemError(error, "Could not write the downloaded file.", parentSignal);
    }
  };

  let rangeHeaders = options.headers;
  const downloadRemainingChunk = async (
    targetUrl: string,
    start: number,
    end: number,
    expectedTotal: number,
    runSignal: AbortSignal,
  ): Promise<void> => {
    let cursor = start;
    const expectedEnd = end + 1;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxChunkRetries; attempt++) {
      if (runSignal.aborted) {
        throw new ParallelDownloadError("ABORTED", "Download cancelled.");
      }
      const attemptStartCursor = cursor;
      const { controller, dispose } = linkAbortController(runSignal);
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      const resetIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          controller.abort(new ParallelDownloadError("NETWORK", "Chunk download stalled."));
        }, chunkIdleTimeoutMs);
      };
      try {
        resetIdleTimer();
        let responseOk = false;
        await fetcher(targetUrl, {
          headers: {
            ...rangeHeaders,
            Range: `bytes=${cursor}-${end}`,
          },
          signal: controller.signal,
          onResponse: (info) => {
            resetIdleTimer();
            if (info.status !== 206) {
              throw new ParallelDownloadError(
                info.status >= 400 ? "HTTP_STATUS" : "RANGE_FAILED",
                `Expected HTTP 206 for range request, received HTTP ${info.status}.`,
                { httpStatus: info.status },
              );
            }
            const range = parseContentRange(info.headers["content-range"]);
            if (
              !range ||
              range.start !== cursor ||
              range.end !== end ||
              range.total !== expectedTotal
            ) {
              throw new ParallelDownloadError(
                "RANGE_FAILED",
                `Unexpected Content-Range header: ${info.headers["content-range"] ?? "missing"}.`,
              );
            }
            responseOk = true;
            return true;
          },
          onChunk: async (chunk) => {
            resetIdleTimer();
            if (cursor + chunk.byteLength > expectedEnd) {
              throw new ParallelDownloadError(
                "SIZE_EXCEEDED",
                "Range chunk exceeded requested byte window.",
              );
            }
            await writeAt(chunk, cursor);
            cursor += chunk.byteLength;
            downloadedBytes += chunk.byteLength;
            await reportProgress();
          },
        });
        if (!responseOk || cursor !== expectedEnd) {
          throw new ParallelDownloadError(
            "RANGE_FAILED",
            `Incomplete range chunk: expected ${expectedEnd - start} bytes, got ${cursor - start}.`,
          );
        }
        return;
      } catch (error) {
        lastError = error;
        if (
          runSignal.aborted ||
          (error instanceof ParallelDownloadError &&
            (error.code === "ABORTED" ||
              error.code === "SIZE_EXCEEDED" ||
              error.code === "SIZE_MISMATCH" ||
              error.code === "FILESYSTEM" ||
              (error.code === "HTTP_STATUS" &&
                error.httpStatus !== undefined &&
                error.httpStatus >= 400 &&
                error.httpStatus < 500 &&
                error.httpStatus !== 408 &&
                error.httpStatus !== 429)))
        ) {
          throw error;
        }
        if (attempt === maxChunkRetries) {
          throw error instanceof ParallelDownloadError
            ? error
            : new ParallelDownloadError(
                "NETWORK",
                error instanceof Error ? error.message : "Range chunk download failed.",
                { cause: error },
              );
        }
        // Only back off when no new bytes arrived during this attempt.
        const madeProgress = cursor > attemptStartCursor;
        await sleepWithAbort(madeProgress ? 150 : 400 * attempt, runSignal);
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
        dispose();
      }
    }
    throw lastError;
  };

  const runSingleStreamFallback = async (runSignal: AbortSignal): Promise<void> => {
    const { controller, dispose } = linkAbortController(runSignal);
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        controller.abort(new ParallelDownloadError("NETWORK", "Download stalled."));
      }, chunkIdleTimeoutMs);
    };
    let cursor = 0;
    try {
      resetIdleTimer();
      await fetcher(options.url, {
        ...(options.headers ? { headers: options.headers } : {}),
        signal: controller.signal,
        onResponse: async (info) => {
          resetIdleTimer();
          if (info.status < 200 || info.status >= 300) {
            throw new ParallelDownloadError(
              "HTTP_STATUS",
              `Download server returned HTTP ${info.status}.`,
              { httpStatus: info.status },
            );
          }
          const contentLength = parseContentLength(info.headers["content-length"]);
          if (contentLength !== null) {
            if (contentLength > options.maxBytes) {
              throw new ParallelDownloadError(
                "SIZE_EXCEEDED",
                "Download exceeded the expected maximum size.",
              );
            }
            if (
              options.expectedBytes !== undefined &&
              options.expectedBytes !== null &&
              contentLength !== options.expectedBytes
            ) {
              throw new ParallelDownloadError(
                "SIZE_MISMATCH",
                "Download size does not match the expected release size.",
              );
            }
            totalBytes = contentLength;
          }
          await ensureFileOpen();
          return true;
        },
        onChunk: async (chunk) => {
          resetIdleTimer();
          if (cursor + chunk.byteLength > options.maxBytes) {
            throw new ParallelDownloadError(
              "SIZE_EXCEEDED",
              "Download exceeded the expected maximum size.",
            );
          }
          await writeAt(chunk, cursor);
          cursor += chunk.byteLength;
          downloadedBytes = cursor;
          await reportProgress();
        },
      });
    } finally {
      if (idleTimer) clearTimeout(idleTimer);
      dispose();
    }
  };

  const { controller: runController, dispose: disposeRunAbort } = linkAbortController(parentSignal);

  try {
    // Request #1 asks for the first chunk via Range:
    // - Range-capable servers respond 206 with Content-Range, letting us launch parallel workers
    //   immediately with zero extra HEAD round-trip.
    // - Non-Range servers (and simple mock HttpClients) respond 200 and stream the full body in 1 request.
    let parallelTargetUrl = options.url;
    let parallelTotalBytes = 0;
    let chunk0End = 0;
    let chunk0Cursor = 0;

    const { controller: firstController, dispose: disposeFirstAbort } = linkAbortController(
      runController.signal,
    );
    let firstIdleTimer: ReturnType<typeof setTimeout> | undefined;
    const resetFirstIdleTimer = () => {
      if (firstIdleTimer) clearTimeout(firstIdleTimer);
      firstIdleTimer = setTimeout(() => {
        firstController.abort(new ParallelDownloadError("NETWORK", "Download stalled."));
      }, chunkIdleTimeoutMs);
    };

    try {
      resetFirstIdleTimer();
      await fetcher(options.url, {
        headers: {
          ...options.headers,
          Range: `bytes=0-${chunkBytes - 1}`,
        },
        signal: firstController.signal,
        onResponse: async (info) => {
          resetFirstIdleTimer();
          if (info.status === 416) {
            runState.mode = "retry-plain";
            return false;
          }
          if (info.status === 206) {
            const range = parseContentRange(info.headers["content-range"]);
            if (!range || range.start !== 0 || range.end >= chunkBytes) {
              throw new ParallelDownloadError(
                "RANGE_FAILED",
                `Invalid initial Content-Range header: ${info.headers["content-range"] ?? "missing"}.`,
              );
            }
            if (range.total > options.maxBytes) {
              throw new ParallelDownloadError(
                "SIZE_EXCEEDED",
                "Download exceeded the expected maximum size.",
              );
            }
            if (
              options.expectedBytes !== undefined &&
              options.expectedBytes !== null &&
              range.total !== options.expectedBytes
            ) {
              throw new ParallelDownloadError(
                "SIZE_MISMATCH",
                "Download size does not match the expected release size.",
              );
            }
            await ensureFileOpen(range.total);
            runState.mode = "parallel";
            totalBytes = range.total;
            parallelTotalBytes = range.total;
            chunk0End = range.end;
            parallelTargetUrl = info.url ?? options.url;
            if (options.headers && parallelTargetUrl !== options.url) {
              rangeHeaders = stripCrossOriginSensitiveHeaders(
                options.headers,
                new URL(options.url),
                new URL(parallelTargetUrl),
              );
            }
            if (range.end + 1 < range.total) {
              usedParallelRanges = true;
              const remainingRanges: Array<readonly [number, number]> = [];
              for (let start = range.end + 1; start < range.total; start += chunkBytes) {
                remainingRanges.push([start, Math.min(start + chunkBytes - 1, range.total - 1)]);
              }
              const workersCount = Math.min(
                remainingRanges.length,
                Math.max(1, chooseConcurrency(range.total, options.concurrency) - 1),
              );
              let nextRangeIndex = 0;
              const workers = Array.from({ length: workersCount }, async () => {
                while (true) {
                  if (runController.signal.aborted) {
                    throw new ParallelDownloadError("ABORTED", "Download cancelled.");
                  }
                  const index = nextRangeIndex++;
                  if (index >= remainingRanges.length) break;
                  const [start, end] = remainingRanges[index]!;
                  await downloadRemainingChunk(
                    parallelTargetUrl,
                    start,
                    end,
                    range.total,
                    runController.signal,
                  );
                }
              });
              // Stop peers on the first failure, but wait for every writer before closing the file.
              runState.remainingWorkPromise = Promise.all(
                workers.map((worker) => worker.catch((cause) => runController.abort(cause))),
              ).then(() => undefined);
            }
            return true;
          }
          if (info.status < 200 || info.status >= 300) {
            throw new ParallelDownloadError(
              "HTTP_STATUS",
              `Download server returned HTTP ${info.status}.`,
              { httpStatus: info.status },
            );
          }
          const contentLength = parseContentLength(info.headers["content-length"]);
          if (contentLength !== null) {
            if (contentLength > options.maxBytes) {
              throw new ParallelDownloadError(
                "SIZE_EXCEEDED",
                "Download exceeded the expected maximum size.",
              );
            }
            if (
              options.expectedBytes !== undefined &&
              options.expectedBytes !== null &&
              contentLength !== options.expectedBytes
            ) {
              throw new ParallelDownloadError(
                "SIZE_MISMATCH",
                "Download size does not match the expected release size.",
              );
            }
            totalBytes = contentLength;
          }
          runState.mode = "single";
          await ensureFileOpen();
          return true;
        },
        onChunk: async (chunk) => {
          resetFirstIdleTimer();
          if (runState.mode === "parallel") {
            if (chunk0Cursor + chunk.byteLength > chunk0End + 1) {
              throw new ParallelDownloadError(
                "SIZE_EXCEEDED",
                "Initial range chunk exceeded expected byte window.",
              );
            }
            await writeAt(chunk, chunk0Cursor);
            chunk0Cursor += chunk.byteLength;
            downloadedBytes += chunk.byteLength;
            await reportProgress();
            return;
          }
          if (chunk0Cursor + chunk.byteLength > options.maxBytes) {
            throw new ParallelDownloadError(
              "SIZE_EXCEEDED",
              "Download exceeded the expected maximum size.",
            );
          }
          await writeAt(chunk, chunk0Cursor);
          chunk0Cursor += chunk.byteLength;
          downloadedBytes = chunk0Cursor;
          await reportProgress();
        },
      });
    } catch (firstError) {
      // If chunk 0 itself dropped partway through a parallel download (and parent wasn't aborted),
      // resume only the unfinished tail of chunk 0 while the parallel workers continue.
      if (
        runState.mode === "parallel" &&
        !runController.signal.aborted &&
        chunk0Cursor < chunk0End + 1 &&
        !(
          firstError instanceof ParallelDownloadError &&
          (firstError.code === "ABORTED" ||
            firstError.code === "SIZE_EXCEEDED" ||
            firstError.code === "SIZE_MISMATCH" ||
            firstError.code === "FILESYSTEM")
        )
      ) {
        await downloadRemainingChunk(
          parallelTargetUrl,
          chunk0Cursor,
          chunk0End,
          parallelTotalBytes,
          runController.signal,
        );
        chunk0Cursor = chunk0End + 1;
      } else {
        const failure = firstController.signal.reason ?? firstError;
        if (failure instanceof ParallelDownloadError) throw failure;
        if (parentSignal?.aborted || runController.signal.aborted) {
          throw new ParallelDownloadError("ABORTED", "Download cancelled.", { cause: failure });
        }
        throw new ParallelDownloadError(
          "NETWORK",
          failure instanceof Error ? failure.message : "Download request failed.",
          { cause: failure },
        );
      }
    } finally {
      if (firstIdleTimer) clearTimeout(firstIdleTimer);
      disposeFirstAbort();
    }

    if (runState.mode === "retry-plain") {
      await runSingleStreamFallback(runController.signal);
    } else if (runState.mode === "parallel") {
      if (chunk0Cursor !== chunk0End + 1) {
        await downloadRemainingChunk(
          parallelTargetUrl,
          chunk0Cursor,
          chunk0End,
          parallelTotalBytes,
          runController.signal,
        );
      }
      if (runState.remainingWorkPromise) {
        await runState.remainingWorkPromise;
      }
    }

    runController.signal.throwIfAborted();
    if (runState.fileHandle) {
      const fh = runState.fileHandle;
      runState.fileHandle = null;
      try {
        await fh.close();
      } catch (error) {
        throw toFilesystemError(error, "Could not finalize the downloaded file.", parentSignal);
      }
    }

    if (
      options.expectedBytes !== undefined &&
      options.expectedBytes !== null &&
      downloadedBytes !== options.expectedBytes
    ) {
      throw new ParallelDownloadError(
        "SIZE_MISMATCH",
        `Download size mismatch: expected ${options.expectedBytes} bytes, received ${downloadedBytes}.`,
      );
    }
    if (totalBytes !== null && downloadedBytes !== totalBytes) {
      throw new ParallelDownloadError(
        "SIZE_MISMATCH",
        `Incomplete download: expected ${totalBytes} bytes, received ${downloadedBytes}.`,
      );
    }

    let digest: string | undefined;
    if (options.expectedHash) {
      const encoding = options.expectedHash.encoding ?? "hex";
      let verified: { readonly bytes: number; readonly digest: string };
      try {
        verified = await hashFileDigest(
          options.destinationPath,
          options.expectedHash.algorithm,
          encoding,
          parentSignal,
        );
      } catch (error) {
        throw toFilesystemError(
          error,
          "Could not read the downloaded file for verification.",
          parentSignal,
        );
      }
      if (
        (totalBytes !== null && verified.bytes !== totalBytes) ||
        verified.bytes !== downloadedBytes
      ) {
        throw new ParallelDownloadError(
          "SIZE_MISMATCH",
          "Downloaded file size changed before verification.",
        );
      }
      const expected =
        encoding === "hex"
          ? options.expectedHash.digest.toLowerCase()
          : options.expectedHash.digest;
      const actual = encoding === "hex" ? verified.digest.toLowerCase() : verified.digest;
      if (actual !== expected) {
        throw new ParallelDownloadError(
          "CHECKSUM_MISMATCH",
          `Download failed its ${options.expectedHash.algorithm.toUpperCase()} checksum check.`,
        );
      }
      digest = verified.digest;
    }

    await reportProgress(true);
    parentSignal?.throwIfAborted();
    runState.completed = true;
    return {
      downloadedBytes,
      totalBytes,
      usedParallelRanges,
      ...(digest !== undefined ? { digest } : {}),
    };
  } catch (error) {
    if (parentSignal?.aborted) {
      throw new ParallelDownloadError("ABORTED", "Download cancelled.", { cause: error });
    }
    throw runController.signal.reason ?? error;
  } finally {
    disposeRunAbort();
    if (!runState.completed) runController.abort();
    await runState.remainingWorkPromise;
    if (runState.fileHandle) {
      await runState.fileHandle.close().catch(() => {});
      runState.fileHandle = null;
    }
    if (!runState.completed && createdFile) {
      await NodeFSP.rm(options.destinationPath, { force: true }).catch(() => {});
    }
  }
}
