import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, useLocalStorage } from "../../hooks/useLocalStorage";
import type { ProviderPerksState } from "./providerPerks.logic";

export {
  closeProviderPerksDialog,
  openProviderPerksDialog,
  useProviderPerksDialog,
} from "./providerPerksDialog";

const Schedule = Schema.Struct({
  kind: Schema.Literals(["daily", "weekly", "monthly", "manual"]),
  resetHour: Schema.Number,
  resetMinute: Schema.Number,
  resetWeekday: Schema.optional(Schema.Number),
  resetDayOfMonth: Schema.optional(Schema.Number),
  timezoneOffsetMinutes: Schema.optional(Schema.Number),
});

const Config = Schema.Struct({
  reminderEnabled: Schema.optional(Schema.Boolean),
  customWebUrl: Schema.optional(Schema.NullOr(Schema.String)),
  customClientPath: Schema.optional(Schema.NullOr(Schema.String)),
  schedule: Schema.optional(Schedule),
  claimedAt: Schema.optional(Schema.NullOr(Schema.Number)),
  automationPrompt: Schema.optional(Schema.NullOr(Schema.String)),
  closeClientAfterClaim: Schema.optional(Schema.Boolean),
  hidden: Schema.optional(Schema.Boolean),
});

const CustomPerk = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  vendor: Schema.String,
  mode: Schema.Literals(["web", "desktop-client", "hybrid"]),
  rewardSummary: Schema.String,
  claimGuide: Schema.String,
  webUrl: Schema.NullOr(Schema.String),
  desktopClientPath: Schema.NullOr(Schema.String),
  desktopClientName: Schema.NullOr(Schema.String),
  schedule: Schedule,
  automationPrompt: Schema.optional(Schema.NullOr(Schema.String)),
  closeClientAfterClaim: Schema.optional(Schema.Boolean),
});

export const ProviderPerksStorage = Schema.Struct({
  configs: Schema.Record(Schema.String, Config),
  customPerks: Schema.Array(CustomPerk),
});

const STORAGE_KEY = "lumicode:provider-perks:v1";
const EMPTY: ProviderPerksState = { configs: {}, customPerks: [] };
const decodeStorage = Schema.decodeUnknownOption(ProviderPerksStorage);
const decodeConfig = Schema.decodeUnknownOption(Config);
const decodeCustomPerk = Schema.decodeUnknownOption(CustomPerk);
const sameState = Schema.toEquivalence(ProviderPerksStorage);

/**
 * Recovers state from serialized localStorage data, salvaging any valid config or custom perk
 * entries when unrelated records are corrupted so broken data never permanently blocks writes.
 */
export function recoverProviderPerksStorage(raw: string | null): ProviderPerksState {
  if (raw === null) return EMPTY;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY;
  }
  const exact = decodeStorage(parsed);
  if (Option.isSome(exact)) return exact.value;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return EMPTY;
  }
  const record = parsed as { configs?: unknown; customPerks?: unknown };
  const configs: Record<string, typeof Config.Type> = {};
  if (
    typeof record.configs === "object" &&
    record.configs !== null &&
    !Array.isArray(record.configs)
  ) {
    for (const [key, value] of Object.entries(record.configs)) {
      const decoded = decodeConfig(value);
      if (Option.isSome(decoded)) configs[key] = decoded.value;
    }
  }
  const customPerks: Array<typeof CustomPerk.Type> = [];
  if (Array.isArray(record.customPerks)) {
    for (const item of record.customPerks) {
      const decoded = decodeCustomPerk(item);
      if (Option.isSome(decoded)) customPerks.push(decoded.value);
    }
  }
  return { configs, customPerks };
}

export function useProviderPerks() {
  const [saved, setSaved] = useLocalStorage(STORAGE_KEY, EMPTY, ProviderPerksStorage);

  function persist(change: (latest: ProviderPerksState) => ProviderPerksState) {
    try {
      // Read raw storage first so storage access denials (e.g. SecurityError) fail closed
      // without overwriting existing data, while corrupted JSON/entries recover cleanly.
      const raw = typeof window === "undefined" ? null : window.localStorage.getItem(STORAGE_KEY);
      const next = change(recoverProviderPerksStorage(raw));
      setSaved(next);
      // The storage hook reports write failures to the console, so verify before dismissing a draft.
      const actual = getLocalStorageItem(STORAGE_KEY, ProviderPerksStorage);
      return actual !== null && sameState(next, actual);
    } catch {
      return false;
    }
  }

  return [saved, persist] as const;
}
