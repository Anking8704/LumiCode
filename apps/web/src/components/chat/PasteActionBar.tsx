import {
  classifyPastedContent,
  type PasteContentClassification,
} from "@t3tools/shared/pasteActions";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { createPortal } from "react-dom";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

type Paste = {
  action: PasteContentClassification;
  key: string;
  before: string;
  previousIds: string[];
  snapshot?: string;
  attachmentId?: string;
};

function rewritten(original: string, text: string) {
  if (original === text) return false;
  let left = 0;
  while (left < original.length && original[left] === text[left]) left++;
  let right = 0;
  while (
    right < original.length - left &&
    right < text.length - left &&
    original.at(-1 - right) === text.at(-1 - right)
  )
    right++;
  return (
    original.length - left - right > original.length / 3 ||
    text.length - left - right > Math.max(48, original.length / 2)
  );
}

export function usePasteAction(
  key: string,
  prompt: string,
  images: readonly { id: string }[],
  files: readonly { id: string }[],
  allowed: boolean,
) {
  const [paste, setPaste] = useState<Paste | null>(null);
  const recognize = useStableCallback((text: string, imageCount: number = 0) => {
    const action = allowed ? classifyPastedContent({ text, imageCount }) : null;
    setPaste(
      action
        ? { key, action, before: prompt, previousIds: [...images, ...files].map((file) => file.id) }
        : null,
    );
  });
  let action: PasteContentClassification | null = null;
  if (paste) {
    const attachments = paste.action.kind === "image" ? images : files;
    const inserted = attachments.find((file) => !paste.previousIds.includes(file.id));
    if (!allowed || key !== paste.key) setPaste(null);
    else if (paste.snapshot === undefined) {
      if (inserted || (paste.action.kind !== "image" && prompt !== paste.before && prompt.trim())) {
        setPaste({
          ...paste,
          snapshot: prompt,
          ...(inserted ? { attachmentId: inserted.id } : {}),
        });
      }
    } else if (
      (paste.attachmentId
        ? !attachments.some((file) => file.id === paste.attachmentId)
        : !prompt.trim()) ||
      rewritten(paste.snapshot, prompt)
    ) {
      setPaste(null);
    } else action = paste.action;
  }
  return { recognize, action, dismiss: () => setPaste(null) };
}

export function PasteActionBar({
  action,
  host,
  onChoose,
  onClose,
}: {
  action: PasteContentClassification;
  host: HTMLDivElement | null;
  onChoose: (instruction: string, draftOnly: boolean) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const labels = {
    error: [gt`Find the cause`, gt`Fix this error`, gt`Explain the error`],
    diff: [
      gt({ context: "code review of a pasted diff" })`Review changes`,
      gt`Check for regressions`,
      gt`Summarize changes`,
    ],
    image: [gt`Recreate this design`, gt`Find visual issues`, gt`Read and answer`],
    url: [action.isGitHubPrOrIssue ? gt`Review PR` : gt`Explore this link`, gt`Extract key points`],
    json: [gt`Validate and explain`, gt`Generate type definitions`],
  }[action.kind];
  const hint = gt`Click to send. Shift-click to edit first.`;
  const bar = (
    <div
      data-paste-actions=""
      className={
        host
          ? "flex h-6 min-w-0 items-center gap-0.5"
          : "mb-1.5 flex min-w-0 items-center gap-1 rounded-2xl bg-background/70 p-1 shadow-sm ring-1 ring-inset ring-border/60 backdrop-blur-md motion-safe:transition-opacity motion-safe:starting:opacity-0"
      }
    >
      <div
        className={
          host
            ? "flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
            : "flex min-w-0 flex-1 flex-wrap items-center gap-1"
        }
      >
        {labels.map((label) => (
          <SharedTooltipTrigger
            label={hint}
            key={label}
            render={
              <button
                type="button"
                aria-description={hint}
                onPointerDown={(event) => event.preventDefault()}
                onClick={(event) => onChoose(label, event.shiftKey)}
                className={
                  host
                    ? "h-5 shrink-0 rounded-full bg-background/80 px-1.5 text-2xs font-medium hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-inset"
                    : "min-h-7 max-w-full rounded-full bg-foreground/5 px-2.5 text-xs font-medium wrap-anywhere text-foreground/85 transition-colors first:bg-primary/10 first:text-primary hover:bg-primary/15 hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                }
              />
            }
          >
            {label}
          </SharedTooltipTrigger>
        ))}
      </div>
      <button
        type="button"
        aria-label={gt`Dismiss`}
        className={
          host
            ? "grid size-6 shrink-0 place-items-center rounded-full hover:bg-accent"
            : "grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        }
        onClick={onClose}
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  );
  return host ? createPortal(bar, host) : bar;
}
