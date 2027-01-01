import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandAvailability, WindowsShellEnvironment } from "@t3tools/shared/shell";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Path from "effect/Path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";

import { deriveServerPaths, ensureServerDirectories } from "./config.ts";
import { resolveBaseDir, fixPath, PosixShellProbeExecFile, refreshWindowsPath } from "./os-jank.ts";

it.effect("hydrates PATH when the desktop handoff is absent", () =>
  Effect.gen(function* () {
    let calls = 0;
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };

    yield* fixPath().pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(PosixShellProbeExecFile, () => {
        calls += 1;
        return "__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n";
      }),
      Effect.provide(NodeServices.layer),
    );

    assert.equal(calls, 1);
    assert.equal(env.PATH, "/opt/tools/bin:/usr/bin");
  }),
);

// The inherited PATH already holds the absolute fallback dirs, so each case only
// depends on whether the fixture HOME has ~/.local/bin, not on this host.
it.effect("falls back to existing CLI dirs when probes return no PATH", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const cases = [
      {
        localBin: true,
        inherited: (home: string) =>
          `${home}/.nvm/bin:/usr/local/bin:/usr/bin:/opt/homebrew/bin:/usr/bin`,
        probe: "",
        expected: (home: string) =>
          `${home}/.nvm/bin:/usr/local/bin:/usr/bin:/opt/homebrew/bin:${home}/.local/bin`,
      },
      {
        localBin: false,
        inherited: () => "/usr/local/bin:/opt/homebrew/bin:/usr/bin",
        probe: "",
        expected: () => "/usr/local/bin:/opt/homebrew/bin:/usr/bin",
      },
      {
        localBin: true,
        inherited: () => "/usr/bin",
        probe: "__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n",
        expected: () => "/opt/tools/bin:/usr/bin",
      },
    ];

    for (const testCase of cases) {
      const directory = yield* fileSystem.makeTempDirectoryScoped();
      // A drive prefix would be parsed as another entry in the simulated POSIX PATH.
      const home = (yield* Path.Path).relative(process.cwd(), directory).replaceAll("\\", "/");
      if (testCase.localBin) {
        yield* fileSystem.makeDirectory(`${home}/.local/bin`, { recursive: true });
      }
      const env: NodeJS.ProcessEnv = {
        HOME: home,
        SHELL: "/bin/zsh",
        PATH: testCase.inherited(home),
      };

      yield* fixPath().pipe(
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.provideService(HostProcess.Environment, env),
        Effect.provideService(PosixShellProbeExecFile, () => testCase.probe),
      );

      assert.equal(env.PATH, testCase.expected(home));
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("waits longer for a login shell that times out at startup", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };

    yield* fixPath().pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(PosixShellProbeExecFile, (file, _args, options) => {
        // This profile takes 8 seconds while the machine is under load.
        if (options.timeout < 8_000) {
          throw Object.assign(new Error(`spawnSync ${file} ETIMEDOUT`), { code: "ETIMEDOUT" });
        }
        return "__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n";
      }),
      Effect.provide(NodeServices.layer),
    );

    assert.equal(env.PATH, "/opt/tools/bin:/usr/bin");
  }),
);

it.effect("replaces a Path-spelled Windows PATH instead of adding a second key", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { Path: "C:\\Windows" };

    yield* fixPath().pipe(
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(WindowsShellEnvironment, () => Effect.succeed({ PATH: "C:\\Tools" })),
      Effect.provideService(CommandAvailability, () => Effect.succeed(true)),
      Effect.provide(NodeServices.layer),
    );

    assert.deepEqual(env, { PATH: "C:\\Tools;C:\\Windows" });
  }),
);

it.effect("adds a directory an installer wrote to the registry after launch", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { Path: "C:\\Tools;C:\\Windows" };
    const installed = "C:\\Users\\me\\AppData\\Local\\cursor-agent";

    yield* refreshWindowsPath().pipe(
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(WindowsShellEnvironment, () =>
        Effect.succeed({ PATH: `C:\\Windows;${installed}` }),
      ),
    );

    assert.deepEqual(env, { PATH: `C:\\Tools;C:\\Windows;${installed}` });
  }),
);

it.effect(
  "migrates only the implicit home and prioritizes the flag, LumiCode, then legacy env",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "lumicode-home-" });
      const source = path.join(root, ".t3", "userdata");
      yield* fs.makeDirectory(source, { recursive: true });
      yield* fs.writeFileString(path.join(source, "settings.json"), "saved");
      const resolve = (env: Record<string, string>, flag?: string) =>
        resolveBaseDir(flag).pipe(
          Effect.provideService(HostProcess.HomeDirectory, root),
          Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })),
        );
      const env = { LUMICODE_HOME: "~/new", T3CODE_HOME: "~/old" };
      assert.equal(yield* resolve(env, "~/flag"), path.join(root, "flag"));
      assert.equal(yield* resolve(env), path.join(root, "new"));
      assert.equal(yield* resolve({ ...env, LUMICODE_HOME: " " }), path.join(root, "old"));
      const home = path.join(root, ".lumicode");
      assert.isFalse(yield* fs.exists(home));
      const orphan = path.join(source, "statev2.sqlite-wal");
      yield* fs.writeFileString(orphan, "missing main database");
      const startup = resolve({}).pipe(
        Effect.flatMap((baseDir) => deriveServerPaths(baseDir, undefined)),
        Effect.flatMap(ensureServerDirectories),
      );
      assert.isTrue(Exit.isFailure(yield* Effect.exit(startup)));
      assert.isFalse(yield* fs.exists(path.join(home, "userdata")));
      yield* fs.remove(orphan);
      assert.equal(yield* resolve({}), home);
      assert.equal(yield* fs.readFileString(path.join(home, "userdata", "settings.json")), "saved");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("initializes a clean LumiCode home without creating a legacy home", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "lumicode-fresh-" });
    const baseDir = yield* resolveBaseDir(undefined).pipe(
      Effect.provideService(HostProcess.HomeDirectory, root),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: {} })),
    );
    const paths = yield* deriveServerPaths(baseDir, undefined);
    yield* ensureServerDirectories(paths);
    assert.equal(paths.stateDir, path.join(root, ".lumicode", "userdata"));
    assert.isTrue(yield* fs.exists(paths.stateDir));
    assert.isFalse(yield* fs.exists(path.join(root, ".t3")));
    assert.isFalse(yield* fs.exists(path.join(baseDir, ".migrated-from-t3")));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
