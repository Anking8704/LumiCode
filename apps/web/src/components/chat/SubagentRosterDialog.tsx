import {
  SUBAGENT_PURPOSE_LIMIT,
  SUBAGENT_ROSTER_LIMIT,
  type EnvironmentId,
  type ModelSelection,
  type ProviderOptionSelection,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ChevronDownIcon, NetworkIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getAppModelOptionsForInstance } from "../../modelSelection";
import {
  isProviderInstancePickerReady,
  providerInstanceEntriesFor,
  resolveDefaultProviderModelSelection,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Switch } from "../ui/switch";
import { IndependentReviewDialog } from "./IndependentReviewDialog";
import { CrossModelRules } from "./CrossModelRules";
import type { ComposerControlsBar } from "./ComposerControlsBar";
import { effortChoices } from "./composerEffort";
import {
  collaborationKey,
  effortAvailable,
  reasoningDescriptor,
  rosterKey,
  rosterModelReady,
  SavedRoster,
  type SavedAgent,
} from "./subagentRoster";

type Props = Pick<
  ComponentProps<typeof ComposerControlsBar>,
  "environmentId" | "providerInstanceEntries" | "modelOptionsByInstance"
> & {
  selectedModelSelection: ModelSelection | null;
  settingsView?: boolean;
  readOnly?: boolean;
  projectId?: string | null;
  cwd?: string | null;
  threadRef?: ComponentProps<typeof ComposerControlsBar>["routeThreadRef"] | null;
};

const modelKey = (instance: string, model: string) => JSON.stringify([instance, model]);
const effortKey = (effort: SavedAgent["effort"]) =>
  JSON.stringify(effort ? [effort.id, effort.value] : null);

function effortRows(
  provider: ProviderInstanceEntry,
  model: string,
  labels: { on: string; off: string },
) {
  const descriptor = reasoningDescriptor(provider, model);
  return descriptor
    ? effortChoices(descriptor, null, labels).map(({ id, label, value }) => ({
        id,
        label,
        effort: { id: descriptor.id, value },
      }))
    : [];
}

function EffortPicker({
  provider,
  agent,
  saved,
  onChange,
  onAdd,
}: {
  provider: ProviderInstanceEntry;
  agent: SavedAgent;
  saved: typeof SavedRoster.Type;
  onChange: (effort: ProviderOptionSelection | undefined) => void;
  onAdd?: (effort: ProviderOptionSelection | undefined) => void;
}) {
  const gt = useGT();
  const levels = effortRows(provider, agent.model, {
    on: gt({ context: "option state" })`On`,
    off: gt({ context: "option state" })`Off`,
  });
  if (!levels.length && !agent.effort) return null;
  const used = new Set(
    saved
      .filter(
        (row) => row.providerInstanceId === agent.providerInstanceId && row.model === agent.model,
      )
      .map((row) => effortKey(row.effort)),
  );
  const choices = [...levels, { id: "", label: gt`Default`, effort: undefined }];
  const selected = choices.find((level) => effortKey(level.effort) === effortKey(agent.effort));
  const remaining = choices.filter((level) => !used.has(effortKey(level.effort)));
  return (
    <>
      <Select
        value={selected?.id ?? null}
        onValueChange={(id) => {
          const choice = remaining.find((level) => level.id === id);
          if (choice) onChange(choice.effort);
        }}
      >
        <SelectTrigger size="compact" variant="ghost" aria-label={gt`Reasoning effort`}>
          <SelectValue>{selected?.label ?? gt`Unavailable`}</SelectValue>
        </SelectTrigger>
        <SelectPopup align="end">
          {choices.map((level) => (
            <SelectItem
              key={level.id}
              value={level.id}
              disabled={level !== selected && used.has(effortKey(level.effort))}
            >
              {level.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      {onAdd && remaining.length > 0 && saved.length < SUBAGENT_ROSTER_LIMIT ? (
        <Menu>
          <MenuTrigger render={<Button type="button" size="xs" variant="outline" />}>
            <PlusIcon aria-hidden />
            {gt`Add level`}
          </MenuTrigger>
          <MenuPopup align="end">
            {remaining.map((level) => (
              <MenuItem key={level.id} onClick={() => onAdd(level.effort)}>
                {level.label}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </>
  );
}

function PurposeInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const gt = useGT();
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs text-muted-foreground">
      {gt`Primary responsibility`}
      <Input
        value={value}
        maxLength={SUBAGENT_PURPOSE_LIMIT}
        onChange={(event) => onChange(event.currentTarget.value)}
        placeholder={gt`For example, UI design, final review, or feature development and unit tests`}
      />
    </label>
  );
}

type RosterProps = Props & {
  saved: typeof SavedRoster.Type;
  setSaved: (next: typeof SavedRoster.Type) => void;
};

function AddAgent({
  providerInstanceEntries,
  modelOptionsByInstance,
  selectedModelSelection,
  saved,
  setSaved,
}: RosterProps) {
  const gt = useGT();
  const [draft, setDraft] = useState<SavedAgent | null>(null);
  const used = new Map<string, Set<string>>();
  for (const agent of saved) {
    const key = modelKey(agent.providerInstanceId, agent.model);
    const levels = used.get(key) ?? new Set<string>();
    levels.add(effortKey(agent.effort));
    used.set(key, levels);
  }
  const labels = {
    on: gt({ context: "option state" })`On`,
    off: gt({ context: "option state" })`Off`,
  };
  const choices = providerInstanceEntries
    .filter(isProviderInstancePickerReady)
    .flatMap((provider) =>
      (modelOptionsByInstance.get(provider.instanceId) ?? []).flatMap((model) => {
        const key = modelKey(provider.instanceId, model.slug);
        if (!rosterModelReady(provider, model)) return [];
        const taken = used.get(key);
        const next =
          taken &&
          effortRows(provider, model.slug, labels).find(
            (level) => !taken.has(effortKey(level.effort)),
          );
        if (taken?.has(effortKey(undefined)) && !next) return [];
        return [
          {
            key,
            provider,
            model,
            next: next?.effort,
            label: provider.displayName + " · " + model.name,
          },
        ];
      }),
    );
  const currentKey = selectedModelSelection
    ? modelKey(selectedModelSelection.instanceId, selectedModelSelection.model)
    : null;
  const selectedKey = draft ? modelKey(draft.providerInstanceId, draft.model) : currentKey;
  const choice =
    choices.find((item) => item.key === selectedKey) ?? (draft ? undefined : choices[0]);
  const makeDraft = (item: (typeof choices)[number]): SavedAgent => {
    const { provider, model } = item;
    const descriptor = reasoningDescriptor(provider, model.slug);
    const effort =
      item.key === currentKey
        ? selectedModelSelection?.options?.find((option) => option.id === descriptor?.id)
        : undefined;
    const agent = {
      providerInstanceId: provider.instanceId,
      model: model.slug,
      enabled: true,
      purpose: draft?.purpose ?? "",
      effort,
    };
    return effortAvailable(agent, provider) && !used.get(item.key)?.has(effortKey(effort))
      ? agent
      : { ...agent, effort: item.next };
  };
  const agent =
    choice &&
    (!draft || used.get(choice.key)?.has(effortKey(draft.effort)) ? makeDraft(choice) : draft);
  if (saved.length >= SUBAGENT_ROSTER_LIMIT || !choices.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {saved.length >= SUBAGENT_ROSTER_LIMIT
          ? gt`Remove a subagent to add another.`
          : saved.length
            ? gt`No other models are available.`
            : gt`Connect a provider to add a subagent.`}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-[1_1_13rem]">
          <Select
            value={choice?.key ?? null}
            onValueChange={(key) => {
              const next = choices.find((item) => item.key === key);
              if (next) setDraft(makeDraft(next));
            }}
          >
            <SelectTrigger aria-label={gt`Model`}>
              <SelectValue placeholder={gt`Choose a model`}>{choice?.label}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false} className="max-w-[calc(100vw-3rem)]">
              {choices.map((item) => (
                <SelectItem key={item.key} value={item.key}>
                  <span className="block truncate">{item.label}</span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        {choice && agent && (
          <EffortPicker
            provider={choice.provider}
            agent={agent}
            saved={saved}
            onChange={(effort) => setDraft({ ...agent, effort })}
          />
        )}
      </div>
      {agent && (
        <PurposeInput
          value={agent.purpose}
          onChange={(purpose) => setDraft({ ...agent, purpose })}
        />
      )}
      <div className="flex justify-end">
        <Button
          type="button"
          disabled={!choice || !agent || !effortAvailable(agent, choice.provider)}
          onClick={() => {
            if (!choice || !agent) return;
            setSaved([agent, ...saved]);
            setDraft(null);
          }}
        >
          <PlusIcon />
          {choice?.key === currentKey ? gt`Add current model` : gt`Add subagent`}
        </Button>
      </div>
    </div>
  );
}

export function SubagentSettings({
  environmentId,
  readOnly = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly readOnly?: boolean;
}) {
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const selection = resolveDefaultProviderModelSelection(providers, settings.defaultModelSelection);
  const options = new Map(
    entries.map((entry) => [
      entry.instanceId,
      getAppModelOptionsForInstance(
        settings,
        entry,
        selection?.instanceId === entry.instanceId ? selection.model : null,
      ),
    ]),
  );
  return (
    <SubagentRoster
      settingsView
      readOnly={readOnly}
      environmentId={environmentId}
      providerInstanceEntries={entries}
      modelOptionsByInstance={options}
      selectedModelSelection={selection}
    />
  );
}

export function SubagentRoster(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useLocalStorage(rosterKey(props.environmentId), [], SavedRoster);
  const [collaboration, setCollaboration] = useLocalStorage(
    collaborationKey(props.environmentId),
    false,
    Schema.Boolean,
  );
  const title = gt`Subagent roster`;
  const toggleLabel = gt`Multi-agent collaboration`;
  const hint = collaboration
    ? gt`Collaboration is on. Click to work with the main agent only.`
    : gt`Enable collaboration so the main agent can delegate parts of a task.`;
  const rows = saved.map((agent) => {
    const provider = props.providerInstanceEntries.find(
      (entry) => entry.instanceId === agent.providerInstanceId,
    );
    const model = props.modelOptionsByInstance
      .get(agent.providerInstanceId)
      ?.find((item) => item.slug === agent.model);
    const available =
      provider &&
      model &&
      isProviderInstancePickerReady(provider) &&
      rosterModelReady(provider, model);
    return {
      agent,
      provider,
      model,
      available,
      ready: available && effortAvailable(agent, provider),
    };
  });
  const count = rows.filter(({ agent, ready }) => agent.enabled && ready).length;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {props.settingsView ? (
        <div className="flex w-full min-w-0 flex-wrap items-center gap-3">
          <label className="flex min-w-0 flex-[1_1_12rem] cursor-pointer items-center gap-3 has-disabled:cursor-default">
            <Switch
              checked={collaboration}
              disabled={props.readOnly}
              onCheckedChange={setCollaboration}
              aria-label={toggleLabel}
            />
            <span className="min-w-32 text-sm font-medium">
              {toggleLabel}
              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                {gt`The main agent can split up complex tasks. Subagents may use additional credits.`}
              </span>
            </span>
          </label>
          <DialogTrigger
            disabled={props.readOnly}
            render={<Button type="button" variant="outline" size="sm-multiline" />}
          >
            <NetworkIcon />
            {title}
            {count > 0 && <span className="tabular-nums">{count}</span>}
          </DialogTrigger>
        </div>
      ) : (
        <div
          className="inline-flex shrink-0 items-center rounded-lg border border-border bg-background/40 text-muted-foreground data-[enabled=true]:border-primary/35 data-[enabled=true]:bg-primary/10 data-[enabled=true]:text-primary"
          data-subagent-roster=""
          data-enabled={collaboration}
        >
          <SharedTooltipTrigger
            label={hint}
            render={
              <button
                type="button"
                aria-label={toggleLabel}
                aria-pressed={collaboration}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-s-lg px-1.5 text-xs font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:h-6.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => setCollaboration(!collaboration)}
              />
            }
          >
            <NetworkIcon className="size-4" aria-hidden />
            <span className="hidden max-w-16 truncate @min-[418px]/composer-actions:inline">{gt`Team`}</span>
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={title}
            render={
              <DialogTrigger
                aria-label={title}
                render={
                  <button
                    type="button"
                    className="inline-flex h-7 min-w-6 shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-e-lg px-1 text-xs font-semibold tabular-nums hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:h-6.5"
                  />
                }
              />
            }
          >
            {count > 0 && <span aria-hidden>{count}</span>}
            <ChevronDownIcon className="size-3.5" aria-hidden />
          </SharedTooltipTrigger>
        </div>
      )}
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{gt`When collaboration is on, enabled models and their roles are sent with each message. With no available models listed, the main agent can choose a helper.`}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {props.threadRef && (
            <div className="mb-3">
              <IndependentReviewDialog
                threadRef={props.threadRef}
                onStarted={() => setOpen(false)}
              />
            </div>
          )}
          <label className="mb-4 flex cursor-pointer items-center justify-between gap-3 border-b pb-3 text-sm font-medium">
            {toggleLabel}
            <Switch
              checked={collaboration}
              onCheckedChange={setCollaboration}
              aria-label={toggleLabel}
            />
          </label>
          <AddAgent key={props.environmentId} {...props} saved={saved} setSaved={setSaved} />
          {rows.length > 0 && (
            <ul className="divide-y border-t">
              {rows.map(({ agent, provider, model, available, ready }, index) => {
                const name = model?.name ?? agent.model;
                const label =
                  name + " · " + (agent.effort ? String(agent.effort.value) : gt`Default`);
                const update = (change: Partial<SavedAgent>) =>
                  setSaved(saved.map((row) => (row === agent ? { ...row, ...change } : row)));
                return (
                  <li
                    key={modelKey(agent.providerInstanceId, agent.model) + effortKey(agent.effort)}
                    className="space-y-2 py-4 last:pb-0"
                  >
                    <div className="flex items-center gap-2">
                      <Switch
                        aria-label={gt`Enable ${{ name: label }}`}
                        checked={agent.enabled}
                        onCheckedChange={(enabled) => update({ enabled })}
                      />
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                        <Badge variant="secondary" size="sm">
                          <span className="max-w-32 truncate">
                            {provider?.displayName ?? agent.providerInstanceId}
                          </span>
                        </Badge>
                        <span className="min-w-0 text-sm font-medium wrap-anywhere">{name}</span>
                      </div>
                      {available && provider && (
                        <EffortPicker
                          provider={provider}
                          agent={agent}
                          saved={saved}
                          onChange={(effort) => update({ effort })}
                          onAdd={(effort) =>
                            setSaved([
                              ...saved.slice(0, index + 1),
                              { ...agent, effort, enabled: true, purpose: "" },
                              ...saved.slice(index + 1),
                            ])
                          }
                        />
                      )}
                      <Button
                        type="button"
                        variant="ghost-destructive"
                        size="icon-sm"
                        aria-label={gt`Remove ${{ name: label }}`}
                        onClick={() => setSaved(saved.filter((row) => row !== agent))}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                    {!ready && (
                      <p className="text-xs text-warning-foreground">{gt`This model or effort is unavailable. It will be skipped until available again.`}</p>
                    )}
                    <PurposeInput
                      value={agent.purpose}
                      onChange={(purpose) => update({ purpose })}
                    />
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-4 border-t pt-4">
            <CrossModelRules
              environmentId={props.environmentId}
              projectId={props.projectId ?? null}
              cwd={props.cwd ?? null}
              settings={props.settingsView ?? false}
            />
          </div>
        </DialogPanel>
        <DialogFooter>
          <div className="me-auto self-center text-xs text-muted-foreground">{gt`Saved on this device for this environment`}</div>
          <DialogClose render={<Button type="button" variant="outline" />}>{gt`Done`}</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
