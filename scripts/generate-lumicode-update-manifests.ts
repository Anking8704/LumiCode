#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- Node's incremental hash keeps large release files out of memory.
import * as NodeCrypto from "node:crypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  LUMICODE_MIRROR,
  LUMICODE_MOBILE_MANIFEST,
  LumiCodeMobileManifest,
  lumiCodeApkName,
  lumiCodeInstallerName,
  lumiCodeReleaseUrl,
} from "@t3tools/shared/lumicodeUpdates";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Flag } from "effect/cli";

class InvalidRelease extends Schema.TaggedError<InvalidRelease>()("InvalidRelease", {
  reason: Schema.String,
}) {
  override get message() {
    return this.reason;
  }
}

const validSize = Schema.is(LumiCodeMobileManifest.fields.size);
const validVersion = Schema.is(LumiCodeMobileManifest.fields.version);
const validCode = Schema.is(LumiCodeMobileManifest.fields.versionCode);
const validNotes = Schema.is(LumiCodeMobileManifest.fields.releaseNotes);
const encodeNotes = Schema.encodeEffect(Schema.fromJsonString(Schema.String));
const encodeMobile = Schema.encodeEffect(Schema.fromJsonString(LumiCodeMobileManifest));

const digestArtifact = Effect.fn("lumicode.digestArtifact")(function* (
  file: string,
  algorithm: "sha256" | "sha512",
) {
  const fs = yield* FileSystem.FileSystem;
  const hash = NodeCrypto.createHash(algorithm);
  const stat = yield* fs.stat(file);
  if (algorithm === "sha256" && !validSize(Number(stat.size))) {
    return yield* new InvalidRelease({ reason: "Invalid Android package size." });
  }
  let size = 0;
  yield* fs.stream(file, { chunkSize: 1024 * 1024 }).pipe(
    Stream.runForEach((bytes) =>
      Effect.sync(() => {
        hash.update(bytes);
        size += bytes.byteLength;
      }),
    ),
  );
  if (!size || size !== Number(stat.size)) {
    return yield* new InvalidRelease({ reason: "Empty or changing release artifact." });
  }
  return { size, digest: hash.digest(algorithm === "sha512" ? "base64" : "hex") };
});

const desktopManifest = Effect.fn("lumicode.desktopManifest")(function* (
  releaseDir: string,
  version: string,
  arch: string,
  mirror: boolean,
  notes = "",
) {
  const path = yield* Path.Path;
  const name = lumiCodeInstallerName(version, arch);
  const { size, digest } = yield* digestArtifact(path.join(releaseDir, name), "sha512");
  // GitHubProvider prepends the download path; only GenericProvider accepts an absolute URL.
  const url = mirror ? LUMICODE_MIRROR + lumiCodeReleaseUrl(version, name) : name;
  return [
    `version: ${version}`,
    "files:",
    `  - url: ${url}`,
    `    sha512: ${digest}`,
    `    size: ${size}`,
    `path: ${url}`,
    `sha512: ${digest}`,
    `releaseDate: '${DateTime.formatIso(yield* DateTime.now)}'`,
    ...(notes ? [`releaseNotes: ${yield* encodeNotes(notes)}`] : []),
    "",
  ].join("\n");
});

export const writeGitHubDesktopManifest = Effect.fn("lumicode.writeGitHubDesktopManifest")(
  function* (releaseDir: string, version: string, arch: string) {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const yaml = yield* desktopManifest(releaseDir, version, arch, false);
    yield* fs.writeFileString(path.join(releaseDir, "latest.yml"), yaml);
  },
);

export const generateLumiCodeUpdateManifests = Effect.fn("lumicode.generateUpdateManifests")(
  function* (input: {
    readonly version?: string;
    readonly desktopVersion?: string;
    readonly mobileVersion?: string;
    readonly versionCode: number;
    readonly releaseDir: string;
    readonly outputDir: string;
    readonly releaseNotes: string;
  }) {
    const { versionCode, releaseDir, outputDir, releaseNotes } = input;
    const version = input.mobileVersion ?? input.version;
    const desktopVersion = input.desktopVersion ?? input.version;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    if (!validVersion(version) || !validVersion(desktopVersion) || !validCode(versionCode) || !validNotes(releaseNotes)) {
      return yield* new InvalidRelease({
        reason:
          "Expected a stable version, a valid Android version code and at most 8192 characters of notes.",
      });
    }
    const apkName = lumiCodeApkName(version);
    const { size, digest: sha256 } = yield* digestArtifact(
      path.join(releaseDir, apkName),
      "sha256",
    );
    const url = lumiCodeReleaseUrl(version, apkName);
    const mobile =
      (yield* encodeMobile({
        version,
        versionCode,
        apkName,
        size,
        sha256,
        url,
        mirrorUrl: LUMICODE_MIRROR + url,
        releaseNotes,
      })) + "\n";
    const desktop = yield* desktopManifest(releaseDir, desktopVersion, "x64", true, releaseNotes);
    yield* fs.makeDirectory(outputDir, { recursive: true });
    if (path.relative(yield* fs.realPath(releaseDir), yield* fs.realPath(outputDir)) === "") {
      return yield* new InvalidRelease({
        reason: "Use a separate Pages directory to protect the GitHub latest.yml.",
      });
    }
    yield* fs.writeFileString(path.join(outputDir, "latest.yml"), desktop);
    yield* fs.writeFileString(path.join(outputDir, LUMICODE_MOBILE_MANIFEST), mobile);
    yield* fs.writeFileString(path.join(releaseDir, LUMICODE_MOBILE_MANIFEST), mobile);
  },
);

const command = Command.make(
  "generate-lumicode-update-manifests",
  {
    version: Flag.String("release-version").pipe(Flag.withDefault(""), Flag.withDescription("Default version for both artifacts.")),
    desktopVersion: Flag.String("desktop-version").pipe(Flag.optional),
    mobileVersion: Flag.String("mobile-version").pipe(Flag.optional),
    versionCode: Flag.Int("version-code").pipe(
      Flag.withDescription("Android versionCode reported by aapt2."),
    ),
    releaseDir: Flag.String("release-dir").pipe(Flag.withDefault("release")),
    outputDir: Flag.String("output-dir").pipe(Flag.withDefault("gh-pages/updates")),
    releaseNotes: Flag.String("notes").pipe(Flag.withDefault("")),
  },
  (input) =>
    generateLumiCodeUpdateManifests({ ...input, desktopVersion: Option.getOrElse(input.desktopVersion, () => input.version), mobileVersion: Option.getOrElse(input.mobileVersion, () => input.version) }).pipe(
      Effect.andThen(
        Console.log(
          `LumiCode manifests written to ${input.outputDir} and ${input.releaseDir}/${LUMICODE_MOBILE_MANIFEST}.`,
        ),
      ),
    ),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
