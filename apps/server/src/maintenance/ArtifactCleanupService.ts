// oxlint-disable effecttsgo/node-builtin-import -- Deletion requires lstat, inode checks and non-recursive unlink/rmdir.
import * as FS from "node:fs/promises";
import * as Path from "node:path";
import * as OS from "node:os";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import * as YAML from "yaml";
import {
  ARTIFACT_CATEGORIES,
  ArtifactCleanupError,
  type ArtifactCategory,
  type ArtifactCleanupCandidate,
  type ArtifactCleanupInput,
  type ArtifactCleanupResult,
  type ArtifactCleanupSkip,
  type ServerSettings,
} from "@t3tools/contracts";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import { ServerConfig } from "../config.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { VERSION as browserVersion } from "../preview/PreviewBrowser.ts";
import { readHostProcesses } from "../resourceTelemetry/HostProcessLoad.ts";
import { ServerSettingsService } from "../serverSettings.ts";

interface Sources {
  readonly baseDir: string;
  readonly stateDir: string;
  readonly workspaceRoots: ReadonlyArray<string>;
  readonly settings: Pick<
    ServerSettings,
    "providerInstances" | "textGenerators" | "projectSettingsOverrides" | "mcpServers"
  >;
  readonly now: number;
  readonly runningImages: ReadonlyArray<string> | null;
}

const hour = 3600_000;
const day = 24 * hour;
const blocked = (reason: ArtifactCleanupSkip["reason"]) =>
  Object.assign(new Error(reason), { reason });
const codeOf = (cause: unknown) => (cause as NodeJS.ErrnoException)?.code;
function skipReason(cause: unknown): ArtifactCleanupSkip["reason"] {
  if (
    cause instanceof Error &&
    "reason" in cause &&
    (cause.reason === "unsafe" || cause.reason === "busy" || cause.reason === "changed")
  )
    return cause.reason;
  if (["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"].includes(codeOf(cause) ?? "")) return "busy";
  return codeOf(cause) === "ENOENT" ? "changed" : "unavailable";
}

const same = (a: string, b: string) => Path.relative(a, b) === "";
const inside = (root: string, path: string) => {
  const relative = Path.relative(root, path);
  return !Path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + Path.sep);
};

function safeRoot(path: string) {
  if (
    !Path.isAbsolute(path) ||
    path.includes("\0") ||
    /^[/\\]{2}/.test(path) ||
    path.split(/[\\/]/).some((part) => /^\.git[. ]*$/i.test(part) || part === "..")
  )
    return false;
  const root = Path.parse(path).root;
  if (same(path, root) || same(path, OS.homedir()) || same(path, OS.tmpdir())) return false;
  if (process.platform === "win32") {
    if (
      /^(?:windows|program files(?: \(x86\))?|programdata|\$recycle\.bin|system volume information)(?:[\\/]|$)/i.test(
        path.slice(root.length),
      )
    )
      return false;
    if (/^users(?:[\\/][^\\/]+)?[\\/]?$/i.test(path.slice(root.length))) return false;
    if (path.slice(root.length).includes(":")) return false;
  } else if (
    /^\/(?:bin|boot|dev|etc|lib|proc|sbin|sys|usr|System)(?:\/|$)/.test(path) ||
    /^\/(?:home|Users)(?:\/[^/]+)?\/?$/.test(path)
  )
    return false;
  return true;
}

async function checkDirectory(path: string) {
  if (!safeRoot(path)) throw blocked("unsafe");
  const info = await FS.lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || !same(await FS.realpath(path), path))
    throw blocked("unsafe");
}

// Missing output directories are normal. An inaccessible or redirected one is never an empty release.
async function entries(path: string) {
  try {
    await checkDirectory(path);
    return (await FS.readdir(path)).sort();
  } catch (error) {
    if (codeOf(error) === "ENOENT") return [];
    throw error;
  }
}

const sensitive =
  /(?:^\.git(?:$|[. ])|^\.env(?:$|\.)|(?:^|[._-])(?:keystore|jks|dpapi|pem|p12|pfx|key|crt|cer|cert|der|sqlite\d*|db|kdbx)(?:[._-]|$)|^(?:(?:pages-)?latest(?:-[a-z0-9-]+)?\.yml|mobile-latest\.json)$)/i;
const desktopManifestFile = /^(?:pages-)?latest(?:-[a-z0-9-]+)?\.yml$/i;
const mobileManifestFile = /^mobile-latest\.json$/i;
const payload =
  /^(?:codex|codex-code-mode-host|rg|agy|antigravity|chrome-headless-shell|chrome_crashpad_handler|chrome-sandbox|LICENSE(?:\.[\w-]+)?|\.install-complete\.json|codex-package\.json|vk_swiftshader_icd\.json|[\w .+-]+\.(?:exe|dll|pak|so(?:\.\d+)*|dylib|bin|dat|zip|tar\.gz|tgz|7z|apk|msi|dmg|AppImage|deb|part|par\.tmp))$/i;
const tempFile =
  /(?:\.par\.tmp|\.part|(?:^download|^update|\.zip|\.tar\.gz|\.tgz|\.7z|\.exe|\.apk|\.msi|\.dmg|\.AppImage|\.deb)\.tmp|\.tmp\.(?:zip|tar\.gz|tgz|7z))$/i;
const extraction = /^\.?(?:install|extract|unpack|extracting|tmp-extract)-[a-z0-9_-]+$/i;

interface Entry {
  path: string;
  stamp: string;
  directory: boolean;
  bytes: number;
}

async function inspect(
  path: string,
  now: number,
  minAge: number,
  allowManifest = false,
): Promise<Entry> {
  const name = Path.basename(path);
  if (
    sensitive.test(name) &&
    !(allowManifest && (desktopManifestFile.test(name) || mobileManifestFile.test(name)))
  )
    throw blocked("unsafe");
  const stat = await FS.lstat(path);
  if (
    stat.isSymbolicLink() ||
    (!stat.isFile() && !stat.isDirectory()) ||
    (stat.isFile() && stat.nlink !== 1) ||
    !same(await FS.realpath(path), path)
  )
    throw blocked("unsafe");
  const age = minAge && /\.part$/i.test(name) ? day : minAge;
  if (age > 0 && now - stat.mtimeMs <= age) throw blocked("busy");
  return {
    path,
    directory: stat.isDirectory(),
    bytes: stat.isFile() ? stat.size : 0,
    stamp: [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join("/"),
  };
}

async function inspectTree(path: string, now: number, age: number) {
  const tree: Entry[] = [];
  const visit = async (file: string, depth: number): Promise<void> => {
    if (depth > 10 || tree.length >= 4096) throw blocked("unsafe");
    const entry = await inspect(file, now, age);
    if (entry.directory) {
      for (const name of (await FS.readdir(file)).sort()) {
        await visit(Path.join(file, name), depth + 1);
      }
    } else if (depth === 0 || !payload.test(Path.basename(file))) {
      throw blocked("unsafe");
    }
    tree.push(entry);
  };
  await visit(path, 0);
  return tree;
}

async function readRecord(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const entry = await inspect(path, 0, 0);
    if (entry.directory || entry.bytes > 8192) throw blocked("unsafe");
    const value: unknown = JSON.parse(await FS.readFile(path, "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw blocked("unsafe");
    return value as Record<string, unknown>;
  } catch (error) {
    if (codeOf(error) === "ENOENT") return undefined;
    throw blocked("unsafe");
  }
}

async function configuredPaths(sources: Sources) {
  const paths = new Set<string>();
  const visit = (value: unknown, key = ""): void => {
    if (typeof value === "string") {
      const path = value.trim().replace(/^~(?=[\\/])/, OS.homedir());
      if (!path || /^[/\\]{2}/.test(path)) return;
      if (Path.isAbsolute(path) || /(?:path|executable|command)$/i.test(key)) {
        paths.add(Path.resolve(path));
      }
    } else if (value && typeof value === "object") {
      for (const [name, field] of Object.entries(value)) visit(field, name);
    }
  };
  visit(sources.settings.providerInstances);
  visit(sources.settings.textGenerators);
  visit(sources.settings.projectSettingsOverrides);
  visit(sources.settings.mcpServers);
  for (const path of [...paths]) {
    const resolved = await FS.realpath(path).catch(() => undefined);
    if (resolved) paths.add(resolved);
  }
  return [...paths];
}

const semver =
  /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})(?:-[a-z0-9-]+(?:\.[a-z0-9-]+)*)?(?:\+[a-z0-9-]+(?:\.[a-z0-9-]+)*)?$/i;
const installer =
  /^(.*?)((?:[-_.](?:win(?:dows)?|mac|linux|universal|x64|ia32|arm64|amd64|x86_64|aarch64|setup|installer|portable))*)\.(exe|apk|dmg|AppImage|deb|msi)$/i;
const packageVersion = /^(.*?)v?(\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?(?:\+[a-z0-9.-]+)?)$/i;
function compareVersions(a: string, b: string) {
  // Chrome's fourth numeric component is a patch number, not SemVer metadata.
  if (/^\d+(\.\d+){3}$/.test(a) || /^\d+(\.\d+){3}$/.test(b)) {
    const split = (v: string) => /^(\d+\.\d+\.\d+)\.(\d+)$/.exec(v);
    const left = split(a),
      right = split(b);
    return (
      compareSemverVersions(left?.[1] ?? a, right?.[1] ?? b) ||
      Number(left?.[2] ?? 0) - Number(right?.[2] ?? 0)
    );
  }
  return compareSemverVersions(a, b);
}

const isPrerelease = (version: string) => version.split("+", 1)[0]!.includes("-");
const hasIncompleteSibling = (names: ReadonlySet<string>, fileName: string) =>
  [".part", ".tmp", ".par.tmp", ".downloading", ".crdownload"].some((suffix) =>
    names.has(fileName + suffix),
  );

function extractManifestFileName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || /[\0\r\n]/.test(trimmed)) return undefined;
  let candidate = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const last = parsed.pathname.split("/").filter(Boolean).at(-1);
      if (!last) return undefined;
      candidate = decodeURIComponent(last);
    } catch {
      return undefined;
    }
  } else {
    const normalized = trimmed.replace(/\\/g, "/");
    if (normalized.includes("..") || /^[a-z]:/i.test(normalized)) return undefined;
    const last = normalized.split("/").filter(Boolean).at(-1);
    if (!last) return undefined;
    candidate = last;
  }
  if (!candidate || candidate === "." || candidate === ".." || /[\\/\0]/.test(candidate)) {
    return undefined;
  }
  return candidate;
}

type ManifestScope = "desktop" | "mobile";

interface ManifestTarget {
  readonly fileName: string;
  readonly size?: number;
  readonly sha256?: string;
  readonly sha512?: string;
}

interface ReleaseManifestState {
  readonly entries: Entry[];
  readonly protectedFiles: Set<string>;
  readonly targets: Map<string, ManifestTarget[]>;
  readonly unreadable: Set<ManifestScope>;
  readonly unreadablePaths: string[];
}

const parseManifestSize = (value: unknown): number | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw blocked("unsafe");
  }
  return value;
};

const parseManifestSha512 = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[A-Za-z0-9+/=]{64,128}$/.test(value.trim())) {
    throw blocked("unsafe");
  }
  return value.trim();
};

const parseManifestSha256 = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value.trim())) {
    throw blocked("unsafe");
  }
  return value.trim().toLowerCase();
};

async function readReleaseManifests(
  dir: string,
  names: ReadonlySet<string>,
): Promise<ReleaseManifestState> {
  const manifestEntries: Entry[] = [];
  const protectedFiles = new Set<string>();
  const targets = new Map<string, ManifestTarget[]>();
  const unreadable = new Set<ManifestScope>();
  const unreadablePaths: string[] = [];

  const recordTarget = (target: ManifestTarget) => {
    protectedFiles.add(target.fileName);
    const list = targets.get(target.fileName) ?? [];
    list.push(target);
    targets.set(target.fileName, list);
  };

  for (const name of names) {
    const scope: ManifestScope | null = mobileManifestFile.test(name)
      ? "mobile"
      : desktopManifestFile.test(name)
        ? "desktop"
        : null;
    if (scope === null) continue;
    const manifestPath = Path.join(dir, name);
    try {
      const entry = await inspect(manifestPath, 0, 0, true);
      if (entry.directory || entry.bytes === 0 || entry.bytes > 128 * 1024) {
        throw blocked("unsafe");
      }
      const raw = await FS.readFile(manifestPath, "utf8");
      const parsedTargets: ManifestTarget[] = [];
      if (scope === "mobile") {
        const doc: unknown = JSON.parse(raw);
        if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw blocked("unsafe");
        const record = doc as Record<string, unknown>;
        const size = parseManifestSize(record.size);
        const sha256 = parseManifestSha256(record.sha256);
        const referenced = new Set<string>();
        for (const key of ["apkName", "path", "url", "mirrorUrl"] as const) {
          if (record[key] === undefined) continue;
          const fileName = extractManifestFileName(record[key]);
          if (!fileName) throw blocked("unsafe");
          referenced.add(fileName);
        }
        if (referenced.size === 0) throw blocked("unsafe");
        for (const fileName of referenced) {
          parsedTargets.push({
            fileName,
            ...(size !== undefined ? { size } : {}),
            ...(sha256 !== undefined ? { sha256 } : {}),
          });
        }
      } else {
        const doc: unknown = YAML.parse(raw);
        if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw blocked("unsafe");
        const record = doc as Record<string, unknown>;
        if (record.files !== undefined) {
          if (!Array.isArray(record.files)) throw blocked("unsafe");
          for (const item of record.files) {
            if (!item || typeof item !== "object" || Array.isArray(item)) throw blocked("unsafe");
            const fileObj = item as Record<string, unknown>;
            const fileName = extractManifestFileName(fileObj.url ?? fileObj.path);
            if (!fileName) throw blocked("unsafe");
            const size = parseManifestSize(fileObj.size);
            const sha512 = parseManifestSha512(fileObj.sha512);
            parsedTargets.push({
              fileName,
              ...(size !== undefined ? { size } : {}),
              ...(sha512 !== undefined ? { sha512 } : {}),
            });
          }
        }
        if (record.path !== undefined) {
          const fileName = extractManifestFileName(record.path);
          if (!fileName) throw blocked("unsafe");
          const sha512 = parseManifestSha512(record.sha512);
          parsedTargets.push({
            fileName,
            ...(sha512 !== undefined ? { sha512 } : {}),
          });
        }
        if (parsedTargets.length === 0) throw blocked("unsafe");
      }
      manifestEntries.push(entry);
      for (const target of parsedTargets) recordTarget(target);
    } catch {
      unreadable.add(scope);
      unreadablePaths.push(manifestPath);
    }
  }

  return { entries: manifestEntries, protectedFiles, targets, unreadable, unreadablePaths };
}

async function hashFile(
  filePath: string,
  algorithm: "sha256" | "sha512",
  encoding: "hex" | "base64",
): Promise<string> {
  const handle = await FS.open(filePath, "r");
  try {
    const hash = createHash(algorithm);
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    }
    return hash.digest(encoding);
  } finally {
    await handle.close();
  }
}

async function verifyReleaseArtifact(
  dir: string,
  name: string,
  entry: Entry,
  names: ReadonlySet<string>,
  now: number,
  manifestTargets: ReadonlyArray<ManifestTarget>,
): Promise<boolean> {
  if (hasIncompleteSibling(names, name)) return false;
  let cachedSha256: string | undefined;
  let cachedSha512: string | undefined;
  const getSha256 = async () => (cachedSha256 ??= await hashFile(entry.path, "sha256", "hex"));
  const getSha512 = async () => (cachedSha512 ??= await hashFile(entry.path, "sha512", "base64"));

  let sha256Verified = false;
  if (names.has(name + ".sha256")) {
    try {
      const sumPath = Path.join(dir, name + ".sha256");
      const sumEntry = await inspect(sumPath, now, 0);
      if (sumEntry.directory || sumEntry.bytes === 0 || sumEntry.bytes > 4096) return false;
      const text = (await FS.readFile(sumPath, "utf8")).replace(/^\uFEFF/, "");
      const firstLine = text
        .split(/\r?\n/)
        .find((line) => line.trim().length > 0)
        ?.trim();
      const parsed = firstLine && /^([a-f0-9]{64})(?:\s+\*?(.+))?$/i.exec(firstLine);
      if (!parsed) return false;
      const expected = parsed[1]!.toLowerCase();
      const listed = parsed[2]?.trim();
      if (listed && extractManifestFileName(listed) !== name) return false;
      if ((await getSha256()) !== expected) return false;
      sha256Verified = true;
    } catch {
      return false;
    }
  }

  // If a .blockmap companion is present, ensure it is valid gzip JSON, but never treat it alone as proof that the installer bytes are complete.
  if (names.has(name + ".blockmap")) {
    try {
      const mapPath = Path.join(dir, name + ".blockmap");
      const mapEntry = await inspect(mapPath, now, 0);
      if (mapEntry.directory || mapEntry.bytes === 0 || mapEntry.bytes > 32 * 1024 * 1024) {
        return false;
      }
      const compressed = await FS.readFile(mapPath);
      const inflated = gunzipSync(compressed, { maxOutputLength: 64 * 1024 * 1024 }).toString(
        "utf8",
      );
      const parsed: unknown = JSON.parse(inflated);
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        !Array.isArray((parsed as { files?: unknown }).files) ||
        (parsed as { files: unknown[] }).files.length === 0
      ) {
        return false;
      }
    } catch {
      return false;
    }
  }

  let manifestVerified = false;
  for (const target of manifestTargets) {
    let checked = false;
    if (target.size !== undefined) {
      if (entry.bytes !== target.size) return false;
      checked = true;
    }
    if (target.sha256 !== undefined) {
      if ((await getSha256()) !== target.sha256) return false;
      checked = true;
    }
    if (target.sha512 !== undefined) {
      if ((await getSha512()) !== target.sha512) return false;
      checked = true;
    }
    if (checked) manifestVerified = true;
  }

  return manifestVerified || sha256Verified;
}

interface Versioned {
  version: string;
  path: string;
  companions: string[];
  tree: Entry[];
  verifyAnchor?: () => Promise<boolean>;
}

interface ReleaseManifestCheck {
  readonly dir: string;
  readonly scope: ManifestScope;
  readonly entries: Entry[];
}

interface Plan {
  candidate: ArtifactCleanupCandidate;
  tree: Entry[];
  anchors: Entry[];
  pointers: string[];
  releaseManifest?: ReleaseManifestCheck;
}

function artifactId(tree: ReadonlyArray<Entry>) {
  const hash = createHash("sha256");
  for (const { path, stamp } of tree) hash.update(JSON.stringify([path, stamp]));
  return hash.digest("hex");
}

async function activeVersions(pointers: string[]) {
  const active = new Set<string>();
  for (const pointer of pointers) {
    const record = await readRecord(pointer);
    if (!record) continue;
    const value = record.releaseId ?? record.version;
    if (
      typeof value !== "string" ||
      (!semver.test(value.replace(/^v/, "")) &&
        !/^(?:[a-f0-9]{64}|\d+(?:\.\d+){0,3})$/i.test(value))
    )
      throw blocked("unsafe");
    active.add(value.replace(/^v(?=\d)/, ""));
  }
  return active;
}

function inUse(path: string, tree: Entry[], images: Sources["runningImages"]) {
  if (images === null)
    return tree.some((entry) => entry.directory || /\.(?:exe|AppImage)$/i.test(entry.path));
  return images.some((image) =>
    Path.isAbsolute(image)
      ? inside(path, image)
      : tree.some((entry) => {
          const name = Path.basename(entry.path);
          return (
            name === image ||
            (process.platform === "linux" && image.length === 15 && name.startsWith(image))
          );
        }),
  );
}

export async function scanArtifacts(sources: Sources, input: ArtifactCleanupInput) {
  const categories = new Set(input.categories ?? ARTIFACT_CATEGORIES);
  const keep = Math.max(1, Math.min(5, Math.trunc(input.keepLatestCount ?? 1) || 1));
  const dryRun = input.dryRun !== false;
  const roots = [...new Set(sources.workspaceRoots)];
  if (
    input.workspaceRoot !== undefined &&
    (!safeRoot(input.workspaceRoot) ||
      !roots.some((root) => safeRoot(root) && same(root, input.workspaceRoot!)))
  )
    throw new ArtifactCleanupError({ code: "invalid_workspace" });
  // Execution (dryRun: false) never deletes without an explicit non-empty preview selection.
  if (!dryRun && (!input.selectedIds || input.selectedIds.length === 0)) {
    return { plans: [] as Plan[], keep, scannedItems: 0, skipped: [] as ArtifactCleanupSkip[] };
  }
  const selected =
    !dryRun || input.selectedIds !== undefined ? new Set(input.selectedIds ?? []) : undefined;
  const { now, baseDir, stateDir } = sources;
  const plans: Plan[] = [];
  const skipped: ArtifactCleanupSkip[] = [];
  let scannedItems = 0;
  const configured = categories.has("unusedManagedTools") ? await configuredPaths(sources) : [];
  const attempt = async (path: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      skipped.push({ path, reason: skipReason(error) });
    }
  };
  const plan = (
    category: ArtifactCategory,
    row: Omit<Versioned, "version"> & { version: string | null },
    keptVersions: string[],
    anchors: Entry[] = [],
    pointers: string[] = [],
    releaseManifest?: ReleaseManifestCheck,
  ) => {
    const { path, tree, version, companions } = row;
    const id = artifactId(tree);
    if (selected && !selected.delete(id)) return;
    if (inUse(path, tree, sources.runningImages)) throw blocked("busy");
    const bytes = tree.reduce((sum, entry) => sum + entry.bytes, 0);
    plans.push({
      candidate: { id, path, companions, category, version, keptVersions, bytes },
      tree,
      anchors,
      pointers,
      ...(releaseManifest ? { releaseManifest } : {}),
    });
  };

  const collectOlder = async (
    rows: Versioned[],
    category: "oldReleasePackages" | "unusedManagedTools",
    pointers: string[] = [],
    pinned?: string,
    protectedFileNames?: ReadonlySet<string>,
    releaseManifest?: ReleaseManifestCheck,
  ) => {
    const active = await activeVersions(pointers);
    if (pinned) active.add(pinned);
    // Retain stable releases and prereleases independently so a higher RC never evicts the latest stable build.
    const tracks = [
      rows.filter((row) => !isPrerelease(row.version)),
      rows.filter((row) => isPrerelease(row.version)),
    ];
    for (const track of tracks) {
      if (!track.length) continue;
      const retained: Versioned[] = [];
      for (const row of track.sort((a, b) => compareVersions(b.version, a.version))) {
        if (retained.some((kept) => compareVersions(kept.version, row.version) === 0)) continue;
        if (retained.length < keep) {
          if (row.verifyAnchor && !(await row.verifyAnchor())) {
            // Unverified/incomplete higher-version artifacts cannot evict older valid packages.
            continue;
          }
          retained.push(row);
          continue;
        }
        const fileName = Path.basename(row.path);
        if (
          active.has(fileName) ||
          active.has(row.version) ||
          protectedFileNames?.has(fileName) ||
          configured.some((path) => inside(row.path, path))
        )
          continue;
        await attempt(row.path, async () =>
          plan(
            category,
            row,
            retained.map((r) => r.version),
            retained.flatMap((r) => r.tree),
            pointers,
            releaseManifest,
          ),
        );
      }
    }
  };

  const releases = async (dir: string) => {
    const names = new Set(await entries(dir));
    const manifests = await readReleaseManifests(dir, names);
    for (const badPath of manifests.unreadablePaths) {
      skipped.push({ path: badPath, reason: "unsafe" });
    }
    const groups = new Map<string, { scope: ManifestScope; rows: Versioned[] }>();
    for (const name of names) {
      const match = installer.exec(name);
      if (!match) continue;
      const [, stem, arch, ext] = match;
      const parsed = packageVersion.exec(stem!);
      if (!parsed || !semver.test(parsed[2]!) || /\d\.?$/.test(parsed[1]!)) continue;
      const pre = parsed[2]!.split("+", 1)[0]!.split("-").slice(1).join("-");
      if (pre.split(".").some((part) => /^0\d+$/.test(part))) continue;
      const [, product, version] = parsed;
      const scope: ManifestScope = ext!.toLowerCase() === "apk" ? "mobile" : "desktop";
      if (manifests.unreadable.has(scope)) continue;
      const path = Path.join(dir, name);
      const companions = [name + ".blockmap", name + ".sha256"]
        .filter((s) => names.has(s))
        .map((s) => Path.join(dir, s));
      scannedItems += 1 + companions.length;
      await attempt(path, async () => {
        const tree: Entry[] = [];
        for (const file of [path, ...companions]) {
          const entry = await inspect(file, now, 0);
          if (entry.directory || (file === path && entry.bytes === 0)) throw blocked("unsafe");
          tree.push(entry);
        }
        const primaryEntry = tree[0]!;
        const manifestTargets = manifests.targets.get(name) ?? [];
        const groupKey = JSON.stringify([product, arch, ext]);
        const bucket = groups.get(groupKey) ?? { scope, rows: [] };
        bucket.rows.push({
          path,
          tree,
          version: version!,
          companions,
          verifyAnchor: () =>
            verifyReleaseArtifact(dir, name, primaryEntry, names, now, manifestTargets),
        });
        groups.set(groupKey, bucket);
      });
    }
    for (const { scope, rows } of groups.values()) {
      await collectOlder(rows, "oldReleasePackages", [], undefined, manifests.protectedFiles, {
        dir,
        scope,
        entries: manifests.entries,
      });
    }
  };

  const temp = async (dir: string, names: string[], stagingOnly = false) => {
    if (!categories.has("tempBuildArtifacts")) return;
    for (const name of names) {
      const folder = extraction.test(name);
      if (!folder && (stagingOnly || !tempFile.test(name))) continue;
      const path = Path.join(dir, name);
      scannedItems++;
      await attempt(path, async () => {
        const age = stagingOnly ? day : 10 * 60_000;
        const tree = folder ? await inspectTree(path, now, age) : [await inspect(path, now, age)];
        if (!folder && tree[0]!.directory) throw blocked("unsafe");
        plan("tempBuildArtifacts", { path, tree, version: null, companions: [] }, []);
      });
    }
  };

  const tools = async (dir: string, parents: string[] = [], chrome = false) => {
    const names = await entries(dir);
    if (!names.length) return;
    await temp(dir, names, true);
    if (!categories.has("unusedManagedTools")) return;
    const pointers = [...parents, dir].map((p) => Path.join(p, "active.json"));
    const rows: Versioned[] = [];
    for (const name of names) {
      const path = Path.join(dir, name);
      let version = name.replace(/^v(?=\d)/, "");
      const hashed = /^[0-9a-f]{64}$/.test(name);
      if (!hashed && !semver.test(version) && !(chrome && /^\d+(?:\.\d+){0,3}$/.test(version)))
        continue;
      scannedItems++;
      await attempt(path, async () => {
        const tree = await inspectTree(path, now, 0);
        const executable = chrome
          ? /^chrome-headless-shell(?:\.exe)?$/i
          : [dir, ...parents].some((root) => Path.basename(root) === "codex")
            ? /^codex(?:\.exe)?$/i
            : /^(?:agy|antigravity)(?:\.exe)?$/i;
        if (
          !tree.some((e) => !e.directory && e.bytes > 0 && executable.test(Path.basename(e.path)))
        )
          throw blocked("unsafe");
        if (hashed) {
          const record = await readRecord(Path.join(path, ".install-complete.json"));
          if (
            record?.releaseId !== name ||
            typeof record.version !== "string" ||
            !semver.test(record.version)
          )
            throw blocked("unsafe");
          version = record.version;
        }
        rows.push({ path, tree, version, companions: [] });
      });
    }
    await collectOlder(rows, "unusedManagedTools", pointers, chrome ? browserVersion : undefined);
  };

  if (categories.has("oldReleasePackages")) {
    for (const root of input.workspaceRoot ? [input.workspaceRoot] : roots) {
      if (!safeRoot(root)) continue;
      for (const folder of ["release", "dist", "out"]) {
        const dir = Path.join(root, folder);
        await attempt(dir, () => releases(dir));
      }
    }
  }
  if (categories.has("unusedManagedTools") || categories.has("tempBuildArtifacts")) {
    for (const tool of ["codex", "antigravity", "antigravity-acp", "chrome-headless-shell"]) {
      const root = Path.join(baseDir, "tools", tool);
      const chrome = tool === "chrome-headless-shell";
      await attempt(root, async () => {
        await tools(root, [], chrome);
        for (const platform of await entries(root)) {
          if (
            !/^(?:(?:win32|darwin|linux|mac)-(?:x64|arm64|ia32)|linux64|win32|win64|versions)$/.test(
              platform,
            )
          )
            continue;
          const dir = Path.join(root, platform);
          await attempt(dir, () => tools(dir, [root], chrome));
          if (tool === "antigravity-acp" && platform !== "versions") {
            const versions = Path.join(dir, "versions");
            await attempt(versions, () => tools(versions, [root, dir]));
          }
        }
      });
    }
  }
  if (categories.has("tempBuildArtifacts")) {
    for (const dir of new Set([
      stateDir,
      ...["tmp", "temp", "downloads", "updates"].map((p) => Path.join(stateDir, p)),
      Path.join(baseDir, "tmp"),
      Path.join(baseDir, "temp"),
    ])) {
      await attempt(dir, async () => temp(dir, await entries(dir)));
    }
  }
  for (const id of selected ?? []) skipped.push({ path: id, reason: "changed" });
  return { plans, keep, scannedItems, skipped };
}

type Scan = Awaited<ReturnType<typeof scanArtifacts>>;

export async function finishArtifactCleanup(
  scan: Scan,
  dryRun: boolean,
  unlink = FS.unlink,
): Promise<ArtifactCleanupResult> {
  const { plans, skipped, scannedItems, keep } = scan;
  const deleted: string[] = [];
  let reclaimedBytes = 0;
  const verify = async (entry: Entry, allowManifest = false) => {
    const current = await inspect(entry.path, 0, 0, allowManifest);
    if (current.stamp !== entry.stamp) throw blocked("changed");
  };
  if (!dryRun) {
    for (const { candidate, tree, anchors, pointers, releaseManifest } of plans) {
      let path = candidate.path;
      try {
        // Do not prune an old build if a version we intended to keep disappeared.
        for (const entry of anchors) await verify(entry);
        for (const entry of tree) await verify(entry);
        if (releaseManifest) {
          for (const entry of releaseManifest.entries) await verify(entry, true);
          const currentNames = new Set(await entries(releaseManifest.dir));
          const currentManifests = await readReleaseManifests(releaseManifest.dir, currentNames);
          if (
            currentManifests.unreadable.has(releaseManifest.scope) ||
            currentManifests.protectedFiles.has(Path.basename(candidate.path))
          ) {
            throw blocked("changed");
          }
        }
        const active = await activeVersions(pointers);
        if (active.has(Path.basename(path)) || (candidate.version && active.has(candidate.version)))
          throw blocked("changed");
        // Remove only inspected files. A late addition leaves a nonempty directory, never a recursive delete.
        for (const entry of tree) {
          path = entry.path;
          if (entry.directory) {
            await checkDirectory(path);
            await FS.rmdir(path);
          } else {
            await verify(entry);
            await unlink(path);
            reclaimedBytes += entry.bytes;
          }
          if (path === candidate.path || candidate.companions.includes(path)) deleted.push(path);
        }
      } catch (error) {
        skipped.push({ path, reason: skipReason(error) });
      }
    }
  }
  const candidates = plans.map((p) => p.candidate);
  return {
    dryRun,
    keepLatestCount: keep,
    scannedItems,
    deletedItems: deleted.length,
    skippedItems: skipped.length,
    reclaimableBytes: candidates.reduce((total, item) => total + item.bytes, 0),
    reclaimedBytes,
    candidates,
    deleted,
    skipped,
  };
}

export class ArtifactCleanupService extends Context.Service<
  ArtifactCleanupService,
  {
    readonly run: (
      input: ArtifactCleanupInput,
    ) => Effect.Effect<ArtifactCleanupResult, ArtifactCleanupError>;
    readonly runAuthorized: <E, R>(
      input: ArtifactCleanupInput,
      authorize: Effect.Effect<unknown, E, R>,
    ) => Effect.Effect<ArtifactCleanupResult, ArtifactCleanupError | E, R>;
  }
>()("lumicode/maintenance/ArtifactCleanupService") {}

const unavailable = () => new ArtifactCleanupError({ code: "unavailable" });

export const layer = Layer.effect(
  ArtifactCleanupService,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const projects = yield* ProjectStoreV2;
    const settings = yield* ServerSettingsService;
    const mutex = yield* Semaphore.make(1);
    const run = <E = never, R = never>(
      input: ArtifactCleanupInput,
      authorize?: Effect.Effect<unknown, E, R>,
    ) =>
      Effect.gen(function* () {
        if (authorize) yield* authorize;
        const snapshot = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
        const roots = yield* projects.list().pipe(Effect.mapError(unavailable));
        const processes = yield* Effect.promise(() => readHostProcesses(false));
        const sources = {
          stateDir: config.stateDir,
          baseDir: config.baseDir,
          settings: snapshot,
          now: yield* Clock.currentTimeMillis,
          workspaceRoots: roots.map((project) => project.workspaceRoot),
          runningImages: processes?.processes.map((p) => p.image) ?? null,
        };
        const scan = yield* Effect.tryPromise({
          try: () => scanArtifacts(sources, input),
          catch: (error) => (error instanceof ArtifactCleanupError ? error : unavailable()),
        });
        const dryRun = input.dryRun !== false;
        const finish = Effect.tryPromise({
          try: () => finishArtifactCleanup(scan, dryRun),
          catch: unavailable,
        });
        if (dryRun || !scan.plans.length) return yield* finish;
        if (authorize) yield* authorize;
        const currentRoots = yield* projects.list().pipe(Effect.mapError(unavailable));
        const running = yield* Effect.promise(() => readHostProcesses(false));
        const images = running?.processes.map((p) => p.image) ?? null;
        // Hold the existing settings write lock only across the final reference check and deletion.
        return yield* settings
          .withSettingsSnapshot((current) =>
            Effect.gen(function* () {
              const refs = yield* Effect.promise(() =>
                configuredPaths({ ...sources, settings: current }),
              );
              scan.plans = scan.plans.filter(({ candidate, tree }) => {
                const path = candidate.path;
                const registered =
                  candidate.category !== "oldReleasePackages" ||
                  currentRoots.some((project) =>
                    same(Path.dirname(Path.dirname(path)), project.workspaceRoot),
                  );
                if (!registered || refs.some((ref) => inside(path, ref))) {
                  scan.skipped.push({ path, reason: "changed" });
                  return false;
                }
                if (inUse(path, tree, images)) {
                  scan.skipped.push({ path, reason: "busy" });
                  return false;
                }
                return true;
              });
              return yield* finish;
            }),
          )
          .pipe(Effect.mapError(unavailable));
      }).pipe(mutex.withPermits(1), Effect.withSpan("ArtifactCleanupService.run"));
    return ArtifactCleanupService.of({ run: (input) => run(input), runAuthorized: run });
  }),
);
