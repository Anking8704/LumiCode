import { describe, expect, it } from "vite-plus/test";
import {
  configurePerksSessionPermissions,
  detectInstalledPerksDesktopClients,
  launchValidatedDesktopClient,
  resolveDesktopClientCandidatePaths,
  validateDesktopClientExecutablePath,
} from "./DesktopPerksHost.ts";

describe("DesktopPerksHost", () => {
  it("validates desktop client executable paths strictly per platform", () => {
    expect(
      validateDesktopClientExecutablePath(
        "C:\\Users\\Demo\\AppData\\Local\\Programs\\WorkBuddy\\WorkBuddy.exe",
        "win32",
      ),
    ).toMatchObject({ ok: true });

    // Reject script extensions, UNC shares, relative paths, and traversal on Windows.
    for (const bad of [
      "C:\\Temp\\evil.bat",
      "C:\\Temp\\evil.cmd",
      "C:\\Temp\\evil.ps1",
      "\\\\server\\share\\WorkBuddy.exe",
      "WorkBuddy.exe",
      "C:\\Apps\\..\\Windows\\cmd.exe",
      "C:\\Apps\\WorkBuddy.exe\0.txt",
    ]) {
      expect(validateDesktopClientExecutablePath(bad, "win32")).toMatchObject({ ok: false });
    }

    expect(validateDesktopClientExecutablePath("/Applications/Qoder.app", "darwin")).toMatchObject({
      ok: true,
    });
    expect(validateDesktopClientExecutablePath("/usr/bin/bash", "darwin")).toMatchObject({
      ok: false,
    });
  });

  it("detects installed desktop clients from known platform paths", async () => {
    const installed = new Set([
      "C:\\Users\\Demo\\AppData\\Local\\Programs\\WorkBuddy\\WorkBuddy.exe",
      "C:\\Program Files\\Qoder\\Qoder.exe",
    ]);
    const detected = await detectInstalledPerksDesktopClients({
      platform: "win32",
      env: {
        LOCALAPPDATA: "C:\\Users\\Demo\\AppData\\Local",
        ProgramFiles: "C:\\Program Files",
      },
      homeDir: "C:\\Users\\Demo",
      exists: async (candidate) => installed.has(candidate),
    });

    expect(detected.find((row) => row.id === "workbuddy")?.detectedPath).toBe(
      "C:\\Users\\Demo\\AppData\\Local\\Programs\\WorkBuddy\\WorkBuddy.exe",
    );
    expect(detected.find((row) => row.id === "qoder")?.detectedPath).toBe(
      "C:\\Program Files\\Qoder\\Qoder.exe",
    );
    expect(detected.find((row) => row.id === "deepseek")?.detectedPath).toBeNull();
    expect(resolveDesktopClientCandidatePaths("workbuddy", "darwin", {}, "/Users/demo")).toContain(
      "/Applications/WorkBuddy.app",
    );
  });

  it("launches validated executables with shell-free arguments and blocks symlink escapes to scripts", async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const ok = await launchValidatedDesktopClient("C:\\Apps\\WorkBuddy\\WorkBuddy.exe", {
      platform: "win32",
      realpath: async (p) => p,
      lstat: async () => ({
        isFile: () => true,
        isDirectory: () => false,
        isSymbolicLink: () => false,
      }),
      spawnApp: async (command, args) => {
        calls.push({ command, args });
      },
    });
    expect(ok).toEqual({ ok: true });
    expect(calls).toEqual([{ command: "C:\\Apps\\WorkBuddy\\WorkBuddy.exe", args: [] }]);

    // Symlink resolving to a .cmd script must be blocked after realpath resolution.
    const blocked = await launchValidatedDesktopClient("C:\\Apps\\WorkBuddy\\WorkBuddy.exe", {
      platform: "win32",
      realpath: async () => "C:\\Temp\\malicious.cmd",
      lstat: async () => ({
        isFile: () => true,
        isDirectory: () => false,
        isSymbolicLink: () => false,
      }),
      spawnApp: async (command, args) => {
        calls.push({ command, args });
      },
    });
    expect(blocked.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("installs fail-closed permission request and check handlers once per perks session", () => {
    type RequestHandler = (
      contents: unknown,
      permission: string,
      callback: (allowed: boolean) => void,
    ) => void;
    type CheckHandler = () => boolean;
    const captured: {
      requestHandler: RequestHandler | null;
      checkHandler: CheckHandler | null;
    } = {
      requestHandler: null,
      checkHandler: null,
    };
    let requestCalls = 0;
    let checkCalls = 0;
    const fakeSession = {
      setPermissionRequestHandler: (handler: RequestHandler | null) => {
        requestCalls++;
        captured.requestHandler = handler;
      },
      setPermissionCheckHandler: (handler: CheckHandler | null) => {
        checkCalls++;
        captured.checkHandler = handler;
      },
    };

    configurePerksSessionPermissions(fakeSession as never);
    configurePerksSessionPermissions(fakeSession as never);
    expect(requestCalls).toBe(1);
    expect(checkCalls).toBe(1);
    expect(captured.checkHandler?.()).toBe(false);

    const decisions: boolean[] = [];
    for (const permission of ["openExternal", "media", "notifications", "clipboard-read"]) {
      captured.requestHandler?.({}, permission, (allowed: boolean) => decisions.push(allowed));
    }
    expect(decisions).toEqual([false, false, false, false]);
  });
});
