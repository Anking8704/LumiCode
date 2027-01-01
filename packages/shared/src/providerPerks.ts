/**
 * Provider perks, free credits, and user-customizable claim automation templates.
 *
 * Pure data and deterministic scheduling helpers shared across Desktop, Web, and tests.
 * Keeps zero Node/Electron dependencies so it imports safely into browser bundles.
 */

export type ProviderPerkMode = "web" | "desktop-client" | "hybrid" | "native";

export type ProviderPerkCycleKind = "daily" | "weekly" | "monthly" | "manual";

export type PerksDesktopClientId =
  | "workbuddy"
  | "qoder"
  | "deepseek"
  | "zcode"
  | "kiro"
  | "antigravity";

export interface ProviderPerkSchedule {
  readonly kind: ProviderPerkCycleKind;
  /** Hour in 0–23 when the claim window refreshes. */
  readonly resetHour: number;
  /** Minute in 0–59 when the claim window refreshes. */
  readonly resetMinute: number;
  /** Weekday 0 (Sunday) – 6 (Saturday) for weekly schedules. */
  readonly resetWeekday?: number | undefined;
  /** Day of month 1 – 28 for monthly schedules. */
  readonly resetDayOfMonth?: number | undefined;
  /**
   * Optional fixed UTC offset in minutes (e.g. 480 for UTC+8).
   * When omitted, the user's local system timezone is used.
   */
  readonly timezoneOffsetMinutes?: number | undefined;
}

export interface ProviderPerkAutomationDefaults {
  /** Suggested model/role label for the user (purely editable guidance). */
  readonly recommendedModelLabel: string;
  /** Whether the generated SOP instructs closing the external desktop client after claiming. */
  readonly closeClientAfterClaim: boolean;
  /** Default customizable prompt template (Chinese). */
  readonly promptTemplateZh: string;
  /** Default customizable prompt template (English). */
  readonly promptTemplateEn: string;
}

export interface ProviderPerkDefinition {
  readonly id: string;
  readonly isCustom?: boolean | undefined;
  /** Optional provider driver / preset IDs used to badge installed/active providers. */
  readonly providerHints: ReadonlyArray<string>;
  readonly mode: ProviderPerkMode;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly vendorZh: string;
  readonly vendorEn: string;
  readonly rewardSummaryZh: string;
  readonly rewardSummaryEn: string;
  readonly claimGuideZh: string;
  readonly claimGuideEn: string;
  /** Official HTTPS portal URL (billing/usage/claim page), if available. */
  readonly webUrl: string | null;
  /** Desktop client detector ID for providers requiring a local desktop app. */
  readonly desktopClientId: PerksDesktopClientId | null;
  /** Suggested executable display name when guiding the user to pick a client binary. */
  readonly desktopClientName: string | null;
  readonly accent: string;
  readonly defaultSchedule: ProviderPerkSchedule;
  /** Whether automation (SOP / Terra / Scheduled Task) is highlighted as a primary workflow. */
  readonly supportsClientAutomation: boolean;
  readonly automationDefaults: ProviderPerkAutomationDefaults;
}

export interface ProviderPerkUserConfig {
  readonly reminderEnabled?: boolean | undefined;
  readonly customWebUrl?: string | null | undefined;
  readonly customClientPath?: string | null | undefined;
  readonly schedule?: ProviderPerkSchedule | undefined;
  readonly claimedAt?: number | null | undefined;
  readonly automationPrompt?: string | null | undefined;
  readonly closeClientAfterClaim?: boolean | undefined;
  readonly hidden?: boolean | undefined;
}

export interface CustomProviderPerkInput {
  readonly id: string;
  readonly name: string;
  readonly vendor: string;
  readonly mode: Exclude<ProviderPerkMode, "native">;
  readonly rewardSummary: string;
  readonly claimGuide: string;
  readonly webUrl: string | null;
  readonly desktopClientPath: string | null;
  readonly desktopClientName: string | null;
  readonly schedule: ProviderPerkSchedule;
  readonly automationPrompt?: string | null | undefined;
  readonly closeClientAfterClaim?: boolean | undefined;
}

export interface ResolvedProviderPerk {
  readonly definition: ProviderPerkDefinition;
  readonly effectiveWebUrl: string | null;
  readonly effectiveClientPath: string | null;
  readonly detectedClientPath: string | null;
  readonly effectiveSchedule: ProviderPerkSchedule;
  readonly reminderEnabled: boolean;
  readonly claimedAt: number | null;
  readonly claimedInCurrentCycle: boolean;
  readonly dueForReminder: boolean;
  readonly nextResetAt: number | null;
  readonly effectiveCloseClientAfterClaim: boolean;
  readonly customAutomationPrompt: string | null;
  readonly hidden: boolean;
}

const DEFAULT_CLIENT_AUTOMATION_PROMPT_ZH = [
  "请帮我完成「{{perkName}}」的免费额度/积分领取：",
  "1. 先调用 lumi_host_resources_check 检查本机内存与前台活动；若我正在全屏游戏或资源紧张，请暂停并先询问我。",
  "2. 启动本机客户端：{{clientTarget}}（如已运行则直接前置窗口）。",
  "3. 按官方入口操作：{{claimGuide}}",
  "4. 【安全红线】如果遇到重新登录、微信扫码、短信或图形滑块验证码，请立刻暂停并让我手动操作，绝对不要尝试绕过验证码或修改对方程序。",
  "5. 确认本次领取成功（或确认本周期已领过）后，记录当前剩余额度/积分摘要；{{closeInstruction}}",
].join("\n");

const DEFAULT_CLIENT_AUTOMATION_PROMPT_EN = [
  'Help me claim the free quota/credits for "{{perkName}}":',
  "1. First call lumi_host_resources_check to verify host RAM and foreground activity; if a fullscreen game or heavy load is active, pause and ask me first.",
  "2. Launch the local desktop client: {{clientTarget}} (or focus it if already running).",
  "3. Follow the official claim flow: {{claimGuide}}",
  "4. [Safety rule] If a sign-in prompt, QR scan, SMS verification, or CAPTCHA appears, pause immediately and let me complete it manually. Never bypass CAPTCHAs or tamper with the client.",
  "5. Confirm the claim succeeded (or was already claimed for this cycle) and summarize the remaining balance; {{closeInstruction}}",
].join("\n");

const DEFAULT_WEB_AUTOMATION_PROMPT_ZH = [
  "请帮我检查并领取「{{perkName}}」的官方免费额度/活动赠金：",
  "1. 打开官方页面：{{portalUrl}}。",
  "2. 按页面指引查看当前可用福利：{{claimGuide}}",
  "3. 【安全红线】如需登录、扫码、二次验证或验证码，请暂停让我手动完成，绝不绕过验证。",
  "4. 完成后向我汇报本次领取结果与最新剩余额度。",
].join("\n");

const DEFAULT_WEB_AUTOMATION_PROMPT_EN = [
  'Help me check and claim the official free credits/bonus for "{{perkName}}":',
  "1. Open the official portal: {{portalUrl}}.",
  "2. Follow the official steps: {{claimGuide}}",
  "3. [Safety rule] If sign-in, 2FA, QR scan, or a CAPTCHA appears, pause and let me complete it manually.",
  "4. Report the claim outcome and updated balance.",
].join("\n");

export const BUILTIN_PROVIDER_PERKS: ReadonlyArray<ProviderPerkDefinition> = Object.freeze([
  {
    id: "workbuddy-daily",
    providerHints: ["codebuddy", "workbuddy", "codebuddy-code"],
    mode: "hybrid",
    nameZh: "WorkBuddy / CodeBuddy 每日签到",
    nameEn: "WorkBuddy / CodeBuddy Daily Check-in",
    vendorZh: "腾讯云",
    vendorEn: "Tencent Cloud",
    rewardSummaryZh: "每日签到领 100–1000 积分（与 CodeBuddy 互通），外加每月 500 免费积分",
    rewardSummaryEn:
      "100–1000 daily check-in credits (shared with CodeBuddy) + 500 monthly free credits",
    claimGuideZh:
      "打开 WorkBuddy 桌面端 → 点击左下角/右上角头像菜单 → 进入「签到领积分 / Buddy 加油站」点击领取；网页端可查剩余积分。",
    claimGuideEn:
      "Open WorkBuddy desktop → open avatar menu → click Daily Check-in to claim credits; check balances on the web portal.",
    webUrl: "https://www.codebuddy.cn/profile/usage",
    desktopClientId: "workbuddy",
    desktopClientName: "WorkBuddy",
    accent: "#0052D9",
    defaultSchedule: { kind: "daily", resetHour: 9, resetMinute: 30, timezoneOffsetMinutes: 480 },
    supportsClientAutomation: true,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: true,
      promptTemplateZh: DEFAULT_CLIENT_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_CLIENT_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "qoder-daily",
    providerHints: ["qoder"],
    mode: "hybrid",
    nameZh: "Qoder 每日 100 Credits",
    nameEn: "Qoder Daily 100 Credits",
    vendorZh: "阿里云 Qoder",
    vendorEn: "Alibaba Qoder",
    rewardSummaryZh:
      "每日 10:00 (UTC+8) 刷新 100 通用 Credits，30 天有效，Qoder CLI 全端共享（Pro 试用/个人付费档）",
    rewardSummaryEn:
      "100 general Credits daily at 10:00 UTC+8 (30-day validity, shared with Qoder CLI for eligible plans)",
    claimGuideZh:
      "打开 Qoder 桌面端或 IDE → 左下角用量面板（Usage）点击「礼物图标」手动领取；漏领不补。",
    claimGuideEn:
      "Open Qoder desktop or IDE → click the Gift icon in the bottom-left Usage panel to claim manually.",
    webUrl: "https://qoder.com/",
    desktopClientId: "qoder",
    desktopClientName: "Qoder",
    accent: "#6C5CE7",
    defaultSchedule: { kind: "daily", resetHour: 10, resetMinute: 5, timezoneOffsetMinutes: 480 },
    supportsClientAutomation: true,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: true,
      promptTemplateZh: DEFAULT_CLIENT_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_CLIENT_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "codex-reset",
    providerHints: ["codex"],
    mode: "native",
    nameZh: "Codex / ChatGPT 限额重置券",
    nameEn: "Codex / ChatGPT Reset Credits",
    vendorZh: "OpenAI",
    vendorEn: "OpenAI",
    rewardSummaryZh:
      "LumiCode 已原生支持在用量面板一键兑换 Banked Reset 重置券，也可在网页查看活动赠金",
    rewardSummaryEn:
      "LumiCode natively redeems Banked Reset credits in the Usage panel; view web billing anytime",
    claimGuideZh:
      "优先在 LumiCode 输入框上方「用量」或「用量总览」页直接点「使用重置券」；网页入口为 Settings → Usage。",
    claimGuideEn:
      "Redeem directly in LumiCode's Usage panel when available, or open ChatGPT Settings → Usage.",
    webUrl: "https://chatgpt.com/#settings/Usage",
    desktopClientId: null,
    desktopClientName: null,
    accent: "#10A37F",
    defaultSchedule: { kind: "manual", resetHour: 10, resetMinute: 0 },
    supportsClientAutomation: false,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: false,
      promptTemplateZh: DEFAULT_WEB_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_WEB_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "antigravity-credits",
    providerHints: ["antigravity"],
    mode: "web",
    nameZh: "Antigravity AI Credits 与额度",
    nameEn: "Antigravity AI Credits & Quota",
    vendorZh: "Google",
    vendorEn: "Google",
    rewardSummaryZh:
      "个人号每周免费额度自动刷新；Pro/Ultra 个人号 AI Credits 在 Google One 网页管理（Workspace 组织号由管理员管理）",
    rewardSummaryEn:
      "Personal weekly quota refreshes automatically; manage Pro/Ultra Google One AI Credits online",
    claimGuideZh:
      "在内置窗口打开 Google One AI Credits 页面查看赠送/购买额度，并确保 CLI 中已按需开启 Use AI Credits。",
    claimGuideEn:
      "Open the Google One AI Credits page to check promotional or prepaid credits (personal accounts only).",
    webUrl: "https://antigravity.google/g1-credits",
    desktopClientId: "antigravity",
    desktopClientName: "Antigravity",
    accent: "#4285F4",
    defaultSchedule: { kind: "manual", resetHour: 10, resetMinute: 0 },
    supportsClientAutomation: false,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: false,
      promptTemplateZh: DEFAULT_WEB_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_WEB_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "claude-usage",
    providerHints: ["claudeAgent", "claude"],
    mode: "web",
    nameZh: "Claude Code 活动赠金与 Extra Usage",
    nameEn: "Claude Code Bonus & Extra Usage",
    vendorZh: "Anthropic",
    vendorEn: "Anthropic",
    rewardSummaryZh: "官方活动赠金、Extra Usage 补偿券均在网页 Settings → Usage 领取并生效",
    rewardSummaryEn:
      "Claim promotional grants and Extra Usage credits directly on claude.ai/settings/usage",
    claimGuideZh:
      "使用与 Claude Code 相同的账号登录内置窗口，进入 Settings → Usage 查看并领取顶部活动横幅。",
    claimGuideEn:
      "Sign in with the same account as Claude Code and claim any promo banner under Settings → Usage.",
    webUrl: "https://claude.ai/settings/usage",
    desktopClientId: null,
    desktopClientName: null,
    accent: "#D97757",
    defaultSchedule: { kind: "manual", resetHour: 10, resetMinute: 0 },
    supportsClientAutomation: false,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: false,
      promptTemplateZh: DEFAULT_WEB_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_WEB_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "grok-build-billing",
    providerHints: ["cursor"],
    mode: "web",
    nameZh: "Grok Build (Cursor) 账单与兑换码",
    nameEn: "Grok Build (Cursor) Credits & Promos",
    vendorZh: "xAI / Grok Build",
    vendorEn: "xAI / Grok Build",
    rewardSummaryZh: "活动赠金自动抵扣，合作活动兑换码可在网页账单后台输入领取",
    rewardSummaryEn:
      "Promo grants apply automatically; redeem partner promo codes in the web billing dashboard",
    claimGuideZh: "在内置窗口打开 Grok Build 账单后台查看剩余周额度、预付赠金及兑换入口。",
    claimGuideEn:
      "Open the billing dashboard to inspect weekly pools, active grants, and promo code redemption.",
    webUrl: "https://grok.com/dashboard/billing",
    desktopClientId: null,
    desktopClientName: null,
    accent: "#111827",
    defaultSchedule: { kind: "manual", resetHour: 10, resetMinute: 0 },
    supportsClientAutomation: false,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: false,
      promptTemplateZh: DEFAULT_WEB_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_WEB_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "qwen-bailian",
    providerHints: ["qwen-code"],
    mode: "web",
    nameZh: "通义千问 / 阿里云百炼免费包",
    nameEn: "Qwen / Alibaba Bailian Free Packs",
    vendorZh: "阿里云",
    vendorEn: "Alibaba Cloud",
    rewardSummaryZh: "Qwen Code OAuth 每日免费额度自动生效；百炼实名新人各模型享百万级免费 Token",
    rewardSummaryEn:
      "Daily Qwen OAuth quota applies automatically; verify Bailian free model packs in console",
    claimGuideZh: "在内置窗口打开阿里云百炼控制台查看各模型免费资源包余量，建议开启「用完即停」。",
    claimGuideEn: "Open Alibaba Bailian console to check free token packs and enable spend caps.",
    webUrl: "https://bailian.console.aliyun.com/",
    desktopClientId: null,
    desktopClientName: null,
    accent: "#615CED",
    defaultSchedule: { kind: "monthly", resetHour: 10, resetMinute: 0, resetDayOfMonth: 1 },
    supportsClientAutomation: false,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: false,
      promptTemplateZh: DEFAULT_WEB_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_WEB_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "kimi-console",
    providerHints: ["kimi-code"],
    mode: "web",
    nameZh: "Kimi / Moonshot 开放平台额度",
    nameEn: "Kimi / Moonshot Console Credits",
    vendorZh: "月之暗面",
    vendorEn: "Moonshot AI",
    rewardSummaryZh: "查看开放平台新人体验金、Kimi Code 套餐余量与活动赠券",
    rewardSummaryEn: "Check developer welcome credits, Kimi Code quotas, and promotional vouchers",
    claimGuideZh: "在内置窗口登录 Moonshot 开放平台账户页查看免费额度与代金券。",
    claimGuideEn:
      "Sign in to Moonshot AI console account page to check available credits and vouchers.",
    webUrl: "https://platform.moonshot.cn/console/account",
    desktopClientId: null,
    desktopClientName: null,
    accent: "#5B5BD6",
    defaultSchedule: { kind: "manual", resetHour: 10, resetMinute: 0 },
    supportsClientAutomation: false,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: false,
      promptTemplateZh: DEFAULT_WEB_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_WEB_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "minimax-console",
    providerHints: ["minimax-code"],
    mode: "web",
    nameZh: "MiniMax 开放平台与 Token Plan",
    nameEn: "MiniMax Console & Token Plan",
    vendorZh: "MiniMax",
    vendorEn: "MiniMax",
    rewardSummaryZh: "查看基础体验额度、Token Plan 权益及官方活动领券",
    rewardSummaryEn: "Check starter credits, Token Plan entitlements, and promotional coupons",
    claimGuideZh: "在内置窗口打开 MiniMax 开放平台查看账户额度与活动券。",
    claimGuideEn: "Open MiniMax developer platform to view balances and redeem promotions.",
    webUrl: "https://platform.minimaxi.com/",
    desktopClientId: null,
    desktopClientName: null,
    accent: "#E64980",
    defaultSchedule: { kind: "manual", resetHour: 10, resetMinute: 0 },
    supportsClientAutomation: false,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: false,
      promptTemplateZh: DEFAULT_WEB_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_WEB_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "glm-bigmodel",
    providerHints: ["glm-acp-agent"],
    mode: "hybrid",
    nameZh: "智谱 GLM / ZCode 控制台与活动",
    nameEn: "Zhipu GLM / ZCode Perks",
    vendorZh: "智谱 AI",
    vendorEn: "Zhipu AI",
    rewardSummaryZh: "Coding Plan 夜间错峰优惠、大促免费 Flash Token 包与 ZCode 登录活动",
    rewardSummaryEn:
      "Coding Plan off-peak perks, promotional Flash token packs, and ZCode login bonuses",
    claimGuideZh:
      "日常在内置窗口访问 BigModel 控制台领券；遇限定 ZCode 客户端登录活动时可一键唤起客户端。",
    claimGuideEn:
      "Check BigModel web console for coupons, or launch ZCode desktop for client-only promos.",
    webUrl: "https://bigmodel.cn/",
    desktopClientId: "zcode",
    desktopClientName: "ZCode",
    accent: "#3859FF",
    defaultSchedule: { kind: "weekly", resetHour: 10, resetMinute: 0, resetWeekday: 1 },
    supportsClientAutomation: true,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: true,
      promptTemplateZh: DEFAULT_CLIENT_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_CLIENT_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "deepseek-console",
    providerHints: ["deepseek-harness"],
    mode: "hybrid",
    nameZh: "DeepSeek 开放平台 / 桌面端活动",
    nameEn: "DeepSeek Console & Desktop Promos",
    vendorZh: "DeepSeek",
    vendorEn: "DeepSeek",
    rewardSummaryZh: "查看 API 余额、官方桌面端偶发体验赠金与活动公告",
    rewardSummaryEn: "Check API balance and occasional official desktop client bonus grants",
    claimGuideZh:
      "在内置窗口查看 DeepSeek 开放平台余额；如有官方桌面端赠金活动，可一键唤起 DeepSeek 客户端登录领取。",
    claimGuideEn:
      "Check DeepSeek platform balance, or launch DeepSeek desktop if a desktop-login grant is active.",
    webUrl: "https://platform.deepseek.com/",
    desktopClientId: "deepseek",
    desktopClientName: "DeepSeek",
    accent: "#4D6BFE",
    defaultSchedule: { kind: "manual", resetHour: 10, resetMinute: 0 },
    supportsClientAutomation: true,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: true,
      promptTemplateZh: DEFAULT_CLIENT_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_CLIENT_AUTOMATION_PROMPT_EN,
    },
  },
  {
    id: "kiro-credits",
    providerHints: ["kiro"],
    mode: "hybrid",
    nameZh: "AWS Kiro 免费 / 学生 / 初创额度",
    nameEn: "AWS Kiro Free / Student / Startup Credits",
    vendorZh: "AWS Kiro",
    vendorEn: "AWS Kiro",
    rewardSummaryZh: "每月 50 免费 Credits 自动刷新；学生认证 1,000/月、初创最高 1 年免费",
    rewardSummaryEn:
      "50 monthly free credits automatically; students (1,000/mo) and startups apply on kiro.dev",
    claimGuideZh:
      "在内置窗口打开 kiro.dev 申请学生/初创额度；若 CLI 与 IDE 额度不同步，重新执行 kiro-cli auth login。",
    claimGuideEn:
      "Apply for student or startup credits at kiro.dev; run kiro-cli auth login if CLI quota lags behind IDE.",
    webUrl: "https://kiro.dev/",
    desktopClientId: "kiro",
    desktopClientName: "Kiro",
    accent: "#7C3AED",
    defaultSchedule: { kind: "monthly", resetHour: 10, resetMinute: 0, resetDayOfMonth: 1 },
    supportsClientAutomation: false,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: true,
      promptTemplateZh: DEFAULT_WEB_AUTOMATION_PROMPT_ZH,
      promptTemplateEn: DEFAULT_WEB_AUTOMATION_PROMPT_EN,
    },
  },
]);

export function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

export function normalizePerkSchedule(schedule: ProviderPerkSchedule): ProviderPerkSchedule {
  const kind: ProviderPerkCycleKind =
    schedule.kind === "daily" ||
    schedule.kind === "weekly" ||
    schedule.kind === "monthly" ||
    schedule.kind === "manual"
      ? schedule.kind
      : "manual";
  return {
    kind,
    resetHour: clampInt(schedule.resetHour, 0, 23, 10),
    resetMinute: clampInt(schedule.resetMinute, 0, 59, 0),
    ...(kind === "weekly" ? { resetWeekday: clampInt(schedule.resetWeekday ?? 1, 0, 6, 1) } : {}),
    ...(kind === "monthly"
      ? { resetDayOfMonth: clampInt(schedule.resetDayOfMonth ?? 1, 1, 28, 1) }
      : {}),
    ...(schedule.timezoneOffsetMinutes !== undefined &&
    Number.isFinite(schedule.timezoneOffsetMinutes)
      ? { timezoneOffsetMinutes: clampInt(schedule.timezoneOffsetMinutes, -720, 840, 0) }
      : {}),
  };
}

/**
 * Strictly validates HTTPS portal URLs for perks web windows.
 * Rejects non-HTTPS schemes, embedded credentials, control characters, and malformed hosts.
 */
export function isSafeHttpsPerkUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\0\r\n]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username.length > 0 || parsed.password.length > 0) return null;
    if (!parsed.hostname || parsed.hostname.includes("..")) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function shiftedParts(ms: number, offsetMinutes: number | undefined) {
  if (offsetMinutes === undefined) {
    const d = new Date(ms);
    return {
      year: d.getFullYear(),
      month: d.getMonth(),
      day: d.getDate(),
      weekday: d.getDay(),
      hour: d.getHours(),
      minute: d.getMinutes(),
    };
  }
  const shifted = new Date(ms + offsetMinutes * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function fromShiftedParts(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  offsetMinutes: number | undefined,
): number {
  if (offsetMinutes === undefined) {
    return new Date(year, month, day, hour, minute, 0, 0).getTime();
  }
  return Date.UTC(year, month, day, hour, minute, 0, 0) - offsetMinutes * 60_000;
}

/**
 * Returns the start timestamp (epoch ms) of the currently active claim cycle, or null for manual perks.
 */
export function getCycleWindowStart(
  rawSchedule: ProviderPerkSchedule,
  nowMs: number,
): number | null {
  const schedule = normalizePerkSchedule(rawSchedule);
  if (schedule.kind === "manual") return null;
  const offset = schedule.timezoneOffsetMinutes;
  const p = shiftedParts(nowMs, offset);

  if (schedule.kind === "daily") {
    const todayReset = fromShiftedParts(
      p.year,
      p.month,
      p.day,
      schedule.resetHour,
      schedule.resetMinute,
      offset,
    );
    if (nowMs >= todayReset) return todayReset;
    return fromShiftedParts(
      p.year,
      p.month,
      p.day - 1,
      schedule.resetHour,
      schedule.resetMinute,
      offset,
    );
  }

  if (schedule.kind === "weekly") {
    const targetWeekday = schedule.resetWeekday ?? 1;
    const daysSinceTarget = (p.weekday - targetWeekday + 7) % 7;
    const candidate = fromShiftedParts(
      p.year,
      p.month,
      p.day - daysSinceTarget,
      schedule.resetHour,
      schedule.resetMinute,
      offset,
    );
    if (nowMs >= candidate) return candidate;
    return fromShiftedParts(
      p.year,
      p.month,
      p.day - daysSinceTarget - 7,
      schedule.resetHour,
      schedule.resetMinute,
      offset,
    );
  }

  // monthly (resetDayOfMonth clamped to 1..28 so every month has the exact calendar day)
  const targetDay = schedule.resetDayOfMonth ?? 1;
  const thisMonthReset = fromShiftedParts(
    p.year,
    p.month,
    targetDay,
    schedule.resetHour,
    schedule.resetMinute,
    offset,
  );
  if (nowMs >= thisMonthReset) return thisMonthReset;
  return fromShiftedParts(
    p.year,
    p.month - 1,
    targetDay,
    schedule.resetHour,
    schedule.resetMinute,
    offset,
  );
}

/**
 * Returns the next upcoming reset timestamp (epoch ms), or null for manual perks.
 */
export function getNextCycleResetAt(
  rawSchedule: ProviderPerkSchedule,
  nowMs: number,
): number | null {
  const schedule = normalizePerkSchedule(rawSchedule);
  const start = getCycleWindowStart(schedule, nowMs);
  if (start === null) return null;
  const offset = schedule.timezoneOffsetMinutes;
  const p = shiftedParts(start, offset);
  if (schedule.kind === "daily") {
    return fromShiftedParts(
      p.year,
      p.month,
      p.day + 1,
      schedule.resetHour,
      schedule.resetMinute,
      offset,
    );
  }
  if (schedule.kind === "weekly") {
    return fromShiftedParts(
      p.year,
      p.month,
      p.day + 7,
      schedule.resetHour,
      schedule.resetMinute,
      offset,
    );
  }
  return fromShiftedParts(
    p.year,
    p.month + 1,
    schedule.resetDayOfMonth ?? 1,
    schedule.resetHour,
    schedule.resetMinute,
    offset,
  );
}

export function isPerkClaimedInCurrentCycle(
  schedule: ProviderPerkSchedule,
  claimedAtMs: number | null | undefined,
  nowMs: number,
): boolean {
  if (typeof claimedAtMs !== "number" || !Number.isFinite(claimedAtMs)) return false;
  const windowStart = getCycleWindowStart(schedule, nowMs);
  if (windowStart === null) return false;
  return claimedAtMs >= windowStart && claimedAtMs <= nowMs + 60_000;
}

export function isPerkDueForReminder(
  schedule: ProviderPerkSchedule,
  reminderEnabled: boolean,
  claimedAtMs: number | null | undefined,
  nowMs: number,
): boolean {
  if (!reminderEnabled || schedule.kind === "manual") return false;
  return !isPerkClaimedInCurrentCycle(schedule, claimedAtMs, nowMs);
}

export function toPerkCronExpression(rawSchedule: ProviderPerkSchedule): string {
  const schedule = normalizePerkSchedule(rawSchedule);
  const m = schedule.resetMinute;
  const h = schedule.resetHour;
  if (schedule.kind === "weekly") {
    return `${m} ${h} * * ${schedule.resetWeekday ?? 1}`;
  }
  if (schedule.kind === "monthly") {
    return `${m} ${h} ${schedule.resetDayOfMonth ?? 1} * *`;
  }
  // daily or manual default
  return `${m} ${h} * * *`;
}

export function buildPerkAutomationPrompt(
  perk: ProviderPerkDefinition,
  options: {
    readonly clientPath?: string | null | undefined;
    readonly webUrl?: string | null | undefined;
    readonly customPrompt?: string | null | undefined;
    readonly closeClientAfterClaim?: boolean | undefined;
    readonly locale?: "zh" | "en" | undefined;
  } = {},
): string {
  const isZh = (options.locale ?? "zh") === "zh";
  const closeAfter = options.closeClientAfterClaim ?? perk.automationDefaults.closeClientAfterClaim;
  const baseTemplate =
    options.customPrompt?.trim() ||
    (isZh ? perk.automationDefaults.promptTemplateZh : perk.automationDefaults.promptTemplateEn);

  const perkName = isZh ? perk.nameZh : perk.nameEn;
  const claimGuide = isZh ? perk.claimGuideZh : perk.claimGuideEn;
  const portalUrl =
    options.webUrl ?? perk.webUrl ?? (isZh ? "（请在设置中补充官方网址）" : "(set official URL)");
  const clientTarget = options.clientPath?.trim()
    ? options.clientPath.trim()
    : perk.desktopClientName
      ? isZh
        ? `${perk.desktopClientName}（请先在福利中心确认或选择客户端路径）`
        : `${perk.desktopClientName} (configure the client path in Perks Hub)`
      : isZh
        ? "对应官方客户端"
        : "the official desktop client";
  const closeInstruction = closeAfter
    ? isZh
      ? "领取完成后请正常关闭该客户端以释放内存。"
      : "After claiming, close the client cleanly to free memory."
    : isZh
      ? "领取完成后保持客户端开启即可。"
      : "Leave the client open after claiming.";

  return baseTemplate
    .replaceAll("{{perkName}}", perkName)
    .replaceAll("{{clientName}}", perk.desktopClientName ?? perkName)
    .replaceAll("{{clientTarget}}", clientTarget)
    .replaceAll("{{clientPath}}", clientTarget)
    .replaceAll("{{portalUrl}}", portalUrl)
    .replaceAll("{{claimGuide}}", claimGuide)
    .replaceAll("{{closeInstruction}}", closeInstruction)
    .trim();
}

export function customPerkToDefinition(input: CustomProviderPerkInput): ProviderPerkDefinition {
  const safeUrl = isSafeHttpsPerkUrl(input.webUrl);
  const clientName = input.desktopClientName?.trim() || input.name.trim();
  const isClientMode = input.mode === "desktop-client" || input.mode === "hybrid";
  return {
    id: input.id,
    isCustom: true,
    providerHints: [],
    mode: input.mode,
    nameZh: input.name.trim(),
    nameEn: input.name.trim(),
    vendorZh: input.vendor.trim() || "自定义",
    vendorEn: input.vendor.trim() || "Custom",
    rewardSummaryZh: input.rewardSummary.trim(),
    rewardSummaryEn: input.rewardSummary.trim(),
    claimGuideZh: input.claimGuide.trim(),
    claimGuideEn: input.claimGuide.trim(),
    webUrl: safeUrl,
    desktopClientId: null,
    desktopClientName: isClientMode ? clientName : null,
    accent: "#3588DF",
    defaultSchedule: normalizePerkSchedule(input.schedule),
    supportsClientAutomation: isClientMode,
    automationDefaults: {
      recommendedModelLabel: "codex / gpt-6.1-terra",
      closeClientAfterClaim: input.closeClientAfterClaim ?? isClientMode,
      promptTemplateZh:
        input.automationPrompt?.trim() ||
        (isClientMode ? DEFAULT_CLIENT_AUTOMATION_PROMPT_ZH : DEFAULT_WEB_AUTOMATION_PROMPT_ZH),
      promptTemplateEn:
        input.automationPrompt?.trim() ||
        (isClientMode ? DEFAULT_CLIENT_AUTOMATION_PROMPT_EN : DEFAULT_WEB_AUTOMATION_PROMPT_EN),
    },
  };
}

export function resolveProviderPerk(
  definition: ProviderPerkDefinition,
  userConfig: ProviderPerkUserConfig | undefined,
  detectedClientPath: string | null,
  nowMs: number,
  defaultReminderEnabled = false,
): ResolvedProviderPerk {
  const effectiveSchedule = normalizePerkSchedule(
    userConfig?.schedule ?? definition.defaultSchedule,
  );
  const customUrl =
    userConfig?.customWebUrl === undefined
      ? undefined
      : userConfig.customWebUrl === null
        ? null
        : isSafeHttpsPerkUrl(userConfig.customWebUrl);
  const effectiveWebUrl = customUrl !== undefined ? customUrl : definition.webUrl;
  const trimmedCustomClient = userConfig?.customClientPath?.trim() || null;
  const effectiveClientPath = trimmedCustomClient ?? detectedClientPath ?? null;
  const reminderEnabled = userConfig?.reminderEnabled ?? defaultReminderEnabled;
  const claimedAt =
    typeof userConfig?.claimedAt === "number" && Number.isFinite(userConfig.claimedAt)
      ? userConfig.claimedAt
      : null;
  const claimedInCurrentCycle = isPerkClaimedInCurrentCycle(effectiveSchedule, claimedAt, nowMs);
  const dueForReminder = isPerkDueForReminder(effectiveSchedule, reminderEnabled, claimedAt, nowMs);
  const nextResetAt = getNextCycleResetAt(effectiveSchedule, nowMs);
  return {
    definition,
    effectiveWebUrl,
    effectiveClientPath,
    detectedClientPath,
    effectiveSchedule,
    reminderEnabled,
    claimedAt,
    claimedInCurrentCycle,
    dueForReminder,
    nextResetAt,
    effectiveCloseClientAfterClaim:
      userConfig?.closeClientAfterClaim ?? definition.automationDefaults.closeClientAfterClaim,
    customAutomationPrompt: userConfig?.automationPrompt?.trim() || null,
    hidden: userConfig?.hidden === true,
  };
}
