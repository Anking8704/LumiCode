/**
 * Domestic (China) AI coding provider presets, shared by the server and the web client.
 *
 * The catalogue itself is pure data. The local command detector takes all filesystem and
 * environment access as injectable options so it stays synchronous, testable offline and safe
 * to import in browser bundles (the default Node implementation is loaded lazily).
 */

export type ChinaProviderAccessMode = "acpRegistry" | "localAcp";

export type ChinaProviderPresetId =
  | "qoder"
  | "kimi-code"
  | "qwen-code"
  | "minimax-code"
  | "codebuddy-code"
  | "glm-acp-agent"
  | "deepseek-harness"
  | "workbuddy";

export interface ChinaProviderPreset {
  readonly id: ChinaProviderPresetId;
  /** 中文展示名。 */
  readonly name: string;
  /** English display name. */
  readonly nameEn: string;
  /** 中文副标题。 */
  readonly subtitle: string;
  readonly subtitleEn: string;
  /** 中文简介。 */
  readonly description: string;
  readonly descriptionEn: string;
  /** 中文推荐标签；没有标签时为 null。 */
  readonly badge: string | null;
  readonly badgeEn: string | null;
  readonly recommended: boolean;
  /** 卡片强调色（#RRGGBB）。 */
  readonly accent: string;
  /** 接入模式：远程/官方 ACP registry，或本机 CLI 探测。 */
  readonly kind: ChinaProviderAccessMode;
  /** ACP agent id（acpRegistry 必填，localAcp 也保留用于标识）。 */
  readonly agentId?: string | undefined;
  /** 启动本机 ACP CLI 时追加的参数。 */
  readonly defaultArgs?: ReadonlyArray<string> | undefined;
  /** 中文安装/配置提示。 */
  readonly installHint: string;
  readonly installHintEn: string;
}

export const CHINA_PROVIDER_PRESETS: ReadonlyArray<ChinaProviderPreset> = Object.freeze([
  {
    id: "qoder",
    name: "Qoder CLI",
    nameEn: "Qoder CLI",
    subtitle: "阿里 Qoder 终端编码代理",
    subtitleEn: "Alibaba Qoder terminal coding agent",
    description: "面向真实工程的 AI 编码代理，支持 Quest 模式、多文件修改与仓库级理解。",
    descriptionEn:
      "An AI coding agent for real repositories with Quest mode, multi-file edits and repo-wide context.",
    badge: "编辑推荐",
    badgeEn: "Editor's pick",
    recommended: true,
    accent: "#6C5CE7",
    kind: "acpRegistry",
    agentId: "qoder",
    installHint: "安装 Qoder CLI 后，在模型选择中直接启用官方 ACP 接入。",
    installHintEn: "Install Qoder CLI, then enable its official ACP integration from model selection.",
  },
  {
    id: "kimi-code",
    name: "Kimi Code",
    nameEn: "Kimi Code",
    subtitle: "月之暗面 Kimi 终端编码代理",
    subtitleEn: "Moonshot AI Kimi terminal coding agent",
    description: "使用 Kimi K2 系列模型完成终端编码、重构与多步骤任务。",
    descriptionEn:
      "Uses the Kimi K2 model family for terminal coding, refactoring and multi-step tasks.",
    badge: "推荐",
    badgeEn: "Recommended",
    recommended: true,
    accent: "#5B5BD6",
    kind: "acpRegistry",
    agentId: "kimi-code",
    installHint: "安装 Kimi Code CLI 后，通过官方 ACP 注册表接入。",
    installHintEn: "Install Kimi Code CLI and connect through the official ACP registry.",
  },
  {
    id: "qwen-code",
    name: "Qwen Code",
    nameEn: "Qwen Code",
    subtitle: "通义千问开源终端编码代理",
    subtitleEn: "Qwen open-source terminal coding agent",
    description: "通义千问团队开源的命令行编码代理，支持长上下文与多种 Qwen 模型。",
    descriptionEn:
      "The open-source Qwen coding agent with long context and support for multiple Qwen models.",
    badge: "推荐",
    badgeEn: "Recommended",
    recommended: true,
    accent: "#615CED",
    kind: "acpRegistry",
    agentId: "qwen-code",
    installHint: "安装 Qwen Code CLI 并完成登录后，通过官方 ACP 接入。",
    installHintEn: "Install Qwen Code CLI, sign in, then connect through official ACP.",
  },
  {
    id: "minimax-code",
    name: "MiniMax Code",
    nameEn: "MiniMax Code",
    subtitle: "MiniMax M 系列终端编码代理",
    subtitleEn: "MiniMax M-series terminal coding agent",
    description: "接入 MiniMax M 系列模型的命令行编码代理，适合中文对话与代码生成。",
    descriptionEn:
      "A command-line coding agent for MiniMax M-series models, tuned for Chinese chat and code generation.",
    badge: "新接入",
    badgeEn: "New",
    recommended: false,
    accent: "#E64980",
    kind: "acpRegistry",
    agentId: "minimax-code",
    installHint: "安装 MiniMax Code CLI 后，通过官方 ACP 注册表接入。",
    installHintEn: "Install MiniMax Code CLI and connect through the official ACP registry.",
  },
  {
    id: "codebuddy-code",
    name: "CodeBuddy Code",
    nameEn: "CodeBuddy Code",
    subtitle: "腾讯云 CodeBuddy 终端编码代理",
    subtitleEn: "Tencent Cloud CodeBuddy terminal coding agent",
    description: "腾讯云推出的命令行编码助手，支持中文工程对话与代码生成。",
    descriptionEn:
      "Tencent Cloud's command-line coding assistant with strong Chinese engineering chat and code generation.",
    badge: "腾讯云官方",
    badgeEn: "Tencent Cloud",
    recommended: false,
    accent: "#0052D9",
    kind: "acpRegistry",
    agentId: "codebuddy-code",
    installHint: "安装 CodeBuddy Code CLI 后，通过官方 ACP 接入。",
    installHintEn: "Install CodeBuddy Code CLI and connect through official ACP.",
  },
  {
    id: "glm-acp-agent",
    name: "智谱 GLM Agent",
    nameEn: "GLM Agent (ZCode)",
    subtitle: "智谱 GLM / ZCode 官方 ACP 接入",
    subtitleEn: "Official Zhipu GLM / ZCode ACP integration",
    description: "智谱 GLM 与 ZCode 官方提供的 ACP 代理，可直接调用 GLM 系列编码模型。",
    descriptionEn:
      "The official ACP agent from Zhipu GLM and ZCode, calling GLM coding models directly.",
    badge: "智谱官方 ACP",
    badgeEn: "Zhipu official ACP",
    recommended: false,
    accent: "#3859FF",
    kind: "acpRegistry",
    agentId: "glm-acp-agent",
    installHint: "安装 glm-acp-agent 并配置智谱 API Key 后启用。",
    installHintEn: "Install glm-acp-agent and configure a Zhipu API key.",
  },
  {
    id: "deepseek-harness",
    name: "DeepSeek Harness (dsh)",
    nameEn: "DeepSeek Harness (dsh)",
    subtitle: "DeepSeek 官方本地 ACP CLI",
    subtitleEn: "DeepSeek official local ACP CLI",
    description:
      "DeepSeek Harness 本地 CLI，以 `--profile acp` 启动；自动探测 PATH 与 Windows 常见安装目录。",
    descriptionEn:
      "Local DeepSeek Harness CLI started with `--profile acp`; detects PATH and common Windows install folders.",
    badge: "本机 CLI 探测",
    badgeEn: "Local CLI detection",
    recommended: true,
    accent: "#4D6BFE",
    kind: "localAcp",
    agentId: "deepseek-harness",
    defaultArgs: ["--profile", "acp"],
    installHint: "安装 DeepSeek Harness 并确保 dsh 在 PATH 中，或安装到默认目录后自动探测。",
    installHintEn:
      "Install DeepSeek Harness with dsh on PATH, or into a default folder to detect automatically.",
  },
  {
    id: "workbuddy",
    name: "WorkBuddy",
    nameEn: "WorkBuddy",
    subtitle: "WorkBuddy 桌面端内置 ACP CLI",
    subtitleEn: "WorkBuddy desktop built-in ACP CLI",
    description:
      "WorkBuddy 桌面客户端内置的 codebuddy CLI，以 `--acp` 启动；自动选择本机最高版本。",
    descriptionEn:
      "The codebuddy CLI bundled with WorkBuddy desktop, started with `--acp`; picks the highest installed version.",
    badge: "本机探测",
    badgeEn: "Local detection",
    recommended: true,
    accent: "#2F7DF6",
    kind: "localAcp",
    agentId: "workbuddy",
    defaultArgs: ["--acp"],
    installHint: "安装 WorkBuddy 桌面客户端后即可自动探测，无需手动配置路径。",
    installHintEn: "Install WorkBuddy desktop and it is detected automatically, with no path setup.",
  },
]);

const PRESET_BY_ID: ReadonlyMap<string, ChinaProviderPreset> = new Map(
  CHINA_PROVIDER_PRESETS.map((preset) => [preset.id, preset]),
);

export function getChinaProviderPreset(id: string): ChinaProviderPreset | undefined {
  return PRESET_BY_ID.get(id);
}

export interface ChinaProviderDetectOptions {
  /** Defaults to the Node platform; only used to understand PATH separators. */
  readonly platform?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly existsSync?: ((path: string) => boolean) | undefined;
  readonly readdirSync?: ((path: string) => ReadonlyArray<string>) | undefined;
  readonly readFileSync?: ((path: string) => string | null | undefined) | undefined;
  /** Overrides the `node.exe` binary used when unwrapping Windows Node wrappers. */
  readonly nodeExecutable?: string | null | undefined;
  /** Overrides PATH scanning for the `dsh` command. */
  readonly which?: ((command: string) => string | null | undefined) | undefined;
}

export interface DetectedChinaProviderCommand {
  readonly presetId: ChinaProviderPresetId;
  /** Absolute path (or command found via `which`) to execute with `shell: false`. */
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly source: "which" | "path" | "known-location";
}

type NodeFsLike = {
  existsSync?: (path: string) => boolean;
  readdirSync?: (path: string) => unknown;
  readFileSync?: (path: string, encoding: string) => unknown;
};

type NodeProcessLike = {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: string;
  readonly execPath?: string;
  readonly getBuiltinModule?: (id: string) => unknown;
};

function nodeProcess(): NodeProcessLike | undefined {
  return (globalThis as { process?: NodeProcessLike }).process;
}

function defaultNodeFs(): NodeFsLike | null {
  const proc = nodeProcess();
  if (proc === undefined || typeof proc.getBuiltinModule !== "function") return null;
  try {
    return proc.getBuiltinModule("node:fs") as NodeFsLike;
  } catch {
    return null;
  }
}

function envLookup(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  const direct = env[name];
  if (direct !== undefined) return direct;
  const lower = name.toLowerCase();
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === lower) return env[key];
  }
  return undefined;
}

function joinWindowsPath(base: string, ...parts: ReadonlyArray<string>): string {
  const trimmed = base.replace(/[\\/]+$/, "");
  return [trimmed, ...parts].join("\\");
}

function joinPlatformPath(
  base: string,
  name: string,
  platform: string,
): string {
  return platform === "win32"
    ? joinWindowsPath(base, name)
    : `${base.replace(/\/+$/, "")}/${name}`;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function pathEntries(env: Readonly<Record<string, string | undefined>>, platform: string): string[] {
  const raw = envLookup(env, platform === "win32" ? "Path" : "PATH") ?? envLookup(env, "PATH");
  if (raw === undefined) return [];
  const separator = platform === "win32" || raw.includes(";") ? ";" : ":";
  return raw
    .split(separator)
    .map(unquote)
    .filter((entry) => entry.length > 0);
}

function safeReaddir(
  readdirSync: ((path: string) => ReadonlyArray<string>) | undefined,
  path: string,
): ReadonlyArray<string> {
  if (readdirSync === undefined) return [];
  try {
    const entries = readdirSync(path);
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
}

interface DetectionEnvironment {
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly existsSync: (path: string) => boolean;
  readonly readdirSync: ((path: string) => ReadonlyArray<string>) | undefined;
  readonly readFileSync: (path: string) => string | null;
  readonly nodeExecutable: string | null | undefined;
  readonly which: ((command: string) => string | null | undefined) | undefined;
}

const MAX_WRAPPER_READ_BYTES = 32_768;
const ALLOWED_WRAPPER_ENV_VARS = new Set(["ELECTRON_RUN_AS_NODE"]);

function detectionEnvironment(options: ChinaProviderDetectOptions): DetectionEnvironment {
  const proc = nodeProcess();
  const env = options.env ?? proc?.env ?? {};
  const platform = options.platform ?? proc?.platform ?? (envLookup(env, "LOCALAPPDATA") ? "win32" : "linux");
  const injectedExists = options.existsSync;
  const injectedReaddir = options.readdirSync;
  const injectedReadFile = options.readFileSync;
  if (injectedExists !== undefined) {
    return {
      platform,
      env,
      existsSync: injectedExists,
      readdirSync: injectedReaddir,
      readFileSync:
        injectedReadFile !== undefined
          ? (path: string) => {
              try {
                const text = injectedReadFile(path);
                return typeof text === "string" && text.length <= MAX_WRAPPER_READ_BYTES
                  ? text
                  : null;
              } catch {
                return null;
              }
            }
          : () => null,
      nodeExecutable: options.nodeExecutable,
      which: options.which,
    };
  }
  const fs = defaultNodeFs();
  const existsSync =
    typeof fs?.existsSync === "function"
      ? (path: string) => {
          try {
            return fs.existsSync!(path);
          } catch {
            return false;
          }
        }
      : () => false;
  const readdirSync =
    injectedReaddir ??
    (typeof fs?.readdirSync === "function"
      ? (path: string) => {
          try {
            const entries = fs.readdirSync!(path);
            return Array.isArray(entries) ? (entries as ReadonlyArray<string>) : [];
          } catch {
            return [];
          }
        }
      : undefined);
  const readFileSync =
    injectedReadFile !== undefined
      ? (path: string) => {
          try {
            const text = injectedReadFile(path);
            return typeof text === "string" && text.length <= MAX_WRAPPER_READ_BYTES ? text : null;
          } catch {
            return null;
          }
        }
      : typeof fs?.readFileSync === "function"
        ? (path: string) => {
            try {
              const text = fs.readFileSync!(path, "utf8");
              return typeof text === "string" && text.length <= MAX_WRAPPER_READ_BYTES
                ? text
                : null;
            } catch {
              return null;
            }
          }
        : () => null;
  return {
    platform,
    env,
    existsSync,
    readdirSync,
    readFileSync,
    nodeExecutable: options.nodeExecutable,
    which: options.which,
  };
}

function isWindowsBatchFile(path: string): boolean {
  return /\.(?:cmd|bat)$/iu.test(path);
}

function isWindowsDirectExecutable(path: string): boolean {
  return /\.exe$/iu.test(path);
}

function dirnameWindows(filePath: string): string {
  const trimmed = filePath.replace(/[\\/]+$/, "");
  const index = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (index <= 0) return "";
  if (index === 2 && /^[a-zA-Z]:/.test(trimmed)) return `${trimmed.slice(0, 2)}\\`;
  return trimmed.slice(0, index);
}

function normalizeWindowsPath(filePath: string): string {
  const replaced = filePath.replaceAll("/", "\\");
  const driveMatch = /^([a-zA-Z]:)\\?(.*)$/.exec(replaced);
  const uncMatch = !driveMatch ? /^(\\\\[^\\]+\\[^\\]+)\\?(.*)$/.exec(replaced) : null;
  const prefix = driveMatch ? `${driveMatch[1]}\\` : uncMatch ? `${uncMatch[1]}\\` : "";
  const rest = driveMatch ? driveMatch[2]! : uncMatch ? uncMatch[2]! : replaced;
  const segments: string[] = [];
  for (const part of rest.split("\\")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (segments.length > 0 && segments[segments.length - 1] !== "..") {
        segments.pop();
      } else if (!prefix) {
        segments.push("..");
      }
      continue;
    }
    segments.push(part);
  }
  return prefix ? `${prefix}${segments.join("\\")}` : segments.join("\\");
}

function windowsPathExistsOrInsideAsar(
  filePath: string,
  existsSync: (path: string) => boolean,
): boolean {
  if (existsSync(filePath)) return true;
  const asarMatch = /^(.+?\.asar)[\\/].+$/iu.exec(filePath);
  if (asarMatch && existsSync(asarMatch[1]!)) return true;
  return false;
}

function resolveNodeExecutable(runtime: DetectionEnvironment): string | null {
  if (runtime.nodeExecutable !== undefined) {
    const trimmed = runtime.nodeExecutable?.trim() ?? "";
    return trimmed.length > 0 && isWindowsDirectExecutable(trimmed) ? trimmed : null;
  }
  const proc = nodeProcess();
  const procExec = proc?.execPath?.trim();
  if (procExec && /(?:^|[\\/])node\.exe$/iu.test(procExec) && runtime.existsSync(procExec)) {
    return procExec;
  }
  for (const directory of pathEntries(runtime.env, "win32")) {
    const candidate = joinWindowsPath(directory, "node.exe");
    if (runtime.existsSync(candidate)) return candidate;
  }
  const programFiles = envLookup(runtime.env, "ProgramFiles");
  const programFilesX86 =
    envLookup(runtime.env, "ProgramFiles(x86)") ?? envLookup(runtime.env, "ProgramFiles(X86)");
  const localAppData = envLookup(runtime.env, "LOCALAPPDATA");
  for (const candidate of [
    programFiles ? joinWindowsPath(programFiles, "nodejs", "node.exe") : undefined,
    programFilesX86 ? joinWindowsPath(programFilesX86, "nodejs", "node.exe") : undefined,
    localAppData ? joinWindowsPath(localAppData, "Programs", "nodejs", "node.exe") : undefined,
    "C:\\Program Files\\nodejs\\node.exe",
  ]) {
    if (candidate && runtime.existsSync(candidate)) return candidate;
  }
  return null;
}

function tokenizeBatchCommandLine(line: string): string[] | null {
  const tokens: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes) {
      if (/[&|<>^;]/.test(ch)) return null;
      if (/\s/.test(ch)) {
        if (current.length > 0) {
          tokens.push(current);
          current = "";
        }
        continue;
      }
    }
    current += ch;
  }
  if (inQuotes) return null;
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function expandBatchDirTokens(token: string, cmdDir: string): string {
  const dirWithSlash = `${cmdDir.replace(/[\\/]+$/, "")}\\`;
  const dirNoSlash = cmdDir.replace(/[\\/]+$/, "");
  let expanded = token
    .replace(/%~dp0/giu, dirWithSlash)
    .replace(/%dp0%\\/giu, dirWithSlash)
    .replace(/%dp0%\//giu, dirWithSlash)
    .replace(/%dp0%/giu, dirNoSlash);
  if (/^[a-zA-Z]:[\\/]|^\\\\/.test(expanded)) {
    expanded = normalizeWindowsPath(expanded);
  }
  return expanded;
}

interface ResolvedLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>> | undefined;
}

function unwrapWindowsCmdWrapper(
  cmdPath: string,
  extraArgs: ReadonlyArray<string>,
  runtime: DetectionEnvironment,
): ResolvedLaunch | null {
  const content = runtime.readFileSync(cmdPath);
  if (content === null) return null;
  const cmdDir = dirnameWindows(cmdPath);
  if (!cmdDir) return null;

  const envVars: Record<string, string> = {};
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^@?(?:echo|rem)\b/iu.test(line) || line.startsWith(":")) continue;
    const setQuoted = /^set\s+"([A-Za-z_][A-Za-z0-9_]*)=([^"]*)"$/iu.exec(line);
    const setBare = !setQuoted ? /^set\s+([A-Za-z_][A-Za-z0-9_]*)=([^\s&|<>]+)$/iu.exec(line) : null;
    const match = setQuoted ?? setBare;
    if (match && ALLOWED_WRAPPER_ENV_VARS.has(match[1]!.toUpperCase())) {
      envVars[match[1]!] = match[2]!;
    }
  }

  // Standard npm .cmd shim tail:
  //   endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\node_modules\...\cli.js" %*
  const npmShimMatch = /"%_prog%"\s+((?:(?:--?[A-Za-z0-9_.-]+|"[^"&|<>^;%]+")\s+)*)"([^"&|<>^;]+)"\s+%\*/iu.exec(
    content,
  );
  if (npmShimMatch) {
    const siblingNode = normalizeWindowsPath(joinWindowsPath(cmdDir, "node.exe"));
    const nodeExe = runtime.existsSync(siblingNode)
      ? siblingNode
      : resolveNodeExecutable(runtime);
    const extraPrefixRaw = npmShimMatch[1]?.trim() ?? "";
    const extraPrefixTokens = extraPrefixRaw ? tokenizeBatchCommandLine(extraPrefixRaw) : [];
    const scriptPath = expandBatchDirTokens(npmShimMatch[2]!, cmdDir);
    if (
      nodeExe &&
      extraPrefixTokens !== null &&
      !scriptPath.includes("%") &&
      windowsPathExistsOrInsideAsar(scriptPath, runtime.existsSync)
    ) {
      return {
        command: nodeExe,
        args: [...extraPrefixTokens, scriptPath, ...extraArgs],
        ...(Object.keys(envVars).length > 0 ? { env: envVars } : {}),
      };
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.includes("%*")) continue;
    if (/^@?(?:echo|rem|set|setlocal|endlocal|if|goto|exit)\b/iu.test(line) || line.startsWith(":")) {
      continue;
    }
    const tokens = tokenizeBatchCommandLine(line);
    if (!tokens || tokens.length === 0) continue;
    const filtered = tokens.filter((token) => token !== "%*");
    if (filtered.length === 0) continue;
    const firstRaw = filtered[0]!;
    const restRaw = filtered.slice(1);

    // Case 1: standard npm .cmd shim invoking "%_prog%" "%dp0%\...\cli.js" %*
    if (/^%_prog%$/iu.test(firstRaw) || /^node(?:\.exe)?$/iu.test(firstRaw)) {
      const siblingNode = normalizeWindowsPath(joinWindowsPath(cmdDir, "node.exe"));
      const nodeExe = runtime.existsSync(siblingNode)
        ? siblingNode
        : resolveNodeExecutable(runtime);
      if (!nodeExe) continue;
      const expandedArgs = restRaw.map((token) => expandBatchDirTokens(token, cmdDir));
      if (expandedArgs.some((arg) => arg.includes("%"))) continue;
      const scriptArg = expandedArgs.find((arg) => !arg.startsWith("-"));
      if (!scriptArg || !windowsPathExistsOrInsideAsar(scriptArg, runtime.existsSync)) continue;
      return {
        command: nodeExe,
        args: [...expandedArgs, ...extraArgs],
        ...(Object.keys(envVars).length > 0 ? { env: envVars } : {}),
      };
    }

    // Case 2: wrapper directly invoking a verified .exe (e.g. DeepSeek Harness.exe or bundled node.exe)
    const expandedExe = expandBatchDirTokens(firstRaw, cmdDir);
    if (expandedExe.includes("%") || !isWindowsDirectExecutable(expandedExe)) continue;
    if (!runtime.existsSync(expandedExe)) continue;
    const expandedArgs = restRaw.map((token) => expandBatchDirTokens(token, cmdDir));
    if (expandedArgs.some((arg) => arg.includes("%"))) continue;
    const pathArgs = expandedArgs.filter((arg) => /^[a-zA-Z]:\\|^\\\\/.test(arg));
    if (pathArgs.some((arg) => !windowsPathExistsOrInsideAsar(arg, runtime.existsSync))) continue;
    return {
      command: expandedExe,
      args: [...expandedArgs, ...extraArgs],
      ...(Object.keys(envVars).length > 0 ? { env: envVars } : {}),
    };
  }
  return null;
}

function isNodeScriptCandidate(filePath: string, runtime: DetectionEnvironment): boolean {
  if (/\.(?:c|m)?js$/iu.test(filePath)) return true;
  const content = runtime.readFileSync(filePath);
  if (content === null) return false;
  const firstLine = content.split(/\r?\n/, 1)[0] ?? "";
  return /^#!.*\bnode\b/iu.test(firstLine);
}

function resolveLaunchableCandidate(
  candidatePath: string,
  extraArgs: ReadonlyArray<string>,
  runtime: DetectionEnvironment,
): ResolvedLaunch | null {
  const trimmed = candidatePath.trim();
  if (!trimmed) return null;
  if (runtime.platform !== "win32") {
    return { command: trimmed, args: extraArgs };
  }
  if (isWindowsDirectExecutable(trimmed)) {
    return { command: trimmed, args: extraArgs };
  }
  if (isWindowsBatchFile(trimmed)) {
    return unwrapWindowsCmdWrapper(trimmed, extraArgs, runtime);
  }
  if (isNodeScriptCandidate(trimmed, runtime)) {
    const nodeExe = resolveNodeExecutable(runtime);
    if (!nodeExe) return null;
    return { command: nodeExe, args: [trimmed, ...extraArgs] };
  }
  return null;
}

function dshCommandNames(platform: string): ReadonlyArray<string> {
  return platform === "win32" ? (["dsh.exe", "dsh.cmd", "dsh"] as const) : (["dsh"] as const);
}

function dshKnownExecutableCandidates(
  env: Readonly<Record<string, string | undefined>>,
): ReadonlyArray<string> {
  const localAppData = envLookup(env, "LOCALAPPDATA");
  const programFiles = envLookup(env, "ProgramFiles");
  const programFilesX86 = envLookup(env, "ProgramFiles(x86)") ?? envLookup(env, "ProgramFiles(X86)");
  const appData = envLookup(env, "APPDATA");
  const binPaths: string[] = ["R:\\dsh\\resources\\runtime\\cli\\bin"];
  if (localAppData) {
    binPaths.push(joinWindowsPath(localAppData, "Programs", "dsh", "resources", "runtime", "cli", "bin"));
    binPaths.push(joinWindowsPath(localAppData, "dsh", "resources", "runtime", "cli", "bin"));
  }
  if (programFiles) {
    binPaths.push(joinWindowsPath(programFiles, "dsh", "resources", "runtime", "cli", "bin"));
  }
  if (programFilesX86) {
    binPaths.push(joinWindowsPath(programFilesX86, "dsh", "resources", "runtime", "cli", "bin"));
  }
  if (appData) {
    binPaths.push(joinWindowsPath(appData, "dsh", "resources", "runtime", "cli", "bin"));
  }
  // Flat layouts used by some manual/zip installs.
  for (const localRoot of [
    localAppData ? joinWindowsPath(localAppData, "Programs", "dsh") : undefined,
    localAppData ? joinWindowsPath(localAppData, "dsh") : undefined,
    programFiles ? joinWindowsPath(programFiles, "dsh") : undefined,
  ]) {
    if (localRoot) binPaths.push(localRoot);
  }
  binPaths.push("R:\\dsh");
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const binPath of binPaths) {
    for (const name of ["dsh.exe", "dsh.cmd", "dsh"]) {
      const candidate = joinWindowsPath(binPath, name);
      const key = candidate.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(candidate);
    }
  }
  return candidates;
}

function workbuddyRoots(env: Readonly<Record<string, string | undefined>>): ReadonlyArray<string> {
  const roots: string[] = ["R:\\workbuddy"];
  const localAppData = envLookup(env, "LOCALAPPDATA");
  const programFiles = envLookup(env, "ProgramFiles");
  const programFilesX86 = envLookup(env, "ProgramFiles(x86)") ?? envLookup(env, "ProgramFiles(X86)");
  const appData = envLookup(env, "APPDATA");
  if (localAppData) {
    roots.push(joinWindowsPath(localAppData, "WorkBuddy"));
    roots.push(joinWindowsPath(localAppData, "Programs", "WorkBuddy"));
  }
  if (programFiles) roots.push(joinWindowsPath(programFiles, "WorkBuddy"));
  if (programFilesX86) roots.push(joinWindowsPath(programFilesX86, "WorkBuddy"));
  if (appData) roots.push(joinWindowsPath(appData, "WorkBuddy"));
  roots.push("C:\\workbuddy");
  const seen = new Set<string>();
  return roots.filter((root) => {
    const key = root.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function versionParts(name: string): ReadonlyArray<number> | null {
  const match = /(\d+(?:\.\d+)*)/.exec(name);
  if (!match) return null;
  const parts = match[1]!.split(".").map((part) => Number.parseInt(part, 10));
  return parts.every((part) => Number.isFinite(part)) ? parts : null;
}

function compareVersionsDescending(left: string, right: string): number {
  const a = versionParts(left);
  const b = versionParts(right);
  if (a !== null && b !== null) {
    const length = Math.max(a.length, b.length);
    for (let index = 0; index < length; index += 1) {
      const diff = (b[index] ?? 0) - (a[index] ?? 0);
      if (diff !== 0) return diff;
    }
    return right.localeCompare(left);
  }
  if (a !== null) return -1;
  if (b !== null) return 1;
  return right.localeCompare(left);
}

const WORKBUDDY_BINARY_RELATIVE_CANDIDATES: ReadonlyArray<ReadonlyArray<string>> = [
  ["resources", "app.asar.unpacked", "cli", "bin", "codebuddy.exe"],
  ["resources", "app.asar.unpacked", "cli", "bin", "codebuddy.cmd"],
  ["resources", "app.asar.unpacked", "cli", "bin", "codebuddy"],
];

function firstWorkbuddyLaunchAt(
  root: string,
  extraArgs: ReadonlyArray<string>,
  runtime: DetectionEnvironment,
): ResolvedLaunch | null {
  for (const relative of WORKBUDDY_BINARY_RELATIVE_CANDIDATES) {
    const candidate = joinWindowsPath(root, ...relative);
    if (!runtime.existsSync(candidate)) continue;
    const resolved = resolveLaunchableCandidate(candidate, extraArgs, runtime);
    if (resolved !== null) return resolved;
  }
  return null;
}

function findWorkbuddy(
  extraArgs: ReadonlyArray<string>,
  runtime: DetectionEnvironment,
): ResolvedLaunch | null {
  let best: { readonly version: string; readonly launch: ResolvedLaunch } | null = null;
  for (const root of workbuddyRoots(runtime.env)) {
    const versionsDir = joinWindowsPath(root, "versions");
    const versions = safeReaddir(runtime.readdirSync, versionsDir);
    const ordered = [...versions].sort(compareVersionsDescending);
    for (const version of ordered) {
      const versionRoot = joinWindowsPath(versionsDir, version);
      const launch = firstWorkbuddyLaunchAt(versionRoot, extraArgs, runtime);
      if (launch === null) continue;
      if (best === null || compareVersionsDescending(version, best.version) < 0) {
        best = { version, launch };
      }
      break;
    }
  }
  if (best !== null) return best.launch;
  // Older/manual installations without a `versions` folder.
  for (const root of workbuddyRoots(runtime.env)) {
    const launch = firstWorkbuddyLaunchAt(root, extraArgs, runtime);
    if (launch !== null) return launch;
  }
  return null;
}

/**
 * Detects the local executable for a `localAcp` China provider preset.
 *
 * On Windows, local ACP runs with `shell: false` and rejects `.cmd`/`.bat` wrappers, so this
 * detector prefers native `.exe` binaries and unwraps verified `.cmd` / Node wrappers to their
 * underlying executable + script arguments (returning `null` when a wrapper cannot be verified).
 */
export function detectLocalChinaProviderCommand(
  presetId: ChinaProviderPresetId,
  options: ChinaProviderDetectOptions = {},
): DetectedChinaProviderCommand | null {
  const preset = PRESET_BY_ID.get(presetId);
  if (preset === undefined || preset.kind !== "localAcp") return null;
  const runtime = detectionEnvironment(options);
  const args = preset.defaultArgs ?? [];
  if (presetId === "deepseek-harness") {
    const names = dshCommandNames(runtime.platform);
    if (runtime.which !== undefined) {
      for (const name of names) {
        const found = runtime.which(name);
        if (typeof found !== "string" || found.trim().length === 0) continue;
        const resolved = resolveLaunchableCandidate(found.trim(), args, runtime);
        if (resolved !== null) {
          return {
            presetId,
            command: resolved.command,
            args: resolved.args,
            ...(resolved.env ? { env: resolved.env } : {}),
            source: "which",
          };
        }
      }
    }
    for (const directory of pathEntries(runtime.env, runtime.platform)) {
      for (const name of names) {
        const candidate = joinPlatformPath(directory, name, runtime.platform);
        if (!runtime.existsSync(candidate)) continue;
        const resolved = resolveLaunchableCandidate(candidate, args, runtime);
        if (resolved !== null) {
          return {
            presetId,
            command: resolved.command,
            args: resolved.args,
            ...(resolved.env ? { env: resolved.env } : {}),
            source: "path",
          };
        }
      }
    }
    for (const candidate of dshKnownExecutableCandidates(runtime.env)) {
      if (!runtime.existsSync(candidate)) continue;
      const resolved = resolveLaunchableCandidate(candidate, args, runtime);
      if (resolved !== null) {
        return {
          presetId,
          command: resolved.command,
          args: resolved.args,
          ...(resolved.env ? { env: resolved.env } : {}),
          source: "known-location",
        };
      }
    }
    return null;
  }
  if (presetId === "workbuddy") {
    const launch = findWorkbuddy(args, runtime);
    return launch === null
      ? null
      : {
          presetId,
          command: launch.command,
          args: launch.args,
          ...(launch.env ? { env: launch.env } : {}),
          source: "known-location",
        };
  }
  return null;
}
