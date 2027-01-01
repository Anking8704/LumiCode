import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  AuthPreviewOperateScope,
  type DesktopPreviewBridge,
  type DesktopPreviewOpenLinkEvent,
  type EnvironmentId,
  FILL_PREVIEW_VIEWPORT,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { flushSync } from "react-dom";
import { type ComponentProps, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { setThreadSnapshotIdleMs } from "@t3tools/client-runtime/state/terminal";
import { environmentHostPressureAtom, environmentPresentations } from "~/state/presentation";
import { terminalEnvironment } from "~/state/terminal";
import { applyMemoryBudget, canHibernatePreview, getMemoryBudget, onReleaseIdleMemory, resolveMemoryBudget, subscribeMemoryBudget } from "~/lib/memoryBudget";

import { localEnvironmentIdAtom, primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { isElectron } from "~/env";
import { useClientSettings, useClientSettingsHydrated } from "~/hooks/useSettings";
import { useDesktopHostedPreviewSessions } from "~/components/preview/usePreviewSession";
import {
  readActivePreviewSessions,
  readThreadPreviewState,
  useThreadPreviewState,
  type ThreadPreviewState,
  useActivePreviewSessions,
} from "~/previewStateStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { previewEnvironment } from "~/state/preview";
import { readPreviewTunnelUrl } from "~/state/previewTunnel";
import { useEnvironmentScope } from "~/state/session";

import { readPreviewAnnotationTheme } from "./annotationTheme";
import { useBrowserDefaults } from "./browserDefaults";
import { useBrowserPointerStore } from "./browserPointerStore";
import { usePreviewBridge } from "~/components/preview/usePreviewBridge";
import { readActiveBrowserRecordingTabIds, useActiveBrowserRecordingTabIds } from "./browserRecording";
import { browserSurfaceElementId, useBrowserSurfaceStore } from "./browserSurfaceStore";
import { acquireDesktopTab } from "./desktopTabLifetime";
import { HostedBrowserWebview } from "./HostedBrowserWebview";
import { openUrlInPreview } from "./openFileInPreview";
import { rendersServerTabNatively } from "./previewRuntime";
import { previewRuntimeTabId } from "./previewRuntimeTabId";

/** Every session this window renders as a hosted webview, in a fixed (non-display) order. */
function hostedBrowserSessions(
  previewByThreadKey: Record<string, ThreadPreviewState>,
  primaryEnvironmentId: EnvironmentId | null,
) {
  const activeSessions = Object.entries(previewByThreadKey).flatMap(([threadKey, previewState]) => {
    const threadRef = parseScopedThreadKey(threadKey);
    return threadRef
      ? Object.values(previewState.sessions)
          .filter(
            (snapshot) =>
              snapshot.runtime !== "server" ||
              rendersServerTabNatively(threadRef.environmentId, primaryEnvironmentId, snapshot),
          )
          .map((snapshot) => ({
            threadRef,
            snapshot,
            runtimeTabId: previewRuntimeTabId(threadRef, previewState.serverEpoch, snapshot.tabId),
            pictureInPicture:
              previewState.desktopByTabId[snapshot.tabId]?.pictureInPicture ?? false,
            zoomFactor: previewState.desktopByTabId[snapshot.tabId]?.zoomFactor ?? 1,
          }))
      : [];
  });
  // Electron destroys a moved webview's guest, so the render order must not follow the server's
  // updatedAt order. Any fixed order works; this one is not a display order.
  return activeSessions.toSorted((left, right) =>
    left.runtimeTabId < right.runtimeTabId ? -1 : left.runtimeTabId > right.runtimeTabId ? 1 : 0,
  );
}

function startAnnotationThemeSync(preview: DesktopPreviewBridge): () => void {
  let lastSerializedTheme = "";
  const syncTheme = () => {
    const theme = readPreviewAnnotationTheme();
    const serializedTheme = JSON.stringify(theme);
    if (serializedTheme === lastSerializedTheme) return;
    lastSerializedTheme = serializedTheme;
    void preview.setAnnotationTheme(theme).catch(() => {
      lastSerializedTheme = "";
    });
  };
  // App services start before the first paint, when the theme styles may not be applied yet.
  const frameId = window.requestAnimationFrame(syncTheme);
  const observer = new MutationObserver(syncTheme);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style"],
  });
  const headObserver = new MutationObserver(syncTheme);
  headObserver.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  return () => {
    window.cancelAnimationFrame(frameId);
    observer.disconnect();
    headObserver.disconnect();
  };
}

function openLinkInPreview({ tabId, url, background }: DesktopPreviewOpenLinkEvent): void {
  const source = hostedBrowserSessions(
    readActivePreviewSessions(),
    appAtomRegistry.get(primaryEnvironmentIdAtom),
  ).find((session) => session.runtimeTabId === tabId);
  if (!source) return;
  void openUrlInPreview({
    threadRef: source.threadRef,
    url,
    openPreview: (input) => runAtomCommand(appAtomRegistry, previewEnvironment.open, input),
    profileId: source.snapshot.profileId,
    background,
  });
}

/** App-lifetime listeners for the desktop preview bridge: annotation theme, agent pointer, links. */
export function startElectronBrowserHost(): () => void {
  const preview = window.desktopBridge?.preview;
  if (!preview) return () => {};
  const disposers = [
    startAnnotationThemeSync(preview),
    preview.onPointerEvent((event) => {
      useBrowserPointerStore.getState().apply(event);
    }),
    preview.onOpenLink(openLinkInPreview),
    preview.onTunnelAccessRequest(({ requestId, environmentId }) => {
      void readPreviewTunnelUrl(environmentId).then((url) =>
        preview.resolveTunnelAccess(requestId, url),
      );
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

// This host stays mounted across routes in both web and desktop clients.
function useClientMemoryBudget() {
  const id = useAtomValue(localEnvironmentIdAtom);
  const connected = useAtomValue(environmentPresentations.presentationsAtom,
    (all) => id !== null && all.get(id)?.connection.phase === "connected");
  const pressure = useAtomValue(environmentHostPressureAtom, (all) =>
    connected && id ? all.get(id)?.memory ?? "none" : "none");
  const total = useAtomValue(environmentHostPressureAtom, (all) =>
    connected && id ? all.get(id)?.memorySnapshot?.totalMemoryBytes : undefined);
  const profile = useClientSettings((settings) => settings.memoryBudgetProfile);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- configures the external caches shared by every route and pop-out
  useEffect(() => {
    const budget = resolveMemoryBudget(profile, pressure, total);
    setThreadSnapshotIdleMs(budget.snapshotIdleMs);
    terminalEnvironment.setCacheBudget(budget.terminal);
    applyMemoryBudget(budget);
    return onReleaseIdleMemory("buffers", terminalEnvironment.releaseIdleBuffers);
  }, [profile, pressure, total]);
}

export function ElectronBrowserHost() {
  useClientMemoryBudget();
  const previewByThreadKey = useActivePreviewSessions();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  useDesktopHostedPreviewSessions(primaryEnvironmentId);
  const sessions = hostedBrowserSessions(previewByThreadKey, primaryEnvironmentId);

  if (!isElectron) return null;
  return (
    <div className="contents" data-electron-browser-host>
      {sessions.map(({ threadRef, snapshot, runtimeTabId, pictureInPicture, zoomFactor }) => {
        const url = snapshot.navStatus._tag === "Idle" ? null : snapshot.navStatus.url;
        return (
          <AuthorizedBrowserWebview
            key={runtimeTabId}
            threadRef={threadRef}
            tabId={snapshot.tabId}
            runtimeTabId={runtimeTabId}
            initialUrl={url}
            viewport={snapshot.viewport ?? FILL_PREVIEW_VIEWPORT}
            pictureInPicture={pictureInPicture}
            profileId={snapshot.profileId}
            zoomFactor={zoomFactor}
            serverDriven={snapshot.runtime === "server"}
            {...(snapshot.runtime === "server"
              ? {
                  serverRendering: {
                    colorScheme: snapshot.colorScheme ?? "system",
                    zoomFactor: snapshot.zoomFactor ?? 1,
                  },
                }
              : {})}
          />
        );
      })}
    </div>
  );
}

function AuthorizedBrowserWebview(props: ComponentProps<typeof HostedBrowserWebview>) {
  const canOperatePreview = useEnvironmentScope(
    props.threadRef.environmentId,
    AuthPreviewOperateScope,
  );
  const profileId = useTabProfileId(props.profileId);
  return canOperatePreview ? <ManagedWebview {...props} profileId={profileId} /> : null;
}

type WebviewProps = ComponentProps<typeof HostedBrowserWebview>;

// Keep the desktop tab, status reports and agent wake-up path alive. Only
// the guest renderer disappears, and the session still owns its URL/title.
function SleepingTab({ threadRef, tabId, runtimeTabId, serverDriven = false }: WebviewProps) {
  usePreviewBridge({ threadRef, tabId, runtimeTabId, serverDriven });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- maintains the existing desktop lease across guest detachment
  useEffect(() => acquireDesktopTab(runtimeTabId, serverDriven ? { threadId: threadRef.threadId, tabId } : undefined).release,
    [runtimeTabId, serverDriven, threadRef.threadId, tabId]);
  return null;
}

const idlePageCheck = `(() => {
  if (document.readyState !== "complete" || document.pictureInPictureElement ||
      document.querySelector("iframe, [contenteditable=true], input[type=file]:valid")) return false;
  if (Array.from(document.querySelectorAll("audio, video")).some(m => !m.paused && !m.ended)) return false;
  return !Array.from(document.querySelectorAll("input, textarea, select")).some(el =>
    el.tagName === "SELECT" ? Array.from(el.options).some(o => o.selected !== o.defaultSelected) :
    el.value !== el.defaultValue || el.checked !== el.defaultChecked);
})()`;

function ManagedWebview(props: WebviewProps) {
  const { runtimeTabId: id, threadRef, tabId, serverDriven } = props;
  const busy = useBrowserSurfaceStore((state) =>
    !!state.byTabId[id]?.visible || (state.activityByTabId[id] ?? 0) > 0);
  const recording = useActiveBrowserRecordingTabIds().has(id);
  const state = useThreadPreviewState(threadRef);
  const overlay = state.desktopByTabId[tabId];
  const session = state.sessions[tabId];
  const budget = useSyncExternalStore(subscribeMemoryBudget, getMemoryBudget, getMemoryBudget);
  const [sleeping, setSleeping] = useState<{url: string; title: string | null; revision: string} | null>(null);
  const protectedTab = busy || recording || !!session?.automationOwner ||
    (serverDriven && overlay?.controller !== "none") ||
    !!overlay?.audible || !!overlay?.pictureInPicture || !!overlay?.viewerSize ||
    overlay?.controller === "agent" || overlay?.loading || state.closingTabIds.has(tabId);
  const revision = session?.updatedAt;
  const parked = sleeping !== null && !protectedTab && sleeping.revision === revision;
  const idleSince = useRef(0);
  const eligible = !protectedTab && !!overlay?.hasWebContents && overlay.navStatus._tag === "Success";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules hidden guest release and cancels on visibility, control, recording or navigation changes
  useEffect(() => {
    if (!eligible || parked) {
      idleSince.current = 0;
      return;
    }
    idleSince.current ||= Date.now();
    let disposed = false;
    let checking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hibernate = async (thresholdMs: number) => {
      if (disposed || checking || Date.now() - idleSince.current < thresholdMs) return 0;
      const guest = document.getElementById(browserSurfaceElementId(id))?.querySelector("webview");
      if (!guest || typeof guest.executeJavaScript !== "function") return 0;
      checking = true;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const safe = await Promise.race([
          guest.executeJavaScript(idlePageCheck),
          new Promise<false>((resolve) => { timeout = setTimeout(() => resolve(false), 500); }),
        ]);
        if (disposed || !guest.isConnected || safe !== true) return 0;
        const latest = readThreadPreviewState(threadRef);
        const page = latest.desktopByTabId[tabId];
        const snapshot = latest.sessions[tabId];
        const surface = useBrowserSurfaceStore.getState();
        if (!snapshot || snapshot.updatedAt !== revision || !page?.hasWebContents ||
            page.navStatus._tag !== "Success" || latest.closingTabIds.has(tabId) ||
            !canHibernatePreview({
              idleMs: Date.now() - idleSince.current, thresholdMs,
              visible: !!surface.byTabId[id]?.visible || !!page.viewerSize,
              activity: (surface.activityByTabId[id] ?? 0) > 0,
              automated: !!snapshot.automationOwner || page.controller === "agent" || (snapshot.runtime === "server" && page.controller !== "none"),
              recording: readActiveBrowserRecordingTabIds().has(id),
              playing: page.audible, pictureInPicture: page.pictureInPicture, loading: page.loading,
            })) return 0;
        disposed = true;
        const location = { url: page.navStatus.url, title: page.navStatus.title, revision: snapshot.updatedAt };
        flushSync(() => setSleeping(location));
        return guest.isConnected ? 0 : 1;
      } catch {
        // A guest that cannot confirm it is idle must remain attached.
        return 0;
      } finally {
        clearTimeout(timeout);
        checking = false;
      }
    };
    const delay = budget.previewIdleMs;
    if (delay !== null) {
      timer = setTimeout(() => void hibernate(delay), Math.max(0, idleSince.current + delay - Date.now()));
    }
    const off = onReleaseIdleMemory("previews", () => hibernate(30_000));
    return () => {
      disposed = true;
      clearTimeout(timer);
      off();
    };
  }, [eligible, parked, budget.previewIdleMs, id, revision, tabId, threadRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reset the saved location only after the replacement guest has latched it
  useEffect(() => {
    if (sleeping && !parked) setSleeping(null);
  }, [sleeping, parked]);
  if (parked) return <SleepingTab {...props} />;
  return <HostedBrowserWebview {...props} initialUrl={sleeping && sleeping.revision === revision ? sleeping.url : props.initialUrl} />;
}

// Latch after hydration: Electron fixes the partition when the guest attaches.
function useTabProfileId(profileId: string | undefined): string | undefined {
  const hydrated = useClientSettingsHydrated();
  const defaultProfileId = useBrowserDefaults().profileId;
  const [fallback, setFallback] = useState<string | undefined>(undefined);
  if (profileId === undefined && hydrated && fallback === undefined) {
    setFallback(defaultProfileId);
  }
  return profileId ?? fallback;
}
