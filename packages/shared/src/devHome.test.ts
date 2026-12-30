// oxlint-disable effecttsgo/node-builtin-import -- builds real worktree layouts on disk.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as NodeFS from "node:fs";
import { vi } from "vite-plus/test";
import * as NodeSqlite from "node:sqlite";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";

import { migrateLegacyUserData, resolveGitWorktreePath, resolveWorktreeT3Home } from "./devHome.ts";

// File sharing violations cannot be reproduced portably by chmod, especially on Windows.
const lockedFiles = vi.hoisted(() => new Set<string>());
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const copyFileSync: typeof fs.copyFileSync = (from, to, mode) => {
    if (typeof from === "string" && (from.endsWith("locked.json") || lockedFiles.has(from))) {
      throw Object.assign(new Error("locked"), { code: "EBUSY" });
    }
    fs.copyFileSync(from, to, mode);
  };
  return { ...fs, copyFileSync };
});

const makeRepo = (
  kind:
    | "worktree"
    | "checkout"
    | "bare"
    | "submodule"
    | "unreadable-git-file"
    | "bare-repo-worktree"
    | "custom-common-dir-worktree",
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-devhome-"));
      if (kind === "worktree") {
        NodeFS.writeFileSync(NodePath.join(root, ".git"), "gitdir: /elsewhere/.git/worktrees/x\n");
      } else if (kind === "bare-repo-worktree") {
        NodeFS.writeFileSync(NodePath.join(root, ".git"), "gitdir: /srv/myrepo.git/worktrees/x\n");
      } else if (kind === "custom-common-dir-worktree") {
        NodeFS.writeFileSync(NodePath.join(root, ".git"), "gitdir: /srv/store/worktrees/x\n");
      } else if (kind === "submodule") {
        NodeFS.writeFileSync(NodePath.join(root, ".git"), "gitdir: ../.git/modules/sub\n");
      } else if (kind === "unreadable-git-file") {
        NodeFS.writeFileSync(NodePath.join(root, ".git"), "not a gitdir pointer\n");
      } else if (kind === "checkout") {
        NodeFS.mkdirSync(NodePath.join(root, ".git"));
      }
      const nested = NodePath.join(root, "apps", "web", "src");
      NodeFS.mkdirSync(nested, { recursive: true });
      return { root, nested };
    }),
    ({ root }) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
  );

describe("resolveGitWorktreePath", () => {
  it.effect("finds a worktree root from a nested directory", () =>
    Effect.gen(function* () {
      const { root, nested } = yield* makeRepo("worktree");
      assert.equal(yield* resolveGitWorktreePath(nested), NodePath.resolve(root));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("reports a main checkout as not a linked worktree", () =>
    Effect.gen(function* () {
      const { nested } = yield* makeRepo("checkout");
      assert.equal(yield* resolveGitWorktreePath(nested), undefined);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("resolveWorktreeT3Home", () => {
  it.effect("answers with .lumicode before the dev runner creates it", () =>
    Effect.gen(function* () {
      const { root, nested } = yield* makeRepo("worktree");
      const home = yield* resolveWorktreeT3Home(nested);
      assert.equal(home, NodePath.join(NodePath.resolve(root), ".lumicode"));
      assert.isFalse(NodeFS.existsSync(home ?? ""));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("LumiCode first launch", () => {
  it.effect.each(["statev2.sqlite", "state.sqlite-wal", "statev2.sqlite-shm"])(
    "discards staging when %s is locked and retries the full migration next launch",
    (file) =>
      Effect.gen(function* () {
        const { root } = yield* makeRepo("checkout");
        const source = NodePath.join(root, ".t3", "userdata");
        const base = NodePath.join(root, ".lumicode");
        const dbName = file.split("-")[0]!;
        NodeFS.mkdirSync(source, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(source, "settings.json"), "saved");
        const database = new NodeSqlite.DatabaseSync(NodePath.join(source, dbName));
        try {
          database.exec(
            "PRAGMA journal_mode=WAL; CREATE TABLE history (id TEXT); INSERT INTO history VALUES ('saved')",
          );
          const locked = NodePath.join(source, file);
          lockedFiles.add(locked);
          try {
            assert.throws(() => migrateLegacyUserData(root), /migrat/i);
          } finally {
            lockedFiles.delete(locked);
          }
          assert.isFalse(NodeFS.existsSync(NodePath.join(base, "userdata")));
          assert.isFalse(NodeFS.existsSync(NodePath.join(base, ".migrated-from-t3")));
          assert.isFalse(NodeFS.readdirSync(base).some((entry) => entry.startsWith(".migrating-")));

          migrateLegacyUserData(root);
          assert.isTrue(NodeFS.existsSync(NodePath.join(base, ".migrated-from-t3")));
          const copy = new NodeSqlite.DatabaseSync(NodePath.join(base, "userdata", dbName));
          try {
            assert.equal(copy.prepare("SELECT id FROM history").get()?.id, "saved");
          } finally {
            copy.close();
          }
        } finally {
          database.close();
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "copies configuration, secrets, themes and live WAL history once without taking runtime files",
    () =>
      Effect.gen(function* () {
        const { root } = yield* makeRepo("checkout");
        const source = NodePath.join(root, ".t3", "userdata");
        const base = NodePath.join(root, ".lumicode");
        const target = NodePath.join(base, "userdata");
        const saved = [
          "settings.json",
          "themes/night.json",
          "secrets/credentials",
          "attachments/msg.txt",
        ];
        const transient = [
          "cli-command-first-launch",
          "cli-command-path-entry",
          "cli-command-path-entry-pending",
          "logs/backend.log",
          "browser-artifacts/page",
          "session.lock",
          "ipc.sock",
          "server-runtime.json",
          "server-owner.sqlite",
          "secrets/write.tmp",
        ];
        for (const file of [...saved, ...transient]) {
          NodeFS.mkdirSync(NodePath.dirname(NodePath.join(source, file)), { recursive: true });
          NodeFS.writeFileSync(NodePath.join(source, file), file);
        }
        const database = new NodeSqlite.DatabaseSync(NodePath.join(source, "statev2.sqlite"));
        try {
          database.exec(
            "PRAGMA journal_mode=WAL; CREATE TABLE history (id TEXT); INSERT INTO history VALUES ('saved')",
          );
          migrateLegacyUserData(root);
          assert.isTrue(NodeFS.existsSync(NodePath.join(base, ".migrated-from-t3")));
          for (const file of saved)
            assert.equal(NodeFS.readFileSync(NodePath.join(target, file), "utf8"), file);
          for (const file of [...transient, "statev2.sqlite-shm"])
            assert.isFalse(NodeFS.existsSync(NodePath.join(target, file)));
          const copy = new NodeSqlite.DatabaseSync(NodePath.join(target, "statev2.sqlite"));
          try {
            assert.equal(copy.prepare("SELECT id FROM history").get()?.id, "saved");
          } finally {
            copy.close();
          }
          NodeFS.writeFileSync(NodePath.join(target, "settings.json"), "new");
          migrateLegacyUserData(root);
          assert.equal(NodeFS.readFileSync(NodePath.join(target, "settings.json"), "utf8"), "new");
          for (const file of [...saved, ...transient])
            assert.equal(NodeFS.readFileSync(NodePath.join(source, file), "utf8"), file);
        } finally {
          database.close();
        }
      }).pipe(Effect.scoped),
  );

  it.effect("pauses only the migrated schedules, including committed WAL changes", () =>
    Effect.gen(function* () {
      const { root } = yield* makeRepo("checkout");
      const source = NodePath.join(root, ".t3", "userdata");
      const target = NodePath.join(root, ".lumicode", "userdata");
      NodeFS.mkdirSync(source, { recursive: true });
      const original = new NodeSqlite.DatabaseSync(NodePath.join(source, "statev2.sqlite"));
      const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        original.exec(`
          PRAGMA journal_mode=WAL;
          CREATE TABLE scheduled_tasks (
            task_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
            next_run_at TEXT, run_count INTEGER NOT NULL
          );
          INSERT INTO scheduled_tasks VALUES ('due', 1, '2025-01-01T00:00:00Z', 3),
            ('webhook', 1, NULL, 0), ('paused', 0, NULL, 1);
        `);
        const rows = "SELECT * FROM scheduled_tasks ORDER BY task_id";
        const before = original.prepare(rows).all();
        original.exec(`
          CREATE TRIGGER reject_pause BEFORE UPDATE ON scheduled_tasks
          BEGIN SELECT RAISE(ABORT, 'cannot pause'); END;
        `);
        assert.throws(() => migrateLegacyUserData(root), /migrat/i);
        assert.isFalse(NodeFS.existsSync(target));
        assert.isFalse(NodeFS.existsSync(NodePath.join(root, ".lumicode", ".migrated-from-t3")));
        original.exec("DROP TRIGGER reject_pause");
        migrateLegacyUserData(root);
        const copy = new NodeSqlite.DatabaseSync(NodePath.join(target, "statev2.sqlite"));
        try {
          assert.deepEqual(
            copy.prepare(rows).all(),
            before.map((row) => ({
              ...row,
              enabled: 0,
              next_run_at: null,
            })),
          );
          assert.deepEqual(original.prepare(rows).all(), before);
          assert.match(String(warning.mock.calls[0]?.[0]), /re-enable.*LumiCode/i);
          copy.exec("UPDATE scheduled_tasks SET enabled = 1 WHERE task_id = 'webhook'");
          migrateLegacyUserData(root);
          assert.equal(
            copy.prepare("SELECT enabled FROM scheduled_tasks WHERE task_id = 'webhook'").get()
              ?.enabled,
            1,
          );
        } finally {
          copy.close();
        }
      } finally {
        warning.mockRestore();
        original.close();
      }
    }).pipe(Effect.scoped),
  );

  it.effect("warns for a locked file and still publishes the rest of userdata", () =>
    Effect.gen(function* () {
      const { root } = yield* makeRepo("checkout");
      const source = NodePath.join(root, ".t3", "userdata");
      const target = NodePath.join(root, ".lumicode", "userdata");
      NodeFS.mkdirSync(source, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(source, "locked.json"), "untouched");
      NodeFS.writeFileSync(NodePath.join(source, "settings.json"), "saved");
      const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        migrateLegacyUserData(root);
        assert.equal(warning.mock.calls.length, 1);
        assert.equal(NodeFS.readFileSync(NodePath.join(target, "settings.json"), "utf8"), "saved");
        assert.equal(
          NodeFS.readFileSync(NodePath.join(source, "locked.json"), "utf8"),
          "untouched",
        );
        assert.isFalse(NodeFS.existsSync(NodePath.join(target, "locked.json")));
      } finally {
        warning.mockRestore();
      }
    }).pipe(Effect.scoped),
  );

  it.effect("skips absent legacy data, existing userdata and previously migrated homes", () =>
    Effect.gen(function* () {
      const { root } = yield* makeRepo("checkout");
      const base = NodePath.join(root, ".lumicode");
      const target = NodePath.join(base, "userdata");
      const source = NodePath.join(root, ".t3", "userdata");
      migrateLegacyUserData(root);
      assert.isFalse(NodeFS.existsSync(base));
      NodeFS.mkdirSync(source, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(source, "settings.json"), "old");
      NodeFS.mkdirSync(target, { recursive: true });
      migrateLegacyUserData(root);
      assert.deepEqual(NodeFS.readdirSync(target), []);
      NodeFS.rmdirSync(target);
      NodeFS.writeFileSync(NodePath.join(base, ".migrated-from-t3"), "");
      migrateLegacyUserData(root);
      assert.isFalse(NodeFS.existsSync(target));
    }).pipe(Effect.scoped),
  );
});
