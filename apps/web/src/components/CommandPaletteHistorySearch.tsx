import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  AuthOrchestrationReadScope,
  THREAD_SEARCH_QUERY_MAX_LENGTH,
  type EnvironmentId,
  type ScopedProjectRef,
  type ThreadHistorySearchHit,
  type ThreadHistorySearchInput,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, QuoteIcon } from "lucide-react";
import { useId, useState } from "react";

import { composerTargetKey } from "../composerDraftStore";
import { useComposerHandleContext } from "../composerHandleContext";
import { useClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { cn } from "../lib/utils";
import { useAnyEnvironmentHiding, useHiddenThreadKeys, useThreadRefs } from "../state/entities";
import { environmentIdsKey } from "../state/environmentAtomList";
import { useEnvironments } from "../state/environments";
import { useDebouncedValue } from "../state/queries";
import { environmentSessionStatesAtom, sessionHasScope } from "../state/session";
import { historyPageAtom, type HistoryTarget } from "../state/threadFullTextSearch";
import { formatDateTimeTimestamp } from "../timestampFormat";
import { CommandPaletteContent } from "./CommandPaletteContent";
import { HistorySearchExcerpt } from "./CommandPaletteResults";
import { useOpenHistoryHit } from "./CommandPaletteThreadItems";
import { historyQuote } from "./commandPaletteHistorySearch.logic";
import { Button } from "./ui/button";
import { Kbd, KbdGroup } from "./ui/kbd";
import { ScrollArea } from "./ui/scroll-area";
import { toastManager } from "./ui/toast";

type HistoryRow = ThreadHistorySearchHit & { environmentId: EnvironmentId };
const revealRow = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: "nearest" });

export function CommandPaletteHistorySearch(props: {
  initialQuery: string;
  project: ScopedProjectRef | null;
  onBack: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const composer = useComposerHandleContext();
  const route = useThreadRouteTarget();
  const targetKey = route
    ? composerTargetKey(route.kind === "draft" ? route.draftId : route.threadRef)
    : null;
  const openHit = useOpenHistoryHit();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { environments } = useEnvironments();
  const hidden = useHiddenThreadKeys();
  const hiding = useAnyEnvironmentHiding();
  const refs = useThreadRefs(hiding);
  const visibleKeys = new Set(refs.map(threadKey));
  const [query, setQuery] = useState(props.initialQuery.slice(0, THREAD_SEARCH_QUERY_MAX_LENGTH));
  const [local, setLocal] = useState(false);
  const [role, setRole] = useState<ThreadHistorySearchInput["role"]>();
  const [selection, setSelection] = useState({ index: 0, keyboard: true });
  const text = query.trim();
  const debounced = useDebouncedValue(text, 160);
  const project = local ? props.project : null;
  const candidates = environments.filter((env) => env.connection.phase === "connected" &&
    (!local || env.environmentId === project?.environmentId));
  const grants = useAtomValue(environmentSessionStatesAtom(
    environmentIdsKey(candidates.map(({ environmentId }) => environmentId)),
  ));
  const connected = candidates.filter((_env, i) => {
    const grant = grants[i];
    return grant !== undefined && sessionHasScope(grant, AuthOrchestrationReadScope);
  });
  const scope = JSON.stringify([text, role, project, connected.map((env) => env.environmentId)]);
  const [pages, setPages] = useState<{ scope: string; stack: HistoryTarget[][] }>({ scope, stack: [] });
  if (pages.scope !== scope) {
    setPages({ scope, stack: [] });
    setSelection({ index: 0, keyboard: true });
  }

  const targets: HistoryTarget[] = (pages.scope === scope ? pages.stack.at(-1) : undefined)
    ?? connected.map(({ environmentId }) => ({
      environmentId,
      input: {
        query: text,
        limit: 16,
        ...(project ? { projectId: project.projectId } : {}),
        ...(role ? { role } : {}),
      },
    }));
  const waiting = debounced !== text;
  const responses = useAtomValue(historyPageAtom(JSON.stringify(!text || waiting ? [] : targets)));
  const pending = waiting || responses.some(({ result }) => result._tag === "Initial" || result.waiting);
  const failed = responses.some(({ result }) => result._tag === "Failure");
  const next: HistoryTarget[] = [];
  const rows: HistoryRow[] = [];
  for (const { environmentId, result } of responses) {
    if (result._tag !== "Success") continue;
    const target = targets.find((item) => item.environmentId === environmentId);
    if (target && result.value.nextCursor) {
      next.push({ environmentId, input: { ...target.input, cursor: result.value.nextCursor } });
    }
    for (const hit of result.value.hits) {
      const key = threadKey({ environmentId, threadId: hit.threadId });
      if (hidden.has(key) || (hiding && !visibleKeys.has(key))) continue;
      rows.push({ ...hit, environmentId });
    }
  }
  // Merge hosts by strength of the match, then by recency, keeping a single host's server ranking.
  if (responses.length > 1) {
    const phrase = text.replace(/\s+/g, " ").toLowerCase();
    const rank = (row: HistoryRow) => Number(row.snippet.toLowerCase().includes(phrase));
    rows.sort((left, right) => rank(right) - rank(left) || right.occurredAt.localeCompare(left.occurredAt));
  }
  const index = Math.max(0, Math.min(selection.index, rows.length - 1));
  const changePage = (stack: HistoryTarget[][]) => {
    setPages({ scope, stack });
    setSelection({ index: 0, keyboard: true });
  };
  const open = (hit: HistoryRow) => {
    props.onClose();
    void openHit(hit.environmentId, hit).catch(() => {
      toastManager.add({ type: "error", title: gt`Couldn’t open the original thread.` });
    });
  };
  const quote = async (hit: HistoryRow) => {
    const block = historyQuote(hit);
    const handle = composer?.current;
    if (handle && targetKey === handle.getAttachmentTargetKey() && handle.insertTextAtEnd(`\n\n${block}`)) {
      props.onClose();
      return;
    }
    try {
      await navigator.clipboard.writeText(block);
      props.onClose();
      toastManager.add({ type: "success", title: gt`Quote copied to clipboard` });
    } catch {
      toastManager.add({ type: "error", title: gt`Couldn’t copy the quote. Check clipboard access.` });
    }
  };
  const status = !text ? gt`Search code, errors, or decisions across your threads.`
    : candidates.length === 0 ? gt`Connect an environment to search history.`
    : !connected.length && grants.some((grant) => grant._tag === "Initial") ? gt`Searching messages…`
    : !connected.length ? gt`You need permission to read conversations in this environment.`
    : pending ? gt`Searching messages…`
    : failed ? gt`Some environments couldn’t be searched.`
    : rows.length === 0 ? next.length ? gt`No matches on this page. Try older messages.` : gt`No matching messages.`
    : null;

  return (
    <CommandPaletteContent
      aria-label={gt`Search message history`}
      mode="none"
      autoHighlight={false}
      value={query}
      onValueChange={setQuery}
      panelSize="fill"
      testId="command-palette-history"
      escapeLabel={gt`Back`}
      footerActionLabel={gt`Open thread`}
      footerTrailing={<KbdGroup><Kbd>Shift</Kbd><Kbd>Enter</Kbd><span><T>Quote</T></span></KbdGroup>}
      inputProps={{
        placeholder: gt`Search message history…`,
        maxLength: THREAD_SEARCH_QUERY_MAX_LENGTH,
        "aria-activedescendant": rows.length ? `${id}-${index}` : undefined,
        startAddon: (
          <button type="button" aria-label={gt`Back`} onClick={props.onBack} className="cursor-pointer">
            <ArrowLeftIcon />
          </button>
        ),
        onKeyDown: (event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Escape" || (event.key === "Backspace" && !query)) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) props.onBack();
          } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length) {
            event.preventDefault();
            const delta = event.key === "ArrowDown" ? 1 : -1;
            setSelection({ index: (index + delta + rows.length) % rows.length, keyboard: true });
          } else if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            const hit = rows[index];
            if (!hit || event.repeat) return;
            if (event.shiftKey) void quote(hit);
            else open(hit);
          }
        },
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-y border-border/60 px-3 py-1.5">
        <Button size="xs" variant={!local ? "secondary" : "ghost-muted"} aria-pressed={!local} onClick={() => setLocal(false)}>
          <T>All projects</T>
        </Button>
        <Button size="xs" variant={local ? "secondary" : "ghost-muted"} aria-pressed={local}
          disabled={!props.project} onClick={() => setLocal(true)}>
          <T>Current project</T>
        </Button>
        <div className="ms-auto flex gap-1">
          {([undefined, "user", "assistant"] as const).map((value) => (
            <Button key={value ?? "all"} size="xs" variant={role === value ? "secondary" : "ghost-muted"}
              aria-pressed={role === value} onClick={() => setRole(value)}>
              {value === "user" ? gt`You` : value === "assistant" ? gt`Assistant` : gt`All roles`}
            </Button>
          ))}
        </div>
      </div>
      {status && (
        <div role="status" className={cn("px-4 py-2 text-sm text-muted-foreground", !rows.length && "my-auto text-center")}>
          {status}
        </div>
      )}
      {rows.length > 0 && (
        <ScrollArea className="min-h-0 flex-1" scrollFade>
          <div className="space-y-1 p-2">
            {rows.map((hit, i) => (
              <div key={JSON.stringify([hit.environmentId, hit.messageId])}
                ref={selection.keyboard && index === i ? revealRow : undefined}
                onMouseMove={() => { if (selection.keyboard || i !== index) setSelection({ index: i, keyboard: false }); }}
                className={cn("flex items-center gap-1 rounded-lg pe-1", index === i && "bg-accent text-accent-foreground")}>
                <button id={`${id}-${i}`} type="button" onClick={() => open(hit)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || !event.shiftKey || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    if (!event.repeat) void quote(hit);
                  }}
                  onFocus={() => setSelection({ index: i, keyboard: true })}
                  className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 rounded-lg px-2.5 py-2 text-start focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="flex w-full items-baseline gap-2">
                    <span className="truncate text-sm font-medium" dir="auto">{hit.threadTitle}</span>
                    <time dateTime={hit.occurredAt} className="ms-auto shrink-0 text-xs tabular-nums text-muted-foreground">
                      {formatDateTimeTimestamp(hit.occurredAt, timestampFormat)}
                    </time>
                  </span>
                  <HistorySearchExcerpt hit={hit} />
                  <span className="max-w-full truncate text-xs text-muted-foreground">
                    {[hit.role === "user" ? gt`You` : gt`Assistant`, hit.sourceProjectName,
                      environments.length > 1 ? environments.find((env) => env.environmentId === hit.environmentId)?.label : null,
                    ].filter(Boolean).join(" · ")}
                  </span>
                </button>
                <Button size="icon" variant="ghost" aria-label={gt`Quote in current conversation`}
                  title={gt`Quote in current conversation`} onClick={() => void quote(hit)}>
                  <QuoteIcon />
                </Button>
              </div>
            ))}
          </div>
        </ScrollArea>
      )}
      {(pages.stack.length > 0 || next.length > 0) && (
        <div className="flex shrink-0 justify-between gap-2 border-t px-3 py-1">
          <Button size="xs" variant="ghost" disabled={!pages.stack.length}
            onClick={() => changePage(pages.stack.slice(0, -1))}><T>Previous</T></Button>
          <Button size="xs" variant="ghost" disabled={pending || !next.length}
            onClick={() => changePage([...pages.stack, next])}><T>Search older messages</T></Button>
        </div>
      )}
    </CommandPaletteContent>
  );
}
