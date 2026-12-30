import { useGT } from "gt-react";
import { create } from "zustand";
import { useAttachmentUploadStore } from "~/lib/attachmentUploadQueue";
import { Button } from "../ui/button";

interface PendingSend {
  readonly ids: ReadonlyArray<string>;
  readonly cancel: () => void;
}

const usePendingSends = create<ReadonlyMap<string, PendingSend>>(() => new Map());

export function trackAttachmentSend(messageId: string, send: PendingSend) {
  usePendingSends.setState((sends) => new Map(sends).set(messageId, send), true);
  return () =>
    usePendingSends.setState((sends) => {
      const next = new Map(sends);
      next.delete(messageId);
      return next;
    }, true);
}

export function PendingAttachmentSend({ messageId }: { messageId: string }) {
  const send = usePendingSends((sends) => sends.get(messageId));
  return send ? <UploadProgress send={send} /> : null;
}

function UploadProgress({ send }: { send: PendingSend }) {
  const gt = useGT();
  const ready = useAttachmentUploadStore(
    ({ uploadsByImageId }) =>
      send.ids.filter((id) => uploadsByImageId[id]?.status === "ready").length,
  );
  const total = send.ids.length;
  const current = Math.min(ready + 1, total);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
      <span role="status">{gt`Uploading attachment ${{ current }} of ${{ total }}…`}</span>
      <Button
        size="xs"
        variant="outline"
        type="button"
        onClick={send.cancel}
      >{gt`Cancel send`}</Button>
    </span>
  );
}
