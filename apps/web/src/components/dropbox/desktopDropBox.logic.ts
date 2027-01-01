import {
  AuthOrchestrationOperateScope,
  DROP_BOX_MAX_TEXT_LENGTH,
  type AuthClientSession,
  type DropBoxCreateInput,
  type DropBoxItem,
  type DropBoxListResult,
  type DropBoxMarkInput,
} from "@t3tools/contracts";

export type OutgoingKind = "code" | "report" | "diff";

export async function readDesktopDropBox(
  list: (before?: string) => Promise<DropBoxListResult>,
): Promise<readonly DropBoxItem[] | null> {
  const items = new Map<string, DropBoxItem>();
  let before: string | undefined;
  for (let page = 0; page < 16; page++) {
    const result = await list(before);
    if (!result.desktopOwner) return null;
    for (const item of result.items) {
      if ((items.get(item.id)?.version ?? 0) < item.version) items.set(item.id, item);
    }
    if (!result.next) return [...items.values()];
    before = result.next;
  }
  throw new Error("Incomplete Drop Box snapshot");
}

type Device = Pick<AuthClientSession, "sessionId" | "client" | "current" | "permissions" | "scopes">;

// Session IDs route replies. Display labels, including the claimed sourceDeviceId, never do.
export function phoneRecipients(sessions: readonly Device[] | null, items: readonly DropBoxItem[]) {
  const senders = new Set<string>();
  for (const item of items) {
    if (item.direction === "to_desktop" && item.sourceSessionId) senders.add(item.sourceSessionId);
  }
  if (!sessions) return [...senders].map((id) => ({ id, label: id.slice(-8) }));
  return sessions.flatMap(({ sessionId, current, client, permissions, scopes }) => {
    if (current || !(permissions ?? scopes).includes(AuthOrchestrationOperateScope)) return [];
    if (client.deviceType !== "mobile" && client.deviceType !== "tablet" && !senders.has(sessionId)) {
      return [];
    }
    const name = client.label || client.os;
    return [{ id: sessionId, label: name ? name + " · " + sessionId.slice(-8) : sessionId.slice(-8) }];
  });
}

export function outgoingTransfer(
  request: {
    id: string;
    threadId: string;
    targetDeviceId: string;
    kind: OutgoingKind;
    text: string;
  },
  pending: DropBoxCreateInput | null,
): DropBoxCreateInput | null {
  if (!request.threadId || !request.targetDeviceId || !request.text.trim() ||
    request.text.length > DROP_BOX_MAX_TEXT_LENGTH) return null;
  if (pending && pending.targetDeviceId === request.targetDeviceId &&
    pending.threadId === request.threadId && pending.text === request.text &&
    pending.kind === request.kind) return pending;
  return { ...request, direction: "to_mobile", sourceDeviceId: "desktop", attachments: [] };
}

export function statusChange(
  item: DropBoxItem,
  status: "running" | "failed" | "received_desktop",
): DropBoxMarkInput | null {
  if (item.direction !== "to_desktop") return null;
  const allowed = item.status === "received_desktop" ? status !== "received_desktop"
    : item.status === "running" ? status === "failed"
    : item.status === "failed" && status === "received_desktop";
  return allowed ? { id: item.id, expectedVersion: item.version, status } : null;
}
