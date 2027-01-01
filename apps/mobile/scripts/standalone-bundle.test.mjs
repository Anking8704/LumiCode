import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it, vi } from "vite-plus/test";

const require = NodeModule.createRequire(import.meta.url);
const { loadPartialConfigSync, transformSync } = require("@babel/core");
const { overrides } = require("../babel.config.js")({ cache() {} });

it("allows Metro to calculate the transformer cache key before resolving filenames", () => {
  expect(() =>
    loadPartialConfigSync({ babelrc: false, configFile: false, overrides }),
  ).not.toThrow();
});

function compile(file, platform, isDev) {
  return transformSync("const FALLBACK_URL = 'http://localhost:8081/';", {
    filename: NodePath.resolve(import.meta.dirname, "../node_modules", file),
    caller: { name: "metro", platform, isDev },
    babelrc: false,
    configFile: false,
    overrides,
  }).code;
}

it.each([
  "react-native/Libraries/Core/Devtools/getDevServer.js",
  "expo/src/utils/getDevServer.native.ts",
  "@expo/devtools/build/getConnectionInfo.native.js",
  "react-native-worklets/src/bundleMode/lazyBundles.native.ts",
])("uses the APK asset directory as the release fallback in %s", (file) => {
  expect(compile(file, "android", false)).toContain("file:///android_asset/");
  expect(compile(file, "android", true)).toContain("http://localhost:8081/");
  expect(compile(file, "ios", false)).toContain("http://localhost:8081/");
});

it("leaves application URLs untouched", () => {
  expect(compile("my-package/src/getDevServer.js", "android", false)).toContain(
    "http://localhost:8081/",
  );
});

async function androidMod(plugin, mod, modResults, project = import.meta.dirname) {
  const { mods } = plugin({ name: "LumiCode", slug: "lumicode" });
  const config = await mods.android[mod]({
    modRequest: { platformProjectRoot: project, platform: "android", modName: mod },
    modResults,
  });
  return config.modResults;
}

it("registers Windows CMake settings before React Native finalizes the Android DSL", async () => {
  const plugin = require("../plugins/withAndroidGradleHeap.cjs");
  const template =
    'buildscript {}\napply plugin: "expo-root-project"\napply plugin: "com.facebook.react.rootproject"\n';
  const once = await androidMod(plugin, "projectBuildGradle", { contents: template });
  const twice = await androidMod(plugin, "projectBuildGradle", { contents: once.contents });
  expect(twice.contents).toBe(once.contents);
  expect(once.contents).toContain("LUMICODE_CXX_DIR");
  expect(once.contents.indexOf("finalizeDsl")).toBeLessThan(once.contents.indexOf("apply plugin:"));
  const properties = await androidMod(plugin, "gradleProperties", [
    { type: "property", key: "org.gradle.parallel", value: "true" },
    { type: "property", key: "org.gradle.workers.max", value: "8" },
  ]);
  expect(
    properties.filter((item) => item.key === "org.gradle.workers.max").map((item) => item.value),
  ).toEqual(["2"]);
  expect(properties.find((item) => item.key === "org.gradle.parallel").value).toBe("false");
});

it("isolates R8 only when requested and uses the installed React Native Gradle plugin version", async () => {
  const plugin = require("../plugins/withAndroidGradleHeap.cjs");
  const source = "pluginManagement {\n}\nplugins {\n}\n";
  vi.stubEnv("LUMICODE_SPLIT_R8", undefined);
  try {
    expect(plugin({}).mods.android.settingsGradle).toBeUndefined();
    vi.stubEnv("LUMICODE_SPLIT_R8", "1");
    const settings = await androidMod(plugin, "settingsGradle", { contents: source });
    const reapplied = await androidMod(plugin, "settingsGradle", { contents: settings.contents });
    expect(reapplied.contents).toBe(settings.contents);
    expect(settings.contents).toMatch(/id\("com\.android\.settings"\) version "[\d.]+"/);
    expect(settings.contents).toContain("r8.runInSeparateProcess = true");
    expect(settings.contents).toContain("-Xmx2048m");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("keeps debug signing off the production variant and fails if the template changes", async () => {
  const plugin = require("../plugins/withAndroidReleaseSigning.cjs");
  const template =
    "debug { signingConfig signingConfigs.debug }\nrelease { signingConfig signingConfigs.debug }";
  const result = await androidMod(plugin, "appBuildGradle", { contents: template });
  expect(result.contents).toContain("debug { signingConfig signingConfigs.debug }");
  expect(result.contents).toContain("release { signingConfig null }");
  await expect(androidMod(plugin, "appBuildGradle", { contents: "unknown {}" })).rejects.toThrow(
    "Could not confirm unsigned Android release configuration.",
  );
});

it("grants APK reads only for the private updates directory without replacing WebView", async () => {
  const plugin = require("../plugins/withAndroidSelfUpdate.cjs");
  const webView = {
    $: {
      "android:name": "WebViewProvider",
      "android:authorities": "${applicationId}.fileprovider",
    },
  };
  const initial = {
    manifest: { application: [{ $: { "android:name": ".MainApplication" }, provider: [webView] }] },
  };
  const first = await androidMod(plugin, "manifest", initial);
  const { manifest } = await androidMod(plugin, "manifest", first);
  expect(manifest["uses-permission"]).toEqual([
    { $: { "android:name": "android.permission.REQUEST_INSTALL_PACKAGES" } },
  ]);
  const providers = manifest.application[0].provider;
  expect(providers).toHaveLength(2);
  expect(providers[0]).toBe(webView);
  expect(providers[1].$).toEqual({
    "android:name": "expo.modules.t3nativecontrols.LumiCodeUpdateFileProvider",
    "android:authorities": "${applicationId}.updates.fileprovider",
    "android:exported": "false",
    "android:grantUriPermissions": "true",
  });
  expect(providers[1]["meta-data"][0].$["android:resource"]).toBe("@xml/lumicode_updates");
  providers[1].$["android:name"] = "OtherProvider";
  await expect(androidMod(plugin, "manifest", first)).rejects.toThrow(
    "authority is already in use",
  );
  const project = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumicode-mobile-updates-"));
  try {
    await androidMod(plugin, "dangerous", {}, project);
    const xml = await NodeFSP.readFile(
      NodePath.join(project, "app/src/main/res/xml/lumicode_updates.xml"),
      "utf8",
    );
    expect(xml.replace(/<\?xml[^>]*>/, "").trim()).toMatch(
      /^<paths>\s*<cache-path name="updates" path="updates\/" \/>\s*<\/paths>$/,
    );
  } finally {
    await NodeFSP.rm(project, { recursive: true, force: true });
  }
});

it("connects the Android manifest to the generated LAN policy and preserves TLS trust anchors", async () => {
  const plugin = require("../plugins/withAndroidNetworkSecurityConfig.cjs");
  const directory = await NodeFSP.mkdtemp(
    NodePath.join(NodeOS.tmpdir(), "lumicode-mobile-network-"),
  );
  try {
    const result = await androidMod(plugin, "manifest", {
      manifest: { application: [{ $: { "android:label": "LumiCode" } }] },
    });
    const attrs = result.manifest.application[0].$;
    expect(attrs["android:networkSecurityConfig"]).toBe("@xml/network_security_config");
    expect(attrs["android:label"]).toBe("LumiCode");
    await androidMod(plugin, "dangerous", {}, directory);
    const xml = await NodeFSP.readFile(
      NodePath.join(directory, "app/src/main/res/xml/network_security_config.xml"),
      "utf8",
    );
    expect(xml).toContain('cleartextTrafficPermitted="true"');
    expect(xml).toContain('certificates src="system"');
    expect(xml).toContain('certificates src="user"');
    const updates = xml.match(/<domain-config[^>]*>[\s\S]*?<\/domain-config>/)?.[0];
    expect(updates).toContain('cleartextTrafficPermitted="false"');
    expect(updates).toContain('certificates src="system"');
    expect(updates).not.toContain('certificates src="user"');
    expect(updates.match(/<domain[\s>]/g)).toHaveLength(5);
    for (const host of [
      "anking8704.github.io",
      "github.com",
      "hk.gh-proxy.org",
      "release-assets.githubusercontent.com",
      "objects.githubusercontent.com",
    ]) {
      expect(updates).toContain(`<domain includeSubdomains="false">${host}</domain>`);
    }
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
});
