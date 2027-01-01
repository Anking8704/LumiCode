import { AuthSessionId, DROP_BOX_MAX_TEXT_LENGTH, type DropBoxItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { outgoingTransfer, phoneRecipients, readDesktopDropBox, statusChange } from "./desktopDropBox.logic";

const item: DropBoxItem = {
  id: "one", threadId: "conversation", direction: "to_desktop", kind: "draft",
  text: "keep this", attachments: [], sourceDeviceId: "spoofed", sourceSessionId: "phone",
  status: "received_desktop", version: 1, createdAt: "2026-10-01", updatedAt: "2026-10-01",
};

describe("desktop Drop Box", () => {
  it("reads every authorized page and guards state changes with the latest version", async () => {
    const running = { ...item, status: "running", version: 2 } as const;
    const items = await readDesktopDropBox(async (before) => before === "one"
      ? { desktopOwner: true, items: [running, { ...item, id: "two" }], next: null }
      : { desktopOwner: true, items: [item], next: "one" });
    expect(items?.map((row) => row.id)).toEqual(["one", "two"]);
    expect(statusChange(items![0]!, "failed")).toEqual({ id: "one", expectedVersion: 2, status: "failed" });
    expect(statusChange(running, "received_desktop")).toBeNull();
    expect(statusChange({ ...item, direction: "to_mobile" }, "running")).toBeNull();
    expect(await readDesktopDropBox(async () => ({ items: [item], next: null }))).toBeNull();
  });

  it("addresses authenticated sessions only, excluding revoked and read-only devices", () => {
    expect(phoneRecipients(null, [item]).map((r) => r.id)).toEqual(["phone"]);
    const session = {
      sessionId: AuthSessionId.make("tablet"), client: { deviceType: "tablet" },
      current: false, scopes: ["orchestration:operate"],
    } as const;
    expect(phoneRecipients([
      session,
      { ...session, sessionId: AuthSessionId.make("other"), permissions: [] },
      { ...session, sessionId: AuthSessionId.make("host"), current: true },
    ], [item]).map((r) => r.id)).toEqual(["tablet"]);
  });

  it("keeps whitespace and reuses an uncertain send only for the exact same recipient and content", () => {
    const request = {
      id: "original", threadId: "thread", targetDeviceId: "phone", text: "  +x\n", kind: "diff",
    } as const;
    const pending = outgoingTransfer(request, null);
    expect(pending?.text).toBe(request.text);
    expect(outgoingTransfer({ ...request, id: "retry" }, pending)).toBe(pending);
    expect(outgoingTransfer({ ...request, id: "new", targetDeviceId: "other" }, pending)?.id).toBe("new");
    expect(outgoingTransfer({ ...request, text: "x".repeat(DROP_BOX_MAX_TEXT_LENGTH + 1) }, pending)).toBeNull();
    expect(outgoingTransfer({ ...request, targetDeviceId: "" }, pending)).toBeNull();
  });
});
