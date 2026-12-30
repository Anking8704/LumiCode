import { assert, describe, it } from "@effect/vitest";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type * as Electron from "electron";
import { beforeEach, vi } from "vite-plus/test";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as DesktopTray from "./DesktopTray.ts";
import * as DesktopWindow from "./DesktopWindow.ts";

const tray = vi.hoisted(() => ({
  setToolTip: vi.fn(),
  setContextMenu: vi.fn(),
  on: vi.fn(),
  destroy: vi.fn(),
  menu: vi.fn((items: { label?: string; click?: () => void }[]) => items),
}));

vi.mock("electron", async (importOriginal) => ({
  ...(await importOriginal<typeof import("electron")>()),
  Menu: { buildFromTemplate: tray.menu },
  Tray: class {
    setToolTip = tray.setToolTip;
    setContextMenu = tray.setContextMenu;
    on = tray.on;
    destroy = tray.destroy;
  },
}));

const activate = vi.fn(() => {});
const quit = vi.fn(() => {});
const layerTest = (keepRunningInTray: boolean) =>
  DesktopTray.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        DesktopState.layer,
        Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
          platform: "win32",
          displayName: DesktopEnvironment.resolveDesktopAppBranding({
            isDevelopment: false,
            appVersion: "1.2.3",
          }).displayName,
        } as DesktopEnvironment.DesktopEnvironment["Service"]),
        Layer.mock(DesktopAssets.DesktopAssets)({
          iconPaths: Effect.succeed({
            ico: Option.some("app.ico"),
            png: Option.none(),
            icns: Option.none(),
          }),
        }),
        Layer.mock(DesktopClientSettings.DesktopClientSettings)({
          get: Effect.succeedSome({ ...DEFAULT_CLIENT_SETTINGS, keepRunningInTray }),
        }),
        Layer.mock(DesktopWindow.DesktopWindow)({ activate: Effect.sync(activate) }),
        Layer.mock(ElectronApp.ElectronApp)({ quit: Effect.sync(quit) }),
        Layer.mock(ElectronWindow.ElectronWindow)({
          currentMainOrFirst: Effect.succeedSome({
            isVisible: () => false,
            isDestroyed: () => false,
          } as Electron.BrowserWindow),
        }),
      ),
    ),
  );

describe("DesktopTray", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.effect("restores the saved toggle and opens and quits LumiCode from the tray", () =>
    Effect.gen(function* () {
      const service = yield* DesktopTray.DesktopTray;
      const state = yield* DesktopState.DesktopState;
      yield* service.initialize;
      yield* service.configure(true);
      assert.isTrue(yield* Ref.get(state.closeToTray));
      assert.deepEqual(tray.setToolTip.mock.calls, [["LumiCode"]]);
      const [open, , exit] = tray.menu.mock.calls[0]![0];
      assert.equal(open?.label, "Open LumiCode");
      assert.equal(exit?.label, "Quit LumiCode");
      open?.click?.();
      exit?.click?.();
      assert.equal(activate.mock.calls.length, 1);
      assert.equal(quit.mock.calls.length, 1);
    }).pipe(Effect.provide(layerTest(true))),
  );

  it.effect("reveals a hidden window when the user disables the tray", () =>
    Effect.gen(function* () {
      const service = yield* DesktopTray.DesktopTray;
      const state = yield* DesktopState.DesktopState;
      yield* service.initialize;
      assert.isFalse(yield* Ref.get(state.closeToTray));
      yield* service.configure(true);
      assert.isTrue(yield* Ref.get(state.closeToTray));
      yield* service.configure(false);
      assert.isFalse(yield* Ref.get(state.closeToTray));
      assert.equal(tray.destroy.mock.calls.length, 1);
      assert.equal(activate.mock.calls.length, 1);
    }).pipe(Effect.provide(layerTest(false))),
  );

  it.effect("keeps close-to-quit working if tray setup fails and can retry later", () =>
    Effect.gen(function* () {
      const service = yield* DesktopTray.DesktopTray;
      const state = yield* DesktopState.DesktopState;
      tray.setContextMenu.mockImplementationOnce(() => {
        throw new Error("menu unavailable");
      });
      yield* service.initialize;
      assert.isFalse(yield* Ref.get(state.closeToTray));
      assert.equal(tray.destroy.mock.calls.length, 1);
      yield* service.configure(true);
      assert.isTrue(yield* Ref.get(state.closeToTray));
    }).pipe(Effect.provide(layerTest(true))),
  );
});
