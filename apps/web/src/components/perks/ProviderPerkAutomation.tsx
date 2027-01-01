import { useNavigate } from "@tanstack/react-router";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import type { ResolvedProviderPerk } from "@t3tools/shared/providerPerks";
import { T, useGT, useLocale } from "gt-react";
import {
  BookOpenIcon,
  CalendarClockIcon,
  CheckIcon,
  CopyIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { randomUUID } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import {
  openPlaybooksStudioDialog,
  usePlaybookLibrary,
  usePlaybooksStudio,
} from "../playbooks/playbooksStore";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  createPlaybookFromPerk,
  createScheduleSeedFromPerk,
  formatPerkOffset,
  perkText,
  requiresPerkClient,
  suggestedPerkCron,
  type PerkDraft,
} from "./providerPerks.logic";
import { closeProviderPerksDialog, useProviderPerksDialog } from "./providerPerksDialog";

interface AutomationProps {
  readonly perk: ResolvedProviderPerk;
  readonly draft: PerkDraft;
  readonly environmentId: EnvironmentId | null;
  readonly preferredProject: ScopedProjectRef | null;
  readonly update: (patch: Partial<PerkDraft>) => void;
  readonly savePerk: () => boolean;
  readonly valid: boolean;
  readonly busy: boolean;
  readonly setBusy: (value: boolean) => void;
}

const variables = [
  "{{perkName}}",
  "{{clientPath}}",
  "{{clientTarget}}",
  "{{clientName}}",
  "{{portalUrl}}",
  "{{claimGuide}}",
  "{{closeInstruction}}",
];

function useClaimProjects(environmentId: EnvironmentId | null, preferred: ScopedProjectRef | null) {
  const { environments } = useEnvironments();
  const projects = useProjects().flatMap((project) => {
    const environment = environments.find((entry) => entry.environmentId === project.environmentId);
    if (project.archivedAt != null || environment?.connection.phase !== "connected") return [];
    const ref = scopeProjectRef(project.environmentId, project.id);
    return [
      {
        ref,
        key: scopedProjectKey(ref),
        label: environments.length > 1 ? `${project.title} · ${environment.label}` : project.title,
      },
    ];
  });
  const preferredKey = preferred ? scopedProjectKey(preferred) : null;
  const matches = projects.filter(
    (item) => !environmentId || item.ref.environmentId === environmentId,
  );
  const initial = matches.find((item) => item.key === preferredKey) ?? matches[0];
  const [selection, select] = useState<string | null>(initial?.key ?? null);
  const selected = projects.find((item) => item.key === (selection ?? initial?.key));
  return { projects, selected, select };
}

export function ProviderPerkAutomation({
  perk,
  draft,
  environmentId,
  preferredProject,
  update,
  savePerk,
  valid,
  busy,
  setBusy,
}: AutomationProps) {
  const gt = useGT();
  const language = useLocale().startsWith("zh") ? "zh" : "en";
  const navigate = useNavigate();
  const { projects, selected, select } = useClaimProjects(environmentId, preferredProject);
  const project = selected?.ref ?? null;
  const canSchedule = useEnvironmentScope(
    project?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const [books, saveBooks] = usePlaybookLibrary();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onCopy: () => toastManager.add({ type: "success", title: gt`Claim prompt copied` }),
    onError: () =>
      toastManager.add({ type: "error", title: gt`Copy failed. Select the text in the preview.` }),
  });
  const { definition, effectiveSchedule } = perk;
  const client = requiresPerkClient(definition) || Boolean(perk.effectiveClientPath);
  const defaultTemplate = perkText(definition, language).template;
  const cron = suggestedPerkCron(effectiveSchedule);
  const zone =
    effectiveSchedule.timezoneOffsetMinutes === undefined
      ? gt`Local time`
      : formatPerkOffset(effectiveSchedule.timezoneOffsetMinutes);
  const book = createPlaybookFromPerk(perk, language, project);
  const prompt = book.template;
  const exists = books.some((item) => item.id === book.id);

  function savePlaybook() {
    if (!valid || busy || !savePerk()) return;
    const saved = saveBooks((library) => {
      const previous = library.find((item) => item.id === book.id);
      const next = previous
        ? {
            ...previous,
            name: book.name,
            template: book.template,
            rules: book.rules,
            checks: book.checks,
          }
        : book;
      return [next, ...library.filter((item) => item.id !== book.id)];
    });
    if (!saved) {
      toastManager.add({
        type: "error",
        title: gt`Perk saved. Couldn’t save the playbook. Check local storage.`,
      });
      return;
    }
    const generation = useProviderPerksDialog.getState().generation;
    toastManager.add({
      type: "success",
      title: gt`Saved to SOP playbooks`,
      actionProps: {
        children: gt`Open playbooks`,
        onClick: () => {
          if (useProviderPerksDialog.getState().generation !== generation) return;
          closeProviderPerksDialog();
          openPlaybooksStudioDialog(project ?? {});
        },
      },
    });
  }

  async function schedule() {
    if (!project || !canSchedule || !valid || busy || !savePerk()) return;
    setBusy(true);
    const key = randomUUID();
    const seed = createScheduleSeedFromPerk(perk, language, project, key);
    usePlaybooksStudio.setState({ scheduleSeed: seed });
    try {
      await navigate({
        to: "/settings/scheduled-tasks",
        search: {
          machine: project.environmentId,
          environmentId: project.environmentId,
          playbook: key,
        },
      });
      closeProviderPerksDialog();
    } catch {
      if (usePlaybooksStudio.getState().scheduleSeed?.key === key) {
        usePlaybooksStudio.setState({ scheduleSeed: null });
      }
      setBusy(false);
      toastManager.add({
        type: "error",
        title: gt`Couldn’t open scheduled tasks. Check the project connection.`,
      });
    }
  }

  return (
    <section aria-labelledby="perk-automation" className="min-w-0 space-y-4">
      <h3 id="perk-automation" className="text-base font-semibold">
        <T>Claim automation</T>
      </h3>
      {client && (
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="perk-close-client">
            <T>Close the client after claiming to free memory</T>
          </Label>
          <Switch
            id="perk-close-client"
            checked={draft.closeClientAfterClaim}
            onCheckedChange={(checked) => update({ closeClientAfterClaim: checked })}
          />
        </div>
      )}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="perk-template">
            <T>Claim SOP template</T>
          </Label>
          <Button
            size="xs-multiline"
            variant="ghost-muted"
            disabled={draft.prompt === null}
            onClick={() => update({ prompt: null })}
          >
            <RotateCcwIcon />
            <T>Restore default template</T>
          </Button>
        </div>
        <Textarea
          id="perk-template"
          aria-describedby="perk-variables"
          rows={6}
          placeholder={gt`Leave blank to use the default template.`}
          value={draft.prompt ?? defaultTemplate}
          onChange={(event) => update({ prompt: event.target.value })}
        />
        <div
          id="perk-variables"
          className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-muted-foreground"
        >
          <span>
            <T>Variables</T>
          </span>
          {variables.map((variable) => (
            <code key={variable} className="select-all">
              {variable}
            </code>
          ))}
        </div>
        <p className="flex items-start gap-2 text-sm leading-relaxed text-muted-foreground">
          <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden />
          <T>
            The prompt tells the agent to pause for sign-in, QR scans and verification codes.
            Complete them yourself. Never bypass a CAPTCHA.
          </T>
        </p>
      </div>
      <details className="rounded-lg bg-muted/55 px-3 py-2 text-sm">
        <summary className="cursor-pointer rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
          <T>Preview final prompt</T>
        </summary>
        <p className="mt-2 leading-relaxed whitespace-pre-wrap wrap-anywhere select-text">
          {valid ? prompt : gt`Complete the required fields to preview the prompt.`}
        </p>
      </details>
      <div className="grid min-w-0 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="perk-project">
            <T>Execution project</T>
          </Label>
          <Select
            value={selected?.key ?? ""}
            onValueChange={(value) => {
              if (value) select(value);
            }}
          >
            <SelectTrigger id="perk-project" disabled={!projects.length || busy}>
              <SelectValue placeholder={gt`Select a project`}>
                {selected ? <span className="block truncate">{selected.label}</span> : null}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {projects.map((item) => (
                <SelectItem key={item.key} value={item.key} label={item.label}>
                  <span className="block max-w-96 truncate">{item.label}</span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <div className="space-y-1 text-sm">
          {cron ? (
            <>
              <p className="text-muted-foreground">
                <T>Suggested cron</T>
              </p>
              <div className="flex flex-wrap items-baseline gap-2">
                <code className="rounded-md bg-muted px-2 py-1 select-all">{cron}</code>
                <span className="text-xs text-muted-foreground">{zone}</span>
              </div>
            </>
          ) : (
            <p className="text-muted-foreground">
              <T>Manual perks have no suggested schedule.</T>
            </p>
          )}
        </div>
      </div>
      <div className="space-y-1.5 text-sm leading-relaxed text-muted-foreground">
        {!project ? (
          <p role="status">
            <T>
              Connect and select a project to schedule a task. Without one, the playbook is saved
              for all projects.
            </T>
          </p>
        ) : !canSchedule ? (
          <p role="status">
            <T>You need permission to run tasks in this environment.</T>
          </p>
        ) : (
          <p>{gt`Choose a model such as ${{ model: definition.automationDefaults.recommendedModelLabel }} and confirm the time in the task editor. Check the execution device’s time zone.`}</p>
        )}
        <p>
          <T>Saving a playbook or opening the task editor also saves your perk settings.</T>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm-multiline"
          disabled={!valid || busy}
          onClick={savePlaybook}
        >
          <BookOpenIcon />
          {exists ? gt`Update SOP playbook` : gt`Save to SOP playbooks`}
        </Button>
        <Button
          variant="outline"
          size="sm-multiline"
          disabled={!valid || busy || !project || !canSchedule}
          onClick={() => void schedule()}
        >
          <CalendarClockIcon />
          <T>Configure scheduled task</T>
        </Button>
        <Button
          variant="ghost"
          size="sm-multiline"
          disabled={!valid || busy}
          onClick={() => copyToClipboard(prompt)}
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
          <T>Copy full prompt</T>
        </Button>
      </div>
    </section>
  );
}
