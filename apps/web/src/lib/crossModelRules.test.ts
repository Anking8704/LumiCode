import { expect, it } from "vite-plus/test";
import { USER_RULES_LIMIT, USER_RULE_TEXT_LIMIT } from "@t3tools/contracts";
import { writeLocalStorageValue, removeLocalStorageItem } from "../hooks/useLocalStorage";
import { resolveActiveUserRules, rulesKey, SavedRules, type SavedRule } from "./crossModelRules";
import { buildMessageContext } from "./composerContextRecords";

function makeRule(text: string, extra: Partial<SavedRule> = {}): SavedRule {
  return { id: text, scope: "global", enabled: true, createdAt: "2026-12-29", text, ...extra };
}

it("persists scoped rules per environment and prefers a more specific duplicate", () => {
  const environmentId = "rule-test";
  const key = rulesKey(environmentId);
  const target = { environmentId, projectId: "web", cwd: "R:/work/App" };
  const rules = [
    makeRule("Always test"),
    makeRule("disabled", { enabled: false }),
    makeRule("wrong project", { scope: "project", projectId: "other" }),
    makeRule("lint", { scope: "project", projectId: "web" }),
    makeRule("Other directory", { scope: "directory", cwd: "R:/work/app2" }),
    makeRule(" Always test ", { scope: "directory", cwd: "r:\\work\\app\\" }),
    makeRule("short summary"),
  ];
  try {
    writeLocalStorageValue(key, rules, [], SavedRules);
    expect(resolveActiveUserRules(target)).toEqual([
      { scope: "directory", text: "Always test" },
      { scope: "project", text: "lint" },
      { scope: "global", text: "short summary" },
    ]);
    expect(resolveActiveUserRules({ ...target, environmentId: "remote" })).toEqual([]);
  } finally {
    removeLocalStorageItem(key);
  }
});
it("bounds the payload after filtering, omits empty context and keeps rules without attachments", () => {
  const rules = Array.from({ length: 40 }, (_, i) => makeRule(String(i) + "a".repeat(620)));
  const active = resolveActiveUserRules({
    rules: [makeRule("  "), ...rules, makeRule("priority", { scope: "project", projectId: "p" })],
    projectId: "p",
  });
  expect(active).toHaveLength(USER_RULES_LIMIT);
  expect(active[0]?.text).toBe("priority");
  expect(active[1]?.text.length).toBe(USER_RULE_TEXT_LIMIT);
  const empty = { terminalContexts: [], reviewComments: [], previewAnnotations: [] };
  expect(buildMessageContext({ ...empty, userRules: [] })).toBeUndefined();
  expect(buildMessageContext({ ...empty, userRules: active })).toEqual({
    version: 1,
    records: [],
    userRules: active,
  });
});
