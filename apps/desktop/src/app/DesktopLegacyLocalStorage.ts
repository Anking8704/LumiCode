import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";

import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import { mergeLegacyLocalStorage } from "../legacyLocalStorageMerge.ts";
import { readChromiumLocalStorage } from "./chromiumLocalStorage.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { legacyProfileNames } from "./DesktopUserData.ts";

/** Reads a legacy profile without taking its Chromium lock. */
export class DesktopLegacyLocalStorage extends Context.Service<
  DesktopLegacyLocalStorage,
  {
    readonly load: (userDataPath: string) => Effect.Effect<void>;
    readonly take: Effect.Effect<Option.Option<Readonly<Record<string, string>>>>;
    readonly complete: Effect.Effect<void>;
  }
>()("@t3tools/desktop/app/DesktopLegacyLocalStorage") {}

// Earlier builds could mark V1 complete without reading t3code-v2 or the t3code:// origin.
const MARKER_FILE_NAME = "t3code-local-storage-imported";

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const items = yield* Ref.make(Option.none<Readonly<Record<string, string>>>());
  const markerPath = yield* Ref.make(Option.none<string>());

  /** Newest file mtime in a directory; appending to a log leaves the directory's own mtime alone. */
  const newestFileMtime = Effect.fn("DesktopLegacyLocalStorage.newestFileMtime")(function* (
    directory: string,
  ) {
    let newest = 0;
    for (const name of yield* fs.readDirectory(directory)) {
      const info = yield* fs.stat(path.join(directory, name)).pipe(Effect.option);
      if (Option.isNone(info)) continue;
      const mtime = Option.match(info.value.mtime, {
        onNone: () => 0,
        onSome: (date) => date.getTime(),
      });
      newest = Math.max(newest, mtime);
    }
    return newest;
  });

  const findLegacyLocalStorage = Effect.gen(function* () {
    let newest: { readonly directory: string; readonly mtime: number } | null = null;
    const profiles = legacyProfileNames(environment.isDevelopment);
    for (const name of profiles) {
      const directory = path.join(environment.appDataDirectory, name, "Local Storage", "leveldb");
      if (!(yield* fs.exists(path.join(directory, "CURRENT")))) continue;
      if (name === profiles[0]) return directory;
      const mtime = yield* newestFileMtime(directory);
      if (newest === null || mtime > newest.mtime) newest = { directory, mtime };
    }
    return newest?.directory ?? null;
  });

  const writeMarker = Effect.gen(function* () {
    const marker = yield* Ref.get(markerPath);
    if (Option.isNone(marker)) return;
    yield* fs
      .writeFileString(marker.value, "")
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not record the legacy Local Storage import", error),
        ),
      );
  });

  const load = Effect.fn("desktop.legacyLocalStorage.load")(function* (userDataPath: string) {
    const marker = path.join(userDataPath, MARKER_FILE_NAME);
    if (yield* fs.exists(marker).pipe(Effect.orElseSucceed(() => true))) return;
    yield* Ref.set(markerPath, Option.some(marker));
    const profile = yield* findLegacyLocalStorage.pipe(
      Effect.tapError((error) =>
        Effect.logWarning("Could not inspect legacy Local Storage; will retry next launch", error),
      ),
      Effect.option,
    );
    if (Option.isNone(profile)) return;
    const directory = profile.value;
    if (directory === null) return yield* writeMarker;
    const origin = ElectronProtocol.getDesktopOrigin(environment.isDevelopment);
    const read = yield* readChromiumLocalStorage(directory, [
      origin,
      ElectronProtocol.legacyDesktopLink(origin),
    ]).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.tapError((error) =>
        Effect.logWarning("Could not read legacy Local Storage; will retry next launch", error),
      ),
      Effect.option,
    );
    if (Option.isNone(read)) return;
    const merged = new Map<string, string>();
    for (const values of read.value) {
      mergeLegacyLocalStorage(
        {
          getItem: (key) => merged.get(key) ?? null,
          setItem: (key, value) => merged.set(key, value),
        },
        values,
      );
    }
    yield* Effect.logInfo("Legacy Local Storage ready to import", {
      directory,
      keys: merged.size,
    });
    yield* Ref.set(items, Option.some(Object.fromEntries(merged)));
  });

  return DesktopLegacyLocalStorage.of({
    load,
    take: Ref.getAndSet(items, Option.none()),
    complete: writeMarker,
  });
});

export const layer = Layer.effect(DesktopLegacyLocalStorage, make);
