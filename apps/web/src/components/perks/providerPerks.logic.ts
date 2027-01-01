import type { DesktopPerksDetectedClient, ScopedProjectRef } from "@t3tools/contracts";
import {
  BUILTIN_PROVIDER_PERKS,
  buildPerkAutomationPrompt,
  customPerkToDefinition,
  isSafeHttpsPerkUrl,
  normalizePerkSchedule,
  resolveProviderPerk,
  toPerkCronExpression,
  type CustomProviderPerkInput,
  type ProviderPerkDefinition,
  type ProviderPerkSchedule,
  type ProviderPerkUserConfig,
  type ResolvedProviderPerk,
} from "@t3tools/shared/providerPerks";

import type { Playbook } from "../playbooks/playbooks.logic";
import type { usePlaybooksStudio } from "../playbooks/playbooksStore";

export interface ProviderPerksState {
  readonly configs: Readonly<Record<string, ProviderPerkUserConfig>>;
  readonly customPerks: readonly CustomProviderPerkInput[];
}

export type PerkFilter = "all" | "due" | "client" | "web" | "custom" | "hidden";
export type PerkLanguage = "zh" | "en";
export interface HubPerk extends ResolvedProviderPerk {
  readonly configured: boolean;
}

export function perkText(definition: ProviderPerkDefinition, language: PerkLanguage) {
  const zh = language === "zh";
  return {
    name: zh ? definition.nameZh : definition.nameEn,
    vendor: zh ? definition.vendorZh : definition.vendorEn,
    reward: zh ? definition.rewardSummaryZh : definition.rewardSummaryEn,
    guide: zh ? definition.claimGuideZh : definition.claimGuideEn,
    template: zh
      ? definition.automationDefaults.promptTemplateZh
      : definition.automationDefaults.promptTemplateEn,
  };
}

function resolveCustomPerk(
  input: CustomProviderPerkInput,
  config: ProviderPerkUserConfig | undefined,
) {
  // The editable template belongs to the user. Retain the original mode-specific reset template.
  return {
    definition: customPerkToDefinition({ ...input, automationPrompt: null }),
    config: {
      customClientPath: input.desktopClientPath,
      automationPrompt: input.automationPrompt,
      ...config,
    },
  };
}

export function providerPerkHints(
  providers: readonly { driver: string; instanceId: string; enabled: boolean }[],
  instances: Readonly<Record<string, { config?: unknown }>>,
): string[] {
  return providers.flatMap(({ driver, instanceId, enabled }) => {
    if (!enabled) return [];
    if (driver !== "acpRegistry") return [driver, instanceId];
    const config = instances[instanceId]?.config;
    if (
      config &&
      typeof config === "object" &&
      "agentId" in config &&
      typeof config.agentId === "string"
    ) {
      return [config.agentId];
    }
    // Local ACP presets have no agentId. Their generated IDs include the slug and an optional copy number.
    return [
      instanceId
        .replace(/^acpRegistry_/, "")
        .replace(/_\d+$/, "")
        .replaceAll("_", "-"),
    ];
  });
}

export function resolveProviderPerks(
  state: ProviderPerksState,
  nowMs: number,
  detectedClients: readonly DesktopPerksDetectedClient[] = [],
  configuredProviderHints: readonly string[] = [],
): HubPerk[] {
  const hints = new Set(configuredProviderHints.map((hint) => hint.trim().toLowerCase()));
  const paths = new Map(detectedClients.map((client) => [client.id, client.detectedPath?.trim()]));
  const sources = [
    ...BUILTIN_PROVIDER_PERKS.map((definition) => ({
      definition,
      config: state.configs[definition.id],
    })),
    ...state.customPerks.map((input) => resolveCustomPerk(input, state.configs[input.id])),
  ];
  const perks = sources.map(({ definition, config }) => {
    const path = definition.desktopClientId ? paths.get(definition.desktopClientId) : null;
    const perk = resolveProviderPerk(definition, config, path || null, nowMs);
    return {
      ...perk,
      configured: definition.providerHints.some((hint) => hints.has(hint.toLowerCase())),
      dueForReminder: !perk.hidden && perk.dueForReminder,
      // A manual claim has no reset boundary. Its check stays visible until the user undoes it.
      claimedInCurrentCycle:
        perk.effectiveSchedule.kind === "manual"
          ? perk.claimedAt !== null
          : perk.claimedInCurrentCycle,
    };
  });
  const rank = (perk: HubPerk) =>
    perk.dueForReminder ? 0 : perk.configured || perk.effectiveClientPath ? 1 : 2;
  return perks.sort((left, right) => rank(left) - rank(right));
}

export function filterProviderPerks(perks: readonly HubPerk[], filter: PerkFilter) {
  return perks.filter((perk) => {
    if (filter === "hidden") return perk.hidden;
    if (perk.hidden) return false;
    switch (filter) {
      case "all":
        return true;
      case "due":
        return perk.dueForReminder;
      case "client":
        return requiresPerkClient(perk.definition);
      case "web":
        return perk.effectiveWebUrl !== null;
      case "custom":
        return perk.definition.isCustom === true;
    }
  });
}

export function requiresPerkClient(definition: ProviderPerkDefinition) {
  return definition.mode === "desktop-client" || definition.mode === "hybrid";
}

export function countDueProviderPerks(perks: readonly ResolvedProviderPerk[]) {
  return perks.filter((perk) => !perk.hidden && perk.dueForReminder).length;
}

type CustomDetails = Pick<
  CustomProviderPerkInput,
  "name" | "vendor" | "mode" | "rewardSummary" | "claimGuide" | "desktopClientName"
>;

export interface PerkDraft {
  readonly id: string;
  readonly custom: CustomDetails | null;
  readonly reminderEnabled: boolean;
  readonly schedule: ProviderPerkSchedule;
  readonly webUrl: string;
  readonly clientPath: string;
  readonly prompt: string | null;
  readonly closeClientAfterClaim: boolean;
}

export function createPerkDraft(state: ProviderPerksState, id: string): PerkDraft {
  const builtin = BUILTIN_PROVIDER_PERKS.find((definition) => definition.id === id);
  const custom = state.customPerks.find((input) => input.id === id);
  const config = state.configs[id];
  return {
    id,
    custom: builtin
      ? null
      : (custom ?? {
          name: "",
          vendor: "",
          mode: "web",
          rewardSummary: "",
          claimGuide: "",
          desktopClientName: null,
        }),
    reminderEnabled: config?.reminderEnabled ?? false,
    schedule: normalizePerkSchedule(
      config?.schedule ??
        custom?.schedule ??
        builtin?.defaultSchedule ?? { kind: "daily", resetHour: 10, resetMinute: 0 },
    ),
    webUrl: config?.customWebUrl ?? custom?.webUrl ?? "",
    clientPath: config?.customClientPath ?? custom?.desktopClientPath ?? "",
    prompt: config?.automationPrompt ?? custom?.automationPrompt ?? null,
    closeClientAfterClaim:
      config?.closeClientAfterClaim ??
      custom?.closeClientAfterClaim ??
      builtin?.automationDefaults.closeClientAfterClaim ??
      (custom != null && custom.mode !== "web"),
  };
}

export function validatePerkDraft(draft: PerkDraft) {
  const needsUrl = draft.custom != null && draft.custom.mode !== "desktop-client";
  const invalidUrl =
    draft.custom?.mode !== "desktop-client" &&
    (needsUrl || Boolean(draft.webUrl.trim())) &&
    !isSafeHttpsPerkUrl(draft.webUrl);
  const missingName = draft.custom != null && !draft.custom.name.trim();
  const { kind, resetHour, resetMinute, resetDayOfMonth: day } = draft.schedule;
  const invalidTime =
    kind !== "manual" &&
    (!Number.isInteger(resetHour) ||
      resetHour < 0 ||
      resetHour > 23 ||
      !Number.isInteger(resetMinute) ||
      resetMinute < 0 ||
      resetMinute > 59);
  const invalidDay =
    kind === "monthly" && (day === undefined || !Number.isInteger(day) || day < 1 || day > 28);
  return {
    invalidUrl,
    missingName,
    invalidTime,
    invalidDay,
    valid: !invalidUrl && !missingName && !invalidTime && !invalidDay,
  };
}

function perkChanges(draft: PerkDraft) {
  const { id, custom } = draft;
  const status = {
    reminderEnabled: draft.schedule.kind !== "manual" && draft.reminderEnabled,
  };
  const schedule = normalizePerkSchedule(draft.schedule);
  const webUrl = isSafeHttpsPerkUrl(draft.webUrl);
  const path = draft.clientPath.trim() || null;
  const automationPrompt = draft.prompt?.trim() || null;
  const closeClientAfterClaim = draft.closeClientAfterClaim;
  if (custom) {
    const input: CustomProviderPerkInput = {
      ...custom,
      id,
      name: custom.name.trim(),
      vendor: custom.vendor.trim(),
      rewardSummary: custom.rewardSummary.trim(),
      claimGuide: custom.claimGuide.trim(),
      schedule,
      webUrl: custom.mode === "desktop-client" ? null : webUrl,
      desktopClientPath: custom.mode === "web" ? null : path,
      automationPrompt,
      closeClientAfterClaim: custom.mode !== "web" && closeClientAfterClaim,
    };
    return { input, config: status };
  }
  // Omitting a blank override restores the official URL. An explicit null disables it.
  const config: ProviderPerkUserConfig = {
    ...status,
    schedule,
    ...(draft.webUrl.trim() ? { customWebUrl: webUrl } : {}),
    customClientPath: path,
    automationPrompt,
    closeClientAfterClaim,
  };
  return { input: null, config };
}

export function previewPerkDraft(draft: PerkDraft, detectedPath: string | null, nowMs: number) {
  const { input, config } = perkChanges(draft);
  if (input) {
    const resolved = resolveCustomPerk(input, config);
    return resolveProviderPerk(resolved.definition, resolved.config, null, nowMs);
  }
  const definition = BUILTIN_PROVIDER_PERKS.find((item) => item.id === draft.id);
  if (!definition) throw new Error("Unknown built-in perk");
  return resolveProviderPerk(definition, config, detectedPath, nowMs);
}

export function savePerkDraft(state: ProviderPerksState, draft: PerkDraft): ProviderPerksState {
  const { input, config } = perkChanges(draft);
  const { id } = draft;
  const previous = state.configs[id];
  const saved = {
    ...config,
    claimedAt: previous?.claimedAt ?? null,
    hidden: previous?.hidden ?? false,
  };
  const customPerks = !input
    ? state.customPerks
    : state.customPerks.some((item) => item.id === id)
      ? state.customPerks.map((item) => (item.id === id ? input : item))
      : [...state.customPerks, input];
  return { configs: { ...state.configs, [id]: saved }, customPerks };
}

export function deleteCustomPerk(state: ProviderPerksState, id: string): ProviderPerksState {
  if (!state.customPerks.some((item) => item.id === id)) return state;
  const { [id]: _removed, ...configs } = state.configs;
  return { configs, customPerks: state.customPerks.filter((item) => item.id !== id) };
}

export function updatePerkStatus(
  state: ProviderPerksState,
  id: string,
  change: Pick<ProviderPerkUserConfig, "claimedAt" | "hidden">,
): ProviderPerksState {
  return { ...state, configs: { ...state.configs, [id]: { ...state.configs[id], ...change } } };
}

export function formatPerkCountdown(nextResetAt: number | null, nowMs: number, locale: string) {
  if (nextResetAt === null) return "";
  const minutes = Math.max(0, Math.ceil((nextResetAt - nowMs) / 60_000));
  const unit = (value: number, name: string) =>
    new Intl.NumberFormat(locale, { style: "unit", unit: name, unitDisplay: "narrow" }).format(
      value,
    );
  if (minutes < 60) return unit(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return [unit(Math.floor(hours / 24), "day"), unit(hours % 24, "hour")].join(" ");
  return [unit(hours, "hour"), unit(minutes % 60, "minute")].join(" ");
}

export function formatPerkResetAt(nextResetAt: number | null, locale: string, hour12: boolean) {
  if (nextResetAt === null) return "";
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12,
  }).format(nextResetAt);
}

export function formatPerkOffset(offset: number) {
  const absolute = Math.abs(offset);
  const hour = String(Math.floor(absolute / 60)).padStart(2, "0");
  const minute = String(absolute % 60).padStart(2, "0");
  return `UTC${offset < 0 ? "-" : "+"}${hour}:${minute}`;
}

export function suggestedPerkCron(schedule: ProviderPerkSchedule) {
  return schedule.kind === "manual" ? null : toPerkCronExpression(schedule);
}

const safety = {
  zh: "如遇登录、扫码、短信验证或验证码，立即暂停，交由用户手动完成。绝不绕过验证或进行付费操作。",
  en: "Pause for the user to complete sign-in, QR scans, SMS verification or CAPTCHAs. Never bypass verification or make a purchase.",
};
const preflight = {
  zh: "先调用 lumi_host_resources_check，资源紧张或有全屏游戏时先暂停并询问用户。",
  en: "First call lumi_host_resources_check. Pause and ask if resources are low or a fullscreen game is active.",
};

export function renderPerkPrompt(perk: ResolvedProviderPerk, language: PerkLanguage) {
  const { definition } = perk;
  const template = perk.customAutomationPrompt ?? perkText(definition, language).template;
  const client = requiresPerkClient(definition) || Boolean(perk.effectiveClientPath);
  const appendClose = client && !template.includes("{{closeInstruction}}");
  const rendered = buildPerkAutomationPrompt(definition, {
    locale: language,
    clientPath: perk.effectiveClientPath,
    webUrl: perk.effectiveWebUrl,
    closeClientAfterClaim: perk.effectiveCloseClientAfterClaim,
    customPrompt: appendClose ? `${template}\n{{closeInstruction}}` : template,
  });
  return [
    !template.includes("lumi_host_resources_check") && preflight[language],
    rendered,
    perk.customAutomationPrompt && safety[language],
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function createPlaybookFromPerk(
  perk: ResolvedProviderPerk,
  language: PerkLanguage,
  project: ScopedProjectRef | null,
): Playbook {
  const scope = project ? `:${project.environmentId}:${project.projectId}` : "";
  return {
    id: `perk-claim:${perk.definition.id}${scope}`,
    name: perkText(perk.definition, language).name,
    icon: "layers",
    color: "blue",
    project,
    template: renderPerkPrompt(perk, language),
    modelSelection: null,
    roles: "",
    rules: safety[language],
    checks: "lumi_host_resources_check",
  };
}

type ScheduleSeed = NonNullable<ReturnType<typeof usePlaybooksStudio.getState>["scheduleSeed"]>;

export function createScheduleSeedFromPerk(
  perk: ResolvedProviderPerk,
  language: PerkLanguage,
  project: ScopedProjectRef,
  key: string,
): ScheduleSeed {
  const { effectiveSchedule: schedule } = perk;
  const cron = suggestedPerkCron(schedule);
  const zone =
    schedule.timezoneOffsetMinutes === undefined
      ? language === "zh"
        ? "本地时间"
        : "local time"
      : formatPerkOffset(schedule.timezoneOffsetMinutes);
  const note =
    language === "zh"
      ? `建议领取时间（cron，${zone}）：${cron}。仅供参考，不要自行创建定时任务。`
      : `Suggested claim schedule (cron, ${zone}): ${cron}. For reference only. Do not create another task.`;
  return {
    key,
    environmentId: project.environmentId,
    projectId: project.projectId,
    title: perkText(perk.definition, language).name,
    prompt: [renderPerkPrompt(perk, language), cron && note].filter(Boolean).join("\n\n"),
    modelSelection: null,
  };
}
