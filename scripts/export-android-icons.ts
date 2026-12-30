#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import sharp from "sharp";

export class AndroidIconRenderError extends Schema.TaggedError<AndroidIconRenderError>()(
  "AndroidIconRenderError",
  { layer: Schema.String, cause: Schema.Defect() },
) {}

const rasterize = (layer: string, svg: string, size: number) =>
  Effect.tryPromise({
    try: () => sharp(Buffer.from(svg), { density: 1152 }).resize(size, size).png().toBuffer(),
    catch: (cause) => new AndroidIconRenderError({ layer, cause }),
  });

export const exportAndroidIcons = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, "..");
  const assets = path.join(root, "apps/mobile/assets");
  const source = yield* fs.readFileString(path.join(root, "apps/web/public/brand/frostveil.svg"));
  const defs = source.match(/<defs>[\s\S]*?<\/defs>/)?.[0];
  const emblem = source.match(/<g fill="url\(#f\)">([\s\S]*?)<\/g>/)?.[1];
  if (!defs || !emblem) {
    return yield* new AndroidIconRenderError({
      layer: "frostveil",
      cause: "Missing emblem or gradients",
    });
  }

  const svg = (viewBox: string, body: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="${viewBox}">${body}</svg>`;
  // The adaptive mask can crop or shift. Keep the emblem inside the central 66/108 safe area.
  const mark = emblem.replaceAll(/ fill="#[0-9a-f]+"/gi, "");
  const mono = (box: string) => svg(box, `<g fill="white">${mark}</g>`);
  const color = `<g fill="url(#f)">${emblem}</g>`;
  const background = '<rect width="64" height="64" fill="url(#b)"/>';
  const layers = [
    ["android-icon-background.png", svg("0 0 64 64", defs + background), 432],
    ["android-icon-foreground.png", svg("-9 -9 82 82", defs + color), 432],
    ["android-icon-mark.png", mono("-9 -9 82 82"), 432],
    ["android-notification-icon.png", mono("8 8 48 48"), 96],
    ["splash/lumicode.png", source, 448],
    ["lumicode.png", svg("0 0 64 64", defs + background + color), 1024],
  ] as const;
  for (const [name, layer, size] of layers) {
    yield* fs.writeFile(path.join(assets, name), yield* rasterize(name, layer, size));
    yield* Console.log(`wrote ${name}`);
  }
  yield* fs.writeFileString(path.join(assets, "widget/LumiCodeMark.svg"), mono("8 8 48 48") + "\n");
});

if (import.meta.main) {
  exportAndroidIcons.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
