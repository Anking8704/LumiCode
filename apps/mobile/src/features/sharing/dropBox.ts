import { Atom } from "effect/reactivity";
import {
  DROP_BOX_MAX_ATTACHMENTS,
  DROP_BOX_MAX_TEXT_LENGTH,
  type EnvironmentId,
} from "@t3tools/contracts";
import type { DraftComposerAttachment } from "../../lib/composerImages";

export type DropBoxDraft = {environmentId:EnvironmentId;threadId:string;text:string;attachments:readonly DraftComposerAttachment[]};
export function transferLimit(text: string, attachmentCount: number) {
  if (attachmentCount > DROP_BOX_MAX_ATTACHMENTS) return "attachments";
  if (text.length > DROP_BOX_MAX_TEXT_LENGTH) return "text";
  return null;
}
export type DropBoxRoute = {mode:"approvals"|"screenshot"|"inbox"} | {mode:"draft";draft:DropBoxDraft};
export const dropBoxRouteAtom=Atom.make<DropBoxRoute|null>(null).pipe(Atom.keepAlive);
export const voiceShortcutAtom=Atom.make(false).pipe(Atom.keepAlive);
