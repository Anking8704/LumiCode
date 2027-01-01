import { isSafeHttpsPerkUrl } from "@t3tools/shared/providerPerks";
import { T, useGT, useLocale } from "gt-react";
import {
  BellIcon,
  CheckIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  EyeIcon,
  GlobeIcon,
  MonitorIcon,
  SlidersHorizontalIcon,
  Undo2Icon,
} from "lucide-react";
import { useState, type RefObject } from "react";

import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  formatPerkCountdown,
  formatPerkResetAt,
  perkText,
  requiresPerkClient,
  type HubPerk,
} from "./providerPerks.logic";

interface PerkCardProps {
  readonly perk: HubPerk;
  readonly editRef: RefObject<HTMLButtonElement | null> | null;
  readonly nowMs: number;
  readonly hour12: boolean;
  readonly onEdit: (focusClient: boolean) => void;
  readonly onClaim: () => void;
  readonly onRestore: () => void;
}

export function ProviderPerkCard({
  perk,
  editRef,
  nowMs,
  hour12,
  onEdit,
  onClaim,
  onRestore,
}: PerkCardProps) {
  const gt = useGT();
  const locale = useLocale();
  const { definition, effectiveClientPath, claimedInCurrentCycle, dueForReminder } = perk;
  const { name, vendor, reward, guide } = perkText(
    definition,
    locale.startsWith("zh") ? "zh" : "en",
  );
  const bridge = window.desktopBridge?.providerPerks;
  const [pending, setPending] = useState<"client" | "web" | "external" | null>(null);
  const url = isSafeHttpsPerkUrl(perk.effectiveWebUrl);
  const client = requiresPerkClient(definition) || Boolean(effectiveClientPath);
  const mode = {
    native: gt`Native support`,
    web: bridge ? gt`Persistent web window` : gt`Web`,
    hybrid: gt`Client + web`,
    "desktop-client": gt`Desktop client`,
  };
  const manual = perk.effectiveSchedule.kind === "manual";
  const next = formatPerkResetAt(perk.nextResetAt, locale, hour12);
  const countdown = formatPerkCountdown(perk.nextResetAt, nowMs, locale);

  async function openPage(external: boolean) {
    if (!url || pending) return;
    setPending(external ? "external" : "web");
    try {
      if (bridge && !external) {
        if (!(await bridge.openWebWindow({ url, title: name }))) {
          toastManager.add({
            type: "error",
            title: gt`Couldn’t open the claim window. Try your browser.`,
          });
        }
      } else if (window.desktopBridge?.openExternal) {
        if (!(await window.desktopBridge.openExternal(url))) {
          toastManager.add({ type: "error", title: gt`Couldn’t open the default browser.` });
        }
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch {
      toastManager.add({ type: "error", title: gt`Couldn’t open the page. Check the portal URL.` });
    }
    setPending(null);
  }

  async function launch() {
    if (pending) return;
    if (!bridge) {
      toastManager.add({ type: "info", title: gt`Open LumiCode desktop to launch local clients.` });
      return;
    }
    if (!effectiveClientPath) {
      onEdit(true);
      return;
    }
    setPending("client");
    try {
      const result = await bridge.launchClient({ executablePath: effectiveClientPath });
      if (result.ok) {
        toastManager.add({ type: "success", title: gt`Client launched` });
      } else {
        toastManager.add({
          type: "error",
          title: gt`Couldn’t launch the client. Check the program path.`,
          description: result.error,
        });
      }
    } catch {
      toastManager.add({
        type: "error",
        title: gt`Couldn’t launch the client. Check the program path.`,
      });
    }
    setPending(null);
  }

  return (
    <article
      aria-label={name}
      className={cn(
        "min-w-0 space-y-3 rounded-xl border bg-background/55 p-4 transition-colors focus-within:border-ring/60 sm:p-5",
        dueForReminder ? "border-info/35" : "border-border/75",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex items-start gap-2.5">
            <span
              className="mt-1.5 size-2.5 shrink-0 rounded-full ring-1 ring-foreground/15 dark:ring-white/40"
              style={{ backgroundColor: definition.accent }}
              aria-hidden
            />
            <h3 className="text-base leading-snug font-semibold wrap-anywhere">{name}</h3>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 wrap-anywhere">{vendor}</span>
            <Badge variant="secondary">{mode[definition.mode]}</Badge>
            {definition.isCustom && (
              <Badge variant="outline">
                <T>Custom</T>
              </Badge>
            )}
            {perk.detectedClientPath ? (
              <Badge variant="success">
                <CheckIcon />
                <T>Installed</T>
              </Badge>
            ) : perk.configured ? (
              <Badge variant="success">
                <CheckIcon />
                <T>Provider enabled</T>
              </Badge>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end sm:gap-1">
          {perk.hidden ? (
            <Badge variant="secondary">
              <T>Hidden</T>
            </Badge>
          ) : claimedInCurrentCycle ? (
            <Badge variant="success">
              <CheckCircle2Icon />
              {manual ? gt`Claimed` : gt`Claimed this cycle`}
            </Badge>
          ) : manual ? (
            <Badge variant="secondary">
              <T>Manual</T>
            </Badge>
          ) : (
            <Badge variant={dueForReminder ? "info" : "secondary"}>
              {dueForReminder && <BellIcon />}
              {perk.effectiveSchedule.kind === "daily"
                ? gt`Unclaimed today`
                : gt`Unclaimed this cycle`}
            </Badge>
          )}
          {next && (
            <span className="text-xs text-muted-foreground tabular-nums wrap-anywhere">
              {gt`Resets ${{ time: next }} (${{ remaining: countdown }})`}
            </span>
          )}
        </div>
      </div>
      {(reward || guide) && (
        <div className="space-y-1 text-sm leading-relaxed wrap-anywhere">
          {reward && <p className="font-medium">{reward}</p>}
          {guide && <p className="whitespace-pre-line text-muted-foreground">{guide}</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {perk.hidden ? (
          <Button size="sm" variant="outline" onClick={onRestore}>
            <EyeIcon />
            <T>Show perk</T>
          </Button>
        ) : (
          <>
            {client && (
              <Button
                size="sm-multiline"
                variant="outline"
                disabled={pending !== null}
                aria-busy={pending === "client"}
                title={effectiveClientPath ?? undefined}
                onClick={() => void launch()}
              >
                <MonitorIcon />
                {bridge && !effectiveClientPath ? gt`Choose client` : gt`Open client`}
              </Button>
            )}
            {url && (
              <div className="flex min-w-0 items-center gap-1">
                <Button
                  size="sm-multiline"
                  variant={client ? "secondary" : "outline"}
                  disabled={pending !== null}
                  aria-busy={pending === "web"}
                  title={url}
                  onClick={() => void openPage(false)}
                >
                  <GlobeIcon />
                  {bridge ? gt`Open in LumiCode` : gt`Open website`}
                </Button>
                {bridge && (
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    disabled={pending !== null}
                    aria-busy={pending === "external"}
                    aria-label={gt`Open in default browser`}
                    title={gt`Open in default browser`}
                    onClick={() => void openPage(true)}
                  >
                    <ExternalLinkIcon />
                  </Button>
                )}
              </div>
            )}
            <Button size="sm-multiline" variant="ghost" onClick={onClaim}>
              {claimedInCurrentCycle ? <Undo2Icon /> : <CheckIcon />}
              {claimedInCurrentCycle ? gt`Undo claim` : gt`Mark claimed`}
            </Button>
          </>
        )}
        <div className="min-w-0 sm:ms-auto">
          <Button
            ref={editRef}
            size="sm-multiline"
            variant="ghost-muted"
            onClick={() => onEdit(false)}
          >
            <SlidersHorizontalIcon />
            {gt`Settings & automation`}
          </Button>
        </div>
      </div>
    </article>
  );
}
