import { vi } from "vite-plus/test";
import { createAndroidSelfUpdater, type AndroidUpdateNative } from "./androidSelfUpdate";
export const local = { version: "0.2.2", build: "202" };
export const apkName = "LumiCode-Mobile-0.2.3-arm64.apk";
export const url = "https://github.com/Anking8704/LumiCode/releases/download/v0.2.3/" + apkName;
export const uri = "file:///cache/updates/" + apkName;
export const mirrorUrl = "https://hk.gh-proxy.org/" + url;
export const manifest = {
  version: "0.2.3",
  versionCode: 203,
  apkName,
  url,
  mirrorUrl,
  size: 123456,
  sha256: "a".repeat(64),
  releaseNotes: "Improved pairing",
};
export const digest = { size: manifest.size, sha256: manifest.sha256 };

export function fixture(options: { manifestUrl?: string; cached?: string } = {}) {
  let now = 1_000_000;
  let cached = options.cached ?? null;
  let progress: Parameters<AndroidUpdateNative["addListener"]>[1] | undefined;
  const remove = vi.fn(() => {
    progress = undefined;
  });
  const native = {
    fetchManifest: vi.fn<AndroidUpdateNative["fetchManifest"]>(async () =>
      JSON.stringify(manifest),
    ),
    downloadApk: vi.fn<AndroidUpdateNative["downloadApk"]>(async () => uri),
    cancelDownload: vi.fn(async () => {}),
    addListener: vi.fn<AndroidUpdateNative["addListener"]>((_, listener) => {
      progress = listener;
      return { remove };
    }),
    sha256File: vi.fn(async () => digest),
    deleteApk: vi.fn(async () => {}),
    installApk: vi.fn(async () => {}),
    canRequestPackageInstalls: vi.fn(async () => true),
    openInstallUnknownAppsSettings: vi.fn(async () => {}),
  } satisfies AndroidUpdateNative;
  const isActive = vi.fn(() => true);
  const updater = createAndroidSelfUpdater({
    native,
    local,
    isActive,
    manifestUrl: options.manifestUrl,
    readState: async () => cached,
    saveState: async (value) => {
      cached = value;
    },
    now: () => now,
  });
  return {
    native,
    updater,
    isActive,
    remove,
    advance: (ms: number) => {
      now += ms;
    },
    cached: () => cached!,
    emit: (id: string, percent: number) => progress?.({ id, percent }),
  };
}
