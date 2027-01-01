import type { DesktopUpdateState } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render, stubGlobal } from "../../test/render";
import { DesktopUpdateNotice } from "./DesktopUpdateNotice";
import { DesktopUpdateProvider } from "./sidebar/DesktopUpdateProvider";
import { SidebarUpdatePill } from "./sidebar/SidebarUpdatePill";

it("keeps desktop notifications off the web even if an update source appears after startup", async () => {
  const state: DesktopUpdateState = {
    enabled: true,
    status: "available",
    channel: "latest",
    currentVersion: "0.2.2",
    hostArch: "x64",
    appArch: "x64",
    runningUnderArm64Translation: false,
    availableVersion: "0.2.3",
    downloadedVersion: null,
    releaseNotes: [],
    omittedReleaseCount: 0,
    downloadPercent: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
  using _bridge = stubGlobal("desktopBridge", {
    getUpdateState: async () => state,
    onUpdateState: () => () => {},
  });
  await using screen = await render(
    <DesktopUpdateProvider>
      <ul>
        <SidebarUpdatePill />
      </ul>
      <DesktopUpdateNotice slot={null} />
    </DesktopUpdateProvider>,
  );

  await expect
    .element(screen.getByRole("button", { name: "LumiCode 0.2.3 Download" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Download now" }))
    .not.toBeInTheDocument();
});
