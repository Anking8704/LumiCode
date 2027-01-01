import { createHash } from "node:crypto";
import * as FS from "node:fs/promises";
import * as OS from "node:os";
import * as Path from "node:path";
import { gzipSync } from "node:zlib";
import { expect, it } from "@effect/vitest";
import {
  ArtifactCleanupInput,
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { scanArtifacts, finishArtifactCleanup } from "./ArtifactCleanupService.ts";

const hour = 3600_000;
const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
const sha512B64 = (value: string) => createHash("sha512").update(value).digest("base64");
const validBlockmap = () => gzipSync(JSON.stringify({ version: "2", files: [{ name: "pkg" }] }));

async function fixture() {
  const tmp = await FS.realpath(OS.tmpdir());
  const baseDir = await FS.mkdtemp(Path.join(tmp, "lumicode-sweep-"));
  const now = Date.now();
  const sources = {
    baseDir,
    stateDir: Path.join(baseDir, "state"),
    workspaceRoots: [Path.join(baseDir, "project")],
    runningImages: [] as string[],
    settings: DEFAULT_SERVER_SETTINGS,
    now,
  };
  const write = async (name: string, value: string | Buffer = "abc", age = 0) => {
    const path = Path.join(baseDir, name);
    await FS.mkdir(Path.dirname(path), { recursive: true });
    await FS.writeFile(path, value);
    const time = new Date(now - age);
    await FS.utimes(path, time, time);
    return path;
  };
  const writeVerifiedInstaller = async (name: string, value = "abc", age = 0) => {
    const path = await write(name, value, age);
    const sum = await write(name + ".sha256", `${sha256Hex(value)}  ${Path.basename(name)}\n`, age);
    return { path, sum };
  };
  const run = async (input: ArtifactCleanupInput = {}) =>
    finishArtifactCleanup(await scanArtifacts(sources, input), input.dryRun !== false);
  const dispose = async () => {
    if (
      Path.dirname(await FS.realpath(baseDir)) !== tmp ||
      !Path.basename(baseDir).startsWith("lumicode-sweep-")
    )
      throw new Error("Unexpected test root");
    await FS.rm(baseDir, { recursive: true, force: true });
  };
  return { sources, write, writeVerifiedInstaller, run, dispose };
}

it("previews and removes only older SemVer groups and matching companions, per platform", async ({
  onTestFinished,
}) => {
  const { sources, write, writeVerifiedInstaller, run, dispose } = await fixture();
  onTestFinished(dispose);
  const folder = "project/release/";
  const old = await write(folder + "LumiCode-0.9.0-x64.exe");
  const map = await write(folder + "LumiCode-0.9.0-x64.exe.blockmap", validBlockmap());
  const sum = await write(
    folder + "LumiCode-0.9.0-x64.exe.sha256",
    `${sha256Hex("abc")}  LumiCode-0.9.0-x64.exe\n`,
  );
  const keepLatest = await writeVerifiedInstaller(folder + "LumiCode-0.10.0-x64.exe");
  const latestYaml = [
    "version: 0.10.0",
    "files:",
    "  - url: LumiCode-0.10.0-x64.exe",
    `    sha512: ${sha512B64("abc")}`,
    "    size: 3",
    "path: LumiCode-0.10.0-x64.exe",
    `sha512: ${sha512B64("abc")}`,
    "",
  ].join("\n");
  const pagesYaml = [
    "version: 0.10.0",
    "files:",
    "  - url: https://gh-proxy.org/https://github.com/example/LumiCode/releases/download/v0.10.0/LumiCode-0.10.0-x64.exe",
    `    sha512: ${sha512B64("abc")}`,
    "    size: 3",
    "path: https://gh-proxy.org/https://github.com/example/LumiCode/releases/download/v0.10.0/LumiCode-0.10.0-x64.exe",
    `sha512: ${sha512B64("abc")}`,
    "",
  ].join("\n");
  const mobileJson = JSON.stringify({
    version: "0.8.0",
    versionCode: 80,
    apkName: "LumiCode-0.8.0-arm64.apk",
    size: 3,
    sha256: sha256Hex("abc"),
    url: "https://github.com/example/LumiCode/releases/download/v0.8.0/LumiCode-0.8.0-arm64.apk",
  });
  const keep = [
    keepLatest.path,
    keepLatest.sum,
    ...(await Promise.all(
      [
        "LumiCode-0.2.0-arm64.exe",
        "LumiCode-0.8.0-arm64.apk",
        "Other-0.1.0-x64.exe",
        "LumiCode-0.1.0-x64.exe.sha256",
        "LumiCode.exe",
        "key.jks",
        "release.p12",
        "config.dpapi",
        "signed.keystore",
        "certificate.pem",
      ].map((name) => write(folder + name)),
    )),
    await write(folder + "latest.yml", latestYaml),
    await write(folder + "pages-latest.yml", pagesYaml),
    await write(folder + "mobile-latest.json", mobileJson),
  ];
  await write(folder + "LumiCode-0.11.0-x64.exe", "");
  const preview = await run({ workspaceRoot: sources.workspaceRoots[0]! });
  const expectedBytes =
    (await FS.stat(old)).size + (await FS.stat(map)).size + (await FS.stat(sum)).size;
  expect(preview).toMatchObject({
    dryRun: true,
    deletedItems: 0,
    reclaimedBytes: 0,
    reclaimableBytes: expectedBytes,
  });
  expect(preview.candidates).toMatchObject([
    { path: old, companions: [map, sum], version: "0.9.0", keptVersions: ["0.10.0"] },
  ]);
  expect(await FS.readFile(old, "utf8")).toEqual("abc");
  expect((await run({ keepLatestCount: 2 })).candidates).toHaveLength(0);
  // Omitting selectedIds during dryRun: false must never delete anything.
  expect((await run({ dryRun: false })).deletedItems).toBe(0);
  const cleaned = await run({
    dryRun: false,
    selectedIds: preview.candidates.map((item) => item.id),
  });
  expect(cleaned).toMatchObject({
    deleted: [old, map, sum],
    deletedItems: 3,
    reclaimedBytes: expectedBytes,
  });
  for (const path of keep) expect((await FS.stat(path)).isFile()).toBe(true);
  expect((await run()).candidates).toEqual([]);
});

it("orders prereleases numerically, clamps retention and isolates user selection from new files", async ({
  onTestFinished,
}) => {
  const { run, write, writeVerifiedInstaller, dispose } = await fixture();
  onTestFinished(dispose);
  for (const v of ["rc.2", "rc.10", "rc.11"]) {
    await writeVerifiedInstaller("project/dist/App-v1.0.0-" + v + ".dmg");
  }
  const preview = await run({ keepLatestCount: 0 });
  expect(preview.candidates.map((c) => c.version)).toEqual(["1.0.0-rc.10", "1.0.0-rc.2"]);
  expect((await run({ keepLatestCount: 8 })).keepLatestCount).toBe(5);
  expect(Schema.is(ArtifactCleanupInput)({ keepLatestCount: 0 })).toBe(false);
  const first = preview.candidates[0]!;
  await FS.writeFile(first.path, "replaced");
  await write("project/dist/App-v0.2.0.dmg");
  const result = await run({ dryRun: false, selectedIds: [first.id] });
  expect(result).toMatchObject({ deletedItems: 0, skippedItems: 1, reclaimedBytes: 0 });
  expect((await run({ dryRun: false, selectedIds: [] })).deletedItems).toBe(0);
  expect((await run({ dryRun: false })).deletedItems).toBe(0);
});

it("keeps invalid version names, the newest mobile checksum and any running installer", async ({
  onTestFinished,
}) => {
  const { sources, write, writeVerifiedInstaller, run, dispose } = await fixture();
  onTestFinished(dispose);
  const mobile = "project/release/LumiCode-Mobile-";
  for (const value of ["0.2.0", "0.3.0", "0.3.0-01", "0.3.0.1", "0.3"]) {
    await writeVerifiedInstaller(mobile + value + "-arm64.apk");
  }
  sources.runningImages.push((await writeVerifiedInstaller("project/out/App-0.1.0.exe")).path);
  await writeVerifiedInstaller("project/out/App-0.2.0.exe");
  const preview = await run({ dryRun: true });
  expect(preview.skipped).toContainEqual({ path: sources.runningImages[0], reason: "busy" });
  const result = await run({
    dryRun: false,
    selectedIds: preview.candidates.map((item) => item.id),
  });
  expect(result.deleted.map((file) => Path.basename(file))).toEqual([
    "LumiCode-Mobile-0.2.0-arm64.apk",
    "LumiCode-Mobile-0.2.0-arm64.apk.sha256",
  ]);
  expect((await run()).candidates).toEqual([]);
});

it("skips busy and permission-denied files and accounts only for successful unlinks", async ({
  onTestFinished,
}) => {
  const { sources, write, dispose } = await fixture();
  onTestFinished(dispose);
  const paths = await Promise.all(
    ["A", "B", "C"].map((name) => write("state/" + name + ".par.tmp", "stale", hour)),
  );
  const scan = await scanArtifacts(sources, { categories: ["tempBuildArtifacts"] });
  const result = await finishArtifactCleanup(scan, false, async (path) => {
    if (path === paths[0]) throw Object.assign(new Error(), { code: "EBUSY" });
    if (path === paths[1]) throw Object.assign(new Error(), { code: "EPERM" });
    await FS.unlink(path);
  });
  expect(result).toMatchObject({
    scannedItems: 3,
    deletedItems: 1,
    skippedItems: 2,
    reclaimedBytes: 5,
    deleted: [paths[2]],
    skipped: paths.slice(0, 2).map((path) => ({ path, reason: "busy" })),
  });
});

it("keeps active, pinned, running and newest tools, including disabled provider instances", async ({
  onTestFinished,
}) => {
  const { sources, write, dispose } = await fixture();
  onTestFinished(dispose);
  const versions: string[] = [];
  for (const n of [1, 2, 3, 4, 5])
    versions.push(await write("tools/codex/1.0." + n + "/bin/codex.exe"));
  await write("tools/codex/active.json", JSON.stringify({ version: "1.0.2" }));
  sources.runningImages.push(versions[3]!);
  const settings = {
    ...sources.settings,
    providerInstances: {
      [ProviderInstanceId.make("local")]: {
        driver: ProviderDriverKind.make("codex"),
        enabled: false,
        config: { binaryPath: versions[2] },
      },
    },
  };
  const scan = await scanArtifacts(
    { ...sources, settings },
    { categories: ["unusedManagedTools"] },
  );
  expect(scan.plans.map((p) => p.candidate.version)).toEqual(["1.0.1"]);
  await write("tools/codex/active.json", JSON.stringify({ version: "1.0.1" }));
  expect((await finishArtifactCleanup(scan, false)).deletedItems).toBe(0);
  await write("tools/codex/active.json", "{broken");
  expect((await scanArtifacts(sources, {})).plans).toHaveLength(0);
});

it("understands the real Antigravity release ids and four-part Chrome installations", async ({
  onTestFinished,
}) => {
  const { run, write, dispose } = await fixture();
  onTestFinished(dispose);
  const dir = "tools/antigravity-acp/win32-x64/";
  const ids = ["a".repeat(64), "b".repeat(64), "c".repeat(64)];
  for (const [n, releaseId] of ids.entries()) {
    const prefix = dir + "versions/" + releaseId;
    await write(prefix + "/agy.exe");
    await write(
      prefix + "/.install-complete.json",
      JSON.stringify({ releaseId, version: "2.0." + n }),
    );
  }
  await write(dir + "active.json", JSON.stringify({ releaseId: ids[0] }));
  for (const patch of [9, 11])
    await write(
      "tools/chrome-headless-shell/win64/153.0.11." + patch + "/chrome-headless-shell.exe",
    );
  const preview = await run({ dryRun: true });
  expect(preview.candidates.map((c) => c.version)).toEqual(["2.0.1", "153.0.11.9"]);
  expect((await run({ dryRun: false })).deletedItems).toBe(0);
  const result = await run({
    dryRun: false,
    selectedIds: preview.candidates.map((c) => c.id),
  });
  expect(result.candidates.map((c) => c.version)).toEqual(["2.0.1", "153.0.11.9"]);
  expect(result.deletedItems).toBe(2);
  expect((await run()).candidates).toEqual([]);
});

it("ages partial downloads separately and checks every file in extraction directories", async ({
  onTestFinished,
}) => {
  const { run, write, dispose, sources } = await fixture();
  onTestFinished(dispose);
  const one = await write("state/download.par.tmp", "aa", hour);
  const two = await write("state/updates/tool.part", "bbb", 25 * hour);
  await write("state/active.par.tmp", "a", 9 * 60_000);
  await write("state/incomplete.part", "a", 23 * hour);
  await write("state/tmp/keys.pem.part", "a", 28 * hour);
  await write("state/tmp/other.tmp", "a", 28 * hour);
  for (const [suffix, file, age] of [
    ["old", "archive.zip", hour],
    ["busy", "archive.zip", 0],
    ["code", "src.ts", hour],
    ["user", "settings.json", hour],
    ["keys", "cert.pem", hour],
  ] as const) {
    const dir = Path.dirname(await write("state/tmp/extract-" + suffix + "/" + file, "abc", age));
    const then = new Date(sources.now - hour);
    await FS.utimes(dir, then, then);
  }
  const preview = await run({ categories: ["tempBuildArtifacts"], dryRun: true });
  expect(preview.skippedItems).toBeGreaterThanOrEqual(6);
  expect((await run({ categories: ["tempBuildArtifacts"], dryRun: false })).deletedItems).toBe(0);
  const result = await run({
    categories: ["tempBuildArtifacts"],
    dryRun: false,
    selectedIds: preview.candidates.map((c) => c.id),
  });
  expect(result.deleted.toSorted()).toEqual(
    [one, two, Path.join(sources.stateDir, "tmp", "extract-old")].sort(),
  );
  expect(result.reclaimedBytes).toBe(8);
});

it("refuses unregistered and system roots, links, and a missing retained version", async ({
  onTestFinished,
}) => {
  const { run, sources, write, writeVerifiedInstaller, dispose } = await fixture();
  onTestFinished(dispose);
  for (const workspaceRoot of [
    OS.homedir(),
    Path.parse(OS.homedir()).root,
    "C:\\Windows",
    Path.join(sources.baseDir, ".git"),
    sources.baseDir,
  ]) {
    await expect(run({ workspaceRoot, dryRun: false })).rejects.toMatchObject({
      code: "invalid_workspace",
    });
  }
  const outside = (await writeVerifiedInstaller("outside/App-0.1.0.exe")).path;
  await writeVerifiedInstaller("outside/App-0.2.0.exe");
  const old = (await writeVerifiedInstaller("project/out/App-0.1.0.exe")).path;
  const latest = (await writeVerifiedInstaller("project/out/App-0.2.0.exe")).path;
  await FS.symlink(
    Path.dirname(outside),
    Path.join(sources.workspaceRoots[0]!, "release"),
    "junction",
  );
  const scan = await scanArtifacts(sources, {});
  expect(scan.plans.map((p) => p.candidate.path)).toEqual([old]);
  await FS.unlink(latest);
  const result = await finishArtifactCleanup(scan, false);
  expect(result.deletedItems).toBe(0);
  expect(await FS.readFile(outside, "utf8")).toBe("abc");
  expect(await FS.readFile(old, "utf8")).toBe("abc");
});

it("never lets a prerelease or incomplete newer build evict the latest valid stable installer", async ({
  onTestFinished,
}) => {
  const { run, write, writeVerifiedInstaller, dispose } = await fixture();
  onTestFinished(dispose);
  const folder = "project/release/";
  const stable = await writeVerifiedInstaller(folder + "LumiCode-0.2.2-x64.exe", "stable-pkg");
  // Higher RC build must be retained independently and never evict stable 0.2.2.
  await writeVerifiedInstaller(folder + "LumiCode-0.3.0-rc.1-x64.exe", "rc-pkg");
  expect((await run()).candidates).toEqual([]);

  // Failed/unverified higher stable build (non-zero, no checksum/blockmap/manifest) must not evict 0.2.2.
  await write(folder + "LumiCode-0.3.0-x64.exe", "truncated-build");
  expect((await run()).candidates).toEqual([]);

  // Truncated higher stable build alongside a stale valid .blockmap (and no .sha256/manifest) must not evict 0.2.2.
  const staleBlockmap = await write(folder + "LumiCode-0.3.0-x64.exe.blockmap", validBlockmap());
  expect((await run()).candidates).toEqual([]);
  await FS.unlink(staleBlockmap);

  // Mismatched checksum on higher build must not evict 0.2.2.
  await write(
    folder + "LumiCode-0.3.0-x64.exe.sha256",
    `${"0".repeat(64)}  LumiCode-0.3.0-x64.exe\n`,
  );
  expect((await run()).candidates).toEqual([]);

  // Active .part sibling on an otherwise valid higher build must not evict 0.2.2.
  await write(
    folder + "LumiCode-0.3.0-x64.exe.sha256",
    `${sha256Hex("truncated-build")}  LumiCode-0.3.0-x64.exe\n`,
  );
  const part = await write(folder + "LumiCode-0.3.0-x64.exe.part", "partial");
  expect((await run()).candidates).toEqual([]);
  await FS.unlink(part);

  // Manifest size/hash mismatch on higher build must not evict 0.2.2.
  const latestPath = await write(
    folder + "latest.yml",
    [
      "version: 0.3.0",
      "files:",
      "  - url: LumiCode-0.3.0-x64.exe",
      `    sha512: ${sha512B64("different-content")}`,
      "    size: 999999",
      "path: LumiCode-0.3.0-x64.exe",
      "",
    ].join("\n"),
  );
  expect((await run()).candidates).toEqual([]);
  expect((await FS.stat(stable.path)).isFile()).toBe(true);
  await FS.unlink(latestPath);
});

it("protects installers referenced by local update manifests, skips unreadable manifests, and rechecks manifests before delete", async ({
  onTestFinished,
}) => {
  const { sources, run, write, writeVerifiedInstaller, dispose } = await fixture();
  onTestFinished(dispose);
  const folder = "project/release/";
  const older = await writeVerifiedInstaller(folder + "LumiCode-0.2.1-x64.exe", "v021");
  const manifestReferenced = await writeVerifiedInstaller(
    folder + "LumiCode-0.2.2-x64.exe",
    "v022",
  );
  await writeVerifiedInstaller(folder + "LumiCode-0.3.0-x64.exe", "v030");
  await write(
    folder + "pages-latest.yml",
    [
      "version: 0.2.2",
      "files:",
      "  - url: https://gh-proxy.org/https://github.com/example/LumiCode/releases/download/v0.2.2/LumiCode-0.2.2-x64.exe",
      `    sha512: ${sha512B64("v022")}`,
      "    size: 4",
      "path: https://gh-proxy.org/https://github.com/example/LumiCode/releases/download/v0.2.2/LumiCode-0.2.2-x64.exe",
      "",
    ].join("\n"),
  );

  // 0.2.2 is protected by pages-latest.yml even though 0.3.0 is newer; only 0.2.1 is eligible.
  const preview = await run();
  expect(preview.candidates.map((c) => c.path)).toEqual([older.path]);
  expect(preview.candidates.map((c) => c.path)).not.toContain(manifestReferenced.path);

  // Mobile manifest protects referenced older APK too.
  const olderApk = await writeVerifiedInstaller(
    folder + "LumiCode-Mobile-0.2.1-arm64.apk",
    "apk021",
  );
  const referencedApk = await writeVerifiedInstaller(
    folder + "LumiCode-Mobile-0.2.2-arm64.apk",
    "apk022",
  );
  await writeVerifiedInstaller(folder + "LumiCode-Mobile-0.3.0-arm64.apk", "apk030");
  const mobileManifest = await write(
    folder + "mobile-latest.json",
    JSON.stringify({
      version: "0.2.2",
      versionCode: 202,
      apkName: "LumiCode-Mobile-0.2.2-arm64.apk",
      size: 6,
      sha256: sha256Hex("apk022"),
      url: "https://github.com/example/LumiCode/releases/download/v0.2.2/LumiCode-Mobile-0.2.2-arm64.apk",
    }),
  );
  const bothPreview = await run();
  expect(bothPreview.candidates.map((c) => c.path).sort()).toEqual(
    [older.path, olderApk.path].sort(),
  );
  expect(bothPreview.candidates.map((c) => c.path)).not.toContain(referencedApk.path);

  // TOCTOU: if latest.yml appears after preview referencing older 0.2.1, finishArtifactCleanup must abort deletion.
  const scan = await scanArtifacts(sources, {});
  const desktopPlan = {
    ...scan,
    plans: scan.plans.filter((p) => p.candidate.path === older.path),
  };
  await write(
    folder + "latest.yml",
    [
      "version: 0.2.1",
      "files:",
      "  - url: LumiCode-0.2.1-x64.exe",
      `    sha512: ${sha512B64("v021")}`,
      "    size: 4",
      "path: LumiCode-0.2.1-x64.exe",
      "",
    ].join("\n"),
  );
  const aborted = await finishArtifactCleanup(desktopPlan, false);
  expect(aborted.deletedItems).toBe(0);
  expect(aborted.skipped).toContainEqual({ path: older.path, reason: "changed" });
  expect((await FS.stat(older.path)).isFile()).toBe(true);

  // Unparseable manifests must conservatively skip their scope rather than deleting releases.
  await write(folder + "latest.yml", ":::broken\n  - [unclosed");
  await write(folder + "mobile-latest.json", "{not-valid-json");
  const unreadablePreview = await run();
  expect(unreadablePreview.candidates).toEqual([]);
  expect(unreadablePreview.skipped).toContainEqual({
    path: Path.join(sources.workspaceRoots[0]!, "release", "latest.yml"),
    reason: "unsafe",
  });
  expect(unreadablePreview.skipped).toContainEqual({
    path: mobileManifest,
    reason: "unsafe",
  });
});
