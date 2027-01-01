import { describe, expect, it } from "vite-plus/test";
import {
  BUILTIN_PROVIDER_PERKS,
  buildPerkAutomationPrompt,
  customPerkToDefinition,
  getCycleWindowStart,
  getNextCycleResetAt,
  isPerkClaimedInCurrentCycle,
  isPerkDueForReminder,
  isSafeHttpsPerkUrl,
  resolveProviderPerk,
  toPerkCronExpression,
} from "./providerPerks.ts";

describe("providerPerks", () => {
  it("exposes valid HTTPS URLs for all built-in web portals", () => {
    expect(BUILTIN_PROVIDER_PERKS.length).toBeGreaterThanOrEqual(12);
    for (const perk of BUILTIN_PROVIDER_PERKS) {
      if (perk.webUrl !== null) {
        expect(isSafeHttpsPerkUrl(perk.webUrl)).toBe(perk.webUrl);
      }
    }
  });

  it("rejects non-HTTPS, credential-bearing, and malformed portal URLs", () => {
    expect(isSafeHttpsPerkUrl("https://www.codebuddy.cn/profile/usage")).toBe(
      "https://www.codebuddy.cn/profile/usage",
    );
    expect(isSafeHttpsPerkUrl("http://example.com")).toBeNull();
    expect(isSafeHttpsPerkUrl("javascript:alert(1)")).toBeNull();
    expect(isSafeHttpsPerkUrl("file:///C:/Windows/win.ini")).toBeNull();
    expect(isSafeHttpsPerkUrl("https://user:pass@example.com/")).toBeNull();
    expect(isSafeHttpsPerkUrl("   ")).toBeNull();
  });

  it("computes daily UTC+8 reset windows accurately before and after 10:00", () => {
    // Qoder daily reset: 10:05 UTC+8
    const schedule = {
      kind: "daily" as const,
      resetHour: 10,
      resetMinute: 5,
      timezoneOffsetMinutes: 480,
    };
    const beforeReset = Date.UTC(2027, 0, 2, 1, 50, 0); // 09:50 UTC+8 on Jan 2
    const afterReset = Date.UTC(2027, 0, 2, 2, 10, 0); // 10:10 UTC+8 on Jan 2
    const jan1Window = Date.UTC(2027, 0, 1, 2, 5, 0); // 10:05 UTC+8 on Jan 1
    const jan2Window = Date.UTC(2027, 0, 2, 2, 5, 0); // 10:05 UTC+8 on Jan 2
    const jan3Window = Date.UTC(2027, 0, 3, 2, 5, 0); // 10:05 UTC+8 on Jan 3

    expect(getCycleWindowStart(schedule, beforeReset)).toBe(jan1Window);
    expect(getNextCycleResetAt(schedule, beforeReset)).toBe(jan2Window);
    expect(getCycleWindowStart(schedule, afterReset)).toBe(jan2Window);
    expect(getNextCycleResetAt(schedule, afterReset)).toBe(jan3Window);

    // Claimed on Jan 1 at 11:00 UTC+8 -> still valid at Jan 2 09:50 UTC+8, due again at Jan 2 10:10 UTC+8
    const claimedJan1 = Date.UTC(2027, 0, 1, 3, 0, 0);
    expect(isPerkClaimedInCurrentCycle(schedule, claimedJan1, beforeReset)).toBe(true);
    expect(isPerkDueForReminder(schedule, true, claimedJan1, beforeReset)).toBe(false);
    expect(isPerkClaimedInCurrentCycle(schedule, claimedJan1, afterReset)).toBe(false);
    expect(isPerkDueForReminder(schedule, true, claimedJan1, afterReset)).toBe(true);
  });

  it("computes weekly and monthly windows and cron expressions cleanly", () => {
    const weekly = {
      kind: "weekly" as const,
      resetHour: 10,
      resetMinute: 15,
      resetWeekday: 1, // Monday
      timezoneOffsetMinutes: 0,
    };
    // 2027-01-04 is Monday
    const monAfter = Date.UTC(2027, 0, 4, 12, 0, 0);
    const monBefore = Date.UTC(2027, 0, 4, 9, 0, 0);
    expect(getCycleWindowStart(weekly, monAfter)).toBe(Date.UTC(2027, 0, 4, 10, 15, 0));
    expect(getCycleWindowStart(weekly, monBefore)).toBe(Date.UTC(2026, 11, 28, 10, 15, 0));
    expect(toPerkCronExpression(weekly)).toBe("15 10 * * 1");

    const monthly = {
      kind: "monthly" as const,
      resetHour: 8,
      resetMinute: 0,
      resetDayOfMonth: 1,
      timezoneOffsetMinutes: 0,
    };
    expect(toPerkCronExpression(monthly)).toBe("0 8 1 * *");
    expect(getCycleWindowStart(monthly, Date.UTC(2027, 1, 1, 7, 59, 0))).toBe(
      Date.UTC(2027, 0, 1, 8, 0, 0),
    );
  });

  it("renders customizable automation SOP prompts with client path, guardrails, and close preference", () => {
    const workbuddy = BUILTIN_PROVIDER_PERKS.find((item) => item.id === "workbuddy-daily")!;
    const rendered = buildPerkAutomationPrompt(workbuddy, {
      clientPath: "C:\\Apps\\WorkBuddy\\WorkBuddy.exe",
      closeClientAfterClaim: true,
      locale: "zh",
    });
    expect(rendered).toContain("C:\\Apps\\WorkBuddy\\WorkBuddy.exe");
    expect(rendered).toContain("lumi_host_resources_check");
    expect(rendered).toContain("关闭该客户端");

    const custom = buildPerkAutomationPrompt(workbuddy, {
      clientPath: "D:\\WorkBuddy.exe",
      customPrompt: "打开 {{clientPath}} 然后 {{closeInstruction}}",
      closeClientAfterClaim: false,
      locale: "zh",
    });
    expect(custom).toBe("打开 D:\\WorkBuddy.exe 然后 领取完成后保持客户端开启即可。");
  });

  it("resolves user overrides and custom provider perks cleanly", () => {
    const customDef = customPerkToDefinition({
      id: "custom-trae",
      name: "Trae 每日福利",
      vendor: "ByteDance",
      mode: "hybrid",
      rewardSummary: "每日签到积分",
      claimGuide: "打开客户端点击右上角活动入口",
      webUrl: "https://trae.cn",
      desktopClientPath: "C:\\Programs\\Trae\\Trae.exe",
      desktopClientName: "Trae",
      schedule: { kind: "daily", resetHour: 9, resetMinute: 0 },
      closeClientAfterClaim: true,
    });
    const now = new Date(2027, 0, 5, 11, 0, 0).getTime();
    const resolved = resolveProviderPerk(
      customDef,
      {
        reminderEnabled: true,
        customClientPath: "C:\\Programs\\Trae\\Trae.exe",
        claimedAt: null,
      },
      null,
      now,
    );
    expect(resolved.effectiveWebUrl).toBe("https://trae.cn/");
    expect(resolved.effectiveClientPath).toBe("C:\\Programs\\Trae\\Trae.exe");
    expect(resolved.dueForReminder).toBe(true);
    expect(resolved.claimedInCurrentCycle).toBe(false);
  });
});
