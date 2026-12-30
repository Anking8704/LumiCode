import { describe, expect, it, vi } from "vite-plus/test";

import {
  CHINA_PROVIDER_PRESETS,
  detectLocalChinaProviderCommand,
  getChinaProviderPreset,
  type ChinaProviderPresetId,
} from "./chinaProviders.ts";

const EXPECTED_IDS: ReadonlyArray<ChinaProviderPresetId> = [
  "qoder",
  "kimi-code",
  "qwen-code",
  "minimax-code",
  "codebuddy-code",
  "glm-acp-agent",
  "deepseek-harness",
  "workbuddy",
];

function fakeExists(paths: ReadonlyArray<string>) {
  const set = new Set(paths.map((path) => path.toLowerCase()));
  return (path: string) => set.has(path.toLowerCase());
}

describe("CHINA_PROVIDER_PRESETS", () => {
  it("covers all eight domestic providers with complete bilingual metadata", () => {
    expect(CHINA_PROVIDER_PRESETS.map((preset) => preset.id)).toEqual(EXPECTED_IDS);
    for (const preset of CHINA_PROVIDER_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.nameEn.length).toBeGreaterThan(0);
      expect(preset.subtitle.length).toBeGreaterThan(0);
      expect(preset.subtitleEn.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(preset.descriptionEn.length).toBeGreaterThan(0);
      expect(preset.badge?.length ?? 0).toBeGreaterThan(0);
      expect(preset.badgeEn?.length ?? 0).toBeGreaterThan(0);
      expect(preset.accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(["acpRegistry", "localAcp"]).toContain(preset.kind);
      expect(getChinaProviderPreset(preset.id)).toBe(preset);
    }
  });

  it("declares the expected agent ids, access modes and default arguments", () => {
    const registry = CHINA_PROVIDER_PRESETS.filter((preset) => preset.kind === "acpRegistry");
    expect(registry.map((preset) => preset.id)).toEqual([
      "qoder",
      "kimi-code",
      "qwen-code",
      "minimax-code",
      "codebuddy-code",
      "glm-acp-agent",
    ]);
    for (const preset of registry) expect(preset.agentId).toBe(preset.id);

    const glm = getChinaProviderPreset("glm-acp-agent")!;
    expect(glm.subtitle).toContain("智谱 GLM / ZCode 官方 ACP 接入");

    const dsh = getChinaProviderPreset("deepseek-harness")!;
    expect(dsh.kind).toBe("localAcp");
    expect(dsh.defaultArgs).toEqual(["--profile", "acp"]);

    const workbuddy = getChinaProviderPreset("workbuddy")!;
    expect(workbuddy.kind).toBe("localAcp");
    expect(workbuddy.defaultArgs).toEqual(["--acp"]);
  });
});

function fakeReadFile(files: Readonly<Record<string, string>>) {
  const map = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v]));
  return (path: string) => map.get(path.toLowerCase()) ?? null;
}

const REAL_DSH_CMD = [
  "@echo off",
  "setlocal DisableDelayedExpansion",
  'set "ELECTRON_RUN_AS_NODE=1"',
  '"%~dp0..\\..\\..\\..\\DeepSeek Harness.exe" --expose-internals "%~dp0..\\..\\..\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js" %*',
  "exit /b %errorlevel%",
].join("\r\n");

const STANDARD_NPM_SHIM = [
  "@ECHO off",
  "GOTO start",
  ":find_dp0",
  "SET dp0=%~dp0",
  "EXIT /b",
  ":start",
  "SETLOCAL",
  "CALL :find_dp0",
  'IF EXIST "%dp0%\\node.exe" ( SET "_prog=%dp0%\\node.exe" ) ELSE ( SET "_prog=node" )',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@tencent-ai\\codebuddy-code\\bin\\codebuddy" %*',
].join("\r\n");

describe("detectLocalChinaProviderCommand", () => {
  it("returns null for registry presets and unknown ids", () => {
    const which = vi.fn(() => "should-not-be-used");
    expect(detectLocalChinaProviderCommand("qoder", { which })).toBeNull();
    expect(detectLocalChinaProviderCommand("kimi-code", { existsSync: () => true })).toBeNull();
    expect(
      detectLocalChinaProviderCommand("missing" as ChinaProviderPresetId, { existsSync: () => true }),
    ).toBeNull();
    expect(which).not.toHaveBeenCalled();
  });

  describe("deepseek-harness (dsh)", () => {
    it("prefers native .exe over .cmd on Windows when both coexist", () => {
      const which = vi.fn((command: string) =>
        command === "dsh.exe"
          ? "R:\\tools\\dsh.exe"
          : command === "dsh.cmd"
            ? "R:\\tools\\dsh.cmd"
            : null,
      );
      expect(
        detectLocalChinaProviderCommand("deepseek-harness", {
          platform: "win32",
          which,
          env: {},
          existsSync: () => false,
        }),
      ).toEqual({
        presetId: "deepseek-harness",
        command: "R:\\tools\\dsh.exe",
        args: ["--profile", "acp"],
        source: "which",
      });
      expect(which).toHaveBeenNthCalledWith(1, "dsh.exe");
    });

    it("unwraps a Windows dsh.cmd Electron wrapper to the underlying .exe and ELECTRON_RUN_AS_NODE", () => {
      const cmd = "R:\\dsh\\resources\\runtime\\cli\\bin\\dsh.cmd";
      expect(
        detectLocalChinaProviderCommand("deepseek-harness", {
          platform: "win32",
          env: {},
          existsSync: fakeExists([
            cmd,
            "R:\\dsh\\DeepSeek Harness.exe",
            "R:\\dsh\\resources\\app.asar",
          ]),
          readFileSync: fakeReadFile({ [cmd]: REAL_DSH_CMD }),
        }),
      ).toEqual({
        presetId: "deepseek-harness",
        command: "R:\\dsh\\DeepSeek Harness.exe",
        args: [
          "--expose-internals",
          "R:\\dsh\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js",
          "--profile",
          "acp",
        ],
        env: { ELECTRON_RUN_AS_NODE: "1" },
        source: "known-location",
      });
    });

    it("never returns a raw .cmd wrapper on Windows when it cannot be safely unwrapped", () => {
      const cmd = "D:\\bin\\dsh.cmd";
      expect(
        detectLocalChinaProviderCommand("deepseek-harness", {
          platform: "win32",
          env: { PATH: "D:\\bin" },
          existsSync: fakeExists([cmd]),
          readFileSync: fakeReadFile({ [cmd]: "@echo off\r\necho unknown wrapper\r\n" }),
        }),
      ).toBeNull();
    });

    it("scans Windows PATH entries preferring dsh.exe over dsh.cmd", () => {
      expect(
        detectLocalChinaProviderCommand("deepseek-harness", {
          platform: "win32",
          env: { PATH: "C:\\Tools;D:\\bin" },
          existsSync: fakeExists(["D:\\bin\\dsh.cmd", "D:\\bin\\dsh.exe"]),
        }),
      ).toEqual({
        presetId: "deepseek-harness",
        command: "D:\\bin\\dsh.exe",
        args: ["--profile", "acp"],
        source: "path",
      });
    });

    it("scans POSIX PATH entries for a bare dsh executable", () => {
      const existsSync = fakeExists(["/opt/bin/dsh"]);
      expect(
        detectLocalChinaProviderCommand("deepseek-harness", {
          platform: "linux",
          env: { PATH: "/usr/local/bin:/opt/bin" },
          existsSync: (path) => existsSync(path),
        }),
      ).toEqual({
        presetId: "deepseek-harness",
        command: "/opt/bin/dsh",
        args: ["--profile", "acp"],
        source: "path",
      });
    });

    it("expands LOCALAPPDATA / ProgramFiles known locations and unwraps dsh.cmd", () => {
      const local = "C:\\Users\\me\\AppData\\Local";
      const localCmd = `${local}\\Programs\\dsh\\resources\\runtime\\cli\\bin\\dsh.cmd`;
      expect(
        detectLocalChinaProviderCommand("deepseek-harness", {
          platform: "win32",
          env: { LOCALAPPDATA: local },
          existsSync: fakeExists([
            localCmd,
            `${local}\\Programs\\dsh\\DeepSeek Harness.exe`,
            `${local}\\Programs\\dsh\\resources\\app.asar`,
          ]),
          readFileSync: fakeReadFile({ [localCmd]: REAL_DSH_CMD }),
        }),
      ).toMatchObject({
        command: `${local}\\Programs\\dsh\\DeepSeek Harness.exe`,
        env: { ELECTRON_RUN_AS_NODE: "1" },
        source: "known-location",
      });

      const programFiles = "C:\\Program Files";
      expect(
        detectLocalChinaProviderCommand("deepseek-harness", {
          platform: "win32",
          env: { LOCALAPPDATA: local, ProgramFiles: programFiles },
          existsSync: fakeExists([
            `${programFiles}\\dsh\\resources\\runtime\\cli\\bin\\dsh.exe`,
          ]),
        })?.command,
      ).toBe(`${programFiles}\\dsh\\resources\\runtime\\cli\\bin\\dsh.exe`);
    });

    it("prefers PATH over known install locations and returns null when missing", () => {
      const found = detectLocalChinaProviderCommand("deepseek-harness", {
        platform: "win32",
        env: { PATH: "C:\\Tools" },
        existsSync: fakeExists([
          "C:\\Tools\\dsh.exe",
          "R:\\dsh\\resources\\runtime\\cli\\bin\\dsh.exe",
        ]),
      });
      expect(found).toMatchObject({ command: "C:\\Tools\\dsh.exe", source: "path" });

      expect(
        detectLocalChinaProviderCommand("deepseek-harness", {
          platform: "win32",
          env: {},
          existsSync: () => false,
          readdirSync: () => [],
        }),
      ).toBeNull();
    });
  });

  describe("workbuddy", () => {
    it("picks the highest version binary under versions\\* and prefers native .exe over .cmd", () => {
      const local = "C:\\Users\\me\\AppData\\Local";
      const readdirSync = (path: string) =>
        path.toLowerCase() === "r:\\workbuddy\\versions" ? ["1.9.0", "1.10.0", "2.0.0-beta"] : [];
      const existsSync = fakeExists([
        "R:\\workbuddy\\versions\\1.9.0\\resources\\app.asar.unpacked\\cli\\bin\\codebuddy.cmd",
        "R:\\workbuddy\\versions\\1.10.0\\resources\\app.asar.unpacked\\cli\\bin\\codebuddy.cmd",
        "R:\\workbuddy\\versions\\1.10.0\\resources\\app.asar.unpacked\\cli\\bin\\codebuddy.exe",
        "R:\\workbuddy\\versions\\2.0.0-beta\\unrelated.txt",
      ]);
      expect(
        detectLocalChinaProviderCommand("workbuddy", {
          platform: "win32",
          env: { LOCALAPPDATA: local },
          existsSync,
          readdirSync,
        }),
      ).toEqual({
        presetId: "workbuddy",
        command:
          "R:\\workbuddy\\versions\\1.10.0\\resources\\app.asar.unpacked\\cli\\bin\\codebuddy.exe",
        args: ["--acp"],
        source: "known-location",
      });
    });

    it("unwraps extensionless WorkBuddy Node scripts on Windows via node.exe", () => {
      const local = "C:\\Users\\me\\AppData\\Local";
      const programFiles = "C:\\Program Files";
      const script = `${programFiles}\\WorkBuddy\\versions\\v1.11.0\\resources\\app.asar.unpacked\\cli\\bin\\codebuddy`;
      const nodeExe = `${programFiles}\\nodejs\\node.exe`;
      const readdirSync = (path: string) =>
        path.toLowerCase() === "r:\\workbuddy\\versions"
          ? ["1.9.0"]
          : path.toLowerCase() === `${programFiles}\\workbuddy\\versions`.toLowerCase()
            ? ["v1.11.0", "1.2.0"]
            : [];
      const existsSync = fakeExists([
        "R:\\workbuddy\\versions\\1.9.0\\resources\\app.asar.unpacked\\cli\\bin\\codebuddy.exe",
        script,
        nodeExe,
      ]);
      const found = detectLocalChinaProviderCommand("workbuddy", {
        platform: "win32",
        env: { LOCALAPPDATA: local, ProgramFiles: programFiles },
        existsSync,
        readdirSync,
        readFileSync: fakeReadFile({ [script]: "#!/usr/bin/env node\nconsole.log('ok');\n" }),
        nodeExecutable: nodeExe,
      });
      expect(found).toEqual({
        presetId: "workbuddy",
        command: nodeExe,
        args: [script, "--acp"],
        source: "known-location",
      });
    });

    it("unwraps a standard npm codebuddy.cmd shim via node.exe and rejects unparseable .cmd", () => {
      const local = "C:\\Users\\me\\AppData\\Local";
      const binDir = `${local}\\Programs\\WorkBuddy\\resources\\app.asar.unpacked\\cli\\bin`;
      const cmd = `${binDir}\\codebuddy.cmd`;
      const targetScript = `${binDir}\\node_modules\\@tencent-ai\\codebuddy-code\\bin\\codebuddy`;
      const nodeExe = "C:\\Program Files\\nodejs\\node.exe";
      expect(
        detectLocalChinaProviderCommand("workbuddy", {
          platform: "win32",
          env: { LOCALAPPDATA: local },
          existsSync: fakeExists([cmd, targetScript, nodeExe]),
          readdirSync: () => [],
          readFileSync: fakeReadFile({ [cmd]: STANDARD_NPM_SHIM }),
          nodeExecutable: nodeExe,
        }),
      ).toEqual({
        presetId: "workbuddy",
        command: nodeExe,
        args: [targetScript, "--acp"],
        source: "known-location",
      });

      expect(
        detectLocalChinaProviderCommand("workbuddy", {
          platform: "win32",
          env: { LOCALAPPDATA: local },
          existsSync: fakeExists([cmd]),
          readdirSync: () => [],
          readFileSync: fakeReadFile({ [cmd]: "@echo off\r\nexit /b 1\r\n" }),
          nodeExecutable: nodeExe,
        }),
      ).toBeNull();

      expect(
        detectLocalChinaProviderCommand("workbuddy", {
          platform: "win32",
          env: {},
          existsSync: () => false,
          readdirSync: () => [],
        }),
      ).toBeNull();
    });
  });
});
