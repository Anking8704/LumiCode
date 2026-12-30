import {
  USER_RULES_LIMIT,
  USER_RULE_TEXT_LIMIT,
  UserRuleScope,
  type UserRuleEntry,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { readLocalStorageValue } from "../hooks/useLocalStorage";

export const SavedRules = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    scope: UserRuleScope,
    projectId: Schema.optional(Schema.String),
    cwd: Schema.optional(Schema.String),
    text: Schema.String,
    enabled: Schema.Boolean,
    createdAt: Schema.String,
  }),
);
export type SavedRule = (typeof SavedRules.Type)[number];
export type RuleTarget = { environmentId: string; projectId?: string | null; cwd?: string | null };
export const rulesKey = (environmentId: string) => `lumicode.user-rules.v1.${environmentId}`;
export const ruleScopes = ["directory", "project", "global"] as const;
export function trimRule(text: string) {
  return text
    .trim()
    .slice(0, USER_RULE_TEXT_LIMIT)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
}

function pathKey(path: string) {
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(path);
  const normalized = windows ? path.toLowerCase().replaceAll("\\", "/") : path;
  return normalized.replace(/\/+$/, "") || "/";
}

export function resolveActiveUserRules({
  environmentId = "",
  projectId,
  cwd,
  rules = readLocalStorageValue(rulesKey(environmentId), [], SavedRules),
}: Omit<RuleTarget, "environmentId"> & {
  environmentId?: string;
  rules?: readonly SavedRule[];
}): UserRuleEntry[] {
  const active: UserRuleEntry[] = [];
  const seen = new Set<string>();
  for (const scope of ruleScopes) {
    for (const rule of rules) {
      if (!rule.enabled || rule.scope !== scope) continue;
      if (scope === "directory" && (!cwd || !rule.cwd || pathKey(rule.cwd) !== pathKey(cwd)))
        continue;
      if (scope === "project" && (!projectId || rule.projectId !== projectId)) continue;
      const text = trimRule(rule.text);
      if (!text || seen.has(text)) continue;
      active.push({ scope, text });
      seen.add(text);
      if (active.length === USER_RULES_LIMIT) return active;
    }
  }
  return active;
}
