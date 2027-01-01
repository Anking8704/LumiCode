import {
  DropBoxCreateInput,
  DropBoxError,
  DropBoxItem,
  type DropBoxListInput,
  type DropBoxListResult,
  type DropBoxMarkInput,
  type DropBoxRemoveInput,
  getProviderAttachmentLimitError,
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts";
import { imageMimeTypeFromBytes, isSvgAttachment } from "@t3tools/shared/image";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Mime from "effect/http/Mime";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import {
  attachmentFileExtension,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  parseAttachmentFileExtension,
  parseThreadSegmentFromAttachmentId,
  planAttachmentClaim,
  removeAttachmentFiles,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import { ServerConfig } from "../config.ts";
import { inferImageExtension } from "../imageMime.ts";
import {
  type AuthenticatedSession,
  INTERNAL_ADMINISTRATIVE_BOOTSTRAP_SUBJECT,
} from "../auth/EnvironmentAuth.ts";

type Attachment = DropBoxItem["attachments"][number];
const storedItem = Schema.Struct({
  ...DropBoxItem.fields,
  uploadIds: Schema.optionalKey(Schema.Array(Schema.String)),
  folder: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^item-[a-zA-Z0-9_-]+$/))),
});
type StoredItem = typeof storedItem.Type;
type Caller = Pick<AuthenticatedSession, "sessionId" | "subject" | "method">;

// Presentation metadata and the request's deviceId are client controlled.
const desktopOwner = (caller: Caller) =>
  caller.subject === "desktop-bootstrap" ||
  (caller.subject === INTERNAL_ADMINISTRATIVE_BOOTSTRAP_SUBJECT &&
    caller.method === "browser-session-cookie");
const visibleTo = (item: StoredItem, caller: Caller) =>
  desktopOwner(caller) ||
  (item.sourceSessionId !== undefined && (item.direction === "to_desktop"
    ? item.sourceSessionId === caller.sessionId
    : item.targetDeviceId === caller.sessionId));

const queue = Schema.fromJsonString(Schema.Array(storedItem).check(Schema.isMaxLength(256)));
const storage = () => new DropBoxError({ code: "storage" });
const invalid = () => new DropBoxError({ code: "invalid" });
const missing = () => new DropBoxError({ code: "missing" });
const sourceError = (error: { readonly reason: { readonly _tag: string } }) =>
  error.reason._tag === "NotFound" ? missing() : storage();
const receipt = ({ uploadIds: _ids, folder: _folder, ...item }: StoredItem): DropBoxItem => item;

const samePayload = (item: StoredItem, input: DropBoxCreateInput) =>
  item.sourceDeviceId === input.sourceDeviceId &&
  item.targetDeviceId === input.targetDeviceId &&
  item.threadId === input.threadId &&
  item.direction === input.direction &&
  item.kind === input.kind &&
  item.text === input.text &&
  item.attachments.length === input.attachments.length &&
  item.attachments.every((a, i) => {
    const b = input.attachments[i];
    return b !== undefined && (item.uploadIds?.[i] ?? a.id) === b.id &&
      a.name === b.name && a.sizeBytes === b.sizeBytes && a.mimeType === b.mimeType;
  });

function matchesUpload(file: Attachment, extension: string, bytes: Uint8Array) {
  if (/[\x00-\x1f\x7f]/.test(file.mimeType)) return false;
  const mime = file.mimeType.toLowerCase().split(";", 1)[0]?.trim() ?? "";
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(mime)) return false;
  const image = imageMimeTypeFromBytes(bytes);
  if (parseAttachmentFileExtension(file.id) === null) {
    return isProviderSendTurnSupportedImageMimeType(mime) &&
      image === mime && inferImageExtension({ mimeType: mime }) === extension;
  }
  const name = isSvgAttachment(file) && !/\.svg$/i.test(file.name) ? file.name + ".svg" : file.name;
  if (attachmentFileExtension(name) !== extension) return false;
  if (image || isProviderSendTurnSupportedImageMimeType(mime)) return image === mime;
  const expected = Option.getOrUndefined(Mime.getType(name));
  if (mime === "application/octet-stream" || expected === mime) return true;
  if (!expected) return mime.startsWith("text/") || Option.isSome(Mime.getExtension(mime));
  // Native pickers use several equivalent labels for source code and voice recordings.
  return (mime.startsWith("text/") && (expected.startsWith("text/") || extension === ".ts")) ||
    (extension === ".m4a" && ["audio/m4a", "audio/mp4", "audio/x-m4a"].includes(mime)) ||
    (extension === ".wav" && ["audio/wav", "audio/x-wav"].includes(mime));
}

export class DropBoxService extends Context.Service<DropBoxService, {
  readonly create: (input: DropBoxCreateInput, caller: Caller) => Effect.Effect<DropBoxItem, DropBoxError>;
  readonly list: (input: DropBoxListInput, caller: Caller) => Effect.Effect<DropBoxListResult, DropBoxError>;
  readonly mark: (input: DropBoxMarkInput, caller: Caller) => Effect.Effect<DropBoxItem, DropBoxError>;
  readonly remove: (input: DropBoxRemoveInput, caller: Caller) => Effect.Effect<void, DropBoxError>;
}>()("lumicode/device/DropBoxService") {}

export const makeDropBoxService = Effect.fn("DropBoxService.make")(function* (
  file?: string,
  uploads?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lock = yield* Semaphore.make(1);
  const root = file ? path.join(path.dirname(file), "drop-box-attachments") : null;
  const attachmentsDir = uploads ?? (file ? path.join(path.dirname(file), "attachments") : null);
  let items: readonly StoredItem[] = file && (yield* fs.exists(file).pipe(Effect.mapError(storage)))
    ? yield* fs.readFileString(file).pipe(Effect.flatMap(Schema.decodeEffect(queue)), Effect.mapError(storage))
    : [];

  const commit = Effect.fn("DropBoxService.commit")(function* (next: readonly StoredItem[]) {
    if (next.length > 256 || next.reduce((n, item) => n + item.text.length, 0) > 4 * 1024 * 1024) {
      return yield* new DropBoxError({ code: "full" });
    }
    if (file) {
      const data = yield* Schema.encodeEffect(queue)(next).pipe(Effect.mapError(storage));
      const temp = file + ".tmp";
      yield* fs.writeFileString(temp, data, { mode: 0o600 }).pipe(
        Effect.andThen(fs.rename(temp, file)),
        Effect.onError(() => fs.remove(temp, { force: true }).pipe(Effect.ignore)),
        Effect.mapError(storage),
      );
    }
    items = next;
  }, Effect.uninterruptible);

  const discard = Effect.fn("DropBoxService.discard")(function* (
    folder: string,
    aliases: readonly string[],
  ) {
    const results = yield* Effect.all([
      ...aliases.map((alias) => removeAttachmentFiles(fs, alias)),
      fs.remove(folder, { recursive: true, force: true }),
    ], { mode: "result" });
    if (results.some((result) => result._tag === "Failure")) return yield* storage();
  });

  const persist = Effect.fn("DropBoxService.persist")(function* (item: DropBoxItem, legacy?: StoredItem) {
    if (!item.attachments.length) {
      yield* commit([item, ...items]);
      return item;
    }
    if (!root || !attachmentsDir) return yield* storage();
    const uploadIds = item.attachments.map((a) => a.id);
    const isImage = (a: Attachment) => parseAttachmentFileExtension(a.id) === null ||
      isProviderSendTurnSupportedImageMimeType(a.mimeType.split(";", 1)[0]?.trim() ?? "");
    if (new Set(uploadIds).size !== uploadIds.length ||
      getProviderAttachmentLimitError(item.attachments.map((a) => ({
        type: isImage(a) ? "image" : "file", mimeType: a.mimeType, sizeBytes: a.sizeBytes,
      } as const)))) return yield* invalid();

    yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 }).pipe(Effect.mapError(storage));
    // Never interpolate a client item id into a path. The private copy owns the bytes;
    // a non-pending hard link makes them readable through the existing signed asset route.
    const folder = yield* fs.makeTempDirectory({ directory: root, prefix: "item-" }).pipe(
      Effect.mapError(storage),
    );
    const aliases: string[] = [];
    return yield* Effect.gen(function* () {
      const attachments: Attachment[] = [];
      for (const attachment of item.attachments) {
        const limit = isImage(attachment)
          ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES : PROVIDER_SEND_TURN_MAX_FILE_BYTES;
        if (attachment.sizeBytes > limit || !/^[a-z0-9_-]+$/i.test(attachment.id) ||
          parseThreadSegmentFromAttachmentId(attachment.id) !== PENDING_ATTACHMENT_THREAD_SEGMENT ||
          !attachment.name.trim() || /[/\\\x00-\x1f]/.test(attachment.name)) return yield* invalid();
        const claim = planAttachmentClaim({
          attachmentsDir, threadId: "drop-box", attachmentId: attachment.id,
        });
        if (!claim.ok) return yield* missing();
        const info = yield* fs.lstat(claim.currentPath).pipe(Effect.mapError(sourceError));
        if (info.type !== "File" || Number(info.size) !== attachment.sizeBytes) return yield* invalid();
        const copy = path.join(folder, path.basename(claim.finalPath));
        yield* fs.copyFile(claim.currentPath, copy).pipe(Effect.mapError(sourceError));
        const header = yield* Effect.scoped(Effect.gen(function* () {
          const handle = yield* fs.open(copy);
          if (Number((yield* handle.stat).size) !== attachment.sizeBytes) return Option.none<Uint8Array>();
          return yield* handle.readAlloc(32);
        })).pipe(Effect.mapError(storage));
        if (Option.isNone(header) || !matchesUpload(attachment, path.extname(copy), header.value)) {
          return yield* invalid();
        }
        const linked = yield* fs.link(copy, claim.finalPath).pipe(
          Effect.as(true),
          Effect.catchIf((error) => error.reason._tag === "Unknown" ||
            error.reason._tag === "PermissionDenied", () => Effect.succeed(false)),
          Effect.mapError(storage),
        );
        if (!linked) {
          // Reserve the alias exclusively on volumes without hard links.
          yield* fs.writeFile(claim.finalPath, new Uint8Array(), { flag: "wx", mode: 0o600 }).pipe(
            Effect.mapError(storage),
          );
        }
        aliases.push(claim.finalPath);
        if (!linked) yield* fs.copyFile(copy, claim.finalPath).pipe(Effect.mapError(storage));
        attachments.push({ ...attachment, id: claim.finalId });
      }
      const stored = { ...item, attachments, uploadIds, folder: path.basename(folder) };
      yield* commit(legacy ? items.map((row) => row === legacy ? stored : row) : [stored, ...items]);
      return receipt(stored);
    }).pipe(Effect.onError(() => discard(folder, aliases).pipe(Effect.ignore)));
  }, Effect.uninterruptible);

  // Upgrade pre-claim receipts in place while their uploads are still available. A legacy
  // device label cannot establish ownership, so these remain visible only to the desktop.
  for (const legacy of items) {
    if (!legacy.folder && !legacy.sourceSessionId && legacy.attachments.length) {
      yield* persist(receipt(legacy), legacy).pipe(
        Effect.catchTags({
          DropBoxError: (error) => Effect.logWarning("Could not recover a legacy Drop Box attachment", {
            code: error.code,
          }),
        }),
      );
    }
  }

  const now = Clock.currentTimeMillis.pipe(Effect.map((ms) => new Date(ms).toISOString()));
  const create = Effect.fn("DropBoxService.create")(function* (request: DropBoxCreateInput, caller: Caller) {
    const decoded = Schema.decodeUnknownOption(DropBoxCreateInput)(request);
    if (Option.isNone(decoded)) return yield* invalid();
    const input = decoded.value;
    if (input.direction === "to_mobile" && (!desktopOwner(caller) || !input.targetDeviceId ||
      input.targetDeviceId === caller.sessionId)) return yield* invalid();
    const existing = items.find((i) => i.id === input.id);
    if (existing) {
      if (existing.sourceSessionId !== caller.sessionId || !samePayload(existing, input)) {
        return yield* new DropBoxError({ code: "conflict" });
      }
      return receipt(existing);
    }
    const createdAt = yield* now;
    return yield* persist({
      ...input, sourceSessionId: caller.sessionId,
      status: input.direction === "to_desktop" ? "received_desktop" : "sent_mobile",
      version: 1, createdAt, updatedAt: createdAt,
    });
  }, lock.withPermits(1));

  const list = Effect.fn("DropBoxService.list")(function* (input: DropBoxListInput, caller: Caller) {
    const visible = items.filter((i) =>
      visibleTo(i, caller) && (!input.threadId || i.threadId === input.threadId));
    const offset = input.before ? visible.findIndex((i) => i.id === input.before) + 1 : 0;
    if (input.before && !offset) return yield* missing();
    const page = visible.slice(offset, offset + 16).map(receipt);
    return {
      items: page, next: offset + page.length < visible.length ? page.at(-1)!.id : null,
      desktopOwner: desktopOwner(caller),
    };
  });

  const find = (input: DropBoxRemoveInput, caller: Caller, marking = false) => {
    const item = items.find((i) => i.id === input.id);
    if (!item || !visibleTo(item, caller)) return Effect.fail(missing());
    if (marking && (item.direction === "to_desktop"
      ? !desktopOwner(caller) : item.targetDeviceId !== caller.sessionId)) {
      return Effect.fail(missing());
    }
    if (item.version !== input.expectedVersion) return Effect.fail(new DropBoxError({ code: "conflict" }));
    return Effect.succeed(item);
  };
  const mark = Effect.fn("DropBoxService.mark")(function* (input: DropBoxMarkInput, caller: Caller) {
    const item = yield* find(input, caller, true);
    if (item.status === input.status) return receipt(item);
    const allowed = item.direction === "to_mobile"
      ? item.status === "sent_mobile" && input.status === "received_mobile"
      : item.status === "received_desktop" ? input.status === "running" || input.status === "failed"
      : item.status === "running" ? input.status === "failed"
      : item.status === "failed" && input.status === "received_desktop";
    if (!allowed) return yield* invalid();
    const updated = { ...item, version: item.version + 1, status: input.status, updatedAt: yield* now };
    yield* commit(items.map((i) => i === item ? updated : i));
    return receipt(updated);
  }, lock.withPermits(1));

  const remove = Effect.fn("DropBoxService.remove")(function* (input: DropBoxRemoveInput, caller: Caller) {
    const item = yield* find(input, caller);
    yield* commit(items.filter((i) => i !== item));
    if (root && attachmentsDir && item.folder) {
      const aliases = item.attachments.flatMap(({ id }) => {
        if (parseThreadSegmentFromAttachmentId(id) !== "drop-box") return [];
        const alias = resolveAttachmentPathById({ attachmentsDir, attachmentId: id });
        return alias ? [alias] : [];
      });
      yield* discard(path.join(root, item.folder), aliases);
    }
  }, Effect.uninterruptible, lock.withPermits(1));
  return DropBoxService.of({ create, list, mark, remove });
});

export const layer = Layer.effect(DropBoxService, Effect.gen(function* () {
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  return yield* makeDropBoxService(path.join(config.stateDir, "drop-box.json"), config.attachmentsDir);
}));
