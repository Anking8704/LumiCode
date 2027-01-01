import { useAtomValue } from "@effect/atom-react";
import { useComposerDraftStore, type DraftId } from "../../composerDraftStore";
import { environmentThreadShells } from "../../state/threads";
import { queueProgress, waitingThreads, type MiniQueue, type MiniQueueOrigin } from "./miniQueue";
import { useStableCallback } from "../../hooks/useStableCallback";
import { LegendList } from "@legendapp/list/react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { markdownPlainText } from "./timelineMinimapItems";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  PaperclipIcon,
  PlusIcon,
  SquarePenIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Maximize2Icon,
  PictureInPicture2Icon,
  PinIcon,
  PinOffIcon,
  ListFilterIcon,
} from "lucide-react";
import { type ReactElement, type ReactNode, useEffect } from "react";
import { create } from "zustand";
import {
  readThreadShell,
  useQuietThreadShells,
  useAssistantMessageText,
} from "../../state/entities";
import type { TimelineEntry } from "../../session-logic";
import { Popover, PopoverPopup, PopoverTrigger, PopoverClose } from "../ui/popover";

const initial = {
  enabled: false,
  peekOpen: true,
  alwaysOnTop: true,
  queue: null as MiniQueue | null,
};
export const useMiniDialog = create<typeof initial>(() => initial);
export function updateMiniDialog(change: Partial<typeof initial>) {
  const next = { ...useMiniDialog.getState(), ...change };
  if (!next.peekOpen) next.queue = null;
  useMiniDialog.setState(next.enabled ? next : initial);
  void window.desktopBridge
    ?.setMiniDialogMode?.(
      next.enabled
        ? {
            enabled: true,
            alwaysOnTop: next.alwaysOnTop,
            height: next.peekOpen ? 360 : 84,
            ...(!next.peekOpen ? { collapsed: true } : {}),
          }
        : { enabled: false },
    )
    .catch((error: unknown) => console.warn("Mini companion window resize failed", error));
}
export function toggleMiniDialog() {
  updateMiniDialog({ enabled: !useMiniDialog.getState().enabled });
}

let mountedViews = 0;
export function useMiniCompanion(available: boolean) {
  const enabled = useMiniDialog((s) => s.enabled);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the native window lifetime and the global keyboard listener while chat is mounted
  useEffect(() => {
    if (!available) return;
    mountedViews++;
    function keydown(event: KeyboardEvent) {
      if (
        !event.ctrlKey ||
        !event.shiftKey ||
        event.altKey ||
        event.metaKey ||
        event.code !== "KeyM"
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleMiniDialog();
    }
    window.addEventListener("keydown", keydown, true);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      mountedViews--;
      // Switching threads can replace the entire view in a single commit.
      queueMicrotask(() => {
        if (!mountedViews && useMiniDialog.getState().enabled) updateMiniDialog({ enabled: false });
      });
    };
  }, [available]);
  return available && enabled;
}

export const companionButton =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-primary/10 aria-pressed:text-primary [-webkit-app-region:no-drag] [&_svg]:size-4";

export function ComposerMiniButton() {
  const gt = useGT();
  const label = gt`Mini window`;
  return (
    <SharedTooltipTrigger
      side="top"
      label={gt`Mini companion` + " · Ctrl+Shift+M"}
      render={
        <button
          type="button"
          aria-label={label}
          aria-keyshortcuts="Control+Shift+M"
          data-mini-toggle=""
          onPointerDown={(event) => event.preventDefault()}
          onClick={toggleMiniDialog}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border/70 bg-background/55 px-1.5 @min-[456px]/composer-actions:px-2 font-medium text-xs text-foreground/85 transition-[background-color,border-color,color,box-shadow] duration-150 hover:border-primary/40 hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-primary/15 sm:h-7 [-webkit-app-region:no-drag]"
        />
      }
    >
      <PictureInPicture2Icon className="size-4" aria-hidden="true" />
      <span className="hidden max-w-20 truncate @min-[456px]/composer-actions:inline">{label}</span>
    </SharedTooltipTrigger>
  );
}

function useMiniThreads(environmentId: EnvironmentId, threadId: ThreadId) {
  return useQuietThreadShells()
    .filter(
      (t) =>
        t.environmentId === environmentId &&
        t.id !== threadId &&
        !t.archivedAt &&
        !t.settledAt &&
        !t.snoozedUntil &&
        !t.lineage?.parentThreadId,
    )
    .sort(
      (a, b) =>
        Number(isThreadWorking(b)) - Number(isThreadWorking(a)) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
}
function openMiniPreview() {
  updateMiniDialog({ peekOpen: true });
}

function useWaitingThreads(environmentId: EnvironmentId) {
  return useAtomValue(environmentThreadShells.visibleThreadShellsAtom, (threads) =>
    waitingThreads(threads, environmentId),
  );
}

type MiniRoute = {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  onOpen: (id: ThreadId) => void;
  onOpenDraft: (draftId: DraftId) => void;
};

export function MiniDragStrip({
  setActionsHost,
  working,
  waiting,
  environmentId,
  threadId,
  origin,
  onOpen,
}: Omit<MiniRoute, "onOpenDraft"> & {
  origin: MiniQueueOrigin;
  setActionsHost: (node: HTMLDivElement | null) => void;
  working: boolean;
  waiting: boolean;
}) {
  const order = useWaitingThreads(environmentId);
  const count = order.length;
  const gt = useGT();
  const pinned = useMiniDialog((s) => s.alwaysOnTop);
  const status = waiting ? gt`Waiting for approval` : working ? gt`Running` : gt`Completed`;
  const control =
    "inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:text-primary [&_svg]:size-3.5";
  return (
    <div
      data-mini-drag=""
      className="drag-region flex min-h-[26px] flex-1 items-center gap-2 px-5 wco:pr-(--workspace-native-controls-inset)"
    >
      <span
        role="img"
        aria-label={status}
        data-mini-status={waiting ? "waiting" : working ? "working" : "idle"}
        className={`size-1.5 shrink-0 rounded-full ${waiting ? "bg-warning" : working ? "bg-success" : "bg-muted-foreground/45"}`}
      />
      {order[0] && (
        <button
          type="button"
          data-mini-waiting=""
          className="inline-flex h-5 min-w-0 items-center gap-1.5 rounded-full bg-warning/15 px-2 text-2xs font-medium tabular-nums text-warning-foreground ring-1 ring-inset ring-warning/20 transition-colors hover:bg-warning/25 focus-visible:ring-inset focus-visible:ring-2 [-webkit-app-region:no-drag]"
          onClick={() => {
            const target = order[0]!;
            updateMiniDialog({
              peekOpen: true,
              queue: { environmentId, origin, target, order },
            });
            if (origin.kind === "draft" || target !== threadId) onOpen(target);
          }}
        >
          <span className="size-1.5 shrink-0 rounded-full bg-warning" />
          <span className="truncate">{gt`${{ count }} waiting for you`}</span>
        </button>
      )}
      <div
        ref={setActionsHost}
        className="peer min-w-0 flex-1 empty:hidden [-webkit-app-region:no-drag]"
      />
      <div
        data-mini-hover-actions=""
        className="hidden items-center gap-0.5 opacity-0 peer-empty:flex transition-opacity focus-within:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none"
      >
        <button
          type="button"
          className={control}
          aria-label={gt`Show latest reply`}
          aria-expanded={false}
          onClick={openMiniPreview}
        >
          <ChevronDownIcon />
        </button>
        {window.desktopBridge?.setMiniDialogMode && (
          <button
            type="button"
            className={control}
            aria-label={gt`Always on top`}
            aria-description={pinned ? gt`Turn off always on top` : undefined}
            aria-pressed={pinned}
            onClick={() => updateMiniDialog({ alwaysOnTop: !pinned })}
          >
            <PinIcon className={pinned ? "fill-current" : undefined} />
          </button>
        )}
        <button
          type="button"
          className={control}
          aria-label={gt`Restore full window`}
          aria-keyshortcuts="Control+Shift+M"
          onClick={toggleMiniDialog}
        >
          <Maximize2Icon />
        </button>
      </div>
    </div>
  );
}

const miniActionClass =
  "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none transition-[background-color,transform] hover:scale-105 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-95 disabled:pointer-events-none motion-reduce:transition-none";

export function MiniAttachButton({
  onAttach,
  count,
}: {
  onAttach: (() => void) | undefined;
  count: number;
}) {
  const gt = useGT();
  return (
    <>
      <button
        type="button"
        className={
          miniActionClass +
          " bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/10 disabled:opacity-50"
        }
        disabled={!onAttach}
        onClick={onAttach}
        aria-label={gt`Attach files`}
      >
        <PlusIcon className="size-5" />
      </button>
      {count > 0 && (
        <button
          type="button"
          className="flex shrink-0 items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-1 text-xs font-medium text-primary"
          aria-label={gt`Attached files`}
          onClick={openMiniPreview}
        >
          <PaperclipIcon className="size-3" />
          {count}
        </button>
      )}
    </>
  );
}

export function MiniSendButton({
  waiting,
  disabled,
  onSend,
  label,
}: {
  waiting: boolean;
  disabled: boolean;
  label: string;
  onSend: () => void;
}) {
  if (waiting) {
    return (
      <button
        type="button"
        data-mini-approval=""
        aria-label={label}
        className="inline-flex h-8 max-w-[48%] shrink-0 items-center gap-1 rounded-full bg-warning/25 px-2.5 text-xs font-medium text-foreground hover:bg-warning/35 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-warning"
        onClick={openMiniPreview}
      >
        <span className="size-1.5 shrink-0 rounded-full bg-warning" />
        <span className="truncate">{label}</span>
        <ChevronDownIcon className="size-3.5 shrink-0" />
      </button>
    );
  }
  return (
    <button
      type="button"
      className={
        miniActionClass +
        " bg-primary text-primary-foreground disabled:bg-(--mini-send-disabled) disabled:text-(--mini-send-ink)"
      }
      disabled={disabled}
      aria-label={label}
      onPointerDown={(event) => event.preventDefault()}
      onClick={onSend}
    >
      <ArrowUpIcon className="size-4.5" strokeWidth={2.2} />
    </button>
  );
}

// The last item may be a read-only provider child with no composer of its own.
function closeMiniQueue(
  queue: MiniQueue,
  onOpen: MiniRoute["onOpen"],
  onOpenDraft: MiniRoute["onOpenDraft"],
) {
  const { environmentId, origin, target } = queue;
  updateMiniDialog({ peekOpen: false });
  if (origin.kind === "draft") {
    const draft = useComposerDraftStore.getState().getDraftSession(origin.draftId);
    const promoted =
      draft?.promotedTo?.environmentId === environmentId
        ? draft.promotedTo.threadId
        : origin.threadId;
    const from = readThreadShell({ environmentId, threadId: promoted });
    if (from && !from.archivedAt && !from.deletedAt) {
      if (promoted !== target) onOpen(promoted);
      return;
    }
    if (draft) {
      onOpenDraft(origin.draftId);
      return;
    }
  } else {
    const from = readThreadShell({ environmentId, threadId: origin.threadId });
    if (from && !from.archivedAt && !from.deletedAt) {
      if (origin.threadId !== target) onOpen(origin.threadId);
      return;
    }
  }
  const fallback = readThreadShell({ environmentId, threadId: target })?.lineage?.parentThreadId;
  if (fallback && fallback !== target) onOpen(fallback);
}

function QueueControls({
  queue,
  threadId,
  environmentId,
  onOpen,
  onOpenDraft,
}: MiniRoute & { queue: MiniQueue }) {
  const gt = useGT();
  const waiting = useWaitingThreads(environmentId);
  const { index, total, order, next, resolved } = queueProgress(queue, waiting);
  const advance = useStableCallback(() => {
    if (useMiniDialog.getState().queue !== queue) return;
    if (!next) {
      closeMiniQueue(queue, onOpen, onOpenDraft);
      return;
    }
    useMiniDialog.setState({ queue: { ...queue, target: next, order } });
    onOpen(next);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- let the shell acknowledge the response before navigating or resizing the native window
  useEffect(() => {
    if (threadId !== queue.target || !resolved) return;
    const timer = window.setTimeout(advance, 250);
    return () => window.clearTimeout(timer);
  }, [threadId, queue, resolved, advance]);
  return (
    <div className="flex min-w-0 items-center gap-1 text-2xs font-medium tabular-nums">
      <span role="status" className="truncate text-warning-foreground">
        {resolved && !next ? gt`Completed` : gt`Pending ${{ index }}/${{ total }}`}
      </span>
      {next && (
        <button
          type="button"
          className="h-6 min-w-0 truncate rounded-md px-1.5 text-primary hover:bg-primary/10 [-webkit-app-region:no-drag]"
          onClick={advance}
        >{gt`Next`}</button>
      )}
    </div>
  );
}

export function MiniHeader({
  title,
  environmentId,
  threadId,
  working,
  waiting,
  onOpen,
  onOpenDraft,
  onNew,
}: MiniRoute & {
  title: string;
  working: boolean;
  waiting: boolean;
  onNew: () => void;
}) {
  const gt = useGT();
  const { alwaysOnTop, peekOpen, queue } = useMiniDialog();
  const threads = useMiniThreads(environmentId, threadId);
  const status = waiting ? gt`Waiting for approval` : working ? gt`Running` : gt`Completed`;
  const pin = gt`Always on top`;
  const peek = peekOpen ? gt`Hide latest reply` : gt`Show latest reply`;
  const restore = gt`Restore full window`;
  return (
    <header className="drag-region flex h-9 shrink-0 items-center gap-1 border-b border-border/45 px-2.5 text-xs wco:pr-(--workspace-native-controls-inset)">
      <span
        role="img"
        aria-label={status}
        data-mini-status={waiting ? "waiting" : working ? "working" : "idle"}
        className={`mx-1 size-2 shrink-0 rounded-full ${waiting ? "bg-warning" : working ? "bg-success motion-safe:animate-pulse" : "bg-muted-foreground/75"}`}
      />
      {queue?.environmentId === environmentId && queue.target === threadId && (
        <QueueControls
          queue={queue}
          threadId={threadId}
          environmentId={environmentId}
          onOpen={onOpen}
          onOpenDraft={onOpenDraft}
        />
      )}
      <span data-mini-title="" className="min-w-0 flex-1 truncate font-medium">
        {title || gt`New thread`}
      </span>
      <SharedTooltipTrigger
        label={gt`New thread`}
        side="bottom"
        render={
          <button
            type="button"
            className={companionButton}
            onClick={() => {
              useMiniDialog.setState({ queue: null });
              onNew();
            }}
            aria-label={gt`New thread`}
          />
        }
      >
        <SquarePenIcon />
      </SharedTooltipTrigger>
      <Popover>
        <PopoverTrigger
          disabled={!threads.length}
          aria-label={gt`Switch thread`}
          render={<button type="button" className={companionButton + " disabled:opacity-40"} />}
        >
          <ListFilterIcon />
        </PopoverTrigger>
        <PopoverPopup align="end" width="sm" padding="none">
          <div className="max-h-(--available-height) overflow-y-auto p-1">
            {threads.map((t) => (
              <PopoverClose
                key={t.id}
                onClick={() => {
                  useMiniDialog.setState({ queue: null });
                  onOpen(t.id);
                }}
                render={
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent"
                  />
                }
              >
                <span
                  className={`size-1.5 shrink-0 rounded-full ${isThreadWorking(t) ? "bg-success" : "bg-muted-foreground/50"}`}
                />
                <span className="truncate">{t.title}</span>
              </PopoverClose>
            ))}
          </div>
        </PopoverPopup>
      </Popover>
      {window.desktopBridge?.setMiniDialogMode && (
        <SharedTooltipTrigger
          label={pin}
          side="bottom"
          render={
            <button
              type="button"
              className={companionButton}
              aria-label={pin}
              aria-pressed={alwaysOnTop}
              onClick={() => updateMiniDialog({ alwaysOnTop: !alwaysOnTop })}
            />
          }
        >
          {alwaysOnTop ? <PinIcon /> : <PinOffIcon />}
        </SharedTooltipTrigger>
      )}
      <SharedTooltipTrigger
        label={peek}
        side="bottom"
        render={
          <button
            type="button"
            className={companionButton}
            aria-label={peek}
            data-mini-peek=""
            aria-expanded={peekOpen}
            onClick={() => {
              if (queue?.environmentId === environmentId && queue.target === threadId)
                closeMiniQueue(queue, onOpen, onOpenDraft);
              else updateMiniDialog({ peekOpen: !peekOpen });
            }}
          />
        }
      >
        {peekOpen ? <ChevronUpIcon /> : <ChevronDownIcon />}
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label={restore}
        side="bottom"
        render={
          <button
            type="button"
            className={companionButton}
            aria-label={restore}
            onClick={toggleMiniDialog}
          />
        }
      >
        <Maximize2Icon />
      </SharedTooltipTrigger>
    </header>
  );
}

type MessageEntry = Extract<TimelineEntry, { kind: "message" }>;
function MiniMessage({ entry, thread }: { entry: MessageEntry; thread: ScopedThreadRef | null }) {
  const live = useAssistantMessageText(
    entry.message.streaming ? thread : null,
    entry.projectedItem?.item.id,
  );
  return (
    <p
      className={
        entry.message.role === "user"
          ? "mx-2 my-1 rounded-lg bg-foreground/[0.045] px-2.5 py-1.5 text-xs wrap-anywhere text-muted-foreground"
          : "px-3 py-1.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere"
      }
    >
      {entry.message.streaming
        ? (live ?? entry.message.text)
        : markdownPlainText(entry.message.text)}
    </p>
  );
}
export function MiniPreview({
  entries,
  thread,
  approval,
  footer,
}: {
  footer?: ReactNode;
  entries: readonly TimelineEntry[];
  thread: ScopedThreadRef | null;
  approval: ReactElement | null;
}) {
  const open = useMiniDialog((s) => s.peekOpen);
  const inQueue = useMiniDialog(
    (s) =>
      !!s.queue &&
      s.queue.environmentId === thread?.environmentId &&
      s.queue.target === thread.threadId,
  );
  if (open && inQueue && approval)
    return (
      <div
        data-mini-preview=""
        className="mx-2 my-1.5 min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {approval}
      </div>
    );
  if (!open) return null;
  const plan = inQueue ? entries.findLast((entry) => entry.kind === "proposed-plan") : null;
  const messages = entries.filter(
    (e): e is MessageEntry =>
      e.kind === "message" && (e.message.role === "user" || e.message.role === "assistant"),
  );
  return (
    <div
      data-mini-preview=""
      className="mx-2 my-1.5 min-h-0 max-h-45 flex-1 overflow-hidden rounded-xl border border-border/55 bg-background/45 select-text [-webkit-app-region:no-drag]"
    >
      <LegendList<MessageEntry>
        key={thread?.threadId}
        data-mini-messages=""
        data={messages}
        keyExtractor={(entry) => entry.id}
        renderItem={({ item }) => <MiniMessage entry={item} thread={thread} />}
        estimatedItemSize={72}
        initialScrollAtEnd
        maintainScrollAtEnd
        showsHorizontalScrollIndicator={false}
        className="h-full min-h-0 overflow-y-auto overscroll-y-contain [overflow-anchor:none]"
        ListFooterComponent={
          inQueue ? (
            <>
              {plan && entries.at(-1) === plan && (
                <p className="px-3 py-1.5 text-sm whitespace-pre-wrap wrap-anywhere">
                  {markdownPlainText(plan.proposedPlan.planMarkdown)}
                </p>
              )}
              {footer}
            </>
          ) : (
            approval
          )
        }
      />
    </div>
  );
}
