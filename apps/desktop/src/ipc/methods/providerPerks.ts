import {
  DesktopPerksDetectedClientSchema,
  DesktopPerksLaunchClientInputSchema,
  DesktopPerksLaunchResultSchema,
  DesktopPerksOpenWebInputSchema,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronDialog from "../../electron/ElectronDialog.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import {
  detectInstalledPerksDesktopClients,
  launchValidatedDesktopClient,
  openPersistentPerksWebWindow,
} from "../../perks/DesktopPerksHost.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const openPerksWebWindow = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PERKS_OPEN_WEB_WINDOW_CHANNEL,
  payload: DesktopPerksOpenWebInputSchema,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.providerPerks.openWebWindow")(function* (input) {
    return yield* Effect.promise(() => openPersistentPerksWebWindow(input));
  }),
});

export const detectPerksDesktopClients = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PERKS_DETECT_CLIENTS_CHANNEL,
  payload: Schema.Undefined,
  result: Schema.Array(DesktopPerksDetectedClientSchema),
  handler: Effect.fn("desktop.ipc.providerPerks.detectClients")(function* () {
    return yield* Effect.promise(() => detectInstalledPerksDesktopClients());
  }),
});

export const launchPerksDesktopClient = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PERKS_LAUNCH_CLIENT_CHANNEL,
  payload: DesktopPerksLaunchClientInputSchema,
  result: DesktopPerksLaunchResultSchema,
  handler: Effect.fn("desktop.ipc.providerPerks.launchClient")(function* (input) {
    return yield* Effect.promise(() => launchValidatedDesktopClient(input.executablePath));
  }),
});

export const pickPerksDesktopClient = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PERKS_PICK_CLIENT_CHANNEL,
  payload: Schema.UndefinedOr(Schema.String),
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.providerPerks.pickClient")(function* (initialPath) {
    const dialog = yield* ElectronDialog.ElectronDialog;
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const filters =
      environment.platform === "win32"
        ? [{ name: "Applications", extensions: ["exe"] }]
        : environment.platform === "darwin"
          ? [{ name: "Applications", extensions: ["app"] }]
          : [];
    const picked = yield* dialog.pickFiles({
      owner: yield* electronWindow.focusedMainOrFirst,
      defaultPath: initialPath?.trim() ? Option.some(initialPath.trim()) : Option.none(),
      filters,
      multiple: false,
    });
    return picked[0] ?? null;
  }),
});
