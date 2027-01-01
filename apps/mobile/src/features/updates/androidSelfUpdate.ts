import {
  LUMICODE_MIRROR,
  LUMICODE_MOBILE_MANIFEST,
  LUMICODE_PAGES_FEED,
  LUMICODE_RELEASES,
  LumiCodeMobileManifest,
  lumiCodeApkName,
  lumiCodeReleaseUrl,
} from "@t3tools/shared/lumicodeUpdates";
import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";
import * as Schema from "effect/Schema";

export type AndroidUpdateManifest = typeof LumiCodeMobileManifest.Type;
const decodeManifest = Schema.decodeUnknownSync(LumiCodeMobileManifest, {
  onExcessProperty: "error",
});
export function parseAndroidManifest(input: unknown): AndroidUpdateManifest {
  const manifest = decodeManifest(input);
  const name = lumiCodeApkName(manifest.version);
  const url = lumiCodeReleaseUrl(manifest.version, name);
  if (
    manifest.apkName !== name ||
    manifest.url !== url ||
    (manifest.mirrorUrl !== undefined && manifest.mirrorUrl !== LUMICODE_MIRROR + url)
  ) {
    throw new Error("Invalid LumiCode release URL or APK file name.");
  }
  return manifest;
}

export interface InstalledAndroidVersion {
  readonly version: string | null;
  readonly build: string | null;
}

export function isNewerAndroidVersion(
  remote: Pick<AndroidUpdateManifest, "version" | "versionCode">,
  local: InstalledAndroidVersion,
) {
  const code = Number(local.build);
  // Android will reject a lower versionCode, even if its display version looks newer.
  if (Number.isSafeInteger(code) && code > 0 && code !== remote.versionCode) {
    return remote.versionCode > code;
  }
  return (
    !!local.version &&
    !!parseSemver(local.version) &&
    compareSemverVersions(remote.version, local.version) > 0
  );
}

export interface AndroidUpdateNative {
  fetchManifest(url: string, redirect: "error" | "manual"): Promise<string>;
  downloadApk(id: string, url: string, name: string, size: number, sha256: string): Promise<string>;
  addListener(
    event: "onUpdateProgress",
    listener: (event: { id: string; percent: number }) => void,
  ): { remove(): void };
  cancelDownload(id: string): Promise<void>;
  sha256File(uri: string): Promise<{ size: number; sha256: string }>;
  deleteApk(uri: string): Promise<void>;
  canRequestPackageInstalls(): Promise<boolean>;
  openInstallUnknownAppsSettings(): Promise<void>;
  installApk(uri: string, size: number, sha256: string, code: number): Promise<void>;
}

interface AndroidUpdateEnvironment {
  readonly native: AndroidUpdateNative;
  readonly local: InstalledAndroidVersion;
  readonly manifestUrl?: string | undefined;
  readonly now: () => number;
  readonly isActive: () => boolean;
  readonly readState: () => Promise<string | null>;
  readonly saveState: (state: string) => Promise<void>;
}

const PRIMARY = LUMICODE_PAGES_FEED.url + LUMICODE_MOBILE_MANIFEST;
const FALLBACK = LUMICODE_RELEASES + "/latest/download/" + LUMICODE_MOBILE_MANIFEST;
const AUTOMATIC_INTERVAL = 6 * 60 * 60 * 1000;

async function fetchUpdate({ native, manifestUrl }: AndroidUpdateEnvironment) {
  const primary = manifestUrl || PRIMARY;
  // Keep build-time overrides on the author's origin. Native I/O checks every redirect before connecting.
  if (
    !primary.startsWith(LUMICODE_PAGES_FEED.url) ||
    !/^[a-zA-Z0-9_-]+\.json$/.test(primary.slice(LUMICODE_PAGES_FEED.url.length))
  ) {
    throw new Error("Untrusted update feed.");
  }
  const raw = await native
    .fetchManifest(primary, "error")
    .catch(() => native.fetchManifest(FALLBACK, "manual"));
  return parseAndroidManifest(JSON.parse(raw));
}

export interface AndroidUpdateState {
  readonly status:
    | "idle"
    | "checking"
    | "current"
    | "available"
    | "downloading"
    | "verifying"
    | "permission"
    | "ready"
    | "installing"
    | "error";
  readonly manifest: AndroidUpdateManifest | null;
  readonly error: "check" | "download" | "integrity" | "install" | "settings" | null;
  readonly percent: number;
  readonly usingMirror: boolean;
  readonly dismissed: boolean;
}

export const initialAndroidUpdateState: AndroidUpdateState = {
  status: "idle",
  manifest: null,
  error: null,
  percent: 0,
  usingMirror: false,
  dismissed: false,
};

const cacheSchema = Schema.Struct({
  checkedAt: Schema.Finite,
  ignored: Schema.String,
  manifest: Schema.Unknown,
});
const decodeCache = Schema.decodeUnknownSync(Schema.fromJsonString(cacheSchema));
const releaseId = (manifest: AndroidUpdateManifest) =>
  `${manifest.version}:${manifest.versionCode}`;

export function createAndroidSelfUpdater(environment: AndroidUpdateEnvironment) {
  const { native, local } = environment;
  const listeners = new Set<() => void>();
  let state = initialAndroidUpdateState;
  let lastChecked = 0;
  let ignored = "";
  let file: string | undefined;
  let operation: { id: string; cancelled: boolean } | undefined;
  let sequence = 0;
  let checking: Promise<void> | undefined;
  let saved: Promise<void> = Promise.resolve();

  function publish(patch: Partial<AndroidUpdateState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }
  function persist() {
    const value = JSON.stringify({ checkedAt: lastChecked, ignored, manifest: state.manifest });
    saved = saved.then(() => environment.saveState(value)).catch(() => {});
    return saved;
  }
  function offer(manifest: AndroidUpdateManifest) {
    const newer = isNewerAndroidVersion(manifest, local);
    publish({
      ...initialAndroidUpdateState,
      status: newer ? "available" : "current",
      manifest: newer ? manifest : null,
      dismissed: ignored === releaseId(manifest),
    });
  }

  let initialized = false;
  async function performCheck(manual: boolean) {
    if (!initialized) {
      initialized = true;
      try {
        const raw = await environment.readState();
        if (raw) {
          const cached = decodeCache(raw);
          ignored = cached.ignored;
          if (cached.manifest) offer(parseAndroidManifest(cached.manifest));
          lastChecked = cached.checkedAt;
        }
      } catch {
        // A missing or damaged local preference must never prevent a fresh trusted check.
      }
    }
    const now = environment.now();
    if (!manual && lastChecked > 0 && now >= lastChecked && now - lastChecked < AUTOMATIC_INTERVAL)
      return;
    if (file || operation || state.status === "installing") return;
    lastChecked = now;
    publish({ status: "checking", error: null });
    try {
      offer(await fetchUpdate(environment));
    } catch {
      publish({ ...initialAndroidUpdateState, status: "error", error: "check" });
    }
    await persist();
  }

  function check(manual = true) {
    if (checking) return checking;
    checking = performCheck(manual).finally(() => {
      checking = undefined;
    });
    return checking;
  }

  async function discard(uri: string) {
    file = undefined;
    await native.deleteApk(uri).catch(() => {});
  }

  async function install() {
    const manifest = state.manifest;
    const uri = file;
    if (!uri || !manifest || state.status === "installing") return;
    publish({ status: "installing", error: null });
    try {
      if (!(await native.canRequestPackageInstalls())) {
        publish({ status: "permission" });
        return;
      }
      if (environment.isActive()) {
        await native.installApk(uri, manifest.size, manifest.sha256, manifest.versionCode);
      }
      publish({ status: "ready" });
    } catch {
      await discard(uri);
      publish({ status: "error", error: "install" });
    }
  }

  async function download() {
    const manifest = state.manifest;
    if (!manifest || state.status === "checking" || operation || file) return;
    const task = { id: String(++sequence), cancelled: false };
    operation = task;
    let uri: string | undefined;
    let progress: { remove(): void } | undefined;
    try {
      progress = native.addListener("onUpdateProgress", (event) => {
        if (event.id !== task.id || task.cancelled || state.status !== "downloading") return;
        if (Number.isFinite(event.percent))
          publish({ percent: Math.min(100, Math.max(0, Math.floor(event.percent))) });
      });
      publish({ status: "downloading", error: null, percent: 0, usingMirror: false });
      try {
        uri = await native.downloadApk(task.id, manifest.url, manifest.apkName, manifest.size, manifest.sha256);
      } catch (error) {
        if (task.cancelled || !manifest.mirrorUrl) throw error;
        task.id = String(++sequence);
        publish({ usingMirror: true });
        uri = await native.downloadApk(
          task.id,
          manifest.mirrorUrl,
          manifest.apkName,
          manifest.size, manifest.sha256,
        );
      }
      if (task.cancelled) return;
      publish({ status: "verifying", percent: 100 });
      const actual = await native.sha256File(uri);
      if (actual.size !== manifest.size || actual.sha256 !== manifest.sha256) {
        throw new Error("APK integrity check failed.");
      }
      if (task.cancelled) return;
      file = uri;
      await install();
    } catch {
      if (uri && !task.cancelled) await discard(uri);
      if (!task.cancelled) publish({ status: "error", error: uri ? "integrity" : "download" });
    } finally {
      progress?.remove();
      if (task.cancelled) {
        if (uri) await discard(uri);
        publish({ status: "available", percent: 0, usingMirror: false });
      }
      operation = undefined;
    }
  }

  async function onActive() {
    if (state.status === "permission") {
      const allowed = await native.canRequestPackageInstalls().catch(() => false);
      if (allowed && state.status === "permission") publish({ status: "ready", error: null });
    } else if (!file && !operation) {
      await check(false);
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    check,
    download,
    install,
    onActive,
    async cancel() {
      if (file && (state.status === "permission" || state.status === "ready")) {
        const previous = file;
        publish({ status: "available", percent: 0, usingMirror: false, error: null });
        await discard(previous);
        return;
      }
      if (!operation || (state.status !== "downloading" && state.status !== "verifying")) return;
      operation.cancelled = true;
      await native.cancelDownload(operation.id).catch(() => {});
    },
    async openSettings() {
      if (state.status !== "permission") return;
      try {
        await native.openInstallUnknownAppsSettings();
      } catch {
        publish({ error: "settings" });
      }
    },
    async dismiss() {
      if (!state.manifest) return;
      ignored = releaseId(state.manifest);
      publish({ dismissed: true });
      await persist();
    },
  };
}

export type AndroidSelfUpdater = ReturnType<typeof createAndroidSelfUpdater>;
