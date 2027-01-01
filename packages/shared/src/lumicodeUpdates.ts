import * as Schema from "effect/Schema";

export const LUMICODE_GITHUB_FEED = {
  provider: "github",
  owner: "Anking8704",
  repo: "LumiCode",
} as const;
export const LUMICODE_PAGES_FEED = {
  provider: "generic",
  url: "https://anking8704.github.io/LumiCode/updates/",
} as const;
export const LUMICODE_REPOSITORY = `${LUMICODE_GITHUB_FEED.owner}/${LUMICODE_GITHUB_FEED.repo}`;
export const LUMICODE_RELEASES = `https://github.com/${LUMICODE_REPOSITORY}/releases`;
export const LUMICODE_MIRROR = "https://hk.gh-proxy.org/";
export const LUMICODE_MOBILE_MANIFEST = "mobile-latest.json";

export const lumiCodeReleaseUrl = (version: string, filename: string) =>
  `${LUMICODE_RELEASES}/download/v${version}/${filename}`;

export const lumiCodeApkName = (version: string) => `LumiCode-Mobile-${version}-arm64.apk`;
export const lumiCodeInstallerName = (version: string, arch: string) =>
  `LumiCode-${version}-${arch}.exe`;

export const LumiCodeMobileManifest = Schema.Struct({
  version: Schema.String.check(
    Schema.isPattern(/^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/),
  ),
  versionCode: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2_100_000_000 })),
  apkName: Schema.String,
  size: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 512 * 1024 * 1024 })),
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  url: Schema.String,
  mirrorUrl: Schema.optionalKey(Schema.String),
  releaseNotes: Schema.String.check(Schema.isMaxLength(8192)),
});
