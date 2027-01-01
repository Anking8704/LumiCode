import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AGENT_SESSION_SELECTION_LIMIT,
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  type AgentSessionBrowseResult,
  type AgentSessionPreviewResult,
  type AgentSessionSource,
  type AgentSessionSummary,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import {
  ArrowLeftIcon, ArrowUpRightIcon, CheckCheckIcon, FileTextIcon, FolderOpenIcon,
  FolderIcon, ImportIcon, ListFilterIcon, MessagesSquareIcon, RefreshCwIcon, SearchIcon,
  UserRoundIcon, XIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import {
  agentSessionBrowse, agentSessionImportSelected, agentSessionInspectPath, agentSessionPreview,
} from "../../state/agentSessions";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { AgentSourceIcon as SourceIcon } from "./AgentSourceIcon";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import {
  filterSessions, IMPORT_SOURCE_NAMES, IMPORT_SOURCES, importTargets, toggleSession,
  type ImportProject,
} from "./agentImport.logic";
import {
  closeAgentImportDialog, registerAgentImportHost, useAgentImportDialog,
  type AgentImportDialogOptions,
} from "./agentImportDialogStore";

export { openAgentImportDialog } from "./agentImportDialogStore";

const focusStyle = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const fieldStyle = "h-9 min-w-0 rounded-lg border border-border/80 bg-background/65 px-3 text-sm text-foreground shadow-xs outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/20";
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

function Notice({ children }: { children: ReactNode }) {
  return <div role="status" className="m-auto max-w-sm px-6 py-8 text-center text-sm leading-6 text-muted-foreground">{children}</div>;
}

function LoadingRows() {
  return (
    <div aria-label="正在读取对话" role="status" className="space-y-6 p-5">
      {[0, 1, 2].map((n) => <div key={n} className="space-y-2">
        <div className="h-3 w-3/4 rounded bg-foreground/10" />
        <div className="h-2.5 w-1/2 rounded bg-foreground/5" />
      </div>)}
    </div>
  );
}

export function ConversationPreview({ data, session }: {
  data: AgentSessionPreviewResult;
  session: AgentSessionSummary;
}) {
  if (!data.available) return <Notice>源文件已变更或预览已过期，请重新扫描。</Notice>;
  return (
    <div className="flex flex-col gap-5 px-5 py-5 sm:px-7">
      {data.messages.map((message, index) => {
        const user = message.role === "user";
        return (
          <div key={index}>
            {index === 4 && data.omittedMessageCount > 0 && (
              <div className="mb-5 flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                预览省略了 {data.omittedMessageCount} 条消息
                <span className="h-px flex-1 bg-border" />
              </div>
            )}
            <div className="mb-1.5 flex items-center gap-2 text-xs">
              {user ? <UserRoundIcon className="size-4 text-muted-foreground" /> : <SourceIcon source={session.source} />}
              <span className="font-medium">{user ? "你" : IMPORT_SOURCE_NAMES[session.source]}</span>
              <time dateTime={message.createdAt} className="text-muted-foreground tabular-nums">
                {dateFormat.format(new Date(message.createdAt))}
              </time>
            </div>
            <div className={cn("ms-6 max-w-[68ch] text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]",
              user && "rounded-xl rounded-ss-sm bg-primary/[0.075] px-3.5 py-2.5")}>
              {message.text}{message.clipped && <span className="text-muted-foreground">…（预览已截短）</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function PreviewQuery({ environmentId, session }: {
  environmentId: EnvironmentId;
  session: AgentSessionSummary;
}) {
  const result = useAtomValue(agentSessionPreview({ environmentId, input: { id: session.id } }));
  const data = AsyncResult.getOrElse(result, () => null);
  if (data) return <ConversationPreview session={session} data={data} />;
  return result._tag === "Failure" ? <Notice>无法读取预览，请重新扫描。</Notice> : <LoadingRows />;
}

interface ScanState {
  sessions: readonly AgentSessionSummary[];
  cursor: string | null;
  pending: boolean;
  error: string | null;
  truncated: boolean;
  skipped: number;
}
const emptyScan: ScanState = { sessions: [], cursor: null, pending: false, error: null, truncated: false, skipped: 0 };

function BrowsePage({ environmentId, cursor, onPage }: {
  environmentId: EnvironmentId;
  cursor: string | null;
  onPage: (cursor: string | null, page: AgentSessionBrowseResult | null) => void;
}) {
  const result = useAtomValue(agentSessionBrowse({ environmentId, input: cursor ? { cursor } : {} }));
  const page = AsyncResult.getOrElse(result, () => null);
  const done = !result.waiting && result._tag !== "Initial";
  // Fold each completed RPC page into the current scan and release its subscription.
  useEffect(() => {
    if (done) onPage(cursor, page);
  }, [cursor, done, onPage, page]);
  return null;
}

function SessionRow({ session, active, selected, disabled, onSelect, onPreview }: {
  session: AgentSessionSummary;
  active: boolean;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  onPreview: () => void;
}) {
  return (
    <li className={cn("flex min-w-0 items-center gap-0.5 rounded-xl border transition-colors",
      active ? "border-primary/25 bg-primary/[0.095]" : "border-transparent hover:bg-foreground/[0.045]")}>
      <label className="grid w-10 shrink-0 cursor-pointer place-items-center self-stretch">
        <input type="checkbox" className="size-4 cursor-pointer accent-primary disabled:cursor-default"
          aria-label={`选择 ${session.title}`} checked={selected} disabled={disabled} onChange={onSelect} />
      </label>
      <button type="button" aria-pressed={active} onClick={onPreview}
        className={cn("min-w-0 flex-1 cursor-pointer space-y-1 rounded-lg py-3 pe-3 text-start", focusStyle)}>
        <span className="flex items-center gap-2">
          <SourceIcon source={session.source} />
          <span className="truncate text-sm font-medium" title={session.title}>{session.title}</span>
          {session.alreadyImported && <span className="ms-auto flex shrink-0 items-center gap-1 text-xs text-success-foreground">
            <CheckCheckIcon className="size-3.5" />已导入
          </span>}
        </span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="truncate">{session.model || IMPORT_SOURCE_NAMES[session.source]}</span>
          <span className="shrink-0 tabular-nums">{session.messageCount} 条</span>
          <time className="ms-auto shrink-0 tabular-nums" dateTime={session.updatedAt}>{dateFormat.format(new Date(session.updatedAt))}</time>
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <FolderIcon className="size-3.5 shrink-0" />
          <span className="truncate" title={session.cwd ?? undefined}>{session.cwd ?? "未记录项目目录"}</span>
        </span>
      </button>
    </li>
  );
}

function LocalPath({ local, pending, onInspect }: {
  local: boolean;
  pending: boolean;
  onInspect: (path: string) => void;
}) {
  const [path, setPath] = useState("");
  const chooser = useRef<HTMLInputElement>(null);
  const bridge = local ? window.desktopBridge : undefined;
  const selectPath = (value: string | null) => {
    if (!value) return;
    setPath(value);
    onInspect(value);
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); if (path.trim()) onInspect(path.trim()); }} className="space-y-2">
      <div className="flex items-center gap-2">
        <input className={cn(fieldStyle, "flex-1")} aria-label="文件或目录的绝对路径"
          placeholder="输入文件或目录的绝对路径" value={path} maxLength={4096}
          onChange={(event) => setPath(event.currentTarget.value)} />
        <Button type="submit" variant="outline" disabled={!path.trim() || pending}>读取</Button>
      </div>
      {bridge && (
        <div className="flex flex-wrap gap-2">
          <input type="file" hidden ref={chooser} accept=".jsonl,.json,.md,.markdown,.txt"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) selectPath(bridge.getPathForFile(file));
              event.currentTarget.value = "";
            }} />
          <Button variant="outline" size="sm" disabled={pending} onClick={() => chooser.current?.click()}>
            <FileTextIcon />选择文件
          </Button>
          <Button variant="outline" size="sm" disabled={pending}
            onClick={() => void bridge.pickFolder().then(selectPath).catch(() => undefined)}>
            <FolderOpenIcon />选择目录
          </Button>
        </div>
      )}
      <p className="text-xs leading-5 text-muted-foreground">
        支持当前环境中的 JSONL、JSON、Markdown 和 TXT 对话文件。
      </p>
    </form>
  );
}

interface StudioProps {
  environmentId: EnvironmentId;
  projects: readonly ImportProject[];
  options: AgentImportDialogOptions;
  local: boolean;
  canRead: boolean;
  canImport: boolean;
}

function ImportStudio({ environmentId, projects, options, local, canRead, canImport }: StudioProps) {
  const navigate = useNavigate();
  const current = projects.find((project) => project.id === options.projectId) ?? projects[0];
  const [targetId, setTargetId] = useState(current?.id);
  const target = projects.find((project) => project.id === targetId) ?? current;
  const [original, setOriginal] = useState(false);
  const [manual, setManual] = useState(options.initialSource === "customFile");
  const [source, setSource] = useState<AgentSessionSource | null>(
    options.initialSource === "customFile" ? null : options.initialSource ?? null,
  );
  const [query, setQuery] = useState("");
  const [currentOnly, setCurrentOnly] = useState(false);
  const [scan, setScan] = useState<ScanState>({ ...emptyScan, pending: !manual });
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState<string>();
  const [mobilePreview, setMobilePreview] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [progress, setProgress] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [landed, setLanded] = useState<ThreadId | null>(null);
  const inspect = useAtomCommand(agentSessionInspectPath, { reportFailure: false });
  const importSelected = useAtomCommand(agentSessionImportSelected, { reportFailure: false });
  const busy = progress !== null;
  const pendingInspection = useRef<AbortController | null>(null);
  useEffect(() => () => pendingInspection.current?.abort(), []);
  const receivePage = useCallback((cursor: string | null, page: AgentSessionBrowseResult | null) => {
    setScan((previous) => {
      if (previous.cursor !== cursor || !previous.pending) return previous;
      if (!page) return { ...previous, pending: false, error: "读取失败，请检查路径和访问权限后重试。" };
      return {
        sessions: [...previous.sessions, ...page.sessions],
        cursor: page.nextCursor, pending: page.nextCursor !== null, error: null,
        truncated: previous.truncated || page.truncated, skipped: previous.skipped + page.skippedCount,
      };
    });
  }, []);
  const reset = (localFiles: boolean, pending: boolean) => {
    pendingInspection.current?.abort();
    setManual(localFiles);
    setScan({ ...emptyScan, pending });
    setRevision((value) => value + 1);
    setSelected(new Set());
    setActiveId(undefined);
    setMobilePreview(false);
    setSource(null);
    setCurrentOnly(false);
    setQuery("");
    setFeedback("");
    setLanded(null);
    setVisibleLimit(60);
  };
  const inspectPath = async (path: string) => {
    reset(true, true);
    const controller = new AbortController();
    pendingInspection.current = controller;
    const result = await inspect({ environmentId, input: { path } }, { signal: controller.signal });
    if (!controller.signal.aborted) receivePage(null, result._tag === "Success" ? result.value : null);
  };
  const filtered = filterSessions(scan.sessions, query, source, currentOnly ? current : undefined);
  const active = filtered.find((session) => session.id === activeId) ?? filtered[0];
  const chosen = scan.sessions.filter((session) => selected.has(session.id));
  const groups = importTargets(chosen, projects, target, original);
  const canUseOriginal = importTargets(chosen.length ? chosen : active ? [active] : [], projects, target, true) !== null;
  const openThread = async (threadId: ThreadId) => {
    await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)) });
    closeAgentImportDialog();
  };
  const submit = async () => {
    if (!canImport || !groups?.size || busy) return;
    const failed = new Set<string>();
    let first: ThreadId | undefined;
    let done = 0;
    let imported = 0;
    let updated = 0;
    setLanded(null);
    setFeedback("");
    try {
      for (const [project, ids] of groups) {
        setProgress(`正在导入 ${done} / ${selected.size}`);
        const result = await importSelected({
          environmentId,
          input: { ids, projectId: project.id, expectedWorkspaceRoot: project.workspaceRoot, workspace: original ? "original" : "project" },
        });
        if (result._tag === "Success") {
          first ??= result.value.threadIds[0];
          imported += result.value.importedCount;
          updated += result.value.updatedCount;
          for (const id of result.value.skippedIds) failed.add(id);
        } else {
          for (const id of ids) failed.add(id);
        }
        done += ids.length;
      }
      const message = `已导入 ${imported} 条，更新 ${updated} 条`;
      setSelected(failed);
      if (failed.size || !first) {
        setLanded(first ?? null);
        setFeedback(`${message}。有 ${failed.size} 条未导入，请检查目标项目或重新扫描。`);
        return;
      }
      setLanded(first);
      toastManager.add({ type: "success", title: message });
      await openThread(first);
    } catch {
      setFeedback("操作未完成，请重新扫描后查看已导入的对话。");
    } finally {
      setProgress(null);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) closeAgentImportDialog(); }}>
      <DialogPopup showCloseButton={false} className="h-[min(84dvh,50rem)] max-w-[min(72rem,96vw)] overflow-hidden max-sm:h-[92dvh]">
        <header className="flex shrink-0 items-center gap-3 border-b border-border/75 px-5 py-4 sm:px-6">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <ImportIcon className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <DialogTitle>导入历史对话</DialogTitle>
            <DialogDescription className="mt-0.5 text-xs">保留原对话，导入后可切换模型继续聊。</DialogDescription>
          </div>
          <Button variant="ghost-muted" size="icon" disabled={busy} aria-label="关闭" onClick={closeAgentImportDialog}><XIcon /></Button>
        </header>
        {!canRead ? <Notice>当前环境没有文件读取权限。</Notice> : (
          <>
            {scan.pending && (!manual || scan.cursor !== null) && (
              <BrowsePage key={revision + ":" + scan.cursor} environmentId={environmentId} cursor={scan.cursor} onPage={receivePage} />
            )}
            <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(22rem,43%)_minmax(0,1fr)]">
              <section className={cn("flex min-h-0 min-w-0 flex-col bg-background/25 md:border-e", mobilePreview && "max-md:hidden")}>
                <div className="space-y-3 border-b border-border/75 px-4 pt-4 pb-3">
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant={!manual ? "secondary" : "ghost-muted"} aria-pressed={!manual}
                      disabled={busy} onClick={() => { if (manual) reset(false, true); }}><MessagesSquareIcon />历史对话</Button>
                    <Button size="sm" variant={manual ? "secondary" : "ghost-muted"} aria-pressed={manual}
                      disabled={busy} onClick={() => { if (!manual) reset(true, false); }}><FolderOpenIcon />导入本地文件</Button>
                    {!manual && <Button variant="ghost-muted" size="icon-sm" className="ms-auto" disabled={busy}
                      aria-label="重新扫描" title="重新扫描" onClick={() => reset(false, true)}><RefreshCwIcon /></Button>}
                  </div>
                  {manual ? <LocalPath local={local} pending={scan.pending || busy} onInspect={(path) => void inspectPath(path)} /> : (
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="按来源筛选">
                      {[null, ...IMPORT_SOURCES].map((entry) => (
                        <button key={entry ?? "all"} type="button" aria-pressed={source === entry}
                          onClick={() => { setSource(entry); setVisibleLimit(60); }}
                          className={cn("inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors", focusStyle,
                            source === entry ? "border-primary/30 bg-primary/10 font-medium text-primary" : "border-border/75 bg-background/35 text-foreground hover:bg-accent")}>
                          {entry && <SourceIcon source={entry} />}{entry ? IMPORT_SOURCE_NAMES[entry] : "全部"}
                        </button>
                      ))}
                    </div>
                  )}
                  {(!manual || scan.sessions.length > 0) && (
                    <div className="flex items-center gap-2">
                      <label className="relative min-w-0 flex-1">
                        <SearchIcon className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <input type="search" aria-label="搜索对话" placeholder="搜索标题、模型或目录"
                          className={cn(fieldStyle, "w-full ps-9")} value={query}
                          onChange={(event) => { setQuery(event.currentTarget.value); setVisibleLimit(60); }} />
                      </label>
                      <Button variant={currentOnly ? "secondary" : "outline"} disabled={!current} aria-pressed={currentOnly}
                        title={current?.workspaceRoot} onClick={() => setCurrentOnly(!currentOnly)}>
                        <ListFilterIcon />{currentOnly ? "当前项目" : "全部项目"}
                      </Button>
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 px-5 pt-3 pb-1 text-xs text-muted-foreground" role="status">
                  <span>{scan.pending ? "扫描中 · " : ""}{filtered.length} 条对话</span>
                  {scan.truncated ? <span>已达到扫描上限</span> : scan.skipped > 0 && <span>跳过 {scan.skipped} 个空白或不可读文件</span>}
                </div>
                {scan.error && <div role="alert" className="px-5 py-2 text-sm text-destructive-foreground">{scan.error}</div>}
                {filtered.length === 0 ? scan.pending ? <LoadingRows /> : (
                  <Notice>{manual && !scan.sessions.length ? "请选择文件或输入路径，读取后可预览对话。" : "没有匹配的对话，请更换来源或搜索词。"}</Notice>
                ) : (
                  <ul key={source + query + currentOnly} className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-2.5 py-2">
                    {filtered.slice(0, visibleLimit).map((item) => (
                      <SessionRow key={item.id} session={item} active={active?.id === item.id}
                        selected={selected.has(item.id)}
                        disabled={busy || item.alreadyImported || (!selected.has(item.id) && selected.size >= AGENT_SESSION_SELECTION_LIMIT)}
                        onSelect={() => { setSelected(toggleSession(selected, item.id)); setActiveId(item.id); }}
                        onPreview={() => { setActiveId(item.id); setMobilePreview(true); }} />
                    ))}
                    {filtered.length > visibleLimit && <li className="grid justify-items-center py-2">
                      <Button variant="ghost" onClick={() => setVisibleLimit(visibleLimit + 60)}>显示更多对话</Button>
                    </li>}
                  </ul>
                )}
              </section>
              <section className={cn("flex min-h-0 min-w-0 flex-col bg-background/55", !mobilePreview && "max-md:hidden")}>
                <div className="flex min-w-0 items-center gap-3 border-b border-border/70 px-5 py-4 sm:px-7">
                  <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="返回对话列表" onClick={() => setMobilePreview(false)}><ArrowLeftIcon /></Button>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-base font-semibold" title={active?.title}>{active?.title ?? "对话预览"}</h3>
                    {active && <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                      <SourceIcon source={active.source} /><span className="truncate">{IMPORT_SOURCE_NAMES[active.source]} · {active.messageCount} 条消息</span>
                    </div>}
                  </div>
                  {active?.alreadyImported && active.importedThreadId ? (
                    <Button variant="outline" size="sm" onClick={() => void openThread(active.importedThreadId!)}>打开线程<ArrowUpRightIcon /></Button>
                  ) : active && <Button size="sm" variant="outline" disabled={busy || (!selected.has(active.id) && selected.size >= AGENT_SESSION_SELECTION_LIMIT)}
                    onClick={() => setSelected(toggleSession(selected, active.id))}>
                    {selected.has(active.id) ? "取消选择" : "选择对话"}
                  </Button>}
                </div>
                <div key={active?.id} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
                  {active ? <PreviewQuery environmentId={environmentId} session={active} /> : <Notice>选择一条对话，查看开头和最近的消息。</Notice>}
                </div>
                <div className="space-y-2.5 border-t border-border/80 bg-background/30 px-5 py-4 sm:px-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="agent-import-project" className="text-sm font-medium">目标项目</label>
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <input type="checkbox" checked={original} disabled={busy || (!original && !canUseOriginal)}
                        className="size-3.5 accent-primary" onChange={(event) => setOriginal(event.currentTarget.checked)} />
                      使用原目录对应的项目
                    </label>
                  </div>
                  {original ? <p className="truncate text-sm">{groups?.size ? [...groups.keys()].map(p => p.title).join("、") : "请选择有对应项目的对话"}</p> :
                    <select id="agent-import-project" disabled={!target || busy} value={target?.id ?? ""}
                      onChange={(event) => setTargetId(projects.find(p => p.id === event.currentTarget.value)?.id)}
                      className={cn(fieldStyle, "w-full truncate")}>
                      {!target && <option value="">请先添加一个项目</option>}
                      {projects.map(project => <option key={project.id} value={project.id}>{project.title} · {project.workspaceRoot}</option>)}
                    </select>}
                </div>
              </section>
            </div>
            <footer className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/80 bg-background/35 px-5 py-3.5 sm:px-6">
              <div className="min-w-0 flex-1 text-sm">
                <span className="font-medium tabular-nums">已选 {selected.size} 条</span>
                {selected.size > 0 && <button type="button" className={cn("ms-3 cursor-pointer rounded text-xs text-muted-foreground hover:text-foreground", focusStyle)}
                  disabled={busy} onClick={() => setSelected(new Set())}>清空选择</button>}
                <div className="text-xs leading-5 text-muted-foreground" role="status">
                  {!canImport ? "当前环境没有导入权限。" : progress || feedback || (!groups ? "请指定可用的目标项目。" :
                    selected.size >= AGENT_SESSION_SELECTION_LIMIT ? "每次最多选择 100 条对话。" : null)}
                </div>
              </div>
              {landed && <Button variant="outline" disabled={busy} onClick={() => void openThread(landed)}>打开已导入对话</Button>}
              {!mobilePreview && selected.size > 0 && <Button className="md:hidden" variant="outline" onClick={() => setMobilePreview(true)}>目标项目</Button>}
              <Button size="lg" disabled={!canImport || busy || !groups?.size} onClick={() => void submit()}>
                <ImportIcon />{busy ? "正在导入…" : "一键导入并打开"}
              </Button>
            </footer>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function ConnectedStudio({ options }: { options: AgentImportDialogOptions }) {
  const projects = useProjects();
  const primary = usePrimaryEnvironmentId();
  const environmentId = options.environmentId ?? projects.find(p => p.id === options.projectId)?.environmentId ?? primary;
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canImport = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  if (!environmentId) return (
    <Dialog open onOpenChange={(open) => { if (!open) closeAgentImportDialog(); }}>
      <DialogPopup className="p-6"><DialogTitle>导入历史对话</DialogTitle><DialogDescription>连接环境后即可扫描对话。</DialogDescription></DialogPopup>
    </Dialog>
  );
  return <ImportStudio key={environmentId} environmentId={environmentId} options={options}
    projects={projects.filter((project) => project.environmentId === environmentId)}
    local={environmentId === primary} canRead={canRead} canImport={canImport} />;
}

export function AgentConversationImportDialog({ fallback = false }: { fallback?: boolean } = {}) {
  const { request, generation, hosts } = useAgentImportDialog();
  useEffect(() => fallback ? undefined : registerAgentImportHost(), [fallback]);
  if (!request || (fallback && hosts > 0)) return null;
  return <ConnectedStudio key={generation} options={request} />;
}
