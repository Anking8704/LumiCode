import { describe, expect, it } from "vite-plus/test";
import type { DesktopUpdateState } from "@t3tools/contracts";

import {
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateOffer,
  getDesktopUpdateReleaseUrl,
  getDesktopUpdateActionError,
  installDesktopUpdate,
  resolveDesktopUpdateButtonAction,
} from "./desktopUpdate.logic";

const baseState: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "latest",
  currentVersion: "1.0.0",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

describe("desktop update button state", () => {
  it("identifies the release, percentage and restart action for every update surface", () => {
    const state = { ...baseState, availableVersion: "0.2.3", downloadedVersion: "0.2.2" };
    expect(getDesktopUpdateOffer({ ...state, status: "available" })).toEqual({
      version: "0.2.3",
      status: "available",
      title: "New version available · LumiCode v0.2.3",
      label: "Download",
    });
    expect(
      getDesktopUpdateOffer({ ...state, status: "downloading", downloadPercent: 39.7 }),
    ).toEqual({
      version: "0.2.3",
      status: "downloading",
      percent: 39,
      title: "Downloading LumiCode v0.2.3",
      label: "Downloading 39%",
    });
    expect(getDesktopUpdateOffer({ ...state, status: "downloaded" })).toEqual({
      version: "0.2.2",
      status: "downloaded",
      title: "LumiCode v0.2.2 is ready",
      label: "Restart and update",
    });
    expect(getDesktopUpdateOffer({ ...state, enabled: false, status: "disabled" })).toBeNull();
    expect(getDesktopUpdateOffer(baseState)).toBeNull();
    expect(getDesktopUpdateReleaseUrl("0.2.3", "")).toBe(
      "https://github.com/Anking8704/LumiCode/releases/tag/v0.2.3",
    );
  });

  it.each([
    [null, null],
    [Number.NaN, null],
    [-3, 0],
    [101.2, 100],
  ] as const)("normalizes progress %s for the label and meter", (downloadPercent, percent) => {
    const offer = getDesktopUpdateOffer({
      ...baseState,
      status: "downloading",
      availableVersion: "0.2.3",
      downloadPercent,
    });
    expect(offer).toMatchObject({
      percent,
      label: percent === null ? "Downloading…" : `Downloading ${percent}%`,
    });
  });

  it("explains a restart refused because the downloaded version changed", () => {
    const result = {
      accepted: false,
      completed: false,
      state: { ...baseState, status: "downloaded" as const, downloadedVersion: "1.2.0" },
    };
    expect(getDesktopUpdateActionError(result, "1.1.0")).toContain("1.2.0");
    expect(getDesktopUpdateActionError(result, "1.2.0")).toBeNull();
    expect(getDesktopUpdateActionError(result)).toBeNull();
  });

  it("keeps retry action available after a download error", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "error",
      availableVersion: "1.1.0",
      message: "network timeout",
      errorContext: "download",
      canRetry: true,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
    expect(getDesktopUpdateButtonTooltip(state)).toContain("Click to retry");
    expect(getDesktopUpdateOffer(state)).toMatchObject({
      status: "error",
      label: "Retry",
      version: "1.1.0",
    });
    expect(getDesktopUpdateOffer({ ...state, status: "available" })).toMatchObject({
      status: "error",
    });
    expect(
      getDesktopUpdateOffer({
        ...state,
        status: "downloaded",
        downloadedVersion: "1.1.0",
        errorContext: "install",
      }),
    ).toMatchObject({ status: "error" });
  });

  it("reports an install the desktop refuses after accepting it", async () => {
    const downloaded: DesktopUpdateState = {
      ...baseState,
      status: "downloaded",
      availableVersion: "1.1.0",
      downloadedVersion: "1.1.0",
    };
    const failed: DesktopUpdateState = {
      ...downloaded,
      message: "OSStatus error -60006.",
      errorContext: "install",
      canRetry: true,
    };
    const listeners = new Set<(state: DesktopUpdateState) => void>();
    const emit = (state: DesktopUpdateState) => listeners.forEach((listener) => listener(state));
    const install = installDesktopUpdate({
      onUpdateState: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      installUpdate: async () => {
        // A retry's pre-install check can restore the previous failure before the restart starts.
        emit(failed);
        return { accepted: true, completed: false, state: downloaded };
      },
    });
    let settled = false;
    void install.then(() => {
      settled = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    emit(failed);
    const result = await install;
    expect(getDesktopUpdateActionError(result)).toBe("OSStatus error -60006.");
    expect(listeners.size).toBe(0);
  });

  it("prefers a newly available release over a stale downloaded version", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "available",
      availableVersion: "1.2.0",
      downloadedVersion: "1.1.0",
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
  });
});
