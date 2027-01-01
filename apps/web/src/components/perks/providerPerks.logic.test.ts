import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { BUILTIN_PROVIDER_PERKS, isSafeHttpsPerkUrl } from "@t3tools/shared/providerPerks";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { PlaybookLibrary, renderPlaybook } from "../playbooks/playbooks.logic";
import {
  countDueProviderPerks,
  createPerkDraft,
  createPlaybookFromPerk,
  createScheduleSeedFromPerk,
  deleteCustomPerk,
  filterProviderPerks,
  formatPerkCountdown,
  formatPerkResetAt,
  perkText,
  previewPerkDraft,
  providerPerkHints,
  renderPerkPrompt,
  resolveProviderPerks,
  savePerkDraft,
  suggestedPerkCron,
  updatePerkStatus,
  validatePerkDraft,
  type HubPerk,
  type PerkDraft,
  type ProviderPerksState,
} from "./providerPerks.logic";
import { ProviderPerksStorage, recoverProviderPerksStorage } from "./providerPerksStore";

const empty: ProviderPerksState = { configs: {}, customPerks: [] };
const qoder = "qoder-daily";
const workbuddy = "workbuddy-daily";
const reset = Date.UTC(2027, 0, 1, 2, 5);
const project = { environmentId: EnvironmentId.make("local"), projectId: ProjectId.make("repo") };
const detected = [{ id: "workbuddy", detectedPath: "C:\\WorkBuddy.exe" }] as const;
const ids = (items: readonly HubPerk[]) => items.map((entry) => entry.definition.id);

function customDraft(): PerkDraft {
  return {
    ...createPerkDraft(empty, "custom:example"),
    custom: {
      name: "Example",
      vendor: "Example Labs",
      claimGuide: "Choose the gift",
      rewardSummary: "20 credits",
      mode: "hybrid",
      desktopClientName: null,
    },
    clientPath: "C:\\Example.exe",
    webUrl: " https://example.org/claim ",
    prompt: "{{perkName}}\n{{portalUrl}}\n{{clientPath}}\n{{claimGuide}}\n{{closeInstruction}}",
    reminderEnabled: true,
    closeClientAfterClaim: true,
    schedule: { kind: "weekly", resetHour: 11, resetMinute: 15, resetWeekday: 0 },
  };
}

describe("provider perks catalog", () => {
  it("matches renamed registry instances and copied local presets, without promoting disabled providers", () => {
    const hints = providerPerkHints(
      [
        { driver: "acpRegistry", instanceId: "personal", enabled: true },
        { driver: "acpRegistry", instanceId: "acpRegistry_deepseek_harness_2", enabled: true },
        { driver: "codex", instanceId: "codex", enabled: false },
        { driver: "claudeAgent", instanceId: "work", enabled: true },
      ],
      { personal: { config: { agentId: "kimi-code" } } },
    );
    const items = resolveProviderPerks(empty, reset, [], hints);
    expect(ids(items.filter((item) => item.configured))).toEqual([
      "claude-usage",
      "kimi-console",
      "deepseek-console",
    ]);
  });

  it("orders due reminders first, then detected and configured providers, retaining catalog order within a group", () => {
    const state = { ...empty, configs: { [qoder]: { reminderEnabled: true } } };
    const items = resolveProviderPerks(state, reset, detected, [" CLAUDEAGENT "]);
    expect(ids(items).slice(0, 4)).toEqual([qoder, workbuddy, "claude-usage", "codex-reset"]);
    expect(items[1]?.detectedClientPath).toBe("C:\\WorkBuddy.exe");
    expect(items[2]?.configured).toBe(true);
    expect(countDueProviderPerks(resolveProviderPerks(empty, reset))).toBe(0);
  });

  it("separates hidden, manual and opted-out perks from due reminders at the UTC+8 boundary", () => {
    const state: ProviderPerksState = {
      ...empty,
      configs: {
        [qoder]: { reminderEnabled: true, claimedAt: reset - 60_000 },
        [workbuddy]: { reminderEnabled: true, hidden: true },
        "codex-reset": { reminderEnabled: true },
      },
    };
    expect(countDueProviderPerks(resolveProviderPerks(state, reset - 1))).toBe(0);
    const items = resolveProviderPerks(state, reset);
    expect(countDueProviderPerks(items)).toBe(1);
    expect(ids(filterProviderPerks(items, "due"))).toEqual([qoder]);
    expect(ids(filterProviderPerks(items, "hidden"))).toEqual([workbuddy]);
    for (const filter of ["all", "web", "client", "custom"] as const) {
      expect(ids(filterProviderPerks(items, filter))).not.toContain(workbuddy);
    }
    const claimed = updatePerkStatus(state, qoder, { claimedAt: reset });
    expect(countDueProviderPerks(resolveProviderPerks(claimed, reset))).toBe(0);
    const restored = updatePerkStatus(claimed, workbuddy, { hidden: false });
    expect(ids(filterProviderPerks(resolveProviderPerks(restored, reset), "due"))).toEqual([
      workbuddy,
    ]);
  });

  it("keeps manual marks reversible without inventing a reset or cron", () => {
    const state = updatePerkStatus(empty, "codex-reset", { claimedAt: reset });
    const item = resolveProviderPerks(state, reset).find(
      (perk) => perk.definition.id === "codex-reset",
    )!;
    expect(item.claimedInCurrentCycle).toBe(true);
    expect(item.nextResetAt).toBeNull();
    expect(suggestedPerkCron(item.effectiveSchedule)).toBeNull();
    expect(createScheduleSeedFromPerk(item, "en", project, "key").prompt).not.toContain("cron");
    const undone = updatePerkStatus(state, "codex-reset", { claimedAt: null });
    expect(resolveProviderPerks(undone, reset).some((perk) => perk.claimedInCurrentCycle)).toBe(
      false,
    );
  });

  it("includes hybrid entries in both actions and excludes desktop-only entries from web results", () => {
    const draft = customDraft();
    const state = savePerkDraft(empty, draft);
    const items = resolveProviderPerks(state, reset);
    for (const filter of ["all", "client", "web", "custom", "due"] as const) {
      expect(ids(filterProviderPerks(items, filter))).toContain(draft.id);
    }
    const desktop = savePerkDraft(state, {
      ...draft,
      custom: { ...draft.custom!, mode: "desktop-client" },
    });
    const updated = resolveProviderPerks(desktop, reset);
    expect(ids(filterProviderPerks(updated, "web"))).not.toContain(draft.id);
    expect(ids(filterProviderPerks(updated, "client"))).not.toContain("claude-usage");
    expect(ids(filterProviderPerks(updated, "custom"))).toEqual([draft.id]);
    expect(updated).toHaveLength(BUILTIN_PROVIDER_PERKS.length + 1);
  });
});

describe("perk overrides and local persistence", () => {
  it("round-trips a custom perk and updates it without losing a newer claim or another entry", () => {
    const draft = customDraft();
    const state = savePerkDraft(empty, draft);
    const json = Schema.fromJsonString(ProviderPerksStorage);
    const restored = Schema.decodeSync(json)(Schema.encodeSync(json)(state));
    const loaded = createPerkDraft(restored, draft.id);
    const latest = updatePerkStatus(
      updatePerkStatus(restored, draft.id, { claimedAt: reset }),
      qoder,
      { hidden: true },
    );
    const edited = savePerkDraft(latest, { ...loaded, prompt: null });
    expect(edited.customPerks).toHaveLength(1);
    const item = filterProviderPerks(resolveProviderPerks(edited, reset), "custom")[0]!;
    expect(item.claimedAt).toBe(reset);
    expect(item.effectiveClientPath).toBe(draft.clientPath);
    expect(item.customAutomationPrompt).toBeNull();
    expect(perkText(item.definition, "en").template).toContain("{{clientTarget}}");
    expect(deleteCustomPerk(edited, draft.id)).toEqual({
      configs: { [qoder]: { hidden: true } },
      customPerks: [],
    });
    expect(deleteCustomPerk(edited, qoder)).toBe(edited);
  });

  it("restores the built-in portal, detected path and default template after clearing overrides", () => {
    const draft = {
      ...createPerkDraft(empty, qoder),
      webUrl: "https://example.org",
      clientPath: " C:\\Custom.exe ",
      prompt: "Run {{clientPath}}",
    };
    const preview = previewPerkDraft(draft, "C:\\Qoder.exe", reset);
    expect(preview.effectiveWebUrl).toBe("https://example.org/");
    expect(preview.effectiveClientPath).toBe("C:\\Custom.exe");
    const saved = savePerkDraft(empty, draft);
    const state = savePerkDraft(saved, {
      ...createPerkDraft(saved, qoder),
      webUrl: "  ",
      clientPath: "",
      prompt: null,
    });
    const item = resolveProviderPerks(state, reset, [
      { id: "qoder", detectedPath: "C:\\Qoder.exe" },
    ])[0]!;
    expect(item.effectiveWebUrl).toBe(item.definition.webUrl);
    expect(item.effectiveClientPath).toBe("C:\\Qoder.exe");
    expect(renderPerkPrompt(item, "zh")).toContain("C:\\Qoder.exe");
    expect(renderPerkPrompt(item, "zh")).toContain(item.definition.claimGuideZh);
  });

  it("rejects unsafe overrides and incomplete custom portals before saving or opening", () => {
    const draft = customDraft();
    for (const url of [
      "file:///C:/test",
      "javascript:alert(1)",
      "http://example.org",
      "https://user:pass@example.org",
      "https://ex\nample.org",
    ]) {
      expect(isSafeHttpsPerkUrl(url)).toBeNull();
      expect(validatePerkDraft({ ...draft, webUrl: url }).invalidUrl).toBe(true);
      const state = { ...empty, configs: { [qoder]: { customWebUrl: url } } };
      const item = resolveProviderPerks(state, reset).find((perk) => perk.definition.id === qoder);
      expect(item?.effectiveWebUrl).toBeNull();
    }
    expect(validatePerkDraft({ ...draft, webUrl: "" }).valid).toBe(false);
    expect(
      validatePerkDraft({ ...draft, custom: { ...draft.custom!, name: " " } }).missingName,
    ).toBe(true);
    expect(validatePerkDraft(createPerkDraft(empty, qoder)).valid).toBe(true);
  });
});

describe("claim automation", () => {
  it("renders the same complete prompt for preview, playbooks and scheduling, with safety checks", () => {
    const draft = customDraft();
    const preview = previewPerkDraft(draft, null, reset);
    const resolved = resolveProviderPerks(savePerkDraft(empty, draft), reset)[0]!;
    const prompt = renderPerkPrompt(preview, "en");
    expect(prompt).toContain(
      "Example\nhttps://example.org/claim\nC:\\Example.exe\nChoose the gift",
    );
    expect(prompt).toContain("close the client");
    expect(prompt).toContain("CAPTCHAs");
    expect(prompt).not.toContain("{{");
    const book = createPlaybookFromPerk(resolved, "en", project);
    expect(book.template).toBe(prompt);
    expect(book.id).toBe(createPlaybookFromPerk(preview, "zh", project).id);
    expect(book.id).not.toBe(
      createPlaybookFromPerk(preview, "en", {
        ...project,
        environmentId: EnvironmentId.make("other"),
      }).id,
    );
    expect(book.checks).toBe("lumi_host_resources_check");
    expect(book.project).toEqual(project);
    expect(Schema.is(PlaybookLibrary)([book])).toBe(true);
    expect(renderPlaybook(book, {})).toContain(book.rules);
    expect(createScheduleSeedFromPerk(preview, "en", project, "opaque").prompt).toContain(prompt);
    expect(suggestedPerkCron(preview.effectiveSchedule)).toBe("15 11 * * 0");
  });

  it("keeps the project, opaque key and recommended cron in the fields consumed by scheduled tasks", () => {
    const perk = previewPerkDraft(
      { ...createPerkDraft(empty, qoder), closeClientAfterClaim: false },
      "C:\\Qoder.exe",
      reset,
    );
    const seed = createScheduleSeedFromPerk(perk, "en", project, "opaque");
    expect(seed).toEqual({
      ...project,
      key: "opaque",
      title: perk.definition.nameEn,
      modelSelection: null,
      prompt: expect.stringContaining("5 10 * * *"),
    });
    expect(seed.prompt).toContain("UTC+08:00");
    expect(seed.prompt).toContain("Leave the client open");
    expect(seed.prompt).toContain("C:\\Qoder.exe");
    expect(seed.prompt).toContain("lumi_host_resources_check");
  });

  it("normalizes monthly dates and formats the next reset without a countdown for manual perks", () => {
    expect(
      validatePerkDraft({
        ...customDraft(),
        schedule: {
          kind: "monthly",
          resetHour: 9,
          resetMinute: 30,
          resetDayOfMonth: 29,
        },
      }).invalidDay,
    ).toBe(true);
    expect(
      validatePerkDraft({
        ...customDraft(),
        schedule: {
          kind: "daily",
          resetHour: 12,
          resetMinute: Number.NaN,
        },
      }).invalidTime,
    ).toBe(true);
    const perk = previewPerkDraft(
      {
        ...customDraft(),
        schedule: {
          kind: "monthly",
          resetDayOfMonth: 31,
          resetHour: 9,
          resetMinute: 30,
          timezoneOffsetMinutes: 0,
        },
      },
      null,
      reset,
    );
    expect(suggestedPerkCron(perk.effectiveSchedule)).toBe("30 9 28 * *");
    expect(perk.nextResetAt).toBe(Date.UTC(2027, 0, 28, 9, 30));
    expect(formatPerkCountdown(null, reset, "en")).toBe("");
    expect(formatPerkCountdown(reset + 1, reset, "en")).toContain("1");
    expect(formatPerkResetAt(null, "en", false)).toBe("");
    expect(formatPerkResetAt(perk.nextResetAt, "zh-CN", false)).not.toBe("");
  });

  it("recovers from corrupted storage JSON and salvages valid entries alongside malformed ones", () => {
    expect(recoverProviderPerksStorage(null)).toEqual({ configs: {}, customPerks: [] });
    expect(recoverProviderPerksStorage("{corrupted-json")).toEqual({
      configs: {},
      customPerks: [],
    });
    expect(recoverProviderPerksStorage("[]")).toEqual({ configs: {}, customPerks: [] });

    const validCustom = savePerkDraft(empty, customDraft()).customPerks[0]!;
    const partiallyCorrupt = JSON.stringify({
      configs: {
        [qoder]: { reminderEnabled: true, claimedAt: reset },
        brokenConfig: { reminderEnabled: "not-a-boolean" },
      },
      customPerks: [validCustom, { id: "bad-custom", name: 123, mode: "invalid-mode" }],
    });
    const salvaged = recoverProviderPerksStorage(partiallyCorrupt);
    expect(salvaged.configs).toEqual({ [qoder]: { reminderEnabled: true, claimedAt: reset } });
    expect(salvaged.customPerks).toEqual([validCustom]);
  });
});
