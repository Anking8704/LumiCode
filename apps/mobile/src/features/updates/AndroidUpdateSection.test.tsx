import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";
import type { AndroidSelfUpdater } from "./androidSelfUpdate";
import { fixture, digest, uri } from "./androidUpdate.test-support";
import { useAndroidUpdateControls, useAndroidUpdateOffer } from "./useAndroidUpdateControls";

// Drive the same actions and accessibility values as the native section through a DOM host.
function UpdateControls({ updater }: { updater: AndroidSelfUpdater }) {
  const { check, offer, failure } = useAndroidUpdateControls(updater);
  const { banner } = useAndroidUpdateOffer(updater);
  return (
    <>
      {banner ? <button onClick={banner.skip.onPress}>{banner.skip.label}</button> : null}
      <button disabled={check.disabled} onClick={check.onPress}>
        {check.label}
        {check.value}
      </button>
      {offer?.title}
      {offer?.releaseNotes}
      {offer?.mirror}
      {offer?.permission}
      {failure}
      {offer?.progress ? (
        <div role="progressbar" aria-valuenow={offer.progress.value.now}>
          {offer.progress.label}
        </div>
      ) : null}
      {offer?.action ? (
        <button disabled={offer.action.loading} onClick={offer.action.onPress}>
          {offer.action.label}
        </button>
      ) : null}
      {offer?.cancel ? <button onClick={offer.cancel.onPress}>{offer.cancel.label}</button> : null}
    </>
  );
}

async function mount() {
  await using cleanup = new AsyncDisposableStack();
  const global = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
  };
  const previous = global.IS_REACT_ACT_ENVIRONMENT;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  cleanup.defer(() => {
    global.IS_REACT_ACT_ENVIRONMENT = previous;
  });
  const { updater, native, emit } = fixture();
  const download = Promise.withResolvers<string>();
  native.downloadApk
    .mockRejectedValueOnce(new Error("timeout"))
    .mockReturnValueOnce(download.promise);
  native.cancelDownload.mockImplementation(async () => {
    download.reject(new Error("cancelled"));
  });
  native.canRequestPackageInstalls.mockResolvedValue(false);
  const host = document.createElement("div");
  const root = createRoot(host);
  cleanup.defer(async () => {
    await act(async () => root.unmount());
  });
  await act(async () => root.render(<UpdateControls updater={updater} />));
  const owned = cleanup.move();
  return {
    host,
    native,
    updater,
    click: (label: string) =>
      act(async () => {
        const button = [...host.querySelectorAll("button")].find(
          (button) => button.textContent === label || button.getAttribute("aria-label") === label,
        );
        expect(button, label).toBeDefined();
        button?.click();
      }),
    progress: (percent: number) => act(async () => emit("2", percent)),
    finish: () => act(async () => download.resolve(uri)),
    async [Symbol.asyncDispose]() {
      await owned.disposeAsync();
    },
  };
}

it("skips only the banner and keeps the release available for manual download", async () => {
  await using screen = await mount();
  expect(screen.host.textContent).not.toContain("0.2.3");
  await screen.click("Check for updates");
  expect(screen.host.textContent).toContain("Improved pairing");
  expect(screen.host.textContent).toContain("LumiCode 0.2.3 is available");
  await screen.click("Skip this version");
  expect(screen.host.textContent).not.toContain("Skip this version");
  expect(screen.host.textContent).toContain("Download and install");
});

it("shows mirror progress, opens the permission page, and installs only on explicit continuation", async () => {
  await using screen = await mount();
  await screen.click("Check for updates");
  await screen.click("Download and install");
  await screen.progress(41);
  expect(screen.host.textContent).toContain("Using the download mirror");
  expect(screen.host.textContent).toContain("Downloading 41%");
  expect(screen.host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe(
    "41",
  );
  await screen.finish();
  await screen.click("Open installation settings");
  expect(screen.native.openInstallUnknownAppsSettings).toHaveBeenCalledOnce();
  screen.native.canRequestPackageInstalls.mockResolvedValue(true);
  await act(async () => screen.updater.onActive());
  expect(screen.native.installApk).not.toHaveBeenCalled();
  await screen.click("Install update");
  expect(screen.native.installApk).toHaveBeenCalledWith(uri, digest.size, digest.sha256, 203);
});

it("allows cancellation and explains why an unverified package was deleted", async () => {
  await using screen = await mount();
  await screen.click("Check for updates");
  await screen.click("Download and install");
  await screen.click("Cancel");
  expect(screen.native.cancelDownload).toHaveBeenCalledOnce();
  expect(screen.host.querySelector('[role="progressbar"]')).toBeNull();
  screen.native.downloadApk.mockResolvedValue(uri);
  screen.native.sha256File.mockResolvedValue({ ...digest, size: 3 });
  await screen.click("Download and install");
  expect(screen.host.textContent).toContain("failed verification and was deleted");
  expect(screen.native.deleteApk).toHaveBeenCalledOnce();
  expect(screen.native.installApk).not.toHaveBeenCalled();
});
