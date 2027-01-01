import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import {
  type AtomCommandResult,
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessReadScope,
  AuthOrchestrationOperateScope,
  DROP_BOX_MAX_TEXT_LENGTH,
  type DropBoxCreateInput,
  type DropBoxItem,
  type DropBoxMarkInput,
  type EnvironmentId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon, ClipboardIcon, InboxIcon, PaperclipIcon, RefreshCwIcon, SendIcon, Trash2Icon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { composerTargetKey } from "../../composerDraftStore";
import { useComposerHandleContext } from "../../composerHandleContext";
import { connectionAtomRuntime } from "../../connection/runtime";
import { readTextFromClipboard } from "../../hooks/useCopyToClipboard";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useClientSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { formatBytes } from "../../lib/formatBytes";
import { randomUUID } from "../../lib/utils";
import { assetEnvironment } from "../../state/assets";
import { authEnvironment } from "../../state/auth";
import { useDestinationThreadShells } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { readPreparedConnection, useEnvironmentScope, useEnvironmentSessionId } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  type OutgoingKind, outgoingTransfer, phoneRecipients, readDesktopDropBox, statusChange,
} from "./desktopDropBox.logic";
import { closeDesktopDropBoxDialog } from "./desktopDropBoxStore";

const listCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.dropBoxList, label: WS_METHODS.dropBoxList,
});
const createCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.dropBoxCreate, label: WS_METHODS.dropBoxCreate,
});
const markCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.dropBoxMark, label: WS_METHODS.dropBoxMark,
});
const removeCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.dropBoxRemove, label: WS_METHODS.dropBoxRemove,
});

function unwrap<A, E>(result: AtomCommandResult<A, E>) {
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  return result.value;
}

export default function DesktopDropBoxDialog() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const [choice, setSelected] = useState<EnvironmentId | null>(null);
  const selected = choice ?? primary ??
    environments.find((env) => env.connection.phase === "connected")?.environmentId ?? null;
  const host = environments.find((env) => env.environmentId === selected);
  const session = useEnvironmentSessionId(selected);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  return (
    <Dialog open disablePointerDismissal={busy || !!text} onOpenChange={(open) => {
      if (!open && !busy) closeDesktopDropBoxDialog();
    }}>
      <DialogPopup className="max-w-3xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle><T>Drop Box</T></DialogTitle>
          <DialogDescription>
            <T>Open a phone draft on this computer or send text to a paired phone.</T>
          </DialogDescription>
          {environments.length > 1 && (
            <Select value={selected} disabled={busy || !!text} onValueChange={(value) => {
              const next = environments.find((env) => env.environmentId === value);
              if (next) setSelected(next.environmentId);
            }}>
              <SelectTrigger aria-label={gt`Computer`}><SelectValue>{host?.label}</SelectValue></SelectTrigger>
              <SelectPopup>
                {environments.map((env) => (
                  <SelectItem key={env.environmentId} value={env.environmentId}>{env.label}</SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </DialogHeader>
        <DialogPanel>
          {host && session && host.connection.phase === "connected" ? (
            <Mailbox key={host.environmentId + "/" + session} environmentId={host.environmentId}
              busy={busy} setBusy={setBusy} text={text} setText={setText} />
          ) : (
            <p role="status" className="py-6 text-sm text-muted-foreground">
              <T>Connect to the computer to open its Drop Box.</T>
            </p>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function Mailbox({ environmentId, busy, setBusy, text, setText }: {
  environmentId: EnvironmentId;
  busy: boolean;
  setBusy: (value: boolean) => void;
  text: string;
  setText: (value: string) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canReadAccess = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const list = useAtomCommand(listCommand, { reportFailure: false });
  const create = useAtomCommand(createCommand, { reportFailure: false });
  const mark = useAtomCommand(markCommand, { reportFailure: false });
  const remove = useAtomCommand(removeCommand, { reportFailure: false });
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, { reportFailure: false, refresh: true });
  const [items, setItems] = useState<readonly DropBoxItem[] | null>();
  const [syncError, setSyncError] = useState(false);
  const [revision, refresh] = useState(0);
  const [outgoing, setOutgoing] = useState(!!text);
  const [target, setTarget] = useState("");
  const [kind, setKind] = useState<OutgoingKind>("report");
  const [confirm, setConfirm] = useState("");
  const [staged, setStaged] = useState<ReadonlySet<string>>(() => new Set());
  const stagedFiles = useRef(new Map<string, number>());
  const inFlight = useRef(false);
  const pending = useRef<DropBoxCreateInput | null>(null);
  const composer = useComposerHandleContext();
  const { activeDraftThread, routeDraftId, routeThreadRef } = useHandleNewThread();
  const currentTarget = routeDraftId ?? routeThreadRef;
  const currentThread = routeThreadRef ?? (activeDraftThread
    ? scopeThreadRef(activeDraftThread.environmentId, activeDraftThread.threadId) : null);
  const threads = useDestinationThreadShells(true).filter((thread) =>
    thread.environmentId === environmentId && !thread.archivedAt);
  const [threadId, setThreadId] = useState<string>(() =>
    routeThreadRef?.environmentId === environmentId ? routeThreadRef.threadId : "");
  const thread = threads.find((entry) => entry.id === threadId);
  const access = useEnvironmentQuery(canReadAccess && items
    ? authEnvironment.accessChanges({ environmentId, input: null }) : null);
  const sessions = access.data?.type === "snapshot" ? access.data.payload.clientSessions : null;
  const devices = phoneRecipients(sessions, items ?? []);
  const phone = target ? devices.find((device) => device.id === target)
    : devices.length === 1 ? devices[0] : undefined;
  const statuses = {
    saved_local: gt`Saved`, sending: gt`Sending…`, received_desktop: gt`Received`,
    running: gt`Running`, failed: gt`Failed`, sent_mobile: gt`Sent to phone`,
    received_mobile: gt`Received on phone`,
  };
  const kinds = { report: gt`Report`, code: gt`Code`, diff: gt`Diff summary` };
  const tooLong = gt`Shorten the text to ${{ max: DROP_BOX_MAX_TEXT_LENGTH }} characters or fewer.`;
  const failure = (title: string) => toastManager.add({ type: "error", title });
  const load = useStableCallback((signal: AbortSignal) => readDesktopDropBox(async (before) =>
    unwrap(await list({
      environmentId, input: { deviceId: "desktop", ...(before ? { before } : {}) },
    }, { signal }))));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh receipts while this dialog is visible, cancelling old snapshots on mutation
  useEffect(() => {
    if (!canOperate || busy) return;
    const controller = new AbortController();
    let reading = false;
    async function sync() {
      if (reading || document.hidden) return;
      reading = true;
      try {
        const snapshot = await load(controller.signal);
        if (!controller.signal.aborted && !inFlight.current) {
          setItems(snapshot);
          setSyncError(false);
        }
      } catch {
        if (!controller.signal.aborted) setSyncError(true);
      } finally {
        reading = false;
      }
    }
    void sync();
    const timer = window.setInterval(() => void sync(), 12_000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [busy, canOperate, load, revision]);

  async function act(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await action();
    } catch {
      failure(gt`Couldn’t update Drop Box. Refresh and check the latest status before retrying.`);
    } finally {
      inFlight.current = false;
      setBusy(false);
      setConfirm("");
      refresh((n) => n + 1);
    }
  }

  async function send(clipboard: boolean) {
    if (!phone || !thread) return;
    let content = text;
    if (clipboard) {
      try {
        content = await readTextFromClipboard();
      } catch {
        failure(gt`Couldn’t read the clipboard. Paste the text here instead.`);
        return;
      }
    }
    const input = outgoingTransfer({
      id: randomUUID(), threadId: thread.id, targetDeviceId: phone.id, text: content, kind,
    }, pending.current);
    if (!input) {
      failure(content.length > DROP_BOX_MAX_TEXT_LENGTH ? tooLong : gt`Clipboard is empty.`);
      return;
    }
    pending.current = input;
    const item = unwrap(await create({ environmentId, input }));
    if (item.id !== input.id || item.targetDeviceId !== phone.id || item.direction !== "to_mobile") {
      throw new Error("Unexpected Drop Box receipt");
    }
    pending.current = null;
    if (!clipboard) setText("");
    setItems((old) => [item, ...(old ?? []).filter((row) => row.id !== item.id)]);
    toastManager.add({ type: "success", title: gt`Sent to ${{ phone: phone.label }}` });
  }

  async function update(input: DropBoxMarkInput) {
    const receipt = unwrap(await mark({ environmentId, input }));
    setItems((old) => old?.map((row) => row.id === receipt.id ? receipt : row));
  }

  async function addDraft(item: DropBoxItem, input: DropBoxMarkInput) {
    if (!currentTarget || !currentThread || currentThread.environmentId !== environmentId) {
      failure(gt`Open a conversation or draft on this computer first.`);
      return;
    }
    const key = composerTargetKey(currentTarget);
    const editor = () => {
      const handle = composer?.current;
      if (!handle || handle.getAttachmentTargetKey() !== key || !handle.acceptsNewAttachments) {
        throw new Error("Composer target changed");
      }
      return handle;
    };
    const revisionKey = JSON.stringify([item.id, item.version]);
    if (!staged.has(revisionKey)) {
      try {
        const connection = readPreparedConnection(environmentId);
        if (!connection) throw new Error("Disconnected");
        editor();
        const files: File[] = [];
        const draftKey = JSON.stringify([revisionKey, key]);
        let count = stagedFiles.current.get(draftKey) ?? 0;
        for (const attachment of item.attachments.slice(count)) {
          const limit = editor().attachmentLimitFor(currentThread, {
            name: attachment.name, type: attachment.mimeType,
          });
          if (!limit || "error" in limit || limit.maxBytes < attachment.sizeBytes) {
            throw new Error("Attachment not accepted");
          }
          const asset = unwrap(await createUrl({
            environmentId,
            input: { resource: { _tag: "attachment", attachmentId: attachment.id } },
          }));
          const url = resolveAssetUrl(connection.httpBaseUrl, asset.relativeUrl);
          if (!url) throw new Error("Invalid attachment URL");
          const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
          if (!response.ok) throw new Error("Attachment unavailable");
          const blob = await response.blob();
          if (blob.size !== attachment.sizeBytes) throw new Error("Incomplete attachment");
          files.push(new File([blob], attachment.name, { type: attachment.mimeType }));
        }
        // The Composer reports whether *any* file was staged. Check each one and
        // remember a partial intake for retries on this exact draft and version.
        for (const file of files) {
          if (!(await editor().attachFilesToThread(currentThread, [file], { focus: false }))) {
            throw new Error("Could not stage file");
          }
          stagedFiles.current.set(draftKey, ++count);
        }
        if (item.text && !editor().insertTextAtEnd(item.text, { ensureLeadingBoundary: true })) {
          throw new Error("Could not insert draft");
        }
        setStaged((previous) => new Set(previous).add(revisionKey));
      } catch {
        failure(gt`Couldn’t load the whole transfer. Check the current draft and its attachments.`);
        return;
      }
    }
    try {
      await update(input);
      closeDesktopDropBoxDialog();
    } catch {
      failure(gt`The draft is loaded. Retry the status update without inserting it again.`);
    }
  }

  if (!canOperate || items === null) {
    return <p role="status" className="py-6 text-sm text-muted-foreground">
      <T>Open Drop Box from the owner’s desktop or primary browser session.</T>
    </p>;
  }
  const shown = (items ?? []).filter((item) => item.direction === (outgoing ? "to_mobile" : "to_desktop"));
  const canSend = !!phone && !!thread && !busy;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={outgoing ? "ghost" : "secondary"} aria-pressed={!outgoing}
          disabled={busy} onClick={() => { setOutgoing(false); setConfirm(""); }}>
          <InboxIcon /><T>From phone</T>
        </Button>
        <Button size="sm" variant={outgoing ? "secondary" : "ghost"} aria-pressed={outgoing}
          disabled={busy} onClick={() => { setOutgoing(true); setConfirm(""); }}>
          <SendIcon /><T>Send to phone</T>
        </Button>
        <div className="ms-auto">
          <Button variant="ghost-muted" size="icon-sm" aria-label={gt`Refresh`} title={gt`Refresh`}
            disabled={busy} onClick={() => refresh((n) => n + 1)}><RefreshCwIcon /></Button>
        </div>
      </div>
      {syncError && <p role="alert" className="text-sm text-destructive-foreground">
        <T>Couldn’t refresh Drop Box. Check the connection and try again.</T>
      </p>}
      {outgoing && items && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="drop-box-phone"><T>Phone</T></Label>
              <Select value={phone?.id ?? ""} disabled={busy || !devices.length}
                onValueChange={(id) => setTarget(id ?? "")}>
                <SelectTrigger id="drop-box-phone">
                  <SelectValue>{phone?.label ?? gt`Choose a phone`}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {devices.map((device) => <SelectItem key={device.id} value={device.id}>
                    {device.label}
                  </SelectItem>)}
                </SelectPopup>
              </Select>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="drop-box-thread"><T>Conversation</T></Label>
              <Select value={thread?.id ?? ""} disabled={busy || !threads.length}
                onValueChange={(id) => setThreadId(id ?? "")}>
                <SelectTrigger id="drop-box-thread">
                  <SelectValue>{thread?.title || gt`Choose a conversation`}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {threads.map((entry) => <SelectItem key={entry.id} value={entry.id}>
                    <span className="block max-w-80 truncate">{entry.title || entry.id}</span>
                  </SelectItem>)}
                </SelectPopup>
              </Select>
            </div>
          </div>
          {!devices.length && !access.isPending && (
            <p role="status" className="text-sm text-muted-foreground">
              <T>Pair a phone with this computer or send a draft from your phone first.</T>
            </p>
          )}
          {!threads.length && <p role="status" className="text-sm text-muted-foreground">
            <T>Start a conversation on this computer before sending.</T>
          </p>}
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={gt`Content type`}>
            {(["report", "code", "diff"] as const).map((value) => (
              <Button key={value} size="sm" variant={kind === value ? "secondary" : "ghost-muted"}
                aria-pressed={kind === value} disabled={busy} onClick={() => setKind(value)}>
                {kinds[value]}
              </Button>
            ))}
          </div>
          <Textarea rows={5} aria-label={gt`Text to send`} value={text} disabled={busy}
            placeholder={gt`Paste code, a report, or a diff summary`}
            aria-invalid={text.length > DROP_BOX_MAX_TEXT_LENGTH} onChange={(e) => setText(e.target.value)} />
          {text.length > DROP_BOX_MAX_TEXT_LENGTH && (
            <p role="alert" className="text-sm text-destructive-foreground">{tooLong}</p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={!canSend} onClick={() => void act(() => send(true))}>
              <ClipboardIcon /><T>Send clipboard</T>
            </Button>
            <Button disabled={!canSend || !text.trim() || text.length > DROP_BOX_MAX_TEXT_LENGTH}
              onClick={() => void act(() => send(false))}>
              <SendIcon /><T>Send text</T>
            </Button>
          </div>
          <h3 className="pt-3 text-sm font-medium"><T>Sent to phone</T></h3>
        </div>
      )}
      {!items && !syncError && <p role="status" className="py-6 text-sm text-muted-foreground">
        <T>Loading transfers…</T>
      </p>}
      {items && !shown.length && <p role="status" className="py-6 text-center text-sm text-muted-foreground">
        {outgoing ? gt`No transfers sent yet.` : gt`Drafts and screenshots sent from your phone will appear here.`}
      </p>}
      <ul className="divide-y border-t">
        {shown.map((item) => {
          const deviceId = outgoing ? item.targetDeviceId : item.sourceSessionId;
          const device = devices.find((d) => d.id === deviceId)?.label ?? deviceId?.slice(-8)
            ?? item.sourceDeviceId;
          const start = statusChange(item, "running");
          const fail = statusChange(item, "failed");
          const restore = statusChange(item, "received_desktop");
          const title = threads.find((entry) => entry.id === item.threadId)?.title || item.threadId;
          return (
            <li key={item.id} className="space-y-2.5 py-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="max-w-full truncate font-medium text-foreground">{device}</span>
                <time dateTime={item.createdAt}>{formatDateTimeTimestamp(item.createdAt, timestampFormat)}</time>
                <span className="ms-auto font-medium" role="status">{statuses[item.status]}</span>
              </div>
              <p className="truncate text-xs text-muted-foreground" title={title}>{title}</p>
              {item.text && <div tabIndex={0}
                className="max-h-40 overflow-y-auto whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed select-text">
                {item.kind === "code" || item.kind === "diff" ? <code>{item.text}</code> : item.text}
              </div>}
              {item.attachments.map((file) => (
                <div key={file.id} className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <PaperclipIcon className="size-3.5 shrink-0" />
                  <span className="truncate" title={file.name}>{file.name}</span>
                  <span className="shrink-0">{formatBytes(file.sizeBytes)}</span>
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2">
                {start && <Button size="sm" disabled={busy} onClick={() => void act(() => addDraft(item, start))}>
                  {staged.has(JSON.stringify([item.id, item.version]))
                    ? gt`Retry status update` : gt`Load into current draft`}
                </Button>}
                {!outgoing && <Button size="sm" variant="outline" disabled={busy}
                  onClick={() => void act(async () => {
                    await navigate({
                      to: "/$environmentId/$threadId",
                      params: buildThreadRouteParams(scopeThreadRef(environmentId, ThreadId.make(item.threadId))),
                    });
                    closeDesktopDropBoxDialog();
                  })}>
                  <ArrowUpRightIcon /><T>Open target conversation</T>
                </Button>}
                {fail && <Button size="sm" variant="ghost-muted" disabled={busy}
                  onClick={() => void act(() => update(fail))}><T>Mark as failed</T></Button>}
                {restore && <Button size="sm" variant="outline" disabled={busy}
                  onClick={() => void act(() => update(restore))}><T>Return to inbox</T></Button>}
                <div className="ms-auto flex gap-2">
                  {confirm === item.id && <Button size="sm" variant="ghost" disabled={busy}
                    onClick={() => setConfirm("")}><T>Cancel</T></Button>}
                  <Button size="sm" variant={confirm === item.id ? "destructive" : "ghost-destructive"}
                    disabled={busy} onClick={() => {
                      if (confirm !== item.id) { setConfirm(item.id); return; }
                      void act(async () => {
                        unwrap(await remove({ environmentId, input: { id: item.id, expectedVersion: item.version } }));
                        setItems((old) => old?.filter((row) => row.id !== item.id));
                      });
                    }}>
                    <Trash2Icon />{confirm === item.id ? gt`Confirm removal` : gt`Delete`}
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
