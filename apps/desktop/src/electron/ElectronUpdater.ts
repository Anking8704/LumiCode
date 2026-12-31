// oxlint-disable effecttsgo/node-builtin-import -- Runs the same shell command electron-updater would, without blocking.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import {
  downloadFileWithParallelRanges,
  ParallelDownloadError,
  stripCrossOriginSensitiveHeaders,
  type ParallelRangeFetcher,
} from "@t3tools/shared/parallelDownload";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import * as Electron from "electron";
import type { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor.js";
import { AppImageUpdater, autoUpdater, DebUpdater, MacUpdater } from "electron-updater";

import {
  checkLumiCodeWindowsUpdate,
  type WindowsFeed,
  type WindowsInstaller,
} from "../updates/lumiCodeWindowsUpdate.ts";

type AutoUpdater = typeof autoUpdater;
type UpdateHttpExecutor = Pick<ElectronHttpExecutor, "download">;

const MAX_ELECTRON_NET_REDIRECTS = 5;
const LOCAL_FILESYSTEM_ERROR_CODES = new Set([
  "EACCES",
  "EBUSY",
  "EISDIR",
  "EMFILE",
  "ENAMETOOLONG",
  "ENFILE",
  "ENOSPC",
  "ENOTDIR",
  "EPERM",
  "EROFS",
]);

export interface ElectronNetIncomingMessage {
  readonly statusCode: number;
  readonly headers: Record<string, string | Array<string>>;
  on(event: "data", listener: (chunk: Buffer) => void): unknown;
  once(event: "end", listener: () => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "aborted", listener: () => void): unknown;
}

export interface ElectronNetClientRequest {
  once(
    event: "redirect",
    listener: (
      statusCode: number,
      method: string,
      redirectUrl: string,
      responseHeaders: Record<string, Array<string>>,
    ) => void,
  ): unknown;
  once(event: "response", listener: (response: ElectronNetIncomingMessage) => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "abort", listener: () => void): unknown;
  abort(): void;
  end(): void;
}

export type ElectronNetRequestFn = (
  options: Electron.ClientRequestConstructorOptions,
) => ElectronNetClientRequest;

function hasLocalFilesystemErrorCode(cause: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = cause;
  while (current && typeof current === "object" && !visited.has(current)) {
    visited.add(current);
    const code = "code" in current ? (current as { readonly code?: unknown }).code : undefined;
    if (typeof code === "string" && LOCAL_FILESYSTEM_ERROR_CODES.has(code)) {
      return true;
    }
    current = "cause" in current ? (current as { readonly cause?: unknown }).cause : undefined;
  }
  return false;
}

function toFilesystemError(cause: unknown, message: string, signal: AbortSignal): Error {
  if (signal.aborted) {
    return new ParallelDownloadError("ABORTED", "Download cancelled.", { cause });
  }
  if (cause instanceof ParallelDownloadError) return cause;
  return new ParallelDownloadError("FILESYSTEM", cause instanceof Error ? cause.message : message, {
    cause,
  });
}

function shouldFallbackToNativeDownload(cause: unknown): boolean {
  return (
    cause instanceof ParallelDownloadError &&
    (cause.code === "RANGE_FAILED" || cause.code === "NETWORK" || cause.code === "HTTP_STATUS")
  );
}

function normalizeElectronResponseHeaders(
  headers: Record<string, string | Array<string>>,
): Record<string, string | undefined> {
  const normalized: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(headers)) {
    normalized[key.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
  }
  return normalized;
}

export function makeElectronNetRangeFetcher(
  requestFn: ElectronNetRequestFn = Electron.net.request.bind(Electron.net),
): ParallelRangeFetcher {
  return async (initialUrl, { headers, signal, onResponse, onChunk }) => {
    let currentUrl = new URL(initialUrl);
    let currentHeaders = headers ? { ...headers } : undefined;

    for (let hops = 0; hops <= MAX_ELECTRON_NET_REDIRECTS; hops++) {
      if (signal.aborted) {
        throw new ParallelDownloadError("ABORTED", "Download cancelled.", { cause: signal.reason });
      }
      if (currentUrl.protocol !== "https:") {
        throw new ParallelDownloadError(
          "NETWORK",
          `Refusing non-HTTPS download URL: ${currentUrl.protocol}`,
        );
      }

      const hopResult = await new Promise<
        | { readonly kind: "done" }
        | { readonly kind: "redirect"; readonly statusCode: number; readonly location: string }
      >((resolve, reject) => {
        let settled = false;
        let responseStarted = false;
        let failResponse: ((error: unknown) => void) | null = null;
        const finishResolve = (
          value:
            | { readonly kind: "done" }
            | { readonly kind: "redirect"; readonly statusCode: number; readonly location: string },
        ) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onAbort);
          resolve(value);
        };
        const finishReject = (error: unknown) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onAbort);
          reject(error);
        };

        const req = requestFn({
          method: "GET",
          url: currentUrl.toString(),
          redirect: "manual",
          ...(currentHeaders ? { headers: currentHeaders } : {}),
        });

        const failActiveOrSettle = (error: unknown) => {
          if (settled) return;
          if (responseStarted && failResponse) {
            failResponse(error);
            return;
          }
          finishReject(error);
        };

        const onAbort = () => {
          if (settled) return;
          req.abort();
          failActiveOrSettle(
            signal.reason ?? new ParallelDownloadError("ABORTED", "Download cancelled."),
          );
        };
        signal.addEventListener("abort", onAbort, { once: true });

        req.once("redirect", (statusCode, _method, redirectUrl) => {
          // Leaving followRedirect() uncalled cancels the underlying hop; mark settled first
          // so Electron's follow-up "Redirect was cancelled" error is ignored while we re-issue
          // the validated next hop with cross-origin sensitive headers stripped.
          finishResolve({ kind: "redirect", statusCode, location: redirectUrl });
        });

        req.once("error", (error) => {
          if (settled) return;
          if (signal.aborted) {
            failActiveOrSettle(
              signal.reason ??
                new ParallelDownloadError("ABORTED", "Download cancelled.", { cause: error }),
            );
            return;
          }
          failActiveOrSettle(new ParallelDownloadError("NETWORK", error.message, { cause: error }));
        });

        req.once("abort", () => {
          if (settled) return;
          if (signal.aborted) {
            failActiveOrSettle(
              signal.reason ?? new ParallelDownloadError("ABORTED", "Download cancelled."),
            );
            return;
          }
          failActiveOrSettle(new ParallelDownloadError("NETWORK", "Download request was aborted."));
        });

        req.once("response", (response) => {
          if (settled) {
            req.abort();
            return;
          }
          responseStarted = true;

          const queue: Array<Uint8Array> = [];
          let ended = false;
          let streamError: unknown;
          let wakeup: (() => void) | null = null;
          const notify = () => {
            const fn = wakeup;
            wakeup = null;
            fn?.();
          };
          failResponse = (error: unknown) => {
            streamError ??= error;
            // Drop unread buffered chunks so cancellation or disconnect stops immediately after
            // any currently executing onResponse/onChunk settles.
            queue.length = 0;
            notify();
          };

          // Electron requires 'end' to be attached before 'data'.
          response.once("end", () => {
            ended = true;
            notify();
          });
          response.once("error", (error) => {
            failResponse?.(new ParallelDownloadError("NETWORK", error.message, { cause: error }));
          });
          response.once("aborted", () => {
            failResponse?.(
              signal.aborted
                ? (signal.reason ?? new ParallelDownloadError("ABORTED", "Download cancelled."))
                : new ParallelDownloadError("NETWORK", "Download response was aborted."),
            );
          });
          response.on("data", (chunk) => {
            if (settled || streamError !== undefined || signal.aborted) return;
            if (chunk.byteLength > 0) {
              queue.push(chunk);
              notify();
            }
          });

          void (async () => {
            try {
              if (signal.aborted) {
                req.abort();
                finishReject(
                  signal.reason ?? new ParallelDownloadError("ABORTED", "Download cancelled."),
                );
                return;
              }
              const shouldRead = await onResponse({
                status: response.statusCode,
                headers: normalizeElectronResponseHeaders(response.headers),
                url: currentUrl.toString(),
              });
              if (!shouldRead) {
                if (signal.aborted) {
                  finishReject(
                    signal.reason ?? new ParallelDownloadError("ABORTED", "Download cancelled."),
                  );
                } else if (streamError !== undefined) {
                  finishReject(streamError);
                } else {
                  finishResolve({ kind: "done" });
                }
                req.abort();
                return;
              }
              while (true) {
                if (signal.aborted) {
                  req.abort();
                  finishReject(
                    signal.reason ?? new ParallelDownloadError("ABORTED", "Download cancelled."),
                  );
                  return;
                }
                if (streamError !== undefined) {
                  finishReject(streamError);
                  return;
                }
                if (queue.length > 0) {
                  const chunk = queue.shift()!;
                  await onChunk(chunk);
                  continue;
                }
                if (ended) {
                  finishResolve({ kind: "done" });
                  return;
                }
                await new Promise<void>((wake) => {
                  wakeup = wake;
                });
              }
            } catch (error) {
              req.abort();
              finishReject(error);
            }
          })();
        });

        req.end();
      });

      if (hopResult.kind === "done") return;

      if (!hopResult.location || hops === MAX_ELECTRON_NET_REDIRECTS) {
        throw new ParallelDownloadError(
          "HTTP_STATUS",
          `Redirect failed (${hopResult.statusCode}).`,
          {
            httpStatus: hopResult.statusCode,
          },
        );
      }
      const nextUrl = new URL(hopResult.location, currentUrl);
      currentHeaders = stripCrossOriginSensitiveHeaders(currentHeaders, currentUrl, nextUrl);
      currentUrl = nextUrl;
    }
  };
}

export function wrapHttpExecutorWithParallelDownload(
  executor: UpdateHttpExecutor,
  rangeFetcher: ParallelRangeFetcher,
  warn: (message: string) => void,
): UpdateHttpExecutor["download"] {
  const originalDownload = executor.download;
  const fetcher: ParallelRangeFetcher = (url, request) =>
    rangeFetcher(url, {
      ...request,
      onResponse: (response) => {
        // The native executor owns single-stream retries. Stop before consuming a full 200 body.
        if (response.status === 200 || response.status === 416) {
          throw new ParallelDownloadError("RANGE_FAILED", "Installer server declined ranges.");
        }
        return request.onResponse(response);
      },
    });

  return async (url, destination, options) => {
    const { sha512, cancellationToken } = options;
    if (!sha512 || url.protocol !== "https:" || /\.(?:blockmap|ya?ml)$/iu.test(url.pathname)) {
      return originalDownload.call(executor, url, destination, options);
    }
    const temporary = `${destination}.par.tmp`;
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(options.headers ?? {})) {
      if (value !== undefined && key.toLowerCase() !== "range") {
        headers[key] = Array.isArray(value) ? value.join(", ") : String(value);
      }
    }
    const transfer = async (signal: AbortSignal) => {
      try {
        await NodeFSP.rm(temporary, { force: true });
      } catch (cause) {
        throw toFilesystemError(cause, "Could not clean stale temporary installer file.", signal);
      }
      let lastTransferred = 0;
      await downloadFileWithParallelRanges({
        url: url.href,
        destinationPath: temporary,
        maxBytes: 4 * 1024 ** 3,
        expectedHash: { algorithm: "sha512", digest: sha512, encoding: "base64" },
        headers,
        signal,
        fetcher,
        onProgress: ({ downloadedBytes: transferred, totalBytes, bytesPerSecond }) => {
          const total = totalBytes ?? 0;
          options.onProgress?.({
            total,
            transferred,
            delta: transferred - lastTransferred,
            percent: total > 0 ? (100 * transferred) / total : 0,
            bytesPerSecond: Math.round(bytesPerSecond),
          });
          lastTransferred = transferred;
        },
      });
      try {
        signal.throwIfAborted();
        await NodeFSP.rm(destination, { force: true });
        signal.throwIfAborted();
        await NodeFSP.rename(temporary, destination);
        return destination;
      } catch (cause) {
        throw toFilesystemError(cause, "Could not move verified installer into place.", signal);
      } finally {
        await NodeFSP.rm(temporary, { force: true }).catch(() => {});
      }
    };
    let pending: Promise<string> | undefined;
    try {
      // Use the updater's own CancellationError so its instanceof check emits update-cancelled.
      return await cancellationToken.createPromise<string>((resolve, reject, onCancel) => {
        const controller = new AbortController();
        onCancel(() => controller.abort());
        pending = transfer(controller.signal);
        pending.then(resolve, reject);
      });
    } catch (cause) {
      if (cancellationToken.cancelled) {
        await pending?.catch(() => {});
        throw cause;
      }
      if (!shouldFallbackToNativeDownload(cause)) throw cause;
      warn("Parallel installer download unavailable. Retrying with the native updater.");
      return originalDownload.call(executor, url, destination, options);
    }
  };
}

let wrappedExecutor: UpdateHttpExecutor | undefined;
function enableWindowsParallelDownload() {
  const { httpExecutor } = autoUpdater as AutoUpdater & { httpExecutor?: UpdateHttpExecutor };
  if (!httpExecutor || httpExecutor === wrappedExecutor) return;
  httpExecutor.download = wrapHttpExecutorWithParallelDownload(
    httpExecutor,
    makeElectronNetRangeFetcher(Electron.net.request.bind(Electron.net)),
    (message) => autoUpdater.logger?.warn(message),
  );
  wrappedExecutor = httpExecutor;
}

type SpawnLog = (cmd: string, args?: Array<string>, ...rest: Array<unknown>) => Promise<boolean>;

// Electron holds the AppImage runtime's keepalive pipe and some files without O_CLOEXEC; a
// relaunched AppImage inherits them, so old runtimes and FUSE mounts never exit. bash (AppRun
// already needs it; dash cannot close multi-digit fds) closes them before exec'ing the AppImage.
// -p skips BASH_ENV and exported functions in the helper only; the AppImage still receives both.
const CLOSE_INHERITED_FDS_THEN_EXEC =
  'for fd in /proc/self/fd/*; do fd=${fd##*/}; case $fd in *[!0-9]*|[012]) ;; *) eval "exec $fd>&-" ;; esac; done; exec "$@"';

const relaunchWithoutInheritedDescriptors = (updater: AppImageUpdater) => {
  const spawnLog = (AppImageUpdater.prototype as unknown as { spawnLog: SpawnLog }).spawnLog;
  (updater as unknown as { spawnLog: SpawnLog }).spawnLog = function (cmd, args = [], ...rest) {
    return spawnLog.call(
      this,
      "bash",
      ["-p", "-c", CLOSE_INHERITED_FDS_THEN_EXEC, cmd, cmd, ...args],
      ...rest,
    );
  };
};

interface DebUpdaterInternals {
  readonly installerPath: string | null;
  readonly downloadedUpdateHelper: { readonly downloadedFileInfo: unknown } | null;
  quitAndInstallCalled: boolean;
  readonly app: { relaunch: () => void };
  readonly _logger: {
    info: (message: string) => void;
    warn: (message: string) => void;
    error: (message: string) => void;
  };
  hasCommand: (cmd: string) => boolean;
  detectPackageManager: (pms: Array<string>) => string;
  runCommandWithSudoIfNeeded: (commandWithArgs: Array<string>) => string;
  spawnSyncLog: (cmd: string, args?: Array<string>, env?: object) => string;
  sanitizeEnvPath: (envPath: string) => string;
  doInstall: (options: { readonly isForceRunAfter: boolean }) => boolean;
}

// DebUpdater runs pkexec/sudo and dpkg through spawnSync, which freezes the main thread for the
// whole polkit prompt and install. This resolves the exact command it would run (sudo choice,
// quoting, PATH sanitizing) and runs it asynchronously instead.
const runWithSudoInBackground = (updater: DebUpdaterInternals, commandWithArgs: Array<string>) => {
  let resolved: { cmd: string; args: Array<string> } | undefined;
  updater.spawnSyncLog = function (cmd, args = [], env) {
    if (cmd === "command") return DebUpdater.prototype["spawnSyncLog"].call(this, cmd, args, env);
    resolved = { cmd, args };
    return "";
  };
  try {
    updater.runCommandWithSudoIfNeeded(commandWithArgs);
  } finally {
    delete (updater as Partial<DebUpdaterInternals>).spawnSyncLog;
  }
  const { cmd, args } = resolved!;
  updater._logger.info(`Executing: ${cmd} with args: ${args}`);
  return new Promise<void>((resolve, reject) => {
    const child = NodeChildProcess.spawn(cmd, args, {
      env: { ...process.env, PATH: updater.sanitizeEnvPath(process.env.PATH ?? "") },
      shell: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.once("error", reject);
    child.once("close", (status) => {
      if (status === 0) return resolve();
      updater._logger.error(stderr);
      reject(new Error(`Command ${cmd} exited with code ${status}`));
    });
  });
};

const installDebInBackground = async (
  updater: DebUpdaterInternals,
  isSilent: boolean,
  isForceRunAfter: boolean,
) => {
  if (updater.quitAndInstallCalled) return;
  const installerPath = updater.installerPath;
  if (installerPath === null || updater.downloadedUpdateHelper?.downloadedFileInfo == null) {
    throw new Error("No update filepath provided, can't quit and install");
  }
  if (!updater.hasCommand("dpkg") && !updater.hasCommand("apt")) {
    throw new Error("Neither dpkg nor apt command found. Cannot install .deb package.");
  }
  // Only the first command is recorded: the runner never throws, so upstream's fallback never runs.
  let install: Array<string> | undefined;
  DebUpdater.installWithCommandRunner(
    updater.detectPackageManager(["dpkg", "apt"]) as "dpkg" | "apt",
    installerPath,
    (commandWithArgs) => {
      install ??= commandWithArgs;
    },
    updater._logger,
  );
  updater.quitAndInstallCalled = true;
  try {
    await runWithSudoInBackground(updater, install!).catch((error) => {
      if (install![0] !== "dpkg") throw error;
      updater._logger.warn(String(error instanceof Error ? error.message : error));
      updater._logger.warn(
        "dpkg installation failed, trying to fix broken dependencies with apt-get",
      );
      return runWithSudoInBackground(updater, ["apt-get", "install", "-f", "-y"]);
    });
  } finally {
    updater.quitAndInstallCalled = false;
  }
  // The package is installed; let electron-updater's own quitAndInstall relaunch and quit.
  updater.doInstall = function ({ isForceRunAfter }) {
    if (isForceRunAfter) this.app.relaunch();
    return true;
  };
  try {
    (updater as unknown as DebUpdater).quitAndInstall(isSilent, isForceRunAfter);
  } finally {
    delete (updater as Partial<DebUpdaterInternals>).doInstall;
  }
};

export type ElectronUpdaterFeedUrl = Parameters<AutoUpdater["setFeedURL"]>[0];

export class ElectronUpdaterCheckForUpdatesError extends Schema.TaggedError<ElectronUpdaterCheckForUpdatesError>()(
  "ElectronUpdaterCheckForUpdatesError",
  {
    channel: Schema.NullOr(Schema.String),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Electron updater failed to check for updates on channel ${this.channel ?? "default"}.`;
  }
}

export class ElectronUpdaterDownloadUpdateError extends Schema.TaggedError<ElectronUpdaterDownloadUpdateError>()(
  "ElectronUpdaterDownloadUpdateError",
  {
    channel: Schema.NullOr(Schema.String),
    cause: Schema.Defect(),
  },
) {
  get canRetryOnMirror(): boolean {
    const cause = this.cause;
    return !(
      (cause instanceof Error && cause.constructor.name === "CancellationError") ||
      (cause instanceof ParallelDownloadError &&
        (cause.code === "ABORTED" ||
          cause.code === "CHECKSUM_MISMATCH" ||
          cause.code === "SIZE_EXCEEDED" ||
          cause.code === "SIZE_MISMATCH" ||
          cause.code === "FILESYSTEM")) ||
      (cause instanceof Error && "code" in cause && cause.code === "ERR_CHECKSUM_MISMATCH") ||
      hasLocalFilesystemErrorCode(cause)
    );
  }

  override get message(): string {
    return `Electron updater failed to download the update on channel ${this.channel ?? "default"}.`;
  }
}

export class ElectronUpdaterQuitAndInstallError extends Schema.TaggedError<ElectronUpdaterQuitAndInstallError>()(
  "ElectronUpdaterQuitAndInstallError",
  {
    channel: Schema.NullOr(Schema.String),
    isSilent: Schema.Boolean,
    isForceRunAfter: Schema.Boolean,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Electron updater failed to quit and install the update on channel ${this.channel ?? "default"} (silent: ${this.isSilent}, force run after: ${this.isForceRunAfter}).`;
  }
}

export const ElectronUpdaterError = Schema.Union([
  ElectronUpdaterCheckForUpdatesError,
  ElectronUpdaterDownloadUpdateError,
  ElectronUpdaterQuitAndInstallError,
]);
export type ElectronUpdaterError = typeof ElectronUpdaterError.Type;

export class ElectronUpdater extends Context.Service<
  ElectronUpdater,
  {
    readonly setFeedURL: (options: ElectronUpdaterFeedUrl) => Effect.Effect<void>;
    readonly setAutoDownload: (value: boolean) => Effect.Effect<void>;
    readonly setAutoInstallOnAppQuit: (value: boolean) => Effect.Effect<void>;
    readonly setChannel: (channel: string) => Effect.Effect<void>;
    readonly setAllowPrerelease: (value: boolean) => Effect.Effect<void>;
    readonly allowDowngrade: Effect.Effect<boolean>;
    readonly setAllowDowngrade: (value: boolean) => Effect.Effect<void>;
    readonly setFullChangelog: (value: boolean) => Effect.Effect<void>;
    readonly setDisableDifferentialDownload: (value: boolean) => Effect.Effect<void>;
    readonly checkForUpdates: (
      manualInstall: boolean,
      windowsFeed?: WindowsFeed,
    ) => Effect.Effect<void | WindowsInstaller, ElectronUpdaterCheckForUpdatesError>;
    readonly downloadUpdate: Effect.Effect<void, ElectronUpdaterDownloadUpdateError>;
    readonly prepareInstall: Effect.Effect<void, ElectronUpdaterQuitAndInstallError>;
    readonly quitAndInstall: (options: {
      readonly isSilent: boolean;
      readonly isForceRunAfter: boolean;
    }) => Effect.Effect<void, ElectronUpdaterQuitAndInstallError>;
    readonly on: <Args extends ReadonlyArray<unknown>>(
      eventName: string,
      listener: (...args: Args) => void,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@t3tools/desktop/electron/ElectronUpdater") {}

const prepareInstall = (() => {
  type Preparation = Deferred.Deferred<void, ElectronUpdaterQuitAndInstallError>;
  let current: Preparation | undefined;
  let inFlight: Preparation | undefined;
  const failure = (cause: unknown) =>
    new ElectronUpdaterQuitAndInstallError({
      channel: autoUpdater.channel,
      isSilent: true,
      isForceRunAfter: true,
      cause,
    });

  const start = () => {
    const native = Electron.autoUpdater;
    const staged = Deferred.makeUnsafe<void, ElectronUpdaterQuitAndInstallError>();
    current = staged;
    inFlight = staged;
    const invalidate = () => {
      current = undefined;
    };
    const cleanup = () => {
      inFlight = undefined;
      native.removeListener("update-downloaded", ready);
      native.removeListener("update-not-available", unavailable);
      native.removeListener("error", fail);
    };
    const ready = () => {
      cleanup();
      Deferred.doneUnsafe(staged, Effect.void);
    };
    const fail = (cause: unknown) => {
      cleanup();
      autoUpdater.removeListener("update-downloaded", invalidate);
      invalidate();
      Deferred.doneUnsafe(staged, Effect.fail(failure(cause)));
    };
    const unavailable = () => fail(new Error("The downloaded macOS update is unavailable."));
    // MacUpdater closes its loopback feed on quitAndInstall. Reuse success until a new ZIP arrives.
    autoUpdater.once("update-downloaded", invalidate);
    native.once("update-downloaded", ready);
    native.once("update-not-available", unavailable);
    native.once("error", fail);
    try {
      native.checkForUpdates();
    } catch (cause) {
      fail(cause);
    }
    return staged;
  };

  // Timing out a caller cannot cancel Squirrel. Even a replacement ZIP must wait its turn.
  return Effect.fn("ElectronUpdater.prepareInstall")(
    function* () {
      if (!(autoUpdater instanceof MacUpdater)) return;
      if (!current && inFlight) yield* Deferred.await(inFlight).pipe(Effect.ignore);
      yield* Deferred.await(current ?? start());
    },
    Effect.timeoutOrElse({
      duration: "45 seconds",
      orElse: () => Effect.fail(failure(new Error("Timed out preparing the macOS update."))),
    }),
  );
})();

/** @public */
export const make = ElectronUpdater.of({
  setFeedURL: Effect.fn("ElectronUpdater.setFeedURL")(function (options) {
    return Effect.suspend(() => {
      autoUpdater.setFeedURL(options);
      return Effect.void;
    });
  }),
  setAutoDownload: Effect.fn("ElectronUpdater.setAutoDownload")(function (value) {
    return Effect.suspend(() => {
      autoUpdater.autoDownload = value;
      return Effect.void;
    });
  }),
  setAutoInstallOnAppQuit: Effect.fn("ElectronUpdater.setAutoInstallOnAppQuit")(function (value) {
    return Effect.suspend(() => {
      autoUpdater.autoInstallOnAppQuit = value;
      return Effect.void;
    });
  }),
  setChannel: Effect.fn("ElectronUpdater.setChannel")(function (channel) {
    return Effect.suspend(() => {
      autoUpdater.channel = channel;
      return Effect.void;
    });
  }),
  setAllowPrerelease: Effect.fn("ElectronUpdater.setAllowPrerelease")(function (value) {
    return Effect.suspend(() => {
      autoUpdater.allowPrerelease = value;
      return Effect.void;
    });
  }),
  allowDowngrade: Effect.sync(() => autoUpdater.allowDowngrade),
  setAllowDowngrade: Effect.fn("ElectronUpdater.setAllowDowngrade")(function (value) {
    return Effect.suspend(() => {
      autoUpdater.allowDowngrade = value;
      return Effect.void;
    });
  }),
  setFullChangelog: Effect.fn("ElectronUpdater.setFullChangelog")(function (value) {
    return Effect.suspend(() => {
      autoUpdater.fullChangelog = value;
      return Effect.void;
    });
  }),
  setDisableDifferentialDownload: Effect.fn("ElectronUpdater.setDisableDifferentialDownload")(
    function (value) {
      return Effect.suspend(() => {
        autoUpdater.disableDifferentialDownload = value;
        return Effect.void;
      });
    },
  ),
  checkForUpdates: Effect.fn("ElectronUpdater.checkForUpdates")(function* (
    manualInstall,
    windowsFeed?: WindowsFeed,
  ) {
    const channel = autoUpdater.channel;
    const arch = yield* HostProcess.Architecture;
    return yield* Effect.tryPromise({
      try: async () => {
        if (windowsFeed) return checkLumiCodeWindowsUpdate(autoUpdater, windowsFeed, arch);
        if (!manualInstall || !(autoUpdater instanceof AppImageUpdater)) {
          await autoUpdater.checkForUpdates();
          return;
        }
        // AppImageUpdater skips even metadata without APPIMAGE. The activation check is
        // synchronous. Packaged apps still read resources/app-update.yml.
        const previous = autoUpdater.forceDevUpdateConfig;
        try {
          autoUpdater.forceDevUpdateConfig = true;
          return autoUpdater.checkForUpdates().then(() => undefined);
        } finally {
          autoUpdater.forceDevUpdateConfig = previous;
        }
      },
      catch: (cause) => new ElectronUpdaterCheckForUpdatesError({ channel, cause }),
    });
  }),
  downloadUpdate: Effect.gen(function* () {
    const channel = autoUpdater.channel;
    const platform = yield* HostProcess.Platform;
    return yield* Effect.tryPromise({
      try: () => {
        if (platform === "win32") enableWindowsParallelDownload();
        return autoUpdater.downloadUpdate();
      },
      catch: (cause) => new ElectronUpdaterDownloadUpdateError({ channel, cause }),
    }).pipe(Effect.asVoid);
  }),
  prepareInstall: prepareInstall(),
  quitAndInstall: Effect.fn("ElectronUpdater.quitAndInstall")(function ({
    isSilent,
    isForceRunAfter,
  }) {
    return Effect.suspend(() => {
      const channel = autoUpdater.channel;
      if (autoUpdater instanceof AppImageUpdater) relaunchWithoutInheritedDescriptors(autoUpdater);
      if (autoUpdater instanceof DebUpdater) {
        const updater = autoUpdater as unknown as DebUpdaterInternals;
        return Effect.tryPromise({
          try: () => installDebInBackground(updater, isSilent, isForceRunAfter),
          catch: (cause) =>
            new ElectronUpdaterQuitAndInstallError({
              channel,
              isSilent,
              isForceRunAfter,
              cause,
            }),
        });
      }
      return Effect.try({
        try: () => autoUpdater.quitAndInstall(isSilent, isForceRunAfter),
        catch: (cause) =>
          new ElectronUpdaterQuitAndInstallError({
            channel,
            isSilent,
            isForceRunAfter,
            cause,
          }),
      });
    });
  }),
  on: Effect.fn("ElectronUpdater.on")(function (eventName, listener) {
    const eventTarget = autoUpdater as unknown as {
      on: (eventName: string, listener: (...args: Array<unknown>) => void) => void;
      removeListener: (eventName: string, listener: (...args: Array<unknown>) => void) => void;
    };
    const untypedListener = listener as unknown as (...args: Array<unknown>) => void;
    return Effect.acquireRelease(
      Effect.sync(() => {
        eventTarget.on(eventName, untypedListener);
      }),
      () =>
        Effect.sync(() => {
          eventTarget.removeListener(eventName, untypedListener);
        }),
    ).pipe(Effect.asVoid);
  }),
});

export const layer = Layer.succeed(ElectronUpdater, make);
