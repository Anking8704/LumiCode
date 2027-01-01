// oxlint-disable effecttsgo/node-builtin-import -- Compute independent known digests for binary fixtures.
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { fromYaml } from "@t3tools/shared/schemaYaml";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import {
  generateLumiCodeUpdateManifests,
  writeGitHubDesktopManifest,
} from "./generate-lumicode-update-manifests.ts";

const readDesktop = Schema.decodeEffect(
  fromYaml(
    Schema.Struct({
      version: Schema.String,
      files: Schema.Array(
        Schema.Struct({ url: Schema.String, size: Schema.Number, sha512: Schema.String }),
      ),
      path: Schema.String,
      sha512: Schema.String,
      releaseDate: Schema.String,
      releaseNotes: Schema.optionalKey(Schema.String),
    }),
  ),
);

it.layer(NodeServices.layer)("LumiCode release manifests", (it) => {
  it.effect("resolves artifact paths and release tags independently", () =>
    Effect.scoped(Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const releaseDir = yield* fs.makeTempDirectoryScoped();
      const outputDir = path.join(releaseDir, "pages");
      const data = new Uint8Array([1, 2]);
      yield* fs.writeFile(path.join(releaseDir, "LumiCode-0.2.5-x64.exe"), data);
      yield* fs.writeFile(path.join(releaseDir, "LumiCode-Mobile-0.3.0-arm64.apk"), data);
      const input = { releaseDir, outputDir, desktopVersion:"0.2.5", mobileVersion:"0.3.0",versionCode:300, releaseNotes:"" };
      yield* generateLumiCodeUpdateManifests(input);
      const desktop = yield* readDesktop(yield* fs.readFileString(path.join(outputDir, "latest.yml")));
      const mobile = JSON.parse(yield* fs.readFileString(path.join(outputDir, "mobile-latest.json")));
      assert.equal(desktop.version,"0.2.5");
      assert.match(desktop.path,/download\/v0.2.5\/LumiCode-0.2.5-x64.exe$/);
      assert.equal(mobile.versionCode,300);
      assert.match(mobile.url,/download\/v0.3.0\/LumiCode-Mobile-0.3.0-arm64.apk$/);
      for(const override of [{mobileVersion:"../0.3.0"},{desktopVersion:""}]){
        assert.equal((yield* Effect.flip(generateLumiCodeUpdateManifests({...input,...override})))._tag,"InvalidRelease");
      }
    })));
  it.effect("uses relative GitHub paths, absolute mirror links and the exact binary bytes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const releaseDir = yield* fs.makeTempDirectoryScoped();
        const outputDir = path.join(releaseDir, "updates");
        const installer = "LumiCode-0.2.2-x64.exe";
        const apkName = "LumiCode-Mobile-0.2.2-arm64.apk";
        const exe = new Uint8Array(1024 * 1024 + 5).fill(0xff);
        const apk = new Uint8Array([0, 2, 4, 0, 0xff]);
        yield* fs.writeFile(path.join(releaseDir, installer), exe);
        yield* fs.writeFile(path.join(releaseDir, apkName), apk);
        const input = {
          version: "0.2.2",
          versionCode: 202,
          releaseDir,
          outputDir,
          releaseNotes: '更新\n- Installer: "new"',
        };
        yield* writeGitHubDesktopManifest(releaseDir, input.version, "x64");
        yield* generateLumiCodeUpdateManifests(input);
        const base = "https://github.com/Anking8704/LumiCode/releases/download/v0.2.2/";
        const mirror = "https://hk.gh-proxy.org/" + base;
        const sha512 = NodeCrypto.createHash("sha512").update(exe).digest("base64");
        const primary = yield* readDesktop(
          yield* fs.readFileString(path.join(releaseDir, "latest.yml")),
        );
        const pages = yield* readDesktop(
          yield* fs.readFileString(path.join(outputDir, "latest.yml")),
        );
        assert.equal(primary.path, installer);
        assert.equal(pages.path, mirror + installer);
        assert.equal(pages.releaseNotes, input.releaseNotes);
        for (const manifest of [primary, pages]) {
          assert.equal(manifest.version, "0.2.2");
          assert.equal(manifest.sha512, sha512);
          assert.deepStrictEqual(manifest.files, [
            { url: manifest.path, size: exe.length, sha512 },
          ]);
        }
        const mobile = yield* fs.readFileString(path.join(outputDir, "mobile-latest.json"));
        assert.equal(mobile, yield* fs.readFileString(path.join(releaseDir, "mobile-latest.json")));
        assert.deepStrictEqual(JSON.parse(mobile), {
          version: input.version,
          versionCode: input.versionCode,
          releaseNotes: input.releaseNotes,
          apkName,
          size: apk.length,
          url: base + apkName,
          mirrorUrl: mirror + apkName,
          sha256: NodeCrypto.createHash("sha256").update(apk).digest("hex"),
        });
        for (const override of [
          { outputDir: releaseDir },
          { version: "../0.2.2" },
          { versionCode: 0 },
        ]) {
          assert.equal(
            (yield* Effect.flip(generateLumiCodeUpdateManifests({ ...input, ...override })))._tag,
            "InvalidRelease",
          );
        }
        yield* fs.writeFile(path.join(releaseDir, apkName), new Uint8Array());
        assert.equal(
          (yield* Effect.flip(generateLumiCodeUpdateManifests(input)))._tag,
          "InvalidRelease",
        );
        assert.equal(mobile, yield* fs.readFileString(path.join(outputDir, "mobile-latest.json")));
      }),
    ),
  );
});
