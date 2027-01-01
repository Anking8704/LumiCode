// oxlint-disable effecttsgo/node-builtin-import -- Incrementally rehash the NSIS file without buffering it in the main process.
import * as NodeCrypto from "node:crypto";
import {
  LUMICODE_MIRROR,
  LUMICODE_PAGES_FEED,
  LUMICODE_RELEASES,
  LUMICODE_REPOSITORY,
  lumiCodeInstallerName,
  lumiCodeReleaseUrl,
} from "@t3tools/shared/lumicodeUpdates";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import type { AppUpdater, UpdateInfo } from "electron-updater";

export type WindowsFeed = "github" | "generic";
export interface WindowsInstaller {
  readonly version: string;
  readonly name: string;
  readonly size: number;
  readonly sha512: string;
}

function trustedMetadataRequest(raw: string, feed: WindowsFeed) {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password) return false;
  if (feed === "generic") {
    return ["latest.yml", "nightly.yml"].some(
      (name) => url.origin + url.pathname === LUMICODE_PAGES_FEED.url + name,
    );
  }
  return (
    url.href === LUMICODE_RELEASES + ".atom" ||
    url.href.startsWith(LUMICODE_RELEASES + "/") ||
    url.href.startsWith(`https://api.github.com/repos/${LUMICODE_REPOSITORY}/releases?`) ||
    url.host === "release-assets.githubusercontent.com" ||
    url.host === "objects.githubusercontent.com"
  );
}

// electron-updater accepts SHA-256-only metadata and web installers by default. Only a full
// LumiCode NSIS installer with an authoritative SHA-512 may enter its download cache.
function windowsInstaller(info: UpdateInfo, source: WindowsFeed, arch: string): WindowsInstaller {
  const name = lumiCodeInstallerName(info.version, arch);
  const file = Array.isArray(info.files) && info.files.length === 1 ? info.files[0] : undefined;
  const original = lumiCodeReleaseUrl(info.version, name);
  const tag = "tag" in info ? info.tag : null;
  if (
    !/^\d+\.\d+\.\d+(?:-nightly\.\d{8}\.\d+)?$/.test(info.version) ||
    !file ||
    typeof file.sha512 !== "string" ||
    !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) ||
    typeof file.size !== "number" ||
    !Number.isSafeInteger(file.size) ||
    file.size <= 0 ||
    (info.sha512 !== undefined && info.sha512 !== file.sha512) ||
    ("packages" in info && info.packages != null) ||
    (source === "github"
      ? file.url !== name || (tag !== `v${info.version}` && tag !== info.version)
      : ![name, LUMICODE_PAGES_FEED.url + name, original, LUMICODE_MIRROR + original].includes(
          file.url,
        ))
  ) {
    throw new Error("Invalid LumiCode Windows update manifest.");
  }
  return { version: info.version, name, size: file.size, sha512: file.sha512 };
}

export async function checkLumiCodeWindowsUpdate(
  updater: AppUpdater,
  source: WindowsFeed,
  arch: string,
) {
  const supported = updater.isUpdateSupported;
  const { webRequest } = updater.netSession;
  updater.disableWebInstaller = true;
  let installer: WindowsInstaller | undefined;
  updater.isUpdateSupported = (info) => {
    installer = windowsInstaller(info, source, arch);
    return supported(info);
  };
  // This is electron-updater's private partition. Only metadata is restricted to the author.
  webRequest.onBeforeRequest((details, respond) => {
    respond({ cancel: !trustedMetadataRequest(details.url, source) });
  });
  try {
    const result = await updater.checkForUpdates();
    return result?.isUpdateAvailable ? installer : undefined;
  } finally {
    webRequest.onBeforeRequest(null);
    updater.isUpdateSupported = supported;
  }
}

// DownloadedUpdateHelper skips hashing same-process cache hits. Check again at handoff.
export const verifyWindowsInstaller = Effect.fn("desktop.updates.verifyWindowsInstaller")(
  function* (file: string, expected: WindowsInstaller) {
    const fs = yield* FileSystem.FileSystem;
    const hash = NodeCrypto.createHash("sha512");
    let size = 0;
    yield* fs.stream(file, { chunkSize: 256 * 1024 }).pipe(
      Stream.runForEach((chunk) =>
        Effect.sync(() => {
          size += chunk.byteLength;
          hash.update(chunk);
        }),
      ),
    );
    return size === expected.size && hash.digest("base64") === expected.sha512;
  },
  Effect.orElseSucceed(() => false),
);
