import { useEffect, useState, type ComponentProps } from "react";

import { cn } from "~/lib/utils";

type ComposerStatus = "idle" | "working" | "attention" | "completed" | "error";

export function useComposerStatus({
  threadKey,
  runId,
  completed,
  working,
  attention,
  error,
}: {
  threadKey: string;
  runId: string | undefined;
  completed: boolean;
  working: boolean;
  attention: boolean;
  error: boolean;
}): ComposerStatus {
  // Only flash when the same run was observed in progress in this composer.
  const [observed, setObserved] = useState({ threadKey, runId, completed, flash: false });
  if (
    threadKey !== observed.threadKey ||
    runId !== observed.runId ||
    completed !== observed.completed
  ) {
    setObserved({
      threadKey,
      runId,
      completed,
      flash:
        completed &&
        threadKey === observed.threadKey &&
        runId !== undefined &&
        runId === observed.runId,
    });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel the completion timer when the composer changes runs or unmounts.
  useEffect(() => {
    if (!observed.flash) return;
    const timer = window.setTimeout(() => setObserved({ ...observed, flash: false }), 1200);
    return () => window.clearTimeout(timer);
  }, [observed]);

  if (attention) return "attention";
  if (error) return "error";
  if (working) return "working";
  return observed.flash ? "completed" : "idle";
}

function Shell({
  contextRow = false,
  className,
  ...props
}: ComponentProps<"div"> & { contextRow?: boolean }) {
  return (
    <div
      data-slot="composer-shell"
      data-context-row={contextRow || undefined}
      className={cn(
        "@container/composer-surface group/composer-surface relative isolate mx-auto w-full max-w-(--chat-content-max-width)",
        "[--chat-composer-drawer-inset:1.375rem] [--chat-composer-glass-surface:var(--card)] [--chat-composer-outline:rgb(0_0_0/8%)] [--chat-composer-contrast-outline:color-mix(in_srgb,var(--chat-composer-outline),var(--foreground)_var(--appearance-contrast-border-boost))]",
        "dark:[--chat-composer-glass-surface:var(--surface-raised)] dark:[--chat-composer-highlight:rgb(255_255_255/3%)] dark:[--chat-composer-outline:color-mix(in_srgb,var(--color-white)_5%,transparent)]",
        "[html[data-theme-id]_&]:[--chat-composer-glass-surface:var(--app-theme-surface-raised)] [html[data-theme-id]_&]:[--chat-composer-outline:var(--app-theme-toolbar-border)]",
        "dark:[html[data-theme-id]:not([data-theme-id=t3-chat])_&]:[--chat-composer-highlight:color-mix(in_srgb,var(--app-theme-input)_12%,transparent)] dark:[html[data-theme-id]:not([data-theme-id=t3-chat])_&]:[--chat-composer-outline:color-mix(in_srgb,var(--app-theme-input)_30%,var(--background))]",
        "dark:[html[data-theme-id=t3-chat]_&]:[--chat-composer-highlight:color-mix(in_srgb,#432d48_12%,transparent)] dark:[html[data-theme-id=t3-chat]_&]:[--chat-composer-outline:#241e28]",
        "before:pointer-events-none before:absolute before:inset-0 before:z-0 before:rounded-2xl before:composer-glass",
        "has-data-[composer-banner-surface=attached]:before:hidden",
        // With a context row below, the card paints its own glass (see Host) so the row stays bare.
        "data-context-row:before:hidden",
        className,
      )}
      {...props}
    />
  );
}

const outlineClasses =
  "composer-frame after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-(--chat-composer-contrast-outline) dark:after:inset-shadow-2xs dark:after:inset-shadow-(color:--chat-composer-highlight)";

function Host({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="composer-host"
      className={cn(
        "relative z-10 w-full rounded-2xl shadow-composer after:z-1 dark:shadow-none",
        "group-data-context-row/composer-surface:before:pointer-events-none group-data-context-row/composer-surface:before:absolute group-data-context-row/composer-surface:before:inset-0 group-data-context-row/composer-surface:before:-z-1 group-data-context-row/composer-surface:before:rounded-2xl group-data-context-row/composer-surface:before:composer-glass",
        outlineClasses,
        "group-has-data-[composer-banner-surface=attached]/composer-surface:shadow-none group-has-data-[composer-banner-surface=attached]/composer-surface:before:hidden group-has-data-[composer-banner-surface=attached]/composer-surface:after:hidden",
        className,
      )}
      {...props}
    />
  );
}

export function composerMainSurfaceClassName(className?: string) {
  return cn(
    "group relative z-10 rounded-2xl p-px",
    outlineClasses,
    "after:z-20 after:hidden group-has-data-[composer-banner-surface=attached]/composer-surface:after:block",
    "group-has-data-[composer-banner-surface=attached]/composer-surface:composer-glass",
    "group-has-data-[composer-banner-surface=attached]/composer-surface:shadow-composer dark:group-has-data-[composer-banner-surface=attached]/composer-surface:shadow-none",
    "group-has-data-[composer-banner-surface=attached]/composer-surface:**:data-[chat-composer-mobile-collapsed=true]:min-h-[calc(1rem+1px)]",
    className,
  );
}

/** A row under the card (environment, worktree, branch); page-coloured glass hides the timeline scrolling behind it. */
function ContextStrip({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="composer-context-strip"
      className={cn(
        "group/composer-context surface-glass relative flex w-full items-center gap-2 overflow-x-clip px-2 pt-2 text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export const ComposerSurface = { Shell, Host, ContextStrip };
