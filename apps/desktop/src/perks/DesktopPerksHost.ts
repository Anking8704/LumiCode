// oxlint-disable effecttsgo/node-builtin-import -- Launching local desktop client apps requires detached spawn with shell:false and lstat verification.
import { spawn } from "node:child_process";
import * as FS from "node:fs/promises";
import * as OS from "node:os";
import * as Path from "node:path";
import type {
  DesktopPerksClientId,
  DesktopPerksDetectedClient,
  DesktopPerksLaunchResult,
  DesktopPerksOpenWebInput,
} from "@t3tools/contracts";
import { isSafeHttpsPerkUrl } from "@t3tools/shared/providerPerks";
import * as Electron from "electron";

export const PERKS_WEB_PARTITION = "persist:lumicode-provider-perks";

const ALL_CLIENT_IDS: readonly DesktopPerksClientId[] = [
  "workbuddy",
  "qoder",
  "deepseek",
  "zcode",
  "kiro",
  "antigravity",
];

const WINDOWS_DISALLOWED_EXTENSIONS = new Set([
  ".bat",
  ".cmd",
  ".ps1",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".wsf",
  ".wsh",
  ".msi",
  ".msp",
  ".scr",
  ".com",
  ".pif",
  ".hta",
  ".reg",
]);

export function resolveDesktopClientCandidatePaths(
  clientId: DesktopPerksClientId,
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  homeDir: string,
): readonly string[] {
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim() || Path.win32.join(homeDir, "AppData", "Local");
    const programFiles = env.ProgramFiles?.trim() || "C:\\Program Files";
    const programFilesX86 = env["ProgramFiles(x86)"]?.trim() || "C:\\Program Files (x86)";
    const namesByClient: Record<DesktopPerksClientId, readonly { dir: string; exe: string }[]> = {
      workbuddy: [
        { dir: "WorkBuddy", exe: "WorkBuddy.exe" },
        { dir: "CodeBuddy", exe: "CodeBuddy.exe" },
      ],
      qoder: [{ dir: "Qoder", exe: "Qoder.exe" }],
      deepseek: [{ dir: "DeepSeek", exe: "DeepSeek.exe" }],
      zcode: [
        { dir: "ZCode", exe: "ZCode.exe" },
        { dir: "AutoClaw", exe: "AutoClaw.exe" },
      ],
      kiro: [{ dir: "Kiro", exe: "Kiro.exe" }],
      antigravity: [{ dir: "Antigravity", exe: "Antigravity.exe" }],
    };
    const candidates: string[] = [];
    for (const { dir, exe } of namesByClient[clientId]) {
      candidates.push(
        Path.win32.join(localAppData, "Programs", dir, exe),
        Path.win32.join(localAppData, dir, exe),
        Path.win32.join(programFiles, dir, exe),
        Path.win32.join(programFilesX86, dir, exe),
      );
    }
    return candidates;
  }

  if (platform === "darwin") {
    const appsByClient: Record<DesktopPerksClientId, readonly string[]> = {
      workbuddy: ["WorkBuddy.app", "CodeBuddy.app"],
      qoder: ["Qoder.app"],
      deepseek: ["DeepSeek.app"],
      zcode: ["ZCode.app", "AutoClaw.app"],
      kiro: ["Kiro.app"],
      antigravity: ["Antigravity.app"],
    };
    const candidates: string[] = [];
    for (const appName of appsByClient[clientId]) {
      candidates.push(
        Path.posix.join("/Applications", appName),
        Path.posix.join(homeDir, "Applications", appName),
      );
    }
    return candidates;
  }

  const binsByClient: Record<DesktopPerksClientId, readonly string[]> = {
    workbuddy: ["workbuddy", "codebuddy"],
    qoder: ["qoder"],
    deepseek: ["deepseek"],
    zcode: ["zcode"],
    kiro: ["kiro"],
    antigravity: ["antigravity"],
  };
  const candidates: string[] = [];
  for (const bin of binsByClient[clientId]) {
    candidates.push(
      Path.posix.join("/usr/bin", bin),
      Path.posix.join("/usr/local/bin", bin),
      Path.posix.join(homeDir, ".local", "bin", bin),
    );
  }
  return candidates;
}

export function validateDesktopClientExecutablePath(
  rawPath: string,
  platform: NodeJS.Platform,
):
  | { readonly ok: true; readonly normalized: string }
  | { readonly ok: false; readonly reason: string } {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0") || /[\r\n]/.test(trimmed)) {
    return { ok: false, reason: "Invalid executable path." };
  }
  if (/^[/\\]{2}/.test(trimmed)) {
    return { ok: false, reason: "Network share paths are not allowed." };
  }
  const pathLib = platform === "win32" ? Path.win32 : Path.posix;
  if (!pathLib.isAbsolute(trimmed)) {
    return { ok: false, reason: "Executable path must be absolute." };
  }
  if (trimmed.split(/[\\/]/).some((segment) => segment === "..")) {
    return { ok: false, reason: "Parent directory traversal is not allowed." };
  }
  const normalized = pathLib.normalize(trimmed);
  const ext = pathLib.extname(normalized).toLowerCase();
  if (platform === "win32") {
    if (WINDOWS_DISALLOWED_EXTENSIONS.has(ext) || ext !== ".exe") {
      return { ok: false, reason: "Only local .exe desktop applications can be launched." };
    }
  } else if (platform === "darwin") {
    if (ext !== ".app") {
      return { ok: false, reason: "Only .app bundles can be launched on macOS." };
    }
  }
  return { ok: true, normalized };
}

export async function detectInstalledPerksDesktopClients(
  options: {
    readonly platform?: NodeJS.Platform;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly homeDir?: string;
    readonly exists?: (candidatePath: string, platform: NodeJS.Platform) => Promise<boolean>;
  } = {},
): Promise<readonly DesktopPerksDetectedClient[]> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? OS.homedir();
  const check =
    options.exists ??
    (async (candidatePath: string, currentPlatform: NodeJS.Platform) => {
      try {
        const stat = await FS.stat(candidatePath);
        return currentPlatform === "darwin" ? stat.isDirectory() : stat.isFile();
      } catch {
        return false;
      }
    });

  const results: DesktopPerksDetectedClient[] = [];
  for (const id of ALL_CLIENT_IDS) {
    const candidates = resolveDesktopClientCandidatePaths(id, platform, env, homeDir);
    let detectedPath: string | null = null;
    for (const candidate of candidates) {
      if (await check(candidate, platform)) {
        detectedPath = candidate;
        break;
      }
    }
    results.push({ id, detectedPath });
  }
  return results;
}

export async function launchValidatedDesktopClient(
  rawPath: string,
  options: {
    readonly platform?: NodeJS.Platform;
    readonly realpath?: (path: string) => Promise<string>;
    readonly lstat?: (
      path: string,
    ) => Promise<{
      isFile: () => boolean;
      isDirectory: () => boolean;
      isSymbolicLink: () => boolean;
    }>;
    readonly spawnApp?: (command: string, args: readonly string[]) => Promise<void>;
  } = {},
): Promise<DesktopPerksLaunchResult> {
  const platform = options.platform ?? process.platform;
  const validated = validateDesktopClientExecutablePath(rawPath, platform);
  if (!validated.ok) {
    return { ok: false, error: validated.reason };
  }
  const realpathFn = options.realpath ?? ((p: string) => FS.realpath(p));
  const lstatFn = options.lstat ?? ((p: string) => FS.lstat(p));
  try {
    const resolved = await realpathFn(validated.normalized);
    const rechecked = validateDesktopClientExecutablePath(resolved, platform);
    if (!rechecked.ok) {
      return { ok: false, error: rechecked.reason };
    }
    const stat = await lstatFn(resolved);
    if (platform === "darwin") {
      if (!stat.isDirectory()) return { ok: false, error: "Target .app bundle was not found." };
    } else if (!stat.isFile()) {
      return { ok: false, error: "Target executable file was not found." };
    }
    const spawnApp =
      options.spawnApp ??
      (async (command: string, args: readonly string[]) => {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(command, [...args], {
            detached: true,
            stdio: "ignore",
            shell: false,
            windowsHide: false,
          });
          child.once("error", reject);
          child.once("spawn", () => {
            child.unref();
            resolve();
          });
        });
      });

    if (platform === "darwin") {
      await spawnApp("open", ["-a", resolved]);
    } else {
      await spawnApp(resolved, []);
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to launch desktop client.",
    };
  }
}

let activePerksWindow: Electron.BrowserWindow | null = null;
const hardenedPerksSessions = new WeakSet<object>();

export interface PerksPermissionSession {
  setPermissionRequestHandler: Electron.Session["setPermissionRequestHandler"];
  setPermissionCheckHandler: Electron.Session["setPermissionCheckHandler"];
}

/**
 * Installs a fail-closed permission policy on the isolated perks web session so untrusted
 * HTTPS sites cannot trigger external protocol handlers, camera/mic, clipboard read, etc.
 */
export function configurePerksSessionPermissions(session: PerksPermissionSession): void {
  if (hardenedPerksSessions.has(session)) return;
  hardenedPerksSessions.add(session);
  session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  session.setPermissionCheckHandler(() => false);
}

/**
 * Opens or focuses a single reusable, sandboxed Electron window backed by a persistent session
 * partition (`persist:lumicode-provider-perks`) so provider web login state survives restarts.
 */
export async function openPersistentPerksWebWindow(
  input: DesktopPerksOpenWebInput,
): Promise<boolean> {
  const safeUrl = isSafeHttpsPerkUrl(input.url);
  if (!safeUrl) return false;
  const title = input.title?.trim() || "LumiCode · Provider Perks";

  configurePerksSessionPermissions(Electron.session.fromPartition(PERKS_WEB_PARTITION));

  if (activePerksWindow && !activePerksWindow.isDestroyed()) {
    activePerksWindow.setTitle(title);
    if (activePerksWindow.isMinimized()) activePerksWindow.restore();
    activePerksWindow.show();
    activePerksWindow.focus();
    await activePerksWindow.loadURL(safeUrl).catch(() => undefined);
    return true;
  }

  const perksWindow = new Electron.BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 720,
    minHeight: 520,
    title,
    autoHideMenuBar: true,
    backgroundColor: "#ffffff",
    webPreferences: {
      partition: PERKS_WEB_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  const hardenWebContents = (contents: Electron.WebContents) => {
    contents.on("will-navigate", (event, targetUrl) => {
      if (!isSafeHttpsPerkUrl(targetUrl)) {
        event.preventDefault();
      }
    });
    contents.on("will-redirect", (event, targetUrl) => {
      if (!isSafeHttpsPerkUrl(targetUrl)) {
        event.preventDefault();
      }
    });
    contents.setWindowOpenHandler(({ url: popupUrl }) => {
      const allowed = isSafeHttpsPerkUrl(popupUrl);
      if (!allowed) return { action: "deny" };
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 560,
          height: 700,
          autoHideMenuBar: true,
          webPreferences: {
            partition: PERKS_WEB_PARTITION,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
            allowRunningInsecureContent: false,
          },
        },
      };
    });
    contents.on("did-create-window", (childWindow) => {
      hardenWebContents(childWindow.webContents);
    });
  };

  // Enforce strict HTTPS navigation, redirects, and popup hygiene inside the perks session.
  hardenWebContents(perksWindow.webContents);
  perksWindow.on("closed", () => {
    if (activePerksWindow === perksWindow) {
      activePerksWindow = null;
    }
  });

  activePerksWindow = perksWindow;
  await perksWindow.loadURL(safeUrl).catch(() => undefined);
  return true;
}
