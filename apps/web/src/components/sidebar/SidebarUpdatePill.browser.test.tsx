import type { DesktopUpdateState } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import { DesktopUpdateNotice, DesktopUpdateSlot } from "../DesktopUpdateNotice";
import { AppSidebarLayout } from "../AppSidebarLayout";
import { useMiniDialog } from "../chat/MiniCompanion";
import { ensureLocalApi } from "../../localApi";
import { DesktopUpdateProvider } from "./DesktopUpdateProvider";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import type { UpdateEverythingRow } from "./updateEverything.logic";

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    version: 0,
    isElectron: true,
    update: null as DesktopUpdateState | null,
    hasUpdates: false,
    noticeVersion: "codex@1.0",
    interrupts: false,
    rows: [] as ReadonlyArray<UpdateEverythingRow>,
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
  get isElectron() {
    return mocks.isElectron;
  },
}));
vi.mock(import("./UpdateEverythingDialog"), async (original) => ({
  ...(await original()),
  useUpdateWillInterruptTasks: () => mocks.interrupts,
}));
vi.mock("./useUpdateEverything", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useUpdateEverything: () => {
      useSyncExternalStore(mocks.subscribe, () => mocks.version);
      return {
        hasUpdates: mocks.hasUpdates,
        summary: "Update everything",
        noticeVersion: mocks.noticeVersion,
        version: null,
        providerCount: 0,
        rows: mocks.rows,
        machines: [],
        restarts: [],
      };
    },
  };
});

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

function setup(
  update: DesktopUpdateState | null,
  {
    isElectron = true,
    hasUpdates = false,
    rows = [],
  }: {
    isElectron?: boolean;
    hasUpdates?: boolean;
    rows?: ReadonlyArray<UpdateEverythingRow>;
  } = {},
) {
  localStorage.removeItem("lumicode:dismissed-updates");
  mocks.interrupts = false;
  mocks.noticeVersion = "codex@1.0";
  mocks.isElectron = isElectron;
  mocks.update = update;
  mocks.hasUpdates = hasUpdates;
  mocks.rows = rows;
}

describe("SidebarUpdatePill local update", () => {
  it("displays progress and restarts an idle app in one click, pinned to the downloaded version", async () => {
    const state: DesktopUpdateState = {
      ...nightlyUpdate([]),
      channel: "latest",
      currentVersion: "0.2.2",
      availableVersion: "0.2.3",
      status: "downloading",
      downloadPercent: 46.8,
    };
    const installUpdate = vi.fn(async () => ({ accepted: true, completed: true, state }));
    using _bridge = stubGlobal("desktopBridge", { installUpdate, onUpdateState: () => () => {} });
    setup(state);
    await using screen = await render(
      <DesktopUpdateProvider>
        <SidebarUpdatePill />
      </DesktopUpdateProvider>,
    );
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
    expect(installUpdate).toHaveBeenCalledWith("0.2.3");
  });
});

describe("SidebarUpdatePill update everything", () => {
  it("checks this app too when it has no update on offer", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    const checkForUpdate = vi.fn(async () => ({ checked: true, state: upToDate }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(upToDate, { hasUpdates: true });
    await using screen = await render(
      <DesktopUpdateProvider>
        <SidebarUpdatePill />
      </DesktopUpdateProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).toHaveBeenCalledOnce();
  });

  it("avoids an empty 0-machine table and disables Update when only skipped machines remain", async () => {
    setup(null, {
      hasUpdates: true,
      rows: [
        {
          environmentId: null,
          label: "Remote box",
          app: null,
          skipped: "not connected",
          providers: [],
        },
      ],
    });
    await using screen = await render(
      <DesktopUpdateProvider>
        <SidebarUpdatePill />
      </DesktopUpdateProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByText("Nothing to update")).toBeVisible();
    await expect.element(page.getByText("1 skipped")).toBeVisible();
    await expect.element(page.getByText("Update 0 machines?")).not.toBeInTheDocument();
    await expect.element(page.getByRole("table")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Update", exact: true })).toBeDisabled();
  });

  it("still surfaces the update button for remote or provider updates when desktop updates are disabled", async () => {
    const disabled: DesktopUpdateState = {
      ...nightlyUpdate([]),
      enabled: false,
      status: "disabled",
      availableVersion: null,
      message: "Automatic updates on Linux require the AppImage or the .deb package.",
    };
    const checkForUpdate = vi.fn(async () => ({ checked: false, state: disabled }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(disabled, { isElectron: true, hasUpdates: true });
    await using screen = await render(
      <DesktopUpdateProvider>
        <SidebarUpdatePill />
      </DesktopUpdateProvider>,
    );

    const button = screen.getByRole("button", { name: "Update everything" });
    await expect.element(button).toBeVisible();
    await userEvent.click(button);

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).not.toHaveBeenCalled();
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
  it("uses the same pending guard and installer as the sidebar and reports real progress", async () => {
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
    await expect.element(screen.getByText("Faster thread switching")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Download now" }));
    const sidebar = screen.getByRole("button", { name: "LumiCode 0.2.3 Download" });
    await expect.element(sidebar).toHaveAttribute("aria-disabled", "true");
    expect(downloadUpdate).toHaveBeenCalledOnce();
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

  it("reminds again for a new provider version and opens a single multi-machine review", async () => {
    setup(null, { hasUpdates: true });
    await using screen = await render(<UpdateSurfaces />);
    const review = screen.getByRole("button", { name: "Review updates" });
    await userEvent.click(screen.getByRole("button", { name: "Later" }));
    await expect.element(review).not.toBeInTheDocument();
    mocks.noticeVersion = "codex@1.1";
    mocks.notify();
    await expect.element(review).toBeVisible();
    await userEvent.click(review);
    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(page.getByRole("alertdialog").all()).toHaveLength(1);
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
