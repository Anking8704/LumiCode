import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { useAttachmentUploadStore } from "~/lib/attachmentUploadQueue";
import { PendingAttachmentSend, trackAttachmentSend } from "./PendingAttachmentSend";

it("tracks upload progress by optimistic message and clears the cancel action on settlement", async () => {
  const cancel = vi.fn();
  const finish = trackAttachmentSend("message", { ids: ["one", "two"], cancel });
  const saved = useAttachmentUploadStore.getState();
  try {
    await using screen = await render(
      <>
        <PendingAttachmentSend messageId="other" />
        <PendingAttachmentSend messageId="message" />
      </>,
    );
    expect(screen.container.textContent).toContain("Uploading attachment 1 of 2");
    await act(async () =>
      useAttachmentUploadStore.setState({
        uploadsByImageId: {
          one: { status: "ready", environmentId: EnvironmentId.make("env"), attachmentId: "a" },
        },
      }),
    );
    expect(screen.container.textContent).toContain("Uploading attachment 2 of 2");
    expect(screen.container.querySelectorAll("button")).toHaveLength(1);
    await act(async () => screen.container.querySelector("button")!.click());
    expect(cancel).toHaveBeenCalledOnce();
    await act(async () => finish());
    expect(screen.container.textContent).toBe("");
  } finally {
    finish();
    useAttachmentUploadStore.setState(saved);
  }
});
