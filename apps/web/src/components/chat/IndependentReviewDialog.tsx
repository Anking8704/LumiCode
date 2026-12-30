import {
  AuthOrchestrationOperateScope,
  ModelSelection,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ArrowLeftIcon, ScanSearchIcon } from "lucide-react";
import { useState } from "react";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useLocalStorage, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId, newThreadId } from "../../lib/utils";
import { getAppModelOptionsForInstance } from "../../modelSelection";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../../providerInstances";
import {
  useQuietThreadProjection,
  readThreadShell,
  useThreadVisibleTurnItems,
} from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogPopup,
  DialogTrigger,
  DialogFooter,
  DialogClose,
} from "../ui/dialog";
import { Select, SelectItem, SelectTrigger, SelectPopup, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { effortChoices } from "./composerEffort";
import {
  latestReviewGoal,
  modelIdentity,
  recommendReviewer,
  reviewPrompt,
  reviewSourceKey,
} from "./independentReview";
import { reasoningDescriptor, rosterModelReady } from "./subagentRoster";

const preferenceSchema = Schema.NullOr(ModelSelection);
const sourceSchema = Schema.NullOr(ThreadId);

export function IndependentReviewDialog({
  threadRef,
  compact = false,
  onStarted,
}: {
  threadRef: ScopedThreadRef;
  compact?: boolean;
  onStarted?: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const title = gt`Independent review`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant={compact ? "ghost" : "outline"}
            aria-label={title}
          />
        }
      >
        <ScanSearchIcon />
        <span
          className={
            compact ? "hidden max-w-32 truncate @min-[37rem]/diff-header:inline" : "truncate"
          }
        >
          {title}
        </span>
      </DialogTrigger>
      {open && (
        <ReviewSetup
          key={threadRef.threadId}
          threadRef={threadRef}
          onStarted={() => {
            setOpen(false);
            onStarted?.();
          }}
        />
      )}
    </Dialog>
  );
}

function ReviewSetup({
  threadRef,
  onStarted,
}: {
  threadRef: ScopedThreadRef;
  onStarted: () => void;
}) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const thread = projection?.thread;
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, thread?.projectId ?? null);
  const current = thread?.modelSelection;
  const currentEntry = entries.find((entry) => entry.instanceId === current?.instanceId);
  const driver = currentEntry?.driverKind ?? current?.instanceId ?? "";
  const currentSubProvider =
    currentEntry && current
      ? (getAppModelOptionsForInstance(settings, currentEntry, null).find(
          (model) => model.slug === current.model,
        )?.subProvider ?? null)
      : null;
  const sourceVendor = current
    ? modelIdentity({ driver, subProvider: currentSubProvider, model: current.model }).vendor
    : driver;
  const [saved, remember] = useLocalStorage(
    `lumicode.reviewer.v1.${environmentId}.${sourceVendor}`,
    null,
    preferenceSchema,
  );
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const [input, setInput] = useState<string | null>(null);
  const [strict, setStrict] = useState(false);
  const [busy, setBusy] = useState(false);
  const canStart = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const start = useOrchestrationCommand(threadEnvironment.startTurn);
  const navigate = useNavigate();
  const goal = input ?? (projection ? latestReviewGoal(projection) : "");
  const choices = entries.filter(isProviderInstancePickerReady).flatMap((provider) =>
    getAppModelOptionsForInstance(settings, provider, null)
      .filter((model) => rosterModelReady(provider, model))
      .map((model) => ({
        key: JSON.stringify([provider.instanceId, model.slug]),
        instanceId: provider.instanceId,
        driver: provider.driverKind,
        subProvider: model.subProvider ?? null,
        model: model.slug,
        provider,
        label: provider.displayName + " · " + model.name,
      })),
  );
  const choice =
    choices.find((row) => row.instanceId === picked?.instanceId && row.model === picked.model) ??
    (current
      ? recommendReviewer(choices, { ...current, subProvider: currentSubProvider }, driver, saved)
      : undefined);
  const previous = picked ?? saved;
  const descriptor = choice ? reasoningDescriptor(choice.provider, choice.model) : undefined;
  const options = descriptor
    ? effortChoices(descriptor, null, {
        on: gt({ context: "option state" })`On`,
        off: gt({ context: "option state" })`Off`,
      })
    : [];
  const effort =
    choice && choice.model === previous?.model && choice.instanceId === previous.instanceId
      ? options.find((level) =>
          previous.options?.some(
            (option) => option.id === descriptor?.id && option.value === level.value,
          ),
        )
      : undefined;
  const title = gt`Independent review`;
  const launch = async () => {
    if (!thread || !choice || !goal.trim() || busy || !canStart) return;
    setBusy(true);
    const modelSelection: ModelSelection = {
      instanceId: choice.instanceId,
      model: choice.model,
      ...(effort && descriptor ? { options: [{ id: descriptor.id, value: effort.value }] } : {}),
    };
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const result = await start({
      environmentId,
      input: {
        threadId,
        createdAt,
        modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId: thread.projectId,
            title,
            branch: thread.branch,
            worktreePath: thread.worktreePath,
            modelSelection,
            runtimeMode: "approval-required",
            interactionMode: "default",
            createdAt,
          },
        },
        message: {
          messageId: newMessageId(),
          role: "user",
          text: reviewPrompt(goal, strict),
          attachments: [],
        },
      },
    });
    setBusy(false);
    if (result._tag === "Failure") return;
    if (picked !== null) remember(modelSelection);
    const ref = { threadId, environmentId };
    writeLocalStorageValue(reviewSourceKey(ref), threadRef.threadId, null, sourceSchema);
    onStarted();
    await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
  return (
    <DialogPopup className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{gt`Start a fresh thread in this workspace. The reviewer receives only the goal and read-only review instructions.`}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4" data-review-setup="">
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex min-w-0 flex-[2_1_15rem] flex-col gap-1.5">
              <span className="text-xs font-medium">{gt`Model`}</span>
              <Select
                value={choice?.key ?? null}
                onValueChange={(value) => {
                  const row = choices.find((c) => c.key === value);
                  if (row) setPicked({ instanceId: row.instanceId, model: row.model });
                }}
              >
                <SelectTrigger aria-label={gt`Model`}>
                  <SelectValue placeholder={gt`Choose a model`}>{choice?.label}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false} className="max-w-[calc(100vw-3rem)]">
                  {choices.map((row) => (
                    <SelectItem key={row.key} value={row.key}>
                      <span className="block truncate">{row.label}</span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {choice && descriptor && !!options.length && (
              <div className="flex min-w-0 flex-[1_1_7rem] flex-col gap-1.5">
                <span className="text-xs font-medium">{gt`Reasoning effort`}</span>
                <Select
                  value={effort?.id ?? ""}
                  onValueChange={(value) => {
                    const level = options.find((option) => option.id === value);
                    setPicked({
                      instanceId: choice.instanceId,
                      model: choice.model,
                      ...(level ? { options: [{ id: descriptor.id, value: level.value }] } : {}),
                    });
                  }}
                >
                  <SelectTrigger aria-label={gt`Reasoning effort`}>
                    <SelectValue>{effort?.label ?? gt`Default`}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="">{gt`Default`}</SelectItem>
                    {options.map((row) => (
                      <SelectItem key={row.id} value={row.id}>
                        {row.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            )}
          </div>
          <label className="flex flex-col gap-1.5 text-xs font-medium">
            {gt`Review goal`}
            <Textarea
              rows={3}
              maxLength={2000}
              value={goal}
              onChange={(event) => setInput(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-col gap-2">
            {[false, true].map((option) => (
              <label
                key={String(option)}
                className="flex cursor-pointer items-start gap-2.5 text-sm"
              >
                <input
                  className="mt-1 accent-primary"
                  type="radio"
                  name="review-standard"
                  checked={strict === option}
                  onChange={() => setStrict(option)}
                />
                <span>
                  {option ? gt`Comprehensive review` : gt`Pragmatic review (skip nitpicks)`}
                  {!option && (
                    <span className="block text-xs text-muted-foreground">{gt`Only P0/P1 issues affecting usage, security or core requirements.`}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
          {!choices.length && (
            <p role="status" className="text-sm text-muted-foreground">{gt`No models available`}</p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose
          render={<Button type="button" variant="outline" disabled={busy} />}
        >{gt`Cancel`}</DialogClose>
        <Button
          type="button"
          disabled={!choice || !canStart || !thread || busy || !goal.trim()}
          onClick={launch}
        >
          <ScanSearchIcon />
          {gt`Start independent review`}
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}

export function ReviewReturn({
  threadRef,
  working,
}: {
  threadRef: ScopedThreadRef;
  working: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [threadId] = useLocalStorage(reviewSourceKey(threadRef), null, sourceSchema);
  const items = useThreadVisibleTurnItems(threadId && !working ? threadRef : null);
  if (!threadId) return null;
  const reply = items.findLast(
    ({ item }) =>
      item.type === "assistant_message" &&
      !item.streaming &&
      item.phase !== "commentary" &&
      item.phase !== "partial_answer" &&
      item.delivery !== "async" &&
      item.text.trim(),
  )?.item;
  const bringBack = () => {
    if (reply?.type !== "assistant_message" || working) return;
    const source = { environmentId: threadRef.environmentId, threadId };
    const thread = readThreadShell(source);
    if (!thread || thread.deletedAt || thread.archivedAt) {
      toastManager.add({ type: "error", title: gt`This thread is no longer available` });
      return;
    }
    const store = useComposerDraftStore.getState();
    const draft = store.getComposerDraft(source)?.prompt ?? "";
    const feedback =
      gt`Verify the independent review findings and fix confirmed issues.` +
      "\n\n" +
      reply.text.trim();
    if (!draft.endsWith(feedback))
      store.setPrompt(source, draft ? draft + "\n\n" + feedback : feedback);
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(source) });
  };
  return (
    <div
      data-review-return=""
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-muted/35 px-4 py-1.5 text-xs"
    >
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <ScanSearchIcon className="size-4" />
        {gt`Independent review`}
      </span>
      <Button
        type="button"
        size="xs-multiline"
        variant="outline"
        disabled={working || !reply}
        onClick={bringBack}
      >
        <ArrowLeftIcon />
        {gt`Bring back for fixes`}
      </Button>
    </div>
  );
}
