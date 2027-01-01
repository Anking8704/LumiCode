import { describe, expect, it } from "vite-plus/test";
import { isNewerAndroidVersion, parseAndroidManifest } from "./androidSelfUpdate";
import {
  apkName,
  digest,
  fixture,
  local,
  manifest,
  mirrorUrl,
  uri,
  url,
} from "./androidUpdate.test-support";

describe("Android update trust boundary", () => {
  it("only admits canonical author release URLs and strictly bounded fields", () => {
    expect(parseAndroidManifest(manifest)).toEqual(manifest);
    const { mirrorUrl: _mirrorUrl, ...direct } = manifest;
    expect(parseAndroidManifest(direct)).toEqual(direct);
    for (const patch of [
      { version: "0.2" },
      { version: "0.2.3-beta" },
      { versionCode: "203" },
      { versionCode: 203.5 },
      { versionCode: 0 },
      { apkName: "../" + apkName },
      { size: -1 },
      { size: 1024 ** 3 },
      { sha256: "A".repeat(64) },
      { sha256: "a".repeat(63) },
      { sha256: "g".repeat(64) },
      { url: "http:" + url.slice(6) },
      { url: url.replace("github.com", "github.com.untrusted.example") },
      { url: url.replace("github.com", "github.com@evil.example") },
      { url: url.replace("Anking8704", "untrusted") },
      { url: url + "?other" },
      { mirrorUrl: "https://unknown.example/" + url },
      { mirrorUrl: url },
      { releaseNotes: null },
      { releaseNotes: "x".repeat(8193) },
      { other: "unexpected" },
    ])
      expect(() => parseAndroidManifest({ ...manifest, ...patch })).toThrow();
  });

  it("uses the installed build number and handles a higher semantic version without downgrades", () => {
    expect(isNewerAndroidVersion(manifest, local)).toBe(true);
    expect(isNewerAndroidVersion({ version: "0.2.2", versionCode: 202 }, local)).toBe(false);
    expect(isNewerAndroidVersion({ version: "0.2.2", versionCode: 203 }, local)).toBe(true);
    expect(isNewerAndroidVersion({ version: "0.2.10", versionCode: 202 }, local)).toBe(true);
    expect(isNewerAndroidVersion({ version: "0.3.0", versionCode: 201 }, local)).toBe(false);
    expect(isNewerAndroidVersion(manifest, { ...local, build: null })).toBe(true);
    expect(isNewerAndroidVersion(manifest, { version: null, build: null })).toBe(false);
  });

  it("forbids Pages redirects, falls back only to GitHub and fails closed on an invalid manifest", async () => {
    const { native, updater } = fixture();
    native.fetchManifest.mockRejectedValueOnce(new Error("redirect"));
    await updater.check();
    expect(native.fetchManifest.mock.calls).toEqual([
      ["https://anking8704.github.io/LumiCode/updates/mobile-latest.json", "error"],
      [
        "https://github.com/Anking8704/LumiCode/releases/latest/download/mobile-latest.json",
        "manual",
      ],
    ]);
    expect(updater.getSnapshot().status).toBe("available");
    native.fetchManifest.mockResolvedValueOnce(JSON.stringify({ ...manifest, sha256: "bad" }));
    await updater.check();
    expect(native.fetchManifest).toHaveBeenCalledTimes(3);
    expect(updater.getSnapshot().error).toBe("check");
    await updater.download();
    expect(native.downloadApk).not.toHaveBeenCalled();
    const injected = fixture({ manifestUrl: "https://hk.gh-proxy.org/https://github.com/other" });
    await injected.updater.check();
    expect(injected.native.fetchManifest).not.toHaveBeenCalled();
    const preview = fixture({
      manifestUrl: "https://anking8704.github.io/LumiCode/updates/test.json",
    });
    await preview.updater.check();
    expect(preview.native.fetchManifest).toHaveBeenCalledWith(
      "https://anking8704.github.io/LumiCode/updates/test.json",
      "error",
    );
  });

  it("throttles automatic checks across launches and only ignores the chosen release", async () => {
    const { updater, native, cached } = fixture();
    await Promise.all([updater.check(false), updater.check(false)]);
    expect(native.fetchManifest).toHaveBeenCalledTimes(1);
    await updater.dismiss();
    const relaunched = fixture({ cached: cached() });
    await relaunched.updater.check(false);
    expect(relaunched.updater.getSnapshot()).toMatchObject({
      dismissed: true,
      status: "available",
    });
    expect(relaunched.native.fetchManifest).not.toHaveBeenCalled();
    await relaunched.updater.check();
    expect(relaunched.native.fetchManifest).toHaveBeenCalledTimes(1);
    relaunched.advance(6 * 60 * 60 * 1000);
    relaunched.native.fetchManifest.mockResolvedValueOnce(
      JSON.stringify({ ...manifest, versionCode: 204 }),
    );
    await relaunched.updater.onActive();
    expect(relaunched.native.fetchManifest).toHaveBeenCalledTimes(2);
    expect(relaunched.updater.getSnapshot().dismissed).toBe(false);
  });
});

describe("Android update handoff", () => {
  it("resets progress on one failover, ignores stale callbacks and waits for permission", async () => {
    const test = fixture();
    const { updater, native } = test;
    await updater.check();
    native.downloadApk
      .mockRejectedValueOnce(new Error("timeout"))
      .mockImplementationOnce(async (id) => {
        test.emit(id, 43);
        test.emit("1", 99);
        expect(updater.getSnapshot()).toMatchObject({ usingMirror: true, percent: 43 });
        return uri;
      });
    native.canRequestPackageInstalls.mockResolvedValueOnce(false);
    await Promise.all([updater.download(), updater.download()]);
    expect(native.downloadApk.mock.calls).toEqual([
      ["1", url, apkName, digest.size, digest.sha256],
      ["2", mirrorUrl, apkName, digest.size, digest.sha256],
    ]);
    expect(test.remove).toHaveBeenCalledTimes(1);
    expect(native.sha256File).toHaveBeenCalledWith(uri);
    expect(updater.getSnapshot().status).toBe("permission");
    expect(native.installApk).not.toHaveBeenCalled();
    await updater.openSettings();
    expect(native.openInstallUnknownAppsSettings).toHaveBeenCalledTimes(1);
    await updater.onActive();
    expect(updater.getSnapshot().status).toBe("ready");
    await updater.install();
    expect(native.installApk).toHaveBeenCalledWith(uri, digest.size, digest.sha256, 203);
    expect(native.downloadApk).toHaveBeenCalledTimes(2);
  });

  it.each([
    { ...digest, sha256: "b".repeat(64) },
    { ...digest, size: digest.size - 1 },
  ])("deletes and blocks mismatched files before requesting install permission", async (wrong) => {
    const { native, updater } = fixture();
    native.sha256File.mockResolvedValueOnce(wrong);
    await updater.check();
    await updater.download();
    expect(native.deleteApk).toHaveBeenCalledWith(uri);
    expect(native.installApk).not.toHaveBeenCalled();
    expect(native.canRequestPackageInstalls).not.toHaveBeenCalled();
    expect(updater.getSnapshot().error).toBe("integrity");
    await updater.download();
    expect(native.installApk).toHaveBeenCalledOnce();
  });

  it("cancels without starting a mirror download and discards a late file", async () => {
    const { native, updater } = fixture();
    const transfer = Promise.withResolvers<string>();
    native.downloadApk.mockReturnValueOnce(transfer.promise);
    await updater.check();
    const downloading = updater.download();
    await updater.cancel();
    transfer.resolve(uri);
    await downloading;
    expect(native.cancelDownload).toHaveBeenCalledWith("1");
    expect(native.downloadApk).toHaveBeenCalledTimes(1);
    expect(native.deleteApk).toHaveBeenCalledWith(uri);
    expect(native.installApk).not.toHaveBeenCalled();
    expect(updater.getSnapshot().status).toBe("available");
  });

  it("does not launch the installer in the background or retain a rejected APK", async () => {
    const { native, updater, isActive } = fixture();
    await updater.check();
    isActive.mockReturnValueOnce(false);
    await updater.download();
    expect(updater.getSnapshot().status).toBe("ready");
    expect(native.installApk).not.toHaveBeenCalled();
    native.installApk.mockRejectedValueOnce(new Error("wrong signing certificate"));
    await updater.install();
    expect(native.deleteApk).toHaveBeenCalledWith(uri);
    expect(updater.getSnapshot().error).toBe("install");
  });

  it("stops after both transports fail and permits a fresh retry", async () => {
    const { native, updater } = fixture();
    native.downloadApk
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    await updater.check();
    await updater.download();
    expect(native.downloadApk).toHaveBeenCalledTimes(2);
    expect(updater.getSnapshot().error).toBe("download");
    await updater.download();
    expect(native.installApk).toHaveBeenCalledOnce();
  });
});
