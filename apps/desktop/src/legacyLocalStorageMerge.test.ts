import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as DesktopConfig from "./app/DesktopConfig.ts";
import * as DesktopEnvironment from "./app/DesktopEnvironment.ts";
import * as DesktopLegacyLocalStorage from "./app/DesktopLegacyLocalStorage.ts";
import { mergeLegacyLocalStorage } from "./legacyLocalStorageMerge.ts";

const memoryStorage = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
};

const stash = (...ids: string[]) =>
  JSON.stringify({
    version: 2,
    state: { entries: ids.map((id) => ({ id, prompt: `prompt ${id}` })) },
  });

const drafts = (version: number, threadKey: string, prompt: string) =>
  JSON.stringify({
    version,
    state: {
      draftsByThreadKey: { [threadKey]: { prompt } },
      draftThreadsByThreadKey: {},
      logicalProjectDraftThreadKeyByLogicalProjectKey: {},
    },
  });

// A single LevelDB FULL record, with the masked CRC32C of its type and payload.
function logRecord(payload: Buffer) {
  const record = Buffer.concat([Buffer.alloc(7), payload]);
  record.writeUInt16LE(payload.length, 4);
  record[6] = 1;
  let crc = 0xffffffff;
  for (const byte of record.subarray(6)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0x82f63b78 : 0);
  }
  crc ^= 0xffffffff;
  record.writeUInt32LE((((crc >>> 15) | (crc << 17)) + 0xa282ead8) >>> 0);
  return record;
}

function storageLog(items: ReadonlyArray<[string, string, string]>) {
  const field = (text: string) => {
    const bytes = Buffer.from(text, "latin1");
    const length = bytes.length;
    return Buffer.concat([
      Buffer.from(length < 128 ? [length] : [length | 128, length >>> 7]),
      bytes,
    ]);
  };
  const batch = Buffer.alloc(12);
  batch.writeUInt32LE(1);
  batch.writeUInt32LE(items.length, 8);
  return logRecord(
    Buffer.concat([
      batch,
      ...items.flatMap(([origin, key, value]) => [
        Buffer.from([1]),
        field(`_${origin}\0\x01${key}`),
        field(`\x01${value}`),
      ]),
    ]),
  );
}

describe("mergeLegacyLocalStorage", () => {
  it.effect.each([
    { profile: "t3code-v2", origin: "t3code://app", current: "lumicode://app", dev: false },
    { profile: "t3code-dev", origin: "t3code-dev://app", current: "lumicode-dev://app", dev: true },
  ])(
    "imports drafts and stashed prompts from $profile before preload",
    ({ profile, origin, current, dev }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "lumicode-import-" });
        const destination = path.join(root, dev ? "lumicode-dev" : "lumicode");
        yield* fs.makeDirectory(destination);
        yield* fs.writeFileString(path.join(destination, "v1-local-storage-imported"), "");
        const draftKey = "t3code:composer-drafts:v1";
        const stashKey = "t3code:prompt-stash:v2";
        const writeProfile = (name: string, log: Buffer) =>
          Effect.gen(function* () {
            const dir = path.join(root, name, "Local Storage", "leveldb");
            yield* fs.makeDirectory(dir, { recursive: true });
            yield* fs.writeFileString(path.join(dir, "CURRENT"), "MANIFEST-000001\n");
            yield* fs.writeFile(
              path.join(dir, "MANIFEST-000001"),
              logRecord(Buffer.from([2, 2, 3, 3, 4, 0])),
            );
            yield* fs.writeFile(path.join(dir, "000002.log"), log);
          });
        yield* writeProfile(
          profile,
          storageLog([
            [origin, draftKey, drafts(9, "env:old", "unsent")],
            [origin, stashKey, stash("old", "shared")],
            [current, draftKey, drafts(9, "env:current", "recent")],
            [current, stashKey, stash("recent")],
            ["https://other.example", "unrelated", "ignore"],
          ]),
        );
        yield* writeProfile("t3code", storageLog([["t3code://app", stashKey, stash("older")]]));
        const environment = DesktopEnvironment.layer({
          dirname: root,
          homeDirectory: root,
          platform: "win32",
          processArch: "x64",
          appVersion: "1.0.0",
          appPath: root,
          resourcesPath: root,
          isPackaged: !dev,
          runningUnderArm64Translation: false,
        }).pipe(
          Layer.provide(
            DesktopConfig.layerTest({
              APPDATA: root,
              VITE_DEV_SERVER_URL: dev ? "http://localhost:5173" : undefined,
            }),
          ),
        );
        const service = yield* DesktopLegacyLocalStorage.DesktopLegacyLocalStorage.pipe(
          Effect.provide(DesktopLegacyLocalStorage.layer.pipe(Layer.provide(environment))),
        );
        yield* service.load(destination);
        const imported = Option.getOrThrow(yield* service.take);
        const storage = memoryStorage({
          [draftKey]: drafts(9, "env:current", "keep mine"),
          [stashKey]: stash("shared"),
        });
        assert.isTrue(mergeLegacyLocalStorage(storage, imported));
        assert.deepEqual(JSON.parse(storage.getItem(draftKey)!).state.draftsByThreadKey, {
          "env:old": { prompt: "unsent" },
          "env:current": { prompt: "keep mine" },
        });
        assert.equal(storage.getItem(stashKey), stash("shared", "recent", "old"));
        assert.equal(storage.getItem("unrelated"), null);
        yield* service.complete;
        yield* service.load(destination);
        assert.isTrue(Option.isNone(yield* service.take));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it("copies V1 keys into an empty profile, except the per-install client id", () => {
    const storage = memoryStorage();
    mergeLegacyLocalStorage(storage, {
      "t3code:theme": "dark",
      "t3code:prompt-stash:v2": stash("a"),
      "t3.backgroundActivity.clientId": "v1-client",
    });
    assert.equal(storage.getItem("t3code:theme"), "dark");
    assert.equal(storage.getItem("t3code:prompt-stash:v2"), stash("a"));
    assert.equal(storage.getItem("t3.backgroundActivity.clientId"), null);
  });

  it("keeps V2 values for plain keys", () => {
    const storage = memoryStorage({ "t3code:theme": "light" });
    mergeLegacyLocalStorage(storage, { "t3code:theme": "dark" });
    assert.equal(storage.getItem("t3code:theme"), "light");
  });

  it("adds V1 drafts for other threads and keeps V2's draft for the same thread", () => {
    const storage = memoryStorage({
      "t3code:composer-drafts:v1": drafts(9, "env:shared", "v2 text"),
    });
    const legacy = JSON.parse(drafts(9, "env:shared", "v1 text"));
    legacy.state.draftsByThreadKey["env:old"] = { prompt: "v1 only" };
    mergeLegacyLocalStorage(storage, { "t3code:composer-drafts:v1": JSON.stringify(legacy) });
    const merged = JSON.parse(storage.getItem("t3code:composer-drafts:v1")!);
    assert.equal(merged.state.draftsByThreadKey["env:shared"].prompt, "v2 text");
    assert.equal(merged.state.draftsByThreadKey["env:old"].prompt, "v1 only");
  });

  it("leaves V2 drafts alone when the stored shapes differ in version", () => {
    const current = drafts(10, "env:a", "v2");
    const storage = memoryStorage({ "t3code:composer-drafts:v1": current });
    mergeLegacyLocalStorage(storage, { "t3code:composer-drafts:v1": drafts(9, "env:b", "v1") });
    assert.equal(storage.getItem("t3code:composer-drafts:v1"), current);
  });
});
