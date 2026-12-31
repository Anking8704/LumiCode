// oxlint-disable effecttsgo/node-builtin-import -- Intercepts the spawn electron-updater requires natively.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Path from "effect/Path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { makeFetchRangeFetcher, type ParallelRangeFetcher } from "@t3tools/shared/parallelDownload";
import { autoUpdater, CancellationToken, type ProgressInfo } from "electron-updater";
import type { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor.js";
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";
import { expect, vi } from "vite-plus/test";

// electron-updater requires Electron natively, outside vi.mock's reach, and builds its
// autoUpdater singleton as soon as it is imported.
const nativeUpdater = vi.hoisted(() => {
  const NodeModule = process.getBuiltinModule("node:module");
  const NodeEvents = process.getBuiltinModule("node:events");
  const require = NodeModule.createRequire(import.meta.url);
  const electronPath = NodeModule.createRequire(require.resolve("electron-updater")).resolve(
    "electron",
  );
  const electronModule = new NodeModule.Module(electronPath);
  electronModule.filename = electronPath;
  electronModule.loaded = true;
  electronModule.exports = {
    app: {
      getVersion: () => "1.0.0",
      getName: () => "T3 Code",
      isPackaged: true,
      quit: () => undefined,
      once: () => undefined,
    },
    autoUpdater: new NodeEvents.EventEmitter(),
  };
  require.cache[electronPath] = electronModule;
  return electronModule.exports.autoUpdater as InstanceType<typeof NodeEvents.EventEmitter>;
});

import * as ElectronUpdater from "./ElectronUpdater.ts";

const installerUrl = new URL("https://example.test/release.exe");
const digest = (data: Buffer) => NodeCrypto.createHash("sha512").update(data).digest("base64");

async function installerFixtureWithFetcher(rangeFetcher: ParallelRangeFetcher) {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumi-installer-"));
  const destination = NodePath.join(directory, "installer.exe");
  const executor = {
    download: vi.fn<ElectronHttpExecutor["download"]>().mockResolvedValue("native"),
  };
  const warn = vi.fn();
  const download = ElectronUpdater.wrapHttpExecutorWithParallelDownload(
    executor,
    rangeFetcher,
    warn,
  );
  return {
    destination,
    download,
    executor,
    warn,
    options: {
      cancellationToken: new CancellationToken(),
      sha512: digest(Buffer.from("installer")),
    },
    async [Symbol.asyncDispose]() {
      await NodeFSP.rm(directory, { force: true, recursive: true });
    },
  };
}

function installerFixture(fetchFn: Parameters<typeof makeFetchRangeFetcher>[0]) {
  return installerFixtureWithFetcher(makeFetchRangeFetcher(fetchFn));
}

describe("Windows installer downloads", () => {
  it("streams concurrent ranges, reports progress and replaces existing output only after SHA-512 verification", async () => {
    const payload = Buffer.alloc(8 * 1024 * 1024 + 1);
    payload.write("MZ");
    payload[payload.length - 1] = 123;
    const ranges: string[] = [];
    const requested = Promise.withResolvers<void>();
    await using fixture = await installerFixture(async (_url, init) => {
      const headers = new Headers(init.headers);
      expect(headers.get("accept")).toBe("application/octet-stream");
      const range = headers.get("range")!;
      ranges.push(range);
      const [, from, to] = /^bytes=(\d+)-(\d+)$/u.exec(range)!;
      const start = Number(from);
      const end = Math.min(Number(to), payload.length - 1);
      if (ranges.length === 3) requested.resolve();
      return new Response(
        new ReadableStream({
          async pull(controller) {
            await requested.promise;
            controller.enqueue(payload.subarray(start, end + 1));
            controller.close();
          },
        }),
        {
          status: 206,
          headers: { "content-range": `bytes ${start}-${end}/${payload.length}` },
        },
      );
    });
    const { destination, options, download } = fixture;
    await NodeFSP.writeFile(destination, "partial differential download");
    await NodeFSP.writeFile(destination + ".par.tmp", "stale");
    const events: ProgressInfo[] = [];
    expect(
      await download(installerUrl, destination, {
        ...options,
        headers: { accept: "application/octet-stream" },
        sha512: digest(payload),
        onProgress: (p) => events.push(p),
      }),
    ).toBe(destination);
    expect(ranges).toEqual(["bytes=0-4194303", "bytes=4194304-8388607", "bytes=8388608-8388608"]);
    expect(fixture.executor.download).not.toHaveBeenCalled();
    expect(events.at(-1)).toMatchObject({
      percent: 100,
      total: payload.length,
      transferred: payload.length,
    });
    expect(events.reduce((sum, event) => sum + event.delta, 0)).toBe(payload.length);
    expect(events.every((event) => event.bytesPerSecond > 0 && event.delta >= 0)).toBe(true);
    expect(options.cancellationToken.listenerCount("cancel")).toBe(0);
    expect((await NodeFSP.readFile(destination)).equals(payload)).toBe(true);
    await expect(NodeFSP.stat(destination + ".par.tmp")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("aborts every in-flight range and waits for cleanup before rejecting with CancellationError", async () => {
    const started = Promise.withResolvers<void>();
    const signals: AbortSignal[] = [];
    const cancelBody = vi.fn();
    await using fixture = await installerFixture(async (_url, init) => {
      const signal = init.signal!;
      signals.push(signal);
      if (signals.length === 3) started.resolve();
      if (signals.length === 1) {
        return new Response(new ReadableStream({ cancel: cancelBody }), {
          status: 206,
          headers: { "content-range": "bytes 0-4194303/8388609" },
        });
      }
      return new Promise<Response>((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
      );
    });
    const { download, destination, options, executor } = fixture;
    const task = download(installerUrl, destination, options);
    await started.promise;
    options.cancellationToken.cancel();
    const error = await task.catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).constructor.name).toBe("CancellationError");
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(cancelBody).toHaveBeenCalledOnce();
    expect(options.cancellationToken.listenerCount("cancel")).toBe(0);
    expect(executor.download).not.toHaveBeenCalled();
    expect(await NodeFSP.readdir(NodePath.dirname(destination))).toEqual([]);
  });

  it("refuses a checksum mismatch without retrying or publishing", async () => {
    await using fixture = await installerFixture(
      async () =>
        new Response("tampered", {
          status: 206,
          headers: { "content-range": "bytes 0-7/8" },
        }),
    );
    const { download, destination, options, executor } = fixture;
    await NodeFSP.writeFile(destination, "old");
    await expect(download(installerUrl, destination, options)).rejects.toMatchObject({
      code: "CHECKSUM_MISMATCH",
    });
    expect(executor.download).not.toHaveBeenCalled();
    expect(await NodeFSP.readFile(destination, "utf8")).toBe("old");
    await expect(NodeFSP.stat(destination + ".par.tmp")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each(["unsupported", "network"])(
    "delegates to the same native executor on %s",
    async (mode) => {
      await using fixture = await installerFixture(async () => {
        if (mode === "network") throw new Error("offline");
        return new Response("no ranges");
      });
      const { download, destination, options, executor, warn } = fixture;
      expect(await download(installerUrl, destination, options)).toBe("native");
      expect(warn).toHaveBeenCalledOnce();
      expect(executor.download).toHaveBeenCalledExactlyOnceWith(installerUrl, destination, options);
      expect(executor.download.mock.contexts[0]).toBe(executor);
      expect(await NodeFSP.readdir(NodePath.dirname(destination))).toEqual([]);
    },
  );

  it("leaves metadata, differential downloads and non-HTTPS requests alone", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    await using fixture = await installerFixture(fetchFn);
    const { download, destination, options } = fixture;
    for (const url of [
      "https://example.test/latest.yml",
      "https://example.test/file.blockmap",
      "http://example.test/installer.exe",
    ]) {
      expect(await download(new URL(url), destination, options)).toBe("native");
    }
    expect(await download(installerUrl, destination, { ...options, sha512: null })).toBe("native");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("follows GitHub cross-origin 302 redirects via Electron.net.request into parallel 206 chunks without falling back", async () => {
    const payload = Buffer.alloc(8 * 1024 * 1024 + 7);
    payload.write("MZ");
    payload[payload.length - 1] = 42;
    const githubUrl = new URL(
      "https://github.com/Anking8704/LumiCode/releases/download/v0.2.9/LumiCode-0.2.9-x64.exe",
    );
    const cdnUrl = "https://release-assets.githubusercontent.com/signed/LumiCode-0.2.9-x64.exe";
    const seenRequests: Array<{
      readonly url: string;
      readonly range: string | undefined;
      readonly authorization: string | undefined;
      readonly cookie: string | undefined;
      readonly accept: string | undefined;
      readonly redirect: string | undefined;
    }> = [];
    const cdnRangesStarted = Promise.withResolvers<void>();
    let cdnCount = 0;

    const fakeNetRequest: ElectronUpdater.ElectronNetRequestFn = (reqOptions) => {
      const req = new NodeEvents.EventEmitter() as NodeEvents.EventEmitter &
        ElectronUpdater.ElectronNetClientRequest;
      let aborted = false;
      req.abort = () => {
        if (aborted) return;
        aborted = true;
        queueMicrotask(() => req.emit("abort"));
      };
      req.end = () => {
        const hdrs = Object.fromEntries(
          Object.entries(reqOptions.headers ?? {}).map(([k, v]) => [
            k.toLowerCase(),
            Array.isArray(v) ? v.join(", ") : v,
          ]),
        );
        seenRequests.push({
          url: reqOptions.url ?? "",
          range: hdrs["range"],
          authorization: hdrs["authorization"],
          cookie: hdrs["cookie"],
          accept: hdrs["accept"],
          redirect: reqOptions.redirect,
        });
        queueMicrotask(() => {
          if (aborted) return;
          if (reqOptions.url === githubUrl.href) {
            // Reproduces Electron 44 ClientRequest behavior: emits 'redirect', and because
            // followRedirect() is not invoked synchronously, immediately emits 'error'.
            req.emit("redirect", 302, "GET", cdnUrl, { location: [cdnUrl] });
            req.emit("error", new Error("Redirect was cancelled"));
            return;
          }
          expect(reqOptions.url).toBe(cdnUrl);
          const match = /^bytes=(\d+)-(\d+)$/u.exec(hdrs["range"] ?? "");
          expect(match).not.toBeNull();
          const start = Number(match![1]);
          const end = Math.min(Number(match![2]), payload.length - 1);
          cdnCount += 1;
          if (cdnCount === 3) cdnRangesStarted.resolve();

          const res = new NodeEvents.EventEmitter() as NodeEvents.EventEmitter &
            ElectronUpdater.ElectronNetIncomingMessage;
          Object.assign(res, {
            statusCode: 206,
            headers: { "content-range": `bytes ${start}-${end}/${payload.length}` },
          });
          req.emit("response", res);
          void cdnRangesStarted.promise.then(() => {
            if (aborted) return;
            res.emit("data", payload.subarray(start, end + 1));
            res.emit("end");
          });
        });
      };
      return req;
    };

    const fetcher = ElectronUpdater.makeElectronNetRangeFetcher(fakeNetRequest);
    await using fixture = await installerFixtureWithFetcher(fetcher);
    const { destination, download, executor, warn, options } = fixture;

    expect(
      await download(githubUrl, destination, {
        ...options,
        headers: {
          Authorization: "Bearer gh-secret",
          Cookie: "session=secret",
          Accept: "application/octet-stream",
        },
        sha512: digest(payload),
      }),
    ).toBe(destination);

    expect(executor.download).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(seenRequests).toHaveLength(4);
    expect(seenRequests[0]).toMatchObject({
      url: githubUrl.href,
      range: "bytes=0-4194303",
      authorization: "Bearer gh-secret",
      cookie: "session=secret",
      accept: "application/octet-stream",
      redirect: "manual",
    });
    expect(seenRequests.slice(1).map((r) => r.url)).toEqual([cdnUrl, cdnUrl, cdnUrl]);
    expect(seenRequests.slice(1).map((r) => r.range)).toEqual([
      "bytes=0-4194303",
      "bytes=4194304-8388607",
      `bytes=8388608-${payload.length - 1}`,
    ]);
    expect(seenRequests.slice(1).every((r) => r.authorization === undefined)).toBe(true);
    expect(seenRequests.slice(1).every((r) => r.cookie === undefined)).toBe(true);
    expect(seenRequests.slice(1).every((r) => r.accept === "application/octet-stream")).toBe(true);
    expect((await NodeFSP.readFile(destination)).equals(payload)).toBe(true);
  });

  it("does not fall back to native download on local ENOSPC write failures", async () => {
    const payload = Buffer.from("installer-bytes");
    const fspCjs = NodeModule.createRequire(import.meta.url)("node:fs/promises") as {
      open: typeof NodeFSP.open;
    };
    const realOpen = fspCjs.open;
    let injected = false;
    fspCjs.open = (async (...args: Parameters<typeof NodeFSP.open>) => {
      if (!injected) {
        injected = true;
        throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
      }
      return realOpen(...args);
    }) as typeof NodeFSP.open;
    NodeModule.syncBuiltinESMExports();
    try {
      await using fixture = await installerFixture(
        async () =>
          new Response(payload, {
            status: 206,
            headers: { "content-range": `bytes 0-${payload.length - 1}/${payload.length}` },
          }),
      );
      const { download, destination, options, executor, warn } = fixture;
      await expect(
        download(installerUrl, destination, { ...options, sha512: digest(payload) }),
      ).rejects.toMatchObject({
        code: "FILESYSTEM",
        cause: expect.objectContaining({ code: "ENOSPC" }),
      });
      expect(executor.download).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      fspCjs.open = realOpen;
      NodeModule.syncBuiltinESMExports();
    }
  });

  it("does not fall back to native download when post-verify rename fails locally", async () => {
    const payload = Buffer.from("verified-installer");
    const fspCjs = NodeModule.createRequire(import.meta.url)("node:fs/promises") as {
      rename: typeof NodeFSP.rename;
    };
    const realRename = fspCjs.rename;
    let injected = false;
    fspCjs.rename = (async (...args: Parameters<typeof NodeFSP.rename>) => {
      if (!injected) {
        injected = true;
        throw Object.assign(new Error("EBUSY: file locked"), { code: "EBUSY" });
      }
      return realRename(...args);
    }) as typeof NodeFSP.rename;
    NodeModule.syncBuiltinESMExports();
    try {
      await using fixture = await installerFixture(
        async () =>
          new Response(payload, {
            status: 206,
            headers: { "content-range": `bytes 0-${payload.length - 1}/${payload.length}` },
          }),
      );
      const { download, destination, options, executor, warn } = fixture;
      await expect(
        download(installerUrl, destination, { ...options, sha512: digest(payload) }),
      ).rejects.toMatchObject({
        code: "FILESYSTEM",
        cause: expect.objectContaining({ code: "EBUSY" }),
      });
      expect(executor.download).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      await expect(NodeFSP.stat(destination + ".par.tmp")).rejects.toMatchObject({
        code: "ENOENT",
      });
    } finally {
      fspCjs.rename = realRename;
      NodeModule.syncBuiltinESMExports();
    }
  });

  it("does not fall back to native download on SIZE_EXCEEDED", async () => {
    const hugeTotal = 5 * 1024 ** 3;
    await using fixture = await installerFixture(
      async () =>
        new Response(Buffer.alloc(8), {
          status: 206,
          headers: { "content-range": `bytes 0-7/${hugeTotal}` },
        }),
    );
    const { download, destination, options, executor, warn } = fixture;
    await expect(download(installerUrl, destination, options)).rejects.toMatchObject({
      code: "SIZE_EXCEEDED",
    });
    expect(executor.download).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("waits for an in-flight chunk write before resuming chunk 0 after mid-write Electron disconnect", async () => {
    const payload = Buffer.alloc(8 * 1024 * 1024 + 7);
    for (let i = 0; i < payload.length; i += 4096) {
      payload[i] = (i / 4096) & 0xff;
    }
    const firstWriteSize = 64 * 1024;
    const firstWriteStarted = Promise.withResolvers<void>();
    const releaseFirstWrite = Promise.withResolvers<void>();
    const seenRanges: Array<string> = [];
    let droppedChunk0 = false;

    const fspCjs = NodeModule.createRequire(import.meta.url)("node:fs/promises") as {
      open: typeof NodeFSP.open;
    };
    const realOpen = fspCjs.open;
    fspCjs.open = (async (...args: Parameters<typeof NodeFSP.open>) => {
      const handle = await realOpen(...args);
      const originalWrite = handle.write.bind(handle);
      let blockedOnce = false;
      handle.write = (async (...writeArgs: ReadonlyArray<unknown>) => {
        const position = writeArgs[3];
        if (!blockedOnce && position === 0) {
          blockedOnce = true;
          firstWriteStarted.resolve();
          await releaseFirstWrite.promise;
        }
        return (originalWrite as (...args: ReadonlyArray<unknown>) => Promise<unknown>)(
          ...writeArgs,
        );
      }) as typeof handle.write;
      return handle;
    }) as typeof NodeFSP.open;
    NodeModule.syncBuiltinESMExports();

    try {
      const fakeNetRequest: ElectronUpdater.ElectronNetRequestFn = (reqOptions) => {
        const req = new NodeEvents.EventEmitter() as NodeEvents.EventEmitter &
          ElectronUpdater.ElectronNetClientRequest;
        let aborted = false;
        req.abort = () => {
          if (aborted) return;
          aborted = true;
          queueMicrotask(() => req.emit("abort"));
        };
        req.end = () => {
          const hdrs = Object.fromEntries(
            Object.entries(reqOptions.headers ?? {}).map(([k, v]) => [
              k.toLowerCase(),
              Array.isArray(v) ? v.join(", ") : v,
            ]),
          );
          const range = hdrs["range"] ?? "";
          seenRanges.push(range);
          const match = /^bytes=(\d+)-(\d+)$/u.exec(range);
          expect(match).not.toBeNull();
          const start = Number(match![1]);
          const end = Math.min(Number(match![2]), payload.length - 1);

          queueMicrotask(() => {
            if (aborted) return;
            const res = new NodeEvents.EventEmitter() as NodeEvents.EventEmitter &
              ElectronUpdater.ElectronNetIncomingMessage;
            Object.assign(res, {
              statusCode: 206,
              headers: { "content-range": `bytes ${start}-${end}/${payload.length}` },
            });
            req.emit("response", res);

            if (!droppedChunk0 && start === 0) {
              droppedChunk0 = true;
              // Emit first 64 KiB + an unread trailing chunk, wait until writeAt(0) is mid-flight,
              // then simulate Electron _die() emitting error on both req and res simultaneously.
              res.emit("data", payload.subarray(0, firstWriteSize));
              res.emit("data", payload.subarray(firstWriteSize, firstWriteSize * 2));
              void firstWriteStarted.promise.then(() => {
                req.emit("error", new Error("net::ERR_CONNECTION_RESET"));
                res.emit("error", new Error("net::ERR_CONNECTION_RESET"));
                queueMicrotask(() => releaseFirstWrite.resolve());
              });
              return;
            }

            res.emit("data", payload.subarray(start, end + 1));
            res.emit("end");
          });
        };
        return req;
      };

      const fetcher = ElectronUpdater.makeElectronNetRangeFetcher(fakeNetRequest);
      await using fixture = await installerFixtureWithFetcher(fetcher);
      const { destination, download, executor, warn, options } = fixture;

      expect(
        await download(installerUrl, destination, {
          ...options,
          sha512: digest(payload),
        }),
      ).toBe(destination);

      // Must resume chunk 0 from exact completed byte offset (65536), NOT 0, and never fall back.
      expect(seenRanges).toContain(`bytes=${firstWriteSize}-4194303`);
      expect(seenRanges.filter((r) => r === "bytes=0-4194303")).toHaveLength(1);
      expect(executor.download).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      expect((await NodeFSP.readFile(destination)).equals(payload)).toBe(true);
    } finally {
      fspCjs.open = realOpen;
      NodeModule.syncBuiltinESMExports();
    }
  });
});

const childProcess = NodeModule.createRequire(import.meta.url)("node:child_process") as {
  spawn: (
    command: string,
    args: ReadonlyArray<string>,
    options: NodeChildProcess.SpawnOptions,
  ) => NodeChildProcess.ChildProcess;
};

describe.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
  "ElectronUpdater macOS install",
  () => {
    it.effect(
      "retries a failed macOS install without fetching the staged archive again and stages a replacement",
      () =>
        Effect.gen(function* () {
          const updater = yield* ElectronUpdater.ElectronUpdater;
          autoUpdater.logger = null;
          yield* updater.setAutoInstallOnAppQuit(false);
          const checkForUpdates = vi
            .fn(() => nativeUpdater.emit("update-downloaded"))
            .mockImplementationOnce(() =>
              nativeUpdater.emit("error", new Error("Local feed unavailable")),
            );
          const quitAndInstall = vi.fn().mockImplementationOnce(() => {
            nativeUpdater.emit("error", new Error("Installer refused to relaunch"));
          });
          Object.assign(nativeUpdater, { checkForUpdates, quitAndInstall });
          const before = nativeUpdater.listenerCount("update-downloaded");
          const failure = yield* Effect.flip(updater.prepareInstall);
          assert.equal(failure._tag, "ElectronUpdaterQuitAndInstallError");
          assert.equal(nativeUpdater.listenerCount("update-downloaded"), before);
          assert.equal(quitAndInstall.mock.calls.length, 0);
          checkForUpdates.mockClear();
          checkForUpdates.mockImplementationOnce(() => true);
          const slow = yield* updater.prepareInstall.pipe(Effect.flip, Effect.forkChild);
          yield* TestClock.adjust("45 seconds");
          assert.equal((yield* Fiber.join(slow))._tag, "ElectronUpdaterQuitAndInstallError");
          const retry = yield* updater.prepareInstall.pipe(
            Effect.forkChild({ startImmediately: true }),
          );
          assert.equal(checkForUpdates.mock.calls.length, 1);
          nativeUpdater.emit("update-downloaded");
          yield* Fiber.join(retry);
          assert.equal(nativeUpdater.listenerCount("update-downloaded"), before);
          assert.equal(quitAndInstall.mock.calls.length, 0);
          const onError = vi.fn();
          yield* updater.on("error", onError);
          const install = updater.quitAndInstall({ isSilent: true, isForceRunAfter: true });
          yield* install;
          assert.equal(onError.mock.calls.length, 1);

          yield* updater.prepareInstall;
          yield* install;
          assert.equal(checkForUpdates.mock.calls.length, 1);
          assert.equal(quitAndInstall.mock.calls.length, 2);

          autoUpdater.emit("update-downloaded", {
            version: "1.0.2",
            downloadedFile: "/cache/update.zip",
            files: [],
            path: "update.zip",
            sha512: "test",
            releaseDate: "2026-12-14T00:00:00Z",
          });
          yield* updater.prepareInstall;
          assert.equal(checkForUpdates.mock.calls.length, 2);
        }).pipe(Effect.provide(ElectronUpdater.layer)),
    );
  },
);

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
  "ElectronUpdater AppImage install",
  () => {
    it.live("relaunches the installed AppImage without the updating process's descriptors", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-appimage-install-" });
        const appImagePath = path.join(dir, "T3-Code.AppImage");
        const stagedPath = path.join(dir, "T3-Code-1.0.1.AppImage");
        const fdReportPath = path.join(dir, "relaunched-fds.txt");
        yield* fileSystem.writeFileString(appImagePath, "old AppImage");
        yield* fileSystem.writeFileString(
          stagedPath,
          `#!/bin/sh\nls /proc/self/fd > '${fdReportPath}'\n`,
        );
        yield* fileSystem.chmod(stagedPath, 0o755);

        yield* Effect.acquireRelease(
          Effect.sync(() => vi.stubEnv("APPIMAGE", appImagePath)),
          () => Effect.sync(() => vi.unstubAllEnvs()),
        );

        autoUpdater.logger = null;
        Object.assign(autoUpdater, {
          downloadedUpdateHelper: {
            file: stagedPath,
            downloadedFileInfo: { isAdminRightsRequired: false },
          },
        });

        // Electron's main process holds the AppImage runtime's keepalive pipe and some
        // Chromium files without O_CLOEXEC. Node cannot hold such a descriptor, so the
        // relaunch runs with fd 7 opened that way to stand in for them.
        const relaunched = yield* Deferred.make<void>();
        const realSpawn = childProcess.spawn;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            childProcess.spawn = (command, args, options) => {
              const child = realSpawn(
                "bash",
                ["-c", 'exec 7</dev/null; exec "$@"', "leaky-parent", command, ...args],
                options,
              );
              child.once("exit", () => Deferred.doneUnsafe(relaunched, Effect.void));
              return child;
            };
            NodeModule.syncBuiltinESMExports();
          }),
          () =>
            Effect.sync(() => {
              childProcess.spawn = realSpawn;
              NodeModule.syncBuiltinESMExports();
            }),
        );

        const electronUpdater = yield* ElectronUpdater.ElectronUpdater;
        yield* electronUpdater.quitAndInstall({ isSilent: true, isForceRunAfter: true });
        yield* Deferred.await(relaunched);

        const descriptors = (yield* fileSystem.readFileString(fdReportPath)).trim().split("\n");
        assert.notInclude(
          descriptors,
          "7",
          `relaunched AppImage inherited the updating process's fd 7 (open fds: ${descriptors.join(" ")})`,
        );
      }).pipe(Effect.provide([ElectronUpdater.layer, NodeServices.layer])),
    );
  },
);
