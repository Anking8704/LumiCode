import type { DesktopPerksDetectedClient } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { BellIcon, EyeOffIcon, GiftIcon, MonitorIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useNowMinute } from "../../hooks/useNowMinute";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn, randomUUID } from "../../lib/utils";
import {
  useEnvironment,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { resolveHour12 } from "../../timestampFormat";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { RefreshIcon } from "../ui/refresh-icon";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { ProviderPerkCard } from "./ProviderPerkCard";
import { ProviderPerkEditor } from "./ProviderPerkEditor";
import {
  countDueProviderPerks,
  filterProviderPerks,
  providerPerkHints,
  resolveProviderPerks,
  updatePerkStatus,
  type PerkFilter,
  type ProviderPerksState,
} from "./providerPerks.logic";
import type { ProviderPerksDialogOptions } from "./providerPerksDialog";
import {
  closeProviderPerksDialog,
  useProviderPerks,
  useProviderPerksDialog,
} from "./providerPerksStore";

export function ProviderPerksHubDialog() {
  const { request, generation } = useProviderPerksDialog();
  return request ? <Hub key={generation} options={request} /> : null;
}

function useDetectedClients() {
  const bridge = window.desktopBridge?.providerPerks;
  const [request, setRequest] = useState(0);
  const [scan, setScan] = useState<{
    request: number;
    clients: readonly DesktopPerksDetectedClient[];
    failed: boolean;
  }>({ request: -1, clients: [], failed: false });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- desktop IPC probe on dialog open and explicit rescans, ignoring stale replies
  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge.detectClients().then(
      (clients) => {
        if (active) setScan({ request, clients, failed: false });
      },
      () => {
        if (active) setScan((previous) => ({ ...previous, request, failed: true }));
      },
    );
    return () => {
      active = false;
    };
  }, [bridge, request]);

  return {
    available: Boolean(bridge),
    clients: scan.clients,
    scanning: Boolean(bridge) && request !== scan.request,
    failed: scan.failed && request === scan.request,
    refresh: () => setRequest((value) => value + 1),
  };
}

function Hub({ options }: { options: ProviderPerksDialogOptions }) {
  const gt = useGT();
  const [state, persist] = useProviderPerks();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const hour12 = usePrimarySettings((settings) => resolveHour12(settings.timestampFormat));
  const scan = useDetectedClients();
  const { activeThread, activeDraftThread, defaultProjectRef } = useHandleNewThread();
  const preferred = activeThread ?? activeDraftThread ?? defaultProjectRef;
  const primaryId = usePrimaryEnvironmentId();
  const environmentId = options.environmentId ?? preferred?.environmentId ?? primaryId;
  const providers = useEnvironmentProviders();
  const environment = useEnvironment(environmentId);
  const hints = providerPerkHints(
    environmentId ? (providers.get(environmentId) ?? []) : [],
    environment?.serverConfig?.settings.providerInstances ?? {},
  );
  const items = resolveProviderPerks(state, nowMs, scan.clients, hints);
  const focus = items.find((item) => item.definition.id === options.focusPerkId);
  const [editor, setEditor] = useState<{
    id: string;
    focusClient: boolean;
    adding: boolean;
  } | null>(focus ? { id: focus.definition.id, focusClient: false, adding: false } : null);
  const [returnId, setReturnId] = useState<string | null>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const [filter, setFilter] = useState<PerkFilter>(focus?.hidden ? "hidden" : "all");
  const hidden = items.filter((perk) => perk.hidden).length;
  const activeFilter = filter === "hidden" && !hidden ? "all" : filter;
  const visible = filterProviderPerks(items, activeFilter);
  const due = countDueProviderPerks(items);
  const installed = scan.clients.filter((client) => client.detectedPath?.trim()).length;
  const filters: readonly { id: PerkFilter; label: string }[] = [
    { id: "all", label: gt`All` },
    { id: "due", label: gt`Due` },
    { id: "client", label: gt`Desktop client` },
    { id: "web", label: gt`Web access` },
    { id: "custom", label: gt`Custom` },
  ];

  function save(change: (latest: ProviderPerksState) => ProviderPerksState) {
    const saved = persist(change);
    if (!saved) {
      toastManager.add({
        type: "error",
        title: gt`Couldn’t save perks. Check local storage permissions and space.`,
      });
    }
    return saved;
  }

  if (editor) {
    const item = items.find((perk) => perk.definition.id === editor.id);
    return (
      <ProviderPerkEditor
        key={editor.id}
        id={editor.id}
        adding={editor.adding}
        focusClient={editor.focusClient}
        state={state}
        nowMs={nowMs}
        detectedPath={item?.detectedClientPath ?? null}
        environmentId={environmentId}
        preferredProject={preferred}
        save={save}
        onBack={(nextFilter) => {
          if (nextFilter) setFilter(nextFilter);
          setReturnId(editor.id);
          setEditor(null);
        }}
      />
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeProviderPerksDialog();
      }}
    >
      <DialogPopup
        className="h-[min(86dvh,52rem)] max-w-4xl max-sm:h-full"
        initialFocus={() => {
          const target = returnButton.current;
          target?.closest("article")?.scrollIntoView({ block: "nearest" });
          return target ?? true;
        }}
      >
        <DialogHeader>
          <div className="flex items-start gap-3 pe-6">
            <GiftIcon className="mt-0.5 size-6 shrink-0 text-info-foreground" aria-hidden />
            <div className="min-w-0 space-y-1.5">
              <DialogTitle>{gt`Provider perks & free credits`}</DialogTitle>
              <DialogDescription>
                {scan.available
                  ? gt`Track free credits and reuse signed-in web windows. Customize a claim playbook or schedule it for later.`
                  : gt`Track free credits, open claim pages and schedule custom playbooks. LumiCode desktop also remembers web sessions and launches local clients.`}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="status"
                className="flex flex-wrap items-center gap-2 text-xs font-medium tabular-nums"
              >
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5",
                    due ? "bg-info/10 text-info-foreground" : "bg-muted text-muted-foreground",
                  )}
                >
                  <BellIcon className="size-3.5" aria-hidden />
                  {gt`${{ count: due }} due`}
                </span>
                {scan.available && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1.5 text-muted-foreground">
                    <MonitorIcon className="size-3.5" aria-hidden />
                    {scan.scanning
                      ? gt`Detecting clients…`
                      : gt`Detected clients (${{ count: installed }})`}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {scan.available && (
                  <Button
                    variant="ghost-muted"
                    size="sm-multiline"
                    disabled={scan.scanning}
                    aria-busy={scan.scanning}
                    onClick={scan.refresh}
                  >
                    <RefreshIcon refreshing={scan.scanning} />
                    <T>Rescan clients</T>
                  </Button>
                )}
                <Button
                  size="sm-multiline"
                  onClick={() =>
                    setEditor({
                      id: `custom:${randomUUID()}`,
                      focusClient: false,
                      adding: true,
                    })
                  }
                >
                  <PlusIcon />
                  <T>Add custom perk</T>
                </Button>
              </div>
            </div>
            {scan.failed && (
              <p role="alert" className="text-sm text-warning-foreground">
                <T>Client detection failed. Rescan or choose a program in the perk settings.</T>
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <ToggleGroup
                aria-label={gt`Filter perks`}
                className="max-w-full flex-wrap"
                value={activeFilter === "hidden" ? [] : [activeFilter]}
                onValueChange={(value) => {
                  const next = filters.find((entry) => entry.id === value[0]);
                  if (next) setFilter(next.id);
                }}
              >
                {filters.map(({ id, label }) => (
                  <Toggle key={id} value={id}>
                    {label}
                  </Toggle>
                ))}
              </ToggleGroup>
              {hidden > 0 && (
                <Button
                  size="xs-multiline"
                  variant={activeFilter === "hidden" ? "secondary" : "ghost-muted"}
                  aria-pressed={activeFilter === "hidden"}
                  onClick={() => setFilter(activeFilter === "hidden" ? "all" : "hidden")}
                >
                  <EyeOffIcon />
                  {gt`Show hidden (${{ count: hidden }})`}
                </Button>
              )}
            </div>
            {visible.length === 0 && (
              <div className="space-y-3 px-3 py-12 text-center text-sm text-muted-foreground">
                <p>
                  {activeFilter === "due"
                    ? gt`No reminders due. Turn on reminders in the settings of a perk you use.`
                    : activeFilter === "custom"
                      ? gt`Add a custom perk to track a provider of your own.`
                      : gt`No perks match this filter.`}
                </p>
                <Button variant="outline" size="sm" onClick={() => setFilter("all")}>
                  <T>Show all perks</T>
                </Button>
              </div>
            )}
            {visible.map((perk) => {
              const id = perk.definition.id;
              return (
                <ProviderPerkCard
                  key={id}
                  perk={perk}
                  editRef={id === returnId ? returnButton : null}
                  nowMs={nowMs}
                  hour12={hour12}
                  onEdit={(focusClient) => setEditor({ id, focusClient, adding: false })}
                  onClaim={() =>
                    save((current) =>
                      updatePerkStatus(current, id, {
                        claimedAt: perk.claimedInCurrentCycle ? null : Date.now(),
                      }),
                    )
                  }
                  onRestore={() => {
                    if (
                      save((current) => updatePerkStatus(current, id, { hidden: false })) &&
                      hidden === 1
                    ) {
                      setFilter("all");
                    }
                  }}
                />
              );
            })}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
