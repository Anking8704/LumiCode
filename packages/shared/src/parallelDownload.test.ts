// oxlint-disable effecttsgo/node-builtin-import -- Verifies real temp-file offset writes and digests.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  downloadFileWithParallelRanges,
  formatDownloadSpeedProgress,
  makeFetchRangeFetcher,
  ParallelDownloadError,
  type ParallelRangeFetcher,
} from "./parallelDownload.ts";

function makePayload(bytes: number): Buffer {
  const buf = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) {
    buf[i] = (i * 31 + 17) & 0xff;
  }
  return buf;
}

function makeRangeMockFetcher(
  payload: Buffer,
  options?: {
    readonly supportsRange?: boolean;
    readonly dropOnceAtRangeStart?: number;
    readonly dropAfterBytes?: number;
    readonly onRequest?: (rangeHeader: string | undefined) => void;
  },
): ParallelRangeFetcher {
  let droppedOnce = false;
  return async (url, { headers, signal, onResponse, onChunk }) => {
    const rangeHeader = headers?.Range;
    options?.onRequest?.(rangeHeader);
    if (signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (options?.supportsRange === false || !rangeHeader) {
      const read = await onResponse({
        status: 200,
        headers: { "content-length": String(payload.byteLength) },
        url,
      });
      if (!read) return;
      for (let pos = 0; pos < payload.byteLength; pos += 64 * 1024) {
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        await onChunk(payload.subarray(pos, Math.min(pos + 64 * 1024, payload.byteLength)));
      }
      return;
    }
    const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader);
    if (!match) {
      await onResponse({ status: 416, headers: {}, url });
      return;
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), payload.byteLength - 1);
    const read = await onResponse({
      status: 206,
      headers: {
        "accept-ranges": "bytes",
        "content-range": `bytes ${start}-${end}/${payload.byteLength}`,
        "content-length": String(end - start + 1),
      },
      url,
    });
    if (!read) return;
    const slice = payload.subarray(start, end + 1);
    const shouldDrop =
      !droppedOnce &&
      options?.dropOnceAtRangeStart !== undefined &&
      start === options.dropOnceAtRangeStart;
    if (shouldDrop) {
      droppedOnce = true;
      const partial = Math.min(options.dropAfterBytes ?? 32 * 1024, slice.byteLength);
      await onChunk(slice.subarray(0, partial));
      throw new Error("simulated transient TCP drop");
    }
    for (let pos = 0; pos < slice.byteLength; pos += 64 * 1024) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      await onChunk(slice.subarray(pos, Math.min(pos + 64 * 1024, slice.byteLength)));
    }
  };
}

describe("parallelDownload", () => {
  it("downloads multi-megabyte payloads with parallel Range chunks, resumes dropped chunks, and verifies SHA-512", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumi-par-dl-"));
    const dest = NodePath.join(dir, "binary.exe");
    try {
      const payload = makePayload(3 * 1024 * 1024 + 12345);
      const expectedSha512 = NodeCrypto.createHash("sha512").update(payload).digest("hex");
      const seenRanges: Array<string | undefined> = [];
      const progressEvents: number[] = [];

      const result = await downloadFileWithParallelRanges({
        url: "https://storage.googleapis.com/example/binary.exe",
        destinationPath: dest,
        maxBytes: 10 * 1024 * 1024,
        expectedBytes: payload.byteLength,
        expectedHash: { algorithm: "sha512", digest: expectedSha512, encoding: "hex" },
        chunkBytes: 512 * 1024,
        concurrency: 4,
        fetcher: makeRangeMockFetcher(payload, {
          dropOnceAtRangeStart: 512 * 1024,
          dropAfterBytes: 100 * 1024,
          onRequest: (range) => seenRanges.push(range),
        }),
        onProgress: (p) => {
          progressEvents.push(p.downloadedBytes);
        },
      });

      expect(result.usedParallelRanges).toBe(true);
      expect(result.downloadedBytes).toBe(payload.byteLength);
      expect(result.digest).toBe(expectedSha512);
      // Verify the dropped chunk resumed from exact offset (512 KiB + 100 KiB), not byte 0!
      expect(seenRanges).toContain(`bytes=${512 * 1024 + 100 * 1024}-${1024 * 1024 - 1}`);
      expect(progressEvents.at(-1)).toBe(payload.byteLength);
      expect(Buffer.compare(await NodeFSP.readFile(dest), payload)).toBe(0);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("falls back seamlessly to single-stream in 1 request when server ignores Range (HTTP 200)", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumi-par-dl-200-"));
    const dest = NodePath.join(dir, "single.tar.gz");
    try {
      const payload = makePayload(400 * 1024);
      const expectedSha256 = NodeCrypto.createHash("sha256").update(payload).digest("hex");
      let requests = 0;

      const result = await downloadFileWithParallelRanges({
        url: "https://example.com/single.tar.gz",
        destinationPath: dest,
        maxBytes: 2 * 1024 * 1024,
        expectedHash: { algorithm: "sha256", digest: expectedSha256, encoding: "hex" },
        fetcher: makeRangeMockFetcher(payload, {
          supportsRange: false,
          onRequest: () => {
            requests++;
          },
        }),
      });

      expect(requests).toBe(1);
      expect(result.usedParallelRanges).toBe(false);
      expect(Buffer.compare(await NodeFSP.readFile(dest), payload)).toBe(0);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("deletes partial staging file on checksum mismatch or cancellation", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumi-par-dl-fail-"));
    const badDest = NodePath.join(dir, "bad.bin");
    const abortDest = NodePath.join(dir, "abort.bin");
    try {
      const payload = makePayload(1024 * 1024);
      await expect(
        downloadFileWithParallelRanges({
          url: "https://example.com/bad.bin",
          destinationPath: badDest,
          maxBytes: 2 * 1024 * 1024,
          chunkBytes: 256 * 1024,
          expectedHash: { algorithm: "sha256", digest: "0".repeat(64), encoding: "hex" },
          fetcher: makeRangeMockFetcher(payload),
        }),
      ).rejects.toMatchObject({ code: "CHECKSUM_MISMATCH" });
      await expect(NodeFSP.access(badDest)).rejects.toThrow();

      const ac = new AbortController();
      const pending = downloadFileWithParallelRanges({
        url: "https://example.com/abort.bin",
        destinationPath: abortDest,
        maxBytes: 2 * 1024 * 1024,
        chunkBytes: 256 * 1024,
        signal: ac.signal,
        fetcher: makeRangeMockFetcher(payload),
        onProgress: () => ac.abort(),
      });
      await expect(pending).rejects.toBeInstanceOf(ParallelDownloadError);
      await expect(NodeFSP.access(abortDest)).rejects.toThrow();
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("closes rejected responses, stops every writer and preserves the failing HTTP status", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumi-par-fail-"));
    const dest = NodePath.join(dir, "download");
    const signals: AbortSignal[] = [];
    let released = false;
    try {
      const fetcher = makeFetchRangeFetcher(async (_url, init) => {
        const signal = init.signal!;
        signals.push(signal);
        if (signals.length === 2) {
          return new Response(
            new ReadableStream({
              cancel() {
                released = true;
              },
            }),
            { status: 403 },
          );
        }
        if (signals.length > 2) {
          return new Promise<Response>((_resolve, reject) =>
            signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
          );
        }
        return new Response(
          new ReadableStream({
            start(controller) {
              signal.addEventListener("abort", () => controller.error(signal.reason), {
                once: true,
              });
            },
          }),
          { status: 206, headers: { "content-range": "bytes 0-262143/786432" } },
        );
      });
      await expect(
        downloadFileWithParallelRanges({
          url: "https://example.test/file",
          destinationPath: dest,
          maxBytes: 786432,
          chunkBytes: 262144,
          fetcher,
        }),
      ).rejects.toMatchObject({ code: "HTTP_STATUS", httpStatus: 403 });
      expect(released).toBe(true);
      expect(signals).toHaveLength(3);
      expect(signals[0]?.aborted).toBe(true);
      expect(signals[2]?.aborted).toBe(true);
      expect(await NodeFSP.readdir(dir)).toEqual([]);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("never deletes a destination it did not create", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumi-existing-"));
    const dest = NodePath.join(dir, "existing");
    try {
      await NodeFSP.writeFile(dest, "keep");
      await expect(
        downloadFileWithParallelRanges({
          url: "https://example.test/file",
          destinationPath: dest,
          maxBytes: 512,
          fetcher: makeRangeMockFetcher(Buffer.of(1)),
        }),
      ).rejects.toMatchObject({
        code: "FILESYSTEM",
        cause: expect.objectContaining({ code: "EEXIST" }),
      });
      expect(await NodeFSP.readFile(dest, "utf8")).toBe("keep");
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("classifies local ENOSPC write failures as FILESYSTEM without retrying chunks", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumi-enospc-"));
    const dest = NodePath.join(dir, "disk-full.bin");
    const payload = makePayload(512 * 1024);
    let rangeRequests = 0;
    const fspCjs = NodeModule.createRequire(import.meta.url)("node:fs/promises") as {
      open: typeof NodeFSP.open;
    };
    const realOpen = fspCjs.open;
    fspCjs.open = (async (...args: Parameters<typeof NodeFSP.open>) => {
      const handle = await realOpen(...args);
      const originalWrite = handle.write.bind(handle);
      let calls = 0;
      handle.write = (async (...writeArgs: Parameters<typeof handle.write>) => {
        calls += 1;
        if (calls >= 2) {
          throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
        }
        return originalWrite(...writeArgs);
      }) as typeof handle.write;
      return handle;
    }) as typeof NodeFSP.open;
    NodeModule.syncBuiltinESMExports();
    try {
      await expect(
        downloadFileWithParallelRanges({
          url: "https://example.test/disk-full.bin",
          destinationPath: dest,
          maxBytes: payload.byteLength,
          chunkBytes: 256 * 1024,
          concurrency: 2,
          maxChunkRetries: 5,
          fetcher: makeRangeMockFetcher(payload, {
            onRequest: () => {
              rangeRequests += 1;
            },
          }),
        }),
      ).rejects.toMatchObject({
        code: "FILESYSTEM",
        cause: expect.objectContaining({ code: "ENOSPC" }),
      });
      // Chunk 0 + chunk 1 at most; chunk 1 must NOT loop through 5 retries on ENOSPC.
      expect(rangeRequests).toBeLessThanOrEqual(2);
      await expect(NodeFSP.access(dest)).rejects.toThrow();
    } finally {
      fspCjs.open = realOpen;
      NodeModule.syncBuiltinESMExports();
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("strips credentials from redirected requests and every subsequent range", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumi-redirect-"));
    const seen: Array<string | null> = [];
    try {
      const fetcher = makeFetchRangeFetcher(async (url, init) => {
        const headers = new Headers(init.headers);
        seen.push(headers.get("authorization"));
        if (url === "https://example.test/asset") {
          return Response.redirect("https://assets.test/object", 302);
        }
        const start = headers.get("range") === "bytes=0-262143" ? 0 : 262144;
        return new Response(new Uint8Array(262144), {
          status: 206,
          headers: { "content-range": `bytes ${start}-${start + 262143}/524288` },
        });
      });
      await downloadFileWithParallelRanges({
        url: "https://example.test/asset",
        destinationPath: NodePath.join(dir, "asset"),
        maxBytes: 524288,
        chunkBytes: 262144,
        headers: { Authorization: "test" },
        fetcher,
      });
      expect(seen).toEqual(["test", null, null]);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("formats human-readable MB and speed progress strings", () => {
    expect(
      formatDownloadSpeedProgress("Downloading Antigravity", {
        downloadedBytes: 142.5 * 1024 * 1024,
        totalBytes: 321.1 * 1024 * 1024,
        bytesPerSecond: 23.14 * 1024 * 1024,
      }),
    ).toBe("Downloading Antigravity (142.5 MB / 321.1 MB · 23.1 MB/s)");
  });
});
