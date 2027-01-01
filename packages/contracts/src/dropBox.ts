import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { EnvironmentAuthorizationError } from "./auth.ts";

export const DROP_BOX_MAX_ATTACHMENTS = 16;
export const DROP_BOX_MAX_TEXT_LENGTH = 256 * 1024;

const identifier = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(256),
  Schema.isPattern(/^[^\s\x00-\x1f]+$/),
);
const version = Schema.Int.check(Schema.isGreaterThan(0));

export const DropBoxStatus = Schema.Literals([
  "saved_local",
  "sending",
  "received_desktop",
  "running",
  "failed",
  "sent_mobile",
  "received_mobile",
]);
export type DropBoxStatus = typeof DropBoxStatus.Type;

export const DropBoxAttachment = Schema.Struct({
  id: identifier,
  name: Schema.String.check(Schema.isMaxLength(512)),
  mimeType: Schema.String.check(Schema.isMaxLength(128)),
  sizeBytes: Schema.Int.check(Schema.isGreaterThan(0)),
});

const fields = {
  id: identifier,
  sourceDeviceId: identifier,
  // For a desktop reply this is the target phone's authenticated session id.
  targetDeviceId: Schema.optionalKey(identifier),
  threadId: identifier,
  direction: Schema.Literals(["to_desktop", "to_mobile"]),
  kind: Schema.Literals(["text", "draft", "image", "voice", "code", "diff", "report"]),
  text: Schema.String.check(Schema.isMaxLength(DROP_BOX_MAX_TEXT_LENGTH)),
  attachments: Schema.Array(DropBoxAttachment).check(Schema.isMaxLength(DROP_BOX_MAX_ATTACHMENTS)),
};

export const DropBoxCreateInput = Schema.Struct(fields).check(
  Schema.makeFilter((v) => v.text.trim().length > 0 || v.attachments.length > 0 || "Empty transfer"),
);
export type DropBoxCreateInput = typeof DropBoxCreateInput.Type;

export const DropBoxItem = Schema.Struct({
  ...fields,
  // Assigned by the server. Legacy receipts and local drafts lack a trusted sender.
  sourceSessionId: Schema.optionalKey(identifier),
  version,
  status: DropBoxStatus,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type DropBoxItem = typeof DropBoxItem.Type;

export const DropBoxListInput = Schema.Struct({
  deviceId: identifier,
  threadId: Schema.optionalKey(identifier),
  before: Schema.optionalKey(identifier),
});
export type DropBoxListInput = typeof DropBoxListInput.Type;

export const DropBoxListResult = Schema.Struct({
  items: Schema.Array(DropBoxItem),
  next: Schema.NullOr(identifier),
  desktopOwner: Schema.optionalKey(Schema.Boolean),
});
export type DropBoxListResult = typeof DropBoxListResult.Type;

export const DropBoxRemoveInput = Schema.Struct({ id: identifier, expectedVersion: version });
export type DropBoxRemoveInput = typeof DropBoxRemoveInput.Type;

export const DropBoxMarkInput = Schema.Struct({
  ...DropBoxRemoveInput.fields,
  status: Schema.Literals(["received_desktop", "running", "failed", "received_mobile"]),
});
export type DropBoxMarkInput = typeof DropBoxMarkInput.Type;

export class DropBoxError extends Schema.TaggedError<DropBoxError>()("DropBoxError", {
  code: Schema.Literals(["conflict", "missing", "invalid", "full", "storage"]),
}) {}

export const DROP_BOX_METHODS = {
  dropBoxCreate: "dropBox.create",
  dropBoxList: "dropBox.list",
  dropBoxMark: "dropBox.mark",
  dropBoxRemove: "dropBox.remove",
} as const;

const error = Schema.Union([DropBoxError, EnvironmentAuthorizationError]);
export const DropBoxRpcs = [
  Rpc.make(DROP_BOX_METHODS.dropBoxCreate, { payload: DropBoxCreateInput, success: DropBoxItem, error }),
  Rpc.make(DROP_BOX_METHODS.dropBoxList, { payload: DropBoxListInput, success: DropBoxListResult, error }),
  Rpc.make(DROP_BOX_METHODS.dropBoxMark, { payload: DropBoxMarkInput, success: DropBoxItem, error }),
  Rpc.make(DROP_BOX_METHODS.dropBoxRemove, { payload: DropBoxRemoveInput, success: Schema.Void, error }),
] as const;
