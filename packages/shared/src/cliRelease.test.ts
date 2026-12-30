import { describe, expect, it } from "vite-plus/test";

import {
  cliArchiveFileName,
  cliReleaseBaseUrl,
  cliReleaseDownloadBaseUrl,
  desktopDownloadPage,
  cliArchiveTarCommand,
  newestCliReleaseVersion,
  parseChecksums,
} from "./cliRelease.ts";

describe("cliRelease", () => {
  it("publishes LumiCode archives and prefers the LumiCode mirror", () => {
    expect(cliArchiveFileName("1.2.3", "win32-x64")).toBe("lumi-1.2.3-win32-x64.zip");
    expect(cliArchiveFileName("1.2.3", "linux-arm64")).toBe("lumi-1.2.3-linux-arm64.tar.gz");
    expect(cliReleaseDownloadBaseUrl("1.2.3")).toBe(
      "https://github.com/Anking8704/LumiCode/releases/download/v1.2.3",
    );
    const legacy = { T3CODE_RELEASE_BASE_URL: "https://legacy.example" };
    expect(cliReleaseBaseUrl(legacy)).toBe("https://legacy.example");
    expect(
      cliReleaseBaseUrl({ ...legacy, LUMICODE_RELEASE_BASE_URL: " https://mirror.example " }),
    ).toBe("https://mirror.example");
    expect(desktopDownloadPage("latest")).toBe("https://anking8704.github.io/LumiCode/lumicode/");
  });

  it("parses sha256sum output including binary-mode markers", () => {
    const checksums = parseChecksums(
      [
        `${"a".repeat(64)}  t3-1.2.3-linux-x64.tar.gz`,
        `${"B".repeat(64)} *t3-1.2.3-win32-x64.zip`,
        "not a checksum line",
        "",
      ].join("\n"),
    );
    expect(checksums.get("t3-1.2.3-linux-x64.tar.gz")).toBe("a".repeat(64));
    expect(checksums.get("t3-1.2.3-win32-x64.zip")).toBe("b".repeat(64));
    expect(checksums.size).toBe(2);
  });

  it("extracts with the System32 bsdtar on Windows and plain tar elsewhere", () => {
    expect(cliArchiveTarCommand("linux", {})).toBe("tar");
    expect(cliArchiveTarCommand("win32", { SystemRoot: "D:\\Win" })).toBe(
      "D:\\Win\\System32\\tar.exe",
    );
    expect(cliArchiveTarCommand("win32", {})).toBe("C:\\Windows\\System32\\tar.exe");
  });

  it("picks the newest non-draft release on the requested channel", () => {
    const releases = [
      { tag_name: "v1.2.4-preview.20260912.9", draft: true },
      { tag_name: "v1.2.4-preview.20260912.8" },
      { tag_name: "v1.2.4-nightly.20260912.7" },
      { tag_name: "desktop-preview" },
      { tag_name: "v1.2.3" },
      { tag_name: "v1.2.3-nightly.20260911.2" },
    ];
    expect(newestCliReleaseVersion(releases, "preview")).toBe("1.2.4-preview.20260912.8");
    expect(newestCliReleaseVersion(releases, "preview", { includeDrafts: true })).toBe(
      "1.2.4-preview.20260912.9",
    );
    expect(newestCliReleaseVersion(releases, "nightly")).toBe("1.2.4-nightly.20260912.7");
    expect(newestCliReleaseVersion(releases, "stable")).toBe("1.2.3");
    expect(newestCliReleaseVersion([{ tag_name: "v1.2.3" }], "preview")).toBeUndefined();
  });
});
