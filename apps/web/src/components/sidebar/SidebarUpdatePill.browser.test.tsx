import {
  type AuthSessionState,
  type DesktopUpdateState,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import { DesktopUpdateNotice, DesktopUpdateSlot } from "../DesktopUpdateNotice";
import { AppSidebarLayout } from "../AppSidebarLayout";
import { useMiniDialog } from "../chat/MiniCompanion";
import { ensureLocalApi } from "../../localApi";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { ProviderUpdatesAction } from "../ProviderUpdatesAction";
import { AboutSettingsPanel } from "../settings/SettingsPanels";
import { DesktopUpdateProvider } from "./DesktopUpdateProvider";
import { SidebarUpdatePill } from "./SidebarUpdatePill";

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    version: 0,
    update: null as DesktopUpdateState | null,
    remote: null as "connected" | "disconnected" | null,
    updateProvider: vi.fn(),
    refreshProviders: vi.fn(),
    updateServer: vi.fn(),
    interrupts: false,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: () => {
      mocks.version += 1;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("../../state/desktopUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/desktopUpdate")>()),
  useDesktopUpdateState: (await import("react")).useSyncExternalStore.bind(
    null,
    mocks.subscribe,
    () => mocks.update,
  ),
}));
vi.mock("../../env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../env")>()),
  isElectron: true,
}));
vi.mock(import("./UpdateEverythingDialog"), async (original) => ({
  ...(await original()),
  useUpdateWillInterruptTasks: () => mocks.interrupts,
}));
vi.mock(import("~/state/environments"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await original()),
    useEnvironments: (() => {
      useSyncExternalStore(mocks.subscribe, () => mocks.version);
      return { environments: testEnvironments() };
    }) as never,
    useEnvironmentProviders: () => new Map([[localId, [antigravity]]]),
  };
});
vi.mock(import("@t3tools/client-runtime/state/session"), async (original) => {
  const actual = await original();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const session = Atom.make(
    AsyncResult.success<AuthSessionState>({
      authenticated: true,
      scopes: ["providers:manage", "environment:maintain"],
      auth: {
        policy: "remote-reachable",
        bootstrapMethods: ["one-time-token"],
        sessionMethods: ["bearer-access-token"],
        sessionCookieName: "t3_session",
      },
    }),
  );
  return {
    ...actual,
    createEnvironmentSessionAtoms: ((
      ...args: Parameters<typeof actual.createEnvironmentSessionAtoms>
    ) => ({
      ...actual.createEnvironmentSessionAtoms(...args),
      sessionStateAtom: () => session,
    })) as typeof actual.createEnvironmentSessionAtoms,
  };
});
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: unknown) => {
    if (command === serverEnvironment.updateProvider) return mocks.updateProvider;
    if (command === serverEnvironment.refreshProviders) return mocks.refreshProviders;
    if (command === serverEnvironment.updateServer) return mocks.updateServer;
    return vi.fn();
  }) as never,
}));

const localId = EnvironmentId.make("local");
const checkedAt = "2026-12-01T00:00:00.000Z";
const antigravity: ServerProvider = {
  instanceId: ProviderInstanceId.make("antigravity"),
  driver: ProviderDriverKind.make("antigravity"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt,
  models: [],
  slashCommands: [],
  skills: [],
  versionAdvisory: {
    status: "behind_latest",
    currentVersion: "1.0.0",
    latestVersion: "1.1.0",
    updateCommand: "agy update",
    canUpdate: true,
    checkedAt,
    message: "Update available.",
  },
};

function testEnvironments() {
  const local = {
    environmentId: localId,
    label: "Local",
    entry: { enabled: true, target: { _tag: "PrimaryConnectionTarget" } },
    connection: { phase: "connected", error: null },
    serverConfig: null,
  };
  if (!mocks.remote) return [local];
  return [
    local,
    {
      environmentId: EnvironmentId.make("remote"),
      label: "Remote box",
      entry: { enabled: true, target: { _tag: "BearerConnectionTarget", connectionId: "remote" } },
      connection: { phase: mocks.remote, error: null },
      serverConfig: {
        environment: {
          serverVersion: "0.0.1",
          capabilities: { serverSelfUpdate: "boot-service" },
        },
        settings: { continueThreadsAfterServerUpdate: false },
      },
    },
  ];
}

function nightlyUpdate(releaseNotes: DesktopUpdateState["releaseNotes"]): DesktopUpdateState {
  return {
    enabled: true,
    status: "available",
    channel: "nightly",
    currentVersion: "0.0.50-nightly.1",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: "0.0.50-nightly.2",
    downloadedVersion: null,
    releaseNotes,
    omittedReleaseCount: 0,
    downloadPercent: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

function setup(update: DesktopUpdateState | null, remote: typeof mocks.remote = null) {
  localStorage.removeItem("lumicode:dismissed-updates");
  mocks.interrupts = false;
  mocks.remote = remote;
  mocks.update = update;
  mocks.updateProvider.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  mocks.refreshProviders.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  mocks.updateServer.mockReset().mockResolvedValue(AsyncResult.success(undefined));
}

function expectNoProviderActivity() {
  expect(mocks.updateProvider).not.toHaveBeenCalled();
  expect(mocks.refreshProviders).not.toHaveBeenCalled();
}

describe("SidebarUpdatePill local update", () => {
  it("downloads and restarts directly with a pending Antigravity update and only an offline remote", async () => {
    const state: DesktopUpdateState = {
      ...nightlyUpdate([]),
      channel: "latest",
      currentVersion: "0.2.2",
      availableVersion: "0.2.3",
    };
    const downloadUpdate = vi.fn(async () => ({ accepted: true, completed: true, state }));
    const installUpdate = vi.fn(async () => ({ accepted: true, completed: true, state }));
    using _bridge = stubGlobal("desktopBridge", {
      downloadUpdate,
      installUpdate,
      onUpdateState: () => () => {},
    });
    setup(state, "disconnected");
    await using screen = await render(
      <DesktopUpdateProvider>
        <SidebarUpdatePill />
      </DesktopUpdateProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "LumiCode 0.2.3 Download" }));
    expect(downloadUpdate).toHaveBeenCalledOnce();
    mocks.update = { ...state, status: "downloading", downloadPercent: 46.8 };
    mocks.notify();
    const progress = screen.getByRole("button", { name: "LumiCode 0.2.3 Downloading 46%" });
    await expect.element(progress).toBeVisible();
    await expect.element(progress).toHaveAttribute("aria-disabled", "true");
    await expect.element(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "46");
    mocks.update = {
      ...state,
      status: "downloaded",
      downloadedVersion: "0.2.3",
      downloadPercent: 100,
    };
    mocks.notify();
    const restart = screen.getByRole("button", { name: "LumiCode 0.2.3 Restart and update" });
    await expect.element(restart).toBeVisible();
    await userEvent.click(restart);
    expect(installUpdate).toHaveBeenCalledExactlyOnceWith("0.2.3");
    expect(page.getByRole("alertdialog").all()).toHaveLength(0);
    expectNoProviderActivity();
  });

  it("keeps provider-only offers out of both software cards and checks only LumiCode from About", async () => {
    const state: DesktopUpdateState = { ...stableUpdate(), status: "idle", availableVersion: null };
    const checkForUpdate = vi.fn(async () => ({ checked: true, state }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(state);
    await using screen = await render(
      <DesktopUpdateProvider>
        <SidebarUpdatePill />
        <DesktopUpdateNotice slot={null} />
        <AboutSettingsPanel />
        <ProviderUpdatesAction />
      </DesktopUpdateProvider>,
    );
    await expect.element(screen.getByRole("button", { name: "Update all" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Check for Updates" }));
    expect(checkForUpdate).toHaveBeenCalledOnce();
    expectNoProviderActivity();
    expect(
      screen.container.querySelector("[data-sidebar-update], [data-desktop-update-notice]"),
    ).toBeNull();
  });
});

describe("SidebarUpdatePill server updates", () => {
  it("checks this app and updates only the remote server even when Antigravity can update", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    const checkForUpdate = vi.fn(async () => ({ checked: true, state: upToDate }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(upToDate, "connected");
    await using screen = await render(
      <DesktopUpdateProvider>
        <SidebarUpdatePill />
      </DesktopUpdateProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Update 1 server" }));

    await expect.element(page.getByText("Update 1 machine?")).toBeVisible();
    await expect.element(page.getByRole("cell", { name: "Remote box" })).toBeVisible();
    expect(page.getByRole("columnheader", { name: "Providers" }).all()).toHaveLength(0);
    expect(checkForUpdate).toHaveBeenCalledOnce();
    await userEvent.click(page.getByRole("button", { name: "Update", exact: true }));
    expect(mocks.updateServer).toHaveBeenCalledExactlyOnceWith(
      { environmentId: "remote", input: { targetVersion: expect.any(String) } },
      { signal: expect.any(AbortSignal) },
    );
    expectNoProviderActivity();
  });

  it("avoids an empty 0-machine table and disables Update when only skipped machines remain", async () => {
    setup(null, "connected");
    await using screen = await render(
      <DesktopUpdateProvider>
        <SidebarUpdatePill />
      </DesktopUpdateProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Update 1 server" }));
    mocks.remote = "disconnected";
    mocks.notify();

    await expect.element(page.getByText("Nothing to update")).toBeVisible();
    await expect.element(page.getByText("1 skipped")).toBeVisible();
    await expect.element(page.getByText("Update 0 machines?")).not.toBeInTheDocument();
    await expect.element(page.getByRole("table")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Update", exact: true })).toBeDisabled();
  });

  it("still surfaces remote server updates when desktop updates are disabled", async () => {
    const disabled: DesktopUpdateState = {
      ...nightlyUpdate([]),
      enabled: false,
      status: "disabled",
      availableVersion: null,
      message: "Automatic updates on Linux require the AppImage or the .deb package.",
    };
    const checkForUpdate = vi.fn(async () => ({ checked: false, state: disabled }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(disabled, "connected");
    await using screen = await render(
      <DesktopUpdateProvider>
        <SidebarUpdatePill />
      </DesktopUpdateProvider>,
    );

    const button = screen.getByRole("button", { name: "Update 1 server" });
    await expect.element(button).toBeVisible();
    await userEvent.click(button);

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).not.toHaveBeenCalled();
    expectNoProviderActivity();
  });
});

function stableUpdate(): DesktopUpdateState {
  return {
    ...nightlyUpdate([{ version: "0.2.3", items: ["**Faster** thread switching"], totalItems: 1 }]),
    channel: "latest",
    currentVersion: "0.2.2",
    availableVersion: "0.2.3",
  };
}

function UpdateSurfaces() {
  return (
    <DesktopUpdateProvider>
      <ul className="fixed bottom-0 w-64">
        <SidebarUpdatePill />
      </ul>
      <DesktopUpdateNotice slot={null} />
    </DesktopUpdateProvider>
  );
}

describe("DesktopUpdateNotice", () => {
  it("downloads and restarts without updating Antigravity and shares progress with the sidebar", async () => {
    const state = stableUpdate();
    setup(state);
    const download = Promise.withResolvers<{
      accepted: boolean;
      completed: boolean;
      state: DesktopUpdateState;
    }>();
    const downloadUpdate = vi.fn(() => download.promise);
    const installUpdate = vi.fn(async () => ({ accepted: true, completed: true, state }));
    using _bridge = stubGlobal("desktopBridge", {
      downloadUpdate,
      installUpdate,
      onUpdateState: () => () => {},
    });
    await using screen = await render(<UpdateSurfaces />);
    await expect.element(screen.getByText("New version available · LumiCode v0.2.3")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Download now" }));
    expect(downloadUpdate).toHaveBeenCalledOnce();
    expectNoProviderActivity();
    await expect.element(screen.getByText("Faster thread switching")).toBeVisible();
    const sidebar = screen.getByRole("button", { name: "LumiCode 0.2.3 Download" });
    await expect.element(sidebar).toHaveAttribute("aria-disabled", "true");
    mocks.update = { ...state, status: "downloading", downloadPercent: 46.8 };
    mocks.notify();
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("Downloading LumiCode v0.2.3 · 46%");
    await expect
      .element(screen.getByRole("progressbar").first())
      .toHaveAttribute("aria-valuenow", "46");
    await expect
      .element(screen.getByRole("progressbar").last())
      .toHaveAttribute("aria-valuenow", "46");
    await expect.element(screen.getByRole("button", { name: "Later" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hide" }));
    await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
    await expect.element(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "46");
    mocks.update = {
      ...state,
      status: "downloaded",
      downloadedVersion: "0.2.3",
      downloadPercent: 100,
    };
    mocks.notify();
    download.resolve({ accepted: true, completed: true, state: mocks.update });
    await expect.element(screen.getByText("LumiCode v0.2.3 is ready")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Restart and update now" }));
    expect(installUpdate).toHaveBeenCalledExactlyOnceWith("0.2.3");
    expect(page.getByRole("alertdialog").all()).toHaveLength(0);
    expectNoProviderActivity();
  });

  it("remembers Later only for the dismissed stage and version, including after remounting", async () => {
    const state = stableUpdate();
    setup(state);
    await using screen = await render(<UpdateSurfaces />, { locale: "zh" });
    const later = screen.getByRole("button", { name: "稍后" });
    await userEvent.click(later);
    await expect.element(screen.getByRole("button", { name: "立即下载" })).not.toBeInTheDocument();
    const pill = screen.getByRole("button", { name: "LumiCode 0.2.3 下载" });
    await expect.element(pill).toBeVisible();
    await userEvent.hover(pill);
    await expect.element(page.getByRole("dialog", { name: "更新说明" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    mocks.update = { ...state, status: "downloaded", downloadedVersion: "0.2.3" };
    mocks.notify();
    await expect.element(screen.getByRole("button", { name: "立即重启并更新" })).toBeVisible();
    await userEvent.click(later);
    await screen.rerender(null);
    await screen.rerender(<UpdateSurfaces />);
    await expect.element(later).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "LumiCode 0.2.3 重启并更新" }))
      .toBeVisible();
    mocks.update = { ...state, availableVersion: "0.2.4", releaseNotes: [] };
    mocks.notify();
    await expect.element(screen.getByText("发现新版本 · LumiCode v0.2.4")).toBeVisible();
  });

  it("stays in the main column after collapsing the sidebar and disappears throughout mini mode", async () => {
    await page.viewport(1200, 740);
    setup(stableUpdate());
    using _restore = {
      [Symbol.dispose]() {
        useMiniDialog.setState(useMiniDialog.getInitialState());
        localStorage.removeItem("chat_thread_sidebar_open");
      },
    };
    await using screen = await render(
      <AppSidebarLayout>
        <main className="flex flex-1 flex-col">
          <header className="h-(--workspace-topbar-height)" />
          <DesktopUpdateSlot />
          <textarea className="mt-auto" aria-label="Composer" />
        </main>
      </AppSidebarLayout>,
    );
    const download = screen.getByRole("button", { name: "Download now" });
    await expect.element(download).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Toggle main sidebar" }));
    expect(
      screen.container
        .querySelector('[data-slot="sidebar-wrapper"]')
        ?.getAttribute("data-sidebar-state"),
    ).toBe("collapsed");
    await expect.element(download).toBeVisible();
    const bounds = download.element().getBoundingClientRect();
    expect(bounds.top).toBeGreaterThan(
      screen.container.querySelector("header")!.getBoundingClientRect().bottom,
    );
    expect(bounds.bottom).toBeLessThan(
      screen.getByRole("textbox").element().getBoundingClientRect().top,
    );
    await act(() => useMiniDialog.setState({ enabled: true, peekOpen: true }));
    await expect.element(download).not.toBeInTheDocument();
    await act(() => useMiniDialog.setState({ peekOpen: false }));
    await expect.element(download).not.toBeInTheDocument();
    await act(() => useMiniDialog.setState({ enabled: false }));
    await expect.element(download).toBeVisible();
  });

  it("wraps translated actions and a nightly version in narrow workspaces", async () => {
    await page.viewport(360, 720);
    const state = nightlyUpdate([]);
    setup({ ...state, status: "downloaded", downloadedVersion: state.availableVersion });
    await using screen = await render(<UpdateSurfaces />, { locale: "de" });
    const card = screen.container.querySelector<HTMLElement>("[data-desktop-update-notice]")!;
    expect(card.textContent).toContain("LumiCode v0.0.50-nightly.2");
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
    for (const button of card.querySelectorAll("button")) {
      expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(
        card.getBoundingClientRect().right,
      );
      expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth + 1);
    }
  });

  it("reviews and updates only LumiCode when the desktop and a server can update together", async () => {
    setup(null, "connected");
    const installUpdate = vi.fn();
    using _bridge = stubGlobal("desktopBridge", { installUpdate, onUpdateState: () => () => {} });
    await using screen = await render(
      <AppAtomRegistryProvider>
        <UpdateSurfaces />
      </AppAtomRegistryProvider>,
    );
    const review = screen.getByRole("button", { name: "Review updates" });
    await userEvent.click(screen.getByRole("button", { name: "Later" }));
    await expect.element(review).not.toBeInTheDocument();
    mocks.update = { ...stableUpdate(), status: "downloaded", downloadedVersion: "0.2.3" };
    mocks.notify();
    await userEvent.click(screen.getByRole("button", { name: "Restart and update now" }));
    await expect.element(page.getByText("Update 2 machines?")).toBeVisible();
    await expect.element(page.getByRole("cell", { name: "Local" })).toBeVisible();
    await expect.element(page.getByRole("cell", { name: "Remote box" })).toBeVisible();
    expect(page.getByText("Antigravity").all()).toHaveLength(0);
    expect(page.getByRole("alertdialog").all()).toHaveLength(1);
    await userEvent.click(page.getByRole("button", { name: "Update", exact: true }));
    await expect.element(screen.getByRole("button", { name: /Restart in \d+s/ })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Later" }));
    await expect
      .element(screen.getByRole("button", { name: "Restart and update now" }))
      .toBeEnabled();
    expect(installUpdate).not.toHaveBeenCalled();
    expect(mocks.updateServer).toHaveBeenCalledExactlyOnceWith(
      { environmentId: "remote", input: { targetVersion: "0.2.3" } },
      { signal: expect.any(AbortSignal) },
    );
    expectNoProviderActivity();
  });

  it("honors cancelling an installation that would interrupt tasks", async () => {
    setup({ ...stableUpdate(), status: "downloaded", downloadedVersion: "0.2.3" });
    mocks.interrupts = true;
    const installUpdate = vi.fn();
    using _bridge = stubGlobal("desktopBridge", { installUpdate });
    using confirm = vi.spyOn(ensureLocalApi().dialogs, "confirm").mockResolvedValue(false);
    await using screen = await render(<UpdateSurfaces />);
    const restart = screen.getByRole("button", { name: "Restart and update now" });
    await userEvent.click(restart);
    await expect.element(restart).toBeEnabled();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("running tasks"), {
      initialFocus: "confirm",
    });
    expect(installUpdate).not.toHaveBeenCalled();
  });

  it("leaves a retryable download error in the sidebar", async () => {
    setup({ ...stableUpdate(), status: "error", errorContext: "download", canRetry: true });
    await using screen = await render(<UpdateSurfaces />);
    await expect
      .element(screen.getByRole("button", { name: "LumiCode 0.2.3 Retry" }))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Later" })).not.toBeInTheDocument();
  });
});
