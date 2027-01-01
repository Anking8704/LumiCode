import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { createModelSelection, getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon, BugIcon, CalendarClockIcon, CheckIcon, CopyIcon, LayersIcon, PaintbrushIcon,
  PencilIcon, PlayIcon, PlusIcon, ShieldCheckIcon, Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { composerTargetKey, type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { useComposerHandleContext } from "../../composerHandleContext";
import { requestConfirmDialog } from "../../confirmDialog";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { cn, randomUUID } from "../../lib/utils";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProjects } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { scheduledTaskDefaultModel } from "../settings/scheduledTasksSettings.logic";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  blankPlaybook, builtInPlaybooks, isPlaybookInScope, PLAYBOOK_COLORS, PLAYBOOK_ICONS,
  playbookModel, playbookVariables, renderPlaybook, type Playbook,
} from "./playbooks.logic";
import {
  closePlaybooksStudioDialog, usePlaybookLibrary, usePlaybooksStudio, type PlaybooksStudioOptions,
} from "./playbooksStore";

const icons = { layers: LayersIcon, bug: BugIcon, review: ShieldCheckIcon, design: PaintbrushIcon };
const colors = {
  blue: "text-sky-700 dark:text-sky-300 bg-sky-500/10",
  amber: "text-amber-800 dark:text-amber-300 bg-amber-500/10",
  green: "text-emerald-800 dark:text-emerald-300 bg-emerald-500/10",
  rose: "text-rose-700 dark:text-rose-300 bg-rose-500/10",
};

function BookIcon({ book }: { book: Playbook }) {
  const Icon = icons[book.icon];
  return (
    <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", colors[book.color])}>
      <Icon className="size-5" />
    </span>
  );
}

type StudioPage = { book: Playbook; mode: "edit" | "start" | "schedule" };
const projectKey = (p: EnvironmentProject) => scopedProjectKey(scopeProjectRef(p.environmentId, p.id));

export function PlaybooksStudioDialog() {
  const { request, generation } = usePlaybooksStudio();
  if (!request) return null;
  return <Studio key={generation} options={request} />;
}

function Studio({ options }: { options: PlaybooksStudioOptions }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const projects = useProjects().filter((p) => p.archivedAt == null && environments.some(
    (env) => env.environmentId === p.environmentId && env.connection.phase === "connected",
  ));
  const { activeThread, activeDraftThread, defaultProjectRef } = useHandleNewThread();
  const active = activeThread ?? activeDraftThread;
  const preferred = projects.find((p) =>
    p.id === (options.projectId ?? active?.projectId ?? defaultProjectRef?.projectId)
    && (options.environmentId ? p.environmentId === options.environmentId
      : options.projectId ? true : p.environmentId === (active?.environmentId ?? defaultProjectRef?.environmentId)));
  const initial = preferred ?? (options.projectId ? undefined :
    projects.find((p) => !options.environmentId || p.environmentId === options.environmentId));
  const [selected, setSelected] = useState(initial ? projectKey(initial) : "");
  const project = projects.find((p) => projectKey(p) === selected);
  const [saved, setSaved] = usePlaybookLibrary();
  const [page, setPage] = useState<StudioPage | null>(null);
  const [busy, setBusy] = useState(false);
  const scoped = project ? scopeProjectRef(project.environmentId, project.id) : null;
  const builtins = builtInPlaybooks({
    feature: gt`Full-stack feature and independent review`,
    bug: gt`Root cause investigation`,
    review: gt`Architecture and security review for a large PR`,
    design: gt`Frostveil interface polish`,
  });
  const label = (p: EnvironmentProject) => {
    const env = environments.find((entry) => entry.environmentId === p.environmentId);
    return environments.length > 1 && env ? `${p.title} · ${env.label}` : p.title;
  };
  const clone = (book: Playbook) => setPage({
    mode: "edit",
    book: { ...book, id: randomUUID(), name: gt`Copy of ${{ name: book.name }}` },
  });
  const storageError = () => toastManager.add({
    type: "error", title: gt`Couldn’t save the playbook library. Check local storage.`,
  });
  const remove = async (book: Playbook) => {
    const message = gt`Delete the playbook “${{ name: book.name }}”?`;
    const confirmed = (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (confirmed && !setSaved((books) => books.filter((item) => item.id !== book.id))) {
      storageError();
    }
  };
  return (
    <Dialog open disablePointerDismissal={page !== null} onOpenChange={(open) => {
      if (!open && !busy) closePlaybooksStudioDialog();
    }}>
      <DialogPopup className="max-w-3xl" showCloseButton={!busy}>
        <DialogHeader>
          <div className="flex items-center gap-3 pe-8">
            {page && (
              <Button variant="ghost-muted" size="icon-sm" disabled={busy} aria-label={gt`Back`} onClick={() => setPage(null)}>
                <ArrowLeftIcon />
              </Button>
            )}
            <DialogTitle>
              {!page ? gt`SOP playbooks` : page.mode === "edit" ? gt`Edit playbook`
                : page.mode === "schedule" ? gt`Schedule a playbook` : gt`Start a playbook`}
            </DialogTitle>
          </div>
          <DialogDescription>
            {page ? (page.book.name || gt`New playbook`)
              : gt`Choose a project, then open a playbook in a draft or schedule it to run later.`}
          </DialogDescription>
        </DialogHeader>
        {page && project ? (
          <PlaybookForm page={page} project={project} busy={busy} setBusy={setBusy}
            onBack={() => setPage(null)}
            onSave={(book) => {
              if (setSaved((books) => [book, ...books.filter((item) => item.id !== book.id)])) {
                setPage(null);
              } else storageError();
            }} />
        ) : (
          <DialogPanel>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <Label htmlFor="playbook-project"><T>Project</T></Label>
                <Select value={selected} onValueChange={(key) => { if (key) { setSelected(key); setPage(null); } }}>
                  <SelectTrigger id="playbook-project" disabled={projects.length === 0}>
                    <SelectValue placeholder={gt`Select a project`}>{project ? label(project) : null}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {projects.map((p) => (
                      <SelectItem key={projectKey(p)} value={projectKey(p)} label={label(p)}>
                        <span className="block max-w-96 truncate">{label(p)}</span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <Button variant="outline" disabled={!project} onClick={() => setPage({
                mode: "edit", book: { ...blankPlaybook(randomUUID()), project: scoped },
              })}>
                <PlusIcon /><T>New playbook</T>
              </Button>
            </div>
            {!project && <p role="status" className="text-sm text-muted-foreground">
              <T>Connect and select a project to use a playbook.</T>
            </p>}
            {[...saved.filter((book) => isPlaybookInScope(book, scoped)), ...builtins].map((book) => {
              const builtin = builtins.some((item) => item.id === book.id);
              return (
                <article key={book.id} className="space-y-3 rounded-xl border border-border/70 bg-background/35 p-4">
                  <div className="flex items-start gap-3">
                    <BookIcon book={book} />
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold wrap-anywhere">{book.name}</h3>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {[builtin ? gt`Built-in` : book.project ? project?.title : gt`All projects`,
                          book.modelSelection?.model ?? gt`Project default`,
                          book.modelSelection
                            ? getModelSelectionStringOptionValue(book.modelSelection, "reasoningEffort")
                            : book.preferredEffort === "high" ? gt`High reasoning`
                            : book.preferredEffort === "medium" ? gt`Medium reasoning` : null,
                        ].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <Button variant="ghost-muted" size="icon-sm" aria-label={gt`Clone playbook`}
                      title={gt`Clone playbook`} disabled={!project} onClick={() => clone(book)}><CopyIcon /></Button>
                    {!builtin && <>
                      <Button variant="ghost-muted" size="icon-sm" aria-label={gt`Edit playbook`}
                        disabled={!project} onClick={() => setPage({ mode: "edit", book })}><PencilIcon /></Button>
                      <Button variant="ghost-destructive" size="icon-sm" aria-label={gt`Delete playbook`}
                        onClick={() => void remove(book)}><Trash2Icon /></Button>
                    </>}
                  </div>
                  <p className="line-clamp-2 text-sm text-muted-foreground wrap-anywhere" dir="auto">{book.template}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="me-auto flex min-w-0 flex-wrap gap-1.5">
                      {playbookVariables(book).map((name) => (
                        <code key={name} className="rounded bg-muted px-1.5 py-0.5 text-xs wrap-anywhere">{`{{${name}}}`}</code>
                      ))}
                    </div>
                    <Button size="sm" variant={options.schedule ? "secondary" : "outline"} disabled={!project}
                      onClick={() => setPage({ mode: "schedule", book })}>
                      <CalendarClockIcon /><T>Schedule</T>
                    </Button>
                    <Button size="sm" variant={options.schedule ? "outline" : "secondary"} disabled={!project}
                      onClick={() => setPage({ mode: "start", book })}>
                      <PlayIcon /><T>Start playbook</T>
                    </Button>
                  </div>
                </article>
              );
            })}
          </DialogPanel>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function PlaybookForm({ page, project, busy, setBusy, onSave, onBack }: {
  page: StudioPage;
  project: EnvironmentProject;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onSave: (book: Playbook) => void;
  onBack: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { handleNewThread, activeThread, activeDraftThread, routeDraftId, routeThreadRef } = useHandleNewThread();
  const composer = useComposerHandleContext();
  const { environmentId } = project;
  const ref = scopeProjectRef(environmentId, project.id);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, project.id);
  const [book, setBook] = useState(page.book);
  const editing = page.mode === "edit";
  const scheduling = page.mode === "schedule";
  const active = activeThread ?? activeDraftThread;
  const sameProject = active != null && active.projectId === project.id && active.environmentId === environmentId;
  const currentTarget = sameProject ? routeDraftId ?? routeThreadRef : null;
  const [values, setValues] = useState<Record<string, string>>(() => ({
    branch: sameProject ? active?.branch ?? "" : "",
  }));
  const variables = playbookVariables(book);
  const prompt = renderPlaybook(book, values);
  const model = book.modelSelection ?? scheduledTaskDefaultModel(settings, project, entries);
  const entry = entries.find((candidate) => candidate.instanceId === model?.instanceId);
  const descriptors = entry?.models.find((candidate) => candidate.slug === model?.model)
    ?.capabilities?.optionDescriptors;
  const selection = playbookModel(book, model, descriptors);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(settings, providers, selection?.instanceId, selection?.model);
  const update = (patch: Partial<Playbook>) => setBook((current) => ({ ...current, ...patch }));
  const available = entry?.enabled && entry.installed && entry.isAvailable
    && entry.snapshot.auth.status !== "unauthenticated";
  const ready = !busy && prompt !== null && canOperate && Boolean(available);
  const launch = async (destination: "new" | "current" | "schedule") => {
    if (!prompt || !ready || !selection || !isPlaybookInScope(book, ref)) return;
    setBusy(true);
    const applyModel = (target: ComposerThreadTarget) =>
      useComposerDraftStore.getState().setModelSelection(target, selection, { replaceOptions: true, explicit: true });
    try {
      if (destination === "schedule") {
        const key = randomUUID();
        usePlaybooksStudio.setState({
          scheduleSeed: { ...ref, key, title: book.name, prompt, modelSelection: selection },
        });
        try {
          await navigate({
            to: "/settings/scheduled-tasks",
            search: { machine: environmentId, environmentId, playbook: key },
          });
        } catch (error) {
          if (usePlaybooksStudio.getState().scheduleSeed?.key === key) {
            usePlaybooksStudio.setState({ scheduleSeed: null });
          }
          throw error;
        }
      } else if (destination === "current") {
        const handle = composer?.current;
        if (!currentTarget || !handle || handle.getAttachmentTargetKey() !== composerTargetKey(currentTarget)
          || !handle.insertTextAtEnd(`\n\n${prompt}`)) {
          setBusy(false);
          toastManager.add({ type: "error", title: gt`Open an editable conversation or start a new draft.` });
          return;
        }
        applyModel(currentTarget);
      } else {
        const opened = await handleNewThread(ref, { prompt });
        if (!opened) {
          setBusy(false);
          toastManager.add({ type: "error", title: gt`Couldn’t open a draft for this project.` });
          return;
        }
        applyModel(opened.draftId);
      }
      closePlaybooksStudioDialog();
    } catch {
      setBusy(false);
      toastManager.add({ type: "error", title: gt`Couldn’t open the playbook. Check the project connection.` });
    }
  };
  const iconNames = { layers: gt`Layers`, bug: gt`Bug`, review: gt`Review`, design: gt`Design` };
  const colorNames = { blue: gt`Blue`, amber: gt`Amber`, green: gt`Green`, rose: gt`Rose` };
  return (
    <>
      <DialogPanel>
        {editing ? (
          <>
            <div className="space-y-2">
              <Label htmlFor="playbook-name"><T>Name</T></Label>
              <Input id="playbook-name" value={book.name} onChange={(event) => update({ name: event.target.value })} />
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex gap-1" role="group" aria-label={gt`Icon`}>
                {PLAYBOOK_ICONS.map((name) => {
                  const Icon = icons[name];
                  return <Button key={name} size="icon" variant={book.icon === name ? "secondary" : "ghost"}
                    aria-label={iconNames[name]} aria-pressed={book.icon === name} onClick={() => update({ icon: name })}><Icon /></Button>;
                })}
              </div>
              <div className="flex gap-1" role="group" aria-label={gt`Color`}>
                {PLAYBOOK_COLORS.map((color) => (
                  <button type="button" key={color} aria-label={colorNames[color]} aria-pressed={book.color === color}
                    className={cn("grid size-8 cursor-pointer place-items-center rounded-lg focus-visible:ring-2 focus-visible:ring-ring", colors[color])}
                    onClick={() => update({ color })}>
                    {book.color === color ? <CheckIcon className="size-4" /> : <span className="size-2 rounded-full bg-current" />}
                  </button>
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <Select value={book.project ? "project" : "global"}
                  onValueChange={(value) => update({ project: value === "project" ? ref : null })}>
                  <SelectTrigger aria-label={gt`Scope`}><SelectValue>{book.project ? project.title : gt`All projects`}</SelectValue></SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="global"><T>All projects</T></SelectItem>
                    <SelectItem value="project">{project.title}</SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="playbook-template"><T>Prompt template</T></Label>
              <Textarea id="playbook-template" rows={5} value={book.template}
                onChange={(event) => update({ template: event.target.value })} />
              <p className="text-xs text-muted-foreground">
                <T>Use double braces for values you want to fill in before starting.</T>{" "}
                <code>{"{{goal}} · {{branch}}"}</code>
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="playbook-roles"><T>Model responsibilities</T></Label>
                <Textarea id="playbook-roles" rows={3} value={book.roles} onChange={(event) => update({ roles: event.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="playbook-checks"><T>Verification commands, one per line</T></Label>
                <Textarea id="playbook-checks" rows={3} value={book.checks} onChange={(event) => update({ checks: event.target.value })} />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="playbook-rules"><T>Project rule tags, comma separated</T></Label>
              <Input id="playbook-rules" value={book.rules} onChange={(event) => update({ rules: event.target.value })} />
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <BookIcon book={book} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{project.title}</p>
                <p className="truncate text-xs text-muted-foreground" title={project.workspaceRoot}>{project.workspaceRoot}</p>
              </div>
            </div>
            {variables.map((name) => (
              <div className="space-y-2" key={name}>
                <Label htmlFor={`variable-${name}`}>{name}</Label>
                <Input id={`variable-${name}`} required value={Object.hasOwn(values, name) ? values[name] ?? "" : ""}
                  onChange={(event) => setValues({ ...values, [name]: event.target.value })} />
              </div>
            ))}
            <div className="flex flex-wrap gap-1.5">
              {book.rules.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean).map((tag, i) =>
                <span key={`${tag}-${i}`} className="rounded bg-muted px-2 py-1 text-xs wrap-anywhere">{tag}</span>,
              )}
            </div>
            <details className="text-sm">
              <summary className="cursor-pointer font-medium"><T>Preview prompt</T></summary>
              <p className="mt-2 whitespace-pre-wrap text-muted-foreground wrap-anywhere">{prompt ?? book.template}</p>
            </details>
          </>
        )}
        <div className="space-y-2">
          <p className="text-sm font-medium"><T>Recommended model and reasoning</T></p>
          <div className="flex flex-wrap items-center gap-2">
            {(selection || entries[0]) && (
              <ProviderModelPicker
                environmentId={environmentId}
                disabled={busy}
                activeInstanceId={selection?.instanceId ?? entries[0]!.instanceId}
                model={selection?.model ?? ""}
                lockedProvider={null}
                instanceEntries={entries}
                modelOptionsByInstance={modelOptionsByInstance}
                isComposerOwned={false}
                onInstanceModelChange={(instanceId, model) => update({ modelSelection: createModelSelection(instanceId, model) })}
              />
            )}
            {selection && entry && (
              <TraitsPicker provider={entry.driverKind} models={entry.models} model={selection.model}
                modelOptions={selection.options ?? []} allowPromptInjectedEffort={false}
                includePlanAgent={selectsPlanAgent(selection.options)} disabled={busy}
                onModelOptionsChange={(options) => update({
                  modelSelection: createModelSelection(selection.instanceId, selection.model, options),
                })} />
            )}
            {(book.modelSelection || book.preferredEffort) && <Button size="xs" variant="ghost-muted"
              disabled={busy} onClick={() => update({ modelSelection: null, preferredEffort: undefined })}>
              <T>Use project default</T>
            </Button>}
          </div>
          {(!selection || !available) && (
            <p role="status" className="text-sm text-warning-foreground"><T>Choose an available provider before starting.</T></p>
          )}
          {!canOperate && !editing && (
            <p role="status" className="text-sm text-warning-foreground"><T>You need permission to run tasks in this environment.</T></p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="ghost-muted" disabled={busy} onClick={onBack}><T>Back</T></Button>
        {editing ? (
          <Button disabled={!book.name.trim() || !book.template.trim()}
            onClick={() => onSave({ ...book, name: book.name.trim(), template: book.template.trim() })}>
            <T>Save playbook</T>
          </Button>
        ) : scheduling ? (
          <Button disabled={!ready} onClick={() => void launch("schedule")}><CalendarClockIcon /><T>Set schedule</T></Button>
        ) : (
          <>
            {currentTarget && <Button variant="outline" disabled={!ready} onClick={() => void launch("current")}>
              <T>Add to current draft</T>
            </Button>}
            <Button disabled={!ready} onClick={() => void launch("new")}><PlusIcon /><T>Open new draft</T></Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}
