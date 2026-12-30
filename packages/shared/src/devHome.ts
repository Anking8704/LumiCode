/** Worktrees use isolated .lumicode state; ambient home variables could otherwise select the live userdata database. */

// oxlint-disable effecttsgo/node-builtin-import -- Electron must finish the first-run copy before its synchronous pre-ready settings read.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

export const DEFAULT_HOME_DIRECTORY = ".lumicode";

export const configuredHome = (env: Readonly<Record<string, string | undefined>>) =>
  env.LUMICODE_HOME?.trim() || env.T3CODE_HOME?.trim() || undefined;

export const homeConfig = Config.all({
  LUMICODE_HOME: Config.String("LUMICODE_HOME").pipe(Config.withDefault("")),
  T3CODE_HOME: Config.String("T3CODE_HOME").pipe(Config.withDefault("")),
}).pipe(Config.map((env) => Option.fromUndefinedOr(configuredHome(env))));

const skipLegacyEntry =
  /^(?:logs|browser-artifacts|tmp|cache|caches|server-runtime\.json|cli-command-(?:first-launch|path-entry(?:-pending)?)|server-owner\.sqlite(?:-.*)?|anonymous-id|ssh-launcher-id|.*\.(?:lock|sock|pid|tmp)|.*-shm)$/i;

const copyFile = (from: string, to: string) =>
  NodeFS.copyFileSync(from, to, NodeFS.constants.COPYFILE_EXCL | NodeFS.constants.COPYFILE_FICLONE);

function copyLegacyDatabase(from: string, to: string) {
  // A read-only SQLite connection can still touch the original -shm. Copy bytes only, retrying
  // if a concurrent checkpoint changed the main file while its committed WAL was being copied.
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = NodeFS.statSync(from, { bigint: true });
    try {
      copyFile(from, to);
      if (NodeFS.lstatSync(`${from}-wal`, { throwIfNoEntry: false })?.isFile()) {
        copyFile(`${from}-wal`, `${to}-wal`);
      }
      const after = NodeFS.statSync(from, { bigint: true });
      if (
        before.ino === after.ino &&
        before.mtimeNs === after.mtimeNs &&
        before.size === after.size
      )
        return;
    } catch (cause) {
      NodeFS.rmSync(to, { force: true });
      NodeFS.rmSync(`${to}-wal`, { force: true });
      if (attempt === 2) throw cause;
      continue;
    }
    NodeFS.rmSync(to, { force: true });
    NodeFS.rmSync(`${to}-wal`, { force: true });
  }
  throw new Error("Legacy database changed during migration");
}

function copyLegacyDirectory(source: string, target: string, userdataRoot = false) {
  const entries = NodeFS.readdirSync(source, { withFileTypes: true });
  for (const entry of entries) {
    const state = userdataRoot && /^(state(?:v2)?\.sqlite)(-wal|-shm)?$/i.exec(entry.name);
    if (!state && skipLegacyEntry.test(entry.name)) continue;
    const from = NodePath.join(source, entry.name);
    const to = NodePath.join(target, entry.name);
    if (state) {
      const [, database, sidecar] = state;
      if (!entry.isFile() || (sidecar && !entries.some((file) => file.name === database))) {
        throw new Error(`Invalid legacy database file: ${from}`);
      }
      if (!sidecar) {
        // The WAL is copied together with the database so checkpoints can be retried.
        copyLegacyDatabase(from, to);
      } else if (sidecar === "-shm") {
        // Require every existing sidecar to be readable, but never reuse another process's WAL index.
        copyFile(from, to);
        NodeFS.unlinkSync(to);
      }
      continue;
    }
    try {
      // Do not follow links or carry over sockets. SQLite reconstructs shared memory from the WAL.
      if (entry.isDirectory()) {
        NodeFS.mkdirSync(to, { mode: 0o700 });
        copyLegacyDirectory(from, to);
      } else if (entry.isFile() && entry.name.endsWith(".sqlite")) {
        copyLegacyDatabase(from, to);
      } else if (entry.isFile() && !entry.name.endsWith(".sqlite-wal")) {
        copyFile(from, to);
      }
    } catch (cause) {
      console.warn("LumiCode could not migrate a legacy file", from, cause);
    }
  }
}

function pauseMigratedSchedules(staging: string): number {
  // If only the V1 database exists, the server will initialize V2 from that copy.
  const path = ["statev2.sqlite", "state.sqlite"]
    .map((name) => NodePath.join(staging, name))
    .find((file) => NodeFS.existsSync(file));
  if (!path) return 0;
  const database = new NodeSqlite.DatabaseSync(path);
  try {
    const columns = database.prepare("PRAGMA table_info(scheduled_tasks)").all();
    if (columns.length === 0) return 0;
    const pause = columns.some((column) => column.name === "next_run_at")
      ? "UPDATE scheduled_tasks SET enabled = 0, next_run_at = NULL WHERE enabled = 1"
      : "UPDATE scheduled_tasks SET enabled = 0 WHERE enabled = 1";
    return Number(database.prepare(pause).run().changes);
  } finally {
    database.close();
  }
}

/** Called only for the implicit home, before either process creates userdata. */
export function migrateLegacyUserData(homeDirectory: string): void {
  const base = NodePath.join(homeDirectory, DEFAULT_HOME_DIRECTORY);
  const source = NodePath.join(homeDirectory, ".t3", "userdata");
  const target = NodePath.join(base, "userdata");
  const marker = NodePath.join(base, ".migrated-from-t3");
  const alreadyInitialized = () => NodeFS.existsSync(target) || NodeFS.existsSync(marker);
  if (alreadyInitialized()) return;
  try {
    if (!NodeFS.lstatSync(source, { throwIfNoEntry: false })?.isDirectory()) return;
    NodeFS.mkdirSync(base, { recursive: true, mode: 0o700 });
    // Both processes can start together. A SQLite transaction releases the lock even on a crash.
    const lock = new NodeSqlite.DatabaseSync(NodePath.join(base, ".migration-from-t3.lock"));
    try {
      lock.exec("PRAGMA busy_timeout = 120000; BEGIN EXCLUSIVE");
      if (alreadyInitialized()) return;
      const staging = NodeFS.mkdtempSync(NodePath.join(base, ".migrating-"));
      try {
        copyLegacyDirectory(source, staging, true);
        const paused = pauseMigratedSchedules(staging);
        if (alreadyInitialized()) return;
        NodeFS.renameSync(staging, target);
        NodeFS.writeFileSync(marker, "userdata\n", { flag: "wx", mode: 0o600 });
        if (paused > 0) {
          console.warn(
            `Paused ${paused} migrated scheduled task(s) to avoid duplicate runs. Review and re-enable them in LumiCode when ready.`,
          );
        }
      } finally {
        NodeFS.rmSync(staging, { recursive: true, force: true });
      }
    } finally {
      lock.close();
    }
  } catch (cause) {
    // Both startup paths create userdata next. Continuing here would prevent a later retry.
    throw new Error(
      "LumiCode could not migrate legacy userdata. Close T3 Code and restart LumiCode to retry.",
      { cause },
    );
  }
}

// Match worktrees/<name>; bare repos and GIT_COMMON_DIR need not use a directory named .git.
const pointsAtLinkedWorktree = (gitFileContents: string, path: Path.Path): boolean => {
  const gitdir = gitFileContents
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("gitdir:"))
    ?.slice("gitdir:".length)
    .trim();
  if (gitdir === undefined || gitdir.length === 0) {
    return false;
  }
  const segments = path
    .normalize(gitdir.replaceAll("\\", "/"))
    .split(/[/\\]/)
    .filter((segment) => segment.length > 0);
  return segments.length >= 3 && segments.at(-2) === "worktrees";
};

export const resolveGitWorktreePath = Effect.fn("devHome.resolveGitWorktreePath")(function* (
  cwd: string,
): Effect.fn.Return<string | undefined, never, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  let directory = path.resolve(cwd);
  for (;;) {
    const gitPath = path.join(directory, ".git");
    const info = yield* fileSystem.stat(gitPath).pipe(Effect.option);
    if (Option.isSome(info)) {
      if (info.value.type !== "File") {
        return undefined;
      }
      const contents = yield* fileSystem
        .readFileString(gitPath)
        .pipe(Effect.orElseSucceed(() => ""));
      return pointsAtLinkedWorktree(contents, path) ? directory : undefined;
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      return undefined;
    }
    directory = parent;
  }
});

/**
 * Deliberately does not require the directory to exist yet: falling back
 * because it is missing would send callers at the shared home.
 */
export const resolveWorktreeT3Home = Effect.fn("devHome.resolveWorktreeT3Home")(function* (
  cwd: string,
): Effect.fn.Return<string | undefined, never, FileSystem.FileSystem | Path.Path> {
  const worktreePath = yield* resolveGitWorktreePath(cwd);
  if (worktreePath === undefined) {
    return undefined;
  }
  const path = yield* Path.Path;
  return path.join(worktreePath, DEFAULT_HOME_DIRECTORY);
});
