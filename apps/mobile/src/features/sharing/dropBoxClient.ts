import {
  type AtomCommand,
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  DROP_BOX_MAX_ATTACHMENTS,
  DropBoxCreateInput,
  DropBoxError,
  DropBoxItem,
  EnvironmentId,
  WS_METHODS,
} from "@t3tools/contracts";
import { imageMimeType } from "@t3tools/shared/image";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import { uploadComposerAttachment } from "../../lib/attachmentUpload";
import { DraftComposerAttachmentSchema } from "../../lib/composer-image-schema";
import { resolveOwnedComposerAttachmentFileUri } from "../../lib/composerAttachmentFiles";
import { isComposerImageAttachment, type DraftComposerAttachment } from "../../lib/composerImages";
import { SerializedAsyncQueue } from "../../lib/serialized-async-queue";
import { uuidv4 } from "../../lib/uuid";
import { loadOrCreateAgentAwarenessDeviceId } from "../../persistence/imperative";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession, readEnvironmentScope } from "../../state/session";
import { transferLimit, type DropBoxDraft } from "./dropBox";

const create = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.dropBoxCreate, label: WS_METHODS.dropBoxCreate,
});
const list = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.dropBoxList, label: WS_METHODS.dropBoxList,
});
const mark = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.dropBoxMark, label: WS_METHODS.dropBoxMark,
});
const remove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.dropBoxRemove, label: WS_METHODS.dropBoxRemove,
});

async function run<W, A, E>(rpc: AtomCommand<W, A, E>, target: NoInfer<W>) {
  const result = await runAtomCommand(appAtomRegistry, rpc, target, { reportFailure: false });
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  return result.value;
}

function sessionId(environmentId: EnvironmentId) {
  const state = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
  return AsyncResult.getOrElse(state, () => null)?.sessionId;
}

const record = Schema.Struct({
  environmentId: EnvironmentId,
  item: DropBoxItem,
  files: Schema.Array(DraftComposerAttachmentSchema).check(Schema.isMaxLength(DROP_BOX_MAX_ATTACHMENTS)),
}).check(Schema.makeFilter(({ item, files }) =>
  item.text.trim().length > 0 || item.attachments.length > 0 || files.length > 0 || "Empty transfer"));
export type Transfer = typeof record.Type;
const storageKey = "lumicode.drop-box.v1";
const queue = new SerializedAsyncQueue();
const decodeRecord = Schema.decodeUnknownOption(record);
const decodeQueue = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Unknown)));
const encodeQueue = Schema.encodeSync(Schema.fromJsonString(Schema.Array(record)));

function decodeTransfers(saved: string | null) {
  const rows: Transfer[] = [];
  const rejected: unknown[] = [];
  if (saved !== null) {
    const array = decodeQueue(saved);
    if (Option.isNone(array)) rejected.push(saved);
    else for (const value of array.value) {
      const decoded = decodeRecord(value);
      if (Option.isSome(decoded)) rows.push(decoded.value);
      else rejected.push(value);
    }
  }
  return { rows, rejected };
}

export async function readTransfers() {
  const storage = (await import("expo-sqlite/kv-store")).default;
  return decodeTransfers(await storage.getItemAsync(storageKey)).rows;
}

function change(transform: (rows: readonly Transfer[]) => readonly Transfer[]) {
  return queue.run(async () => {
    const storage = (await import("expo-sqlite/kv-store")).default;
    const saved = await storage.getItemAsync(storageKey);
    const { rows, rejected } = decodeTransfers(saved);
    const next = transform(rows);
    const encoded = encodeQueue(next);
    // Keep the original malformed records (and their files) available for recovery.
    if (rejected.length) {
      await storage.setItemAsync(storageKey + ".quarantine." + uuidv4(), JSON.stringify(rejected));
    }
    if (saved !== encoded) await storage.setItemAsync(storageKey, encoded);
    return next;
  });
}

const sameRow = (a: Transfer, b: Transfer) =>
  a.environmentId === b.environmentId && a.item.id === b.item.id;
function upsert(row: Transfer) {
  return change((rows) => [row, ...rows.filter((previous) => !sameRow(previous, row))]);
}

function validateContent(text: string, count: number) {
  const limit = transferLimit(text, count);
  if (limit) throw new RangeError(limit);
  if (!text.trim() && count === 0) throw new DropBoxError({ code: "invalid" });
}

export async function saveTransfer(draft: DropBoxDraft) {
  validateContent(draft.text, draft.attachments.length);
  const sourceDeviceId = await loadOrCreateAgentAwarenessDeviceId();
  const createdAt = new Date().toISOString();
  const id = uuidv4();
  const files: DraftComposerAttachment[] = [];
  // The composer and share inbox can independently discard the originals.
  const { Directory, File, Paths } = await import("expo-file-system");
  const dir = new Directory(Paths.document, "drop-box", id);
  try {
    for (const attachment of draft.attachments) {
      if (!attachment.fileUri) {
        files.push(attachment);
        continue;
      }
      dir.create({ idempotent: true, intermediates: true });
      const local = new File(dir, String(files.length));
      const uri = resolveOwnedComposerAttachmentFileUri(attachment.fileUri, Paths.document.uri);
      await new File(uri ?? attachment.fileUri).copy(local);
      if (local.size !== attachment.sizeBytes) throw new DropBoxError({ code: "storage" });
      files.push({
        ...attachment, fileUri: local.uri,
        ...(attachment.type === "image" ? { previewUri: local.uri } : {}),
      });
    }
    const row: Transfer = {
      environmentId: draft.environmentId,
      files,
      item: {
        id, sourceDeviceId, threadId: draft.threadId, direction: "to_desktop",
        kind: files.some((f) => f.mimeType.startsWith("audio/")) ? "voice"
          : files.length && !draft.text ? "image" : "draft",
        text: draft.text, attachments: [], createdAt, updatedAt: createdAt,
        status: "saved_local", version: 1,
      },
    };
    await upsert(row);
    return row;
  } catch (error) {
    if (dir.exists) dir.delete();
    throw error;
  }
}

async function cleanFiles(id: string) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return;
  const { Directory, Paths } = await import("expo-file-system");
  const dir = new Directory(Paths.document, "drop-box", id);
  if (dir.exists) dir.delete();
}

const active = new Set<string>();
// Discard a list response overtaken by a send, a removal or a newer refresh.
const snapshots = new Map<EnvironmentId, symbol>();
const key = (row: Transfer) => JSON.stringify([row.environmentId, row.item.id]);
export const transferActive = (row: Transfer) => active.has(key(row));
export const localDraft = (item: DropBoxItem) =>
  item.direction === "to_desktop" && item.version === 1 && !item.sourceSessionId &&
  (item.status === "saved_local" || item.status === "sending" || item.status === "failed");

function matchesReceipt(row: Transfer, receipt: DropBoxItem) {
  const { item } = row;
  return !!receipt.sourceSessionId && receipt.sourceSessionId === sessionId(row.environmentId) &&
    receipt.direction === "to_desktop" && receipt.id === item.id &&
    receipt.threadId === item.threadId && receipt.sourceDeviceId === item.sourceDeviceId &&
    receipt.text === item.text && receipt.kind === item.kind &&
    (receipt.status === "received_desktop" || receipt.status === "running" ||
      (receipt.status === "failed" && receipt.version > 1)) &&
    receipt.attachments.length === row.files.length &&
    receipt.attachments.every((attachment, i) => {
      const uploaded = item.attachments[i];
      return uploaded && attachment.id !== uploaded.id && attachment.name === uploaded.name &&
        attachment.sizeBytes === uploaded.sizeBytes && attachment.mimeType === uploaded.mimeType;
    });
}

// The shared composer schema also accepts explicit undefined in optional fields.
function uploadFile(file: Transfer["files"][number]): DraftComposerAttachment {
  const fields = { id: file.id, name: file.name, sizeBytes: file.sizeBytes, mimeType: file.mimeType };
  return file.type === "image"
    ? {
        ...fields, type: "image", previewUri: file.previewUri,
        ...(file.fileUri ? { fileUri: file.fileUri } : {}),
        ...(file.dataUrl ? { dataUrl: file.dataUrl } : {}),
      }
    : { ...fields, type: "file", fileUri: file.fileUri };
}

export async function sendTransfer(row: Transfer, changed: () => void) {
  const { environmentId, item } = row;
  validateContent(item.text, Math.max(row.files.length, item.attachments.length));
  if (transferActive(row)) return;
  if (!localDraft(item) || !Schema.is(record)(row) || item.attachments.length > row.files.length) {
    throw new DropBoxError({ code: "invalid" });
  }
  snapshots.delete(environmentId);
  active.add(key(row));
  let transfer: Transfer = { ...row, item: { ...item, status: "sending" } };
  async function submit(resume: boolean) {
    const attachments = resume ? [...item.attachments] : [];
    if (!resume) {
      transfer = { ...transfer, item: { ...transfer.item, attachments: [] } };
      await upsert(transfer);
    }
    for (const stored of row.files.slice(attachments.length)) {
      const file = uploadFile(stored);
      const id = await Effect.runPromise(uploadComposerAttachment(environmentId, file));
      const mimeType = isComposerImageAttachment(file) ? imageMimeType(file) ?? file.mimeType : file.mimeType;
      attachments.push({ id, name: file.name, mimeType, sizeBytes: file.sizeBytes });
      transfer = { ...transfer, item: { ...transfer.item, attachments: [...attachments] } };
      await upsert(transfer);
    }
    const input = Schema.decodeUnknownSync(DropBoxCreateInput)({ ...item, attachments });
    return run(create, { environmentId, input });
  }
  try {
    await upsert(transfer);
    changed();
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      throw new DropBoxError({ code: "storage" });
    }
    // Try the exact checkpoint first: a previous create may have committed before losing its reply.
    const receipt = await submit(true).catch((error: unknown) => {
      if (!row.files.length || !Schema.is(DropBoxError)(error) || error.code !== "missing") throw error;
      return submit(false);
    });
    if (!matchesReceipt(transfer, receipt)) throw new DropBoxError({ code: "invalid" });
    await upsert({ environmentId, item: receipt, files: [] });
  } catch (error) {
    await upsert({ ...transfer, item: { ...transfer.item, status: "failed" } });
    throw error;
  } finally {
    snapshots.delete(environmentId);
    active.delete(key(row));
    changed();
  }
  if (row.files.length) await cleanFiles(item.id);
}

export async function refreshTransfers(environmentId: EnvironmentId) {
  const token = Symbol();
  snapshots.set(environmentId, token);
  const deviceId = await loadOrCreateAgentAwarenessDeviceId();
  const session = sessionId(environmentId);
  if (!session) throw new DropBoxError({ code: "storage" });
  let before: string | undefined;
  const remote = new Map<string, DropBoxItem>();
  for (let i = 0; i < 16; i++) {
    const page = await run(list, { environmentId, input: { deviceId, ...(before ? { before } : {}) } });
    for (const item of page.items) {
      if (item.direction === "to_mobile" ? item.targetDeviceId === session : item.sourceSessionId === session) {
        remote.set(item.id, item);
      }
    }
    if (!page.next) break;
    if (i === 15) throw new DropBoxError({ code: "conflict" });
    before = page.next;
  }
  const confirmed: string[] = [];
  const saved = await change((rows) => {
    if (snapshots.get(environmentId) !== token) return rows;
    if (sessionId(environmentId) !== session) throw new DropBoxError({ code: "conflict" });
    const keep = rows.filter((row) => {
      if (row.environmentId !== environmentId) return true;
      const next = remote.get(row.item.id);
      if (transferActive(row) || (next && next.version < row.item.version) ||
        (localDraft(row.item) && (!next || !matchesReceipt(row, next)))) {
        remote.delete(row.item.id);
        return true;
      }
      if (next && row.files.length && matchesReceipt(row, next)) confirmed.push(row.item.id);
      return false;
    });
    return [...Array.from(remote.values(), (item) => ({ environmentId, item, files: [] })), ...keep];
  });
  for (const id of confirmed) await cleanFiles(id);
  if (snapshots.get(environmentId) !== token) return saved;
  // Acknowledge delivery only after the phone's durable copy exists. Retry on the next sync.
  const delivered: DropBoxItem[] = [];
  for (const item of remote.values()) {
    if (item.direction !== "to_mobile" || item.status !== "sent_mobile") continue;
    const result = await run(mark, {
      environmentId, input: { id: item.id, expectedVersion: item.version, status: "received_mobile" },
    });
    delivered.push(result);
  }
  if (!delivered.length) return saved;
  return change((rows) => rows.map((row) => {
    if (row.environmentId !== environmentId) return row;
    const receipt = delivered.find((item) => item.id === row.item.id);
    return receipt && receipt.version > row.item.version ? { ...row, item: receipt } : row;
  }));
}

export async function removeTransfer(row: Transfer) {
  if (transferActive(row)) return;
  snapshots.delete(row.environmentId);
  if (!localDraft(row.item)) {
    await run(remove, {
      environmentId: row.environmentId,
      input: { id: row.item.id, expectedVersion: row.item.version },
    });
  }
  snapshots.delete(row.environmentId);
  await change((rows) => rows.filter((r) => !sameRow(r, row)));
  if (row.files.length) await cleanFiles(row.item.id);
}
