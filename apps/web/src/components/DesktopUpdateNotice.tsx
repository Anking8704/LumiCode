import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { DownloadIcon, RotateCwIcon } from "lucide-react";
import { createContext, type RefCallback, use } from "react";
import { createPortal } from "react-dom";

import { isElectron } from "../env";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { cn } from "../lib/utils";
import { useMiniDialog } from "./chat/MiniCompanion";
import { DesktopUpdateContext } from "./sidebar/DesktopUpdateProvider";
import { DesktopUpdateStatusIcon } from "./sidebar/DesktopUpdateStatusIcon";
import { DesktopUpdateProgress, desktopUpdateSurface } from "./sidebar/DesktopUpdateSurface";
import { Button } from "./ui/button";

// In chat the card gets its own space below the title bar, even with a split preview.
export const DesktopUpdateSlotContext = createContext<RefCallback<HTMLDivElement> | null>(null);

export function DesktopUpdateSlot() {
  const slot = use(DesktopUpdateSlotContext);
  return slot ? <div ref={slot} className="shrink-0 empty:hidden" /> : null;
}

const dismissedSchema = Schema.Array(Schema.String);

export function DesktopUpdateNotice({ slot }: { readonly slot: HTMLDivElement | null }) {
  const gt = useGT();
  const mini = useMiniDialog((s) => s.enabled);
  const update = use(DesktopUpdateContext);
  const [dismissed, dismiss] = useLocalStorage("lumicode:dismissed-updates", [], dismissedSchema);
  if (!isElectron || mini || !update) return null;

  const {
    state,
    localOffer,
    run,
    hasServerUpdates,
    everything,
    handleAction,
    isInteractionDisabled,
  } = update;
  const download = localOffer?.status === "downloading" ? localOffer : null;
  // A coordinated run owns the restart, including its countdown and postponement.
  if (run && !download) return null;
  const offer = state?.status === "error" ? null : localOffer;
  if (!offer && !hasServerUpdates) return null;

  const status = offer?.status ?? "everything";
  const key = offer
    ? `${state?.status}:${offer.version}`
    : `everything:${everything.noticeVersion}`;
  if (dismissed.includes(key)) return null;
  const release = state?.releaseNotes.find((note) => note.version === offer?.version);
  const detail = hasServerUpdates
    ? everything.summary
    : status === "available"
      ? release?.intro?.trim() || release?.items[0]?.replaceAll("**", "")
      : null;
  const ready = status === "downloaded";
  const primaryLabel = !offer
    ? gt`Review updates`
    : offer.status === "error"
      ? offer.label
      : ready
        ? gt`Restart and update now`
        : gt`Download now`;
  const card = (
    <div
      className={cn(
        "pointer-events-none flex justify-center px-3 py-2",
        !slot &&
          "fixed right-0 left-0 top-[calc(var(--workspace-controls-top)+var(--workspace-topbar-height))] z-40 md:group-data-[sidebar-state=expanded]/sidebar-wrapper:left-(--sidebar-width)",
      )}
    >
      <div
        data-desktop-update-notice={status}
        className={cn(
          desktopUpdateSurface(status),
          "pointer-events-auto flex w-full max-w-[36rem] flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-3.5 py-3 shadow-lg shadow-(color:--notice-accent)/24 [-webkit-app-region:no-drag] motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-out motion-safe:starting:-translate-y-1 motion-safe:starting:opacity-0",
        )}
      >
        <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-(--notice-accent)/15 text-(--notice-ink)">
            <DesktopUpdateStatusIcon status={status} downloadPercent={download?.percent ?? null} />
          </span>
          <div className="min-w-0 flex-1">
            <div role="status" className="text-base leading-5 font-semibold wrap-anywhere">
              {offer?.title ?? gt`Update available`}
              {download && download.percent !== null ? (
                <span
                  aria-hidden
                  className="whitespace-nowrap font-bold text-(--notice-ink) tabular-nums"
                >
                  {" "}
                  · {download.percent}%
                </span>
              ) : null}
            </div>
            {detail ? <p className="mt-0.5 truncate text-xs text-foreground/80">{detail}</p> : null}
            {download ? (
              <div className="mt-2">
                <DesktopUpdateProgress percent={download.percent} />
              </div>
            ) : null}
          </div>
        </div>
        <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-1.5 [&>button]:max-w-full">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => dismiss((keys) => [...keys.slice(-7), key])}
          >
            {download ? gt`Hide` : gt`Later`}
          </Button>
          {!download ? (
            <Button
              variant={ready ? "success" : "default"}
              size="multiline"
              disabled={isInteractionDisabled}
              onClick={handleAction}
            >
              {!offer ? null : ready || status === "error" ? (
                <RotateCwIcon aria-hidden />
              ) : (
                <DownloadIcon aria-hidden />
              )}
              {primaryLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
  return slot ? createPortal(card, slot) : card;
}
