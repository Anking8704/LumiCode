import {
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import {
  type EnvironmentId,
  type ModelSelection,
  SUBAGENT_ROSTER_LIMIT,
  SubagentRosterEntry,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { readLocalStorageValue } from "../../hooks/useLocalStorage";
import { getAppModelOptionsForInstance, type AppModelOption } from "../../modelSelection";
import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";
import { getProviderModelCapabilities } from "../../providerModels";

export const rosterKey = (environmentId: EnvironmentId) =>
  `lumicode.subagent-roster.v1.${environmentId}`;
export const collaborationKey = (environmentId: EnvironmentId) =>
  `lumicode.agent-collaboration.v1.${environmentId}`;
export const SavedRoster = Schema.Array(
  Schema.Struct({
    ...SubagentRosterEntry.fields,
    enabled: Schema.Boolean,
  }),
).check(Schema.isMaxLength(SUBAGENT_ROSTER_LIMIT));
export type SavedAgent = (typeof SavedRoster.Type)[number];

export function rosterModelReady(provider: ProviderInstanceEntry, option: AppModelOption) {
  return (
    !option.isUnavailable &&
    !provider.snapshot.subProviders?.some(
      (sub) => sub.name === option.subProvider && sub.unavailableReason !== undefined,
    )
  );
}

export function reasoningDescriptor(provider: ProviderInstanceEntry, model: string) {
  return getProviderModelCapabilities(
    provider.models,
    model,
    provider.driverKind,
  ).optionDescriptors?.find(isReasoningControl);
}

export function effortAvailable(agent: SubagentRosterEntry, provider: ProviderInstanceEntry) {
  const { effort } = agent;
  if (!effort) return true;
  const descriptor = reasoningDescriptor(provider, agent.model);
  return (
    descriptor?.id === effort.id &&
    (descriptor.type === "boolean"
      ? typeof effort.value === "boolean"
      : selectableProviderOptionChoices(descriptor).some((choice) => choice.id === effort.value))
  );
}

export function readAgentCollaboration(
  environmentId: EnvironmentId,
  providers: readonly ProviderInstanceEntry[],
  settings: UnifiedSettings,
  selected: ModelSelection,
) {
  const enabled = readLocalStorageValue(
    collaborationKey(environmentId),
    null,
    Schema.NullOr(Schema.Boolean),
  );
  if (enabled === null) return {};
  if (!enabled) return { agentCollaboration: false };
  const models = new Map<ProviderInstanceEntry, readonly AppModelOption[]>();
  const subagentRoster = readLocalStorageValue(rosterKey(environmentId), [], SavedRoster).flatMap(
    ({ enabled, ...agent }) => {
      if (!enabled) return [];
      const provider = providers.find((entry) => entry.instanceId === agent.providerInstanceId);
      if (
        !provider ||
        !isProviderInstancePickerReady(provider) ||
        !effortAvailable(agent, provider)
      )
        return [];
      let options = models.get(provider);
      if (!options) {
        options = getAppModelOptionsForInstance(
          settings,
          provider,
          provider.instanceId === selected.instanceId ? selected.model : null,
          { keepHiddenSelection: true },
        );
        models.set(provider, options);
      }
      const ready = options.some(
        (option) => option.slug === agent.model && rosterModelReady(provider, option),
      );
      return ready ? [{ ...agent, purpose: agent.purpose.trim() }] : [];
    },
  );
  return { agentCollaboration: true, subagentRoster };
}
