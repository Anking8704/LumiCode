const fs = require("node:fs");
const path = require("node:path");
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const permission = "android.permission.REQUEST_INSTALL_PACKAGES";
// react-native-webview already registers ${applicationId}.fileprovider.
const authority = "${applicationId}.updates.fileprovider";
const providerName = "expo.modules.t3nativecontrols.LumiCodeUpdateFileProvider";

module.exports = function withAndroidSelfUpdate(config) {
  const manifest = withAndroidManifest(config, (next) => {
    const entries = next.modResults.manifest;
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(next.modResults);
    entries["uses-permission"] ??= [];
    if (!entries["uses-permission"].some((entry) => entry.$["android:name"] === permission)) {
      entries["uses-permission"].push({ $: { "android:name": permission } });
    }
    application.provider ??= [];
    if (
      application.provider.some(
        (entry) =>
          entry.$["android:authorities"] === authority && entry.$["android:name"] !== providerName,
      )
    )
      throw new Error("LumiCode update FileProvider authority is already in use.");
    application.provider = application.provider.filter(
      (entry) => entry.$["android:name"] !== providerName,
    );
    application.provider.push({
      $: {
        "android:name": providerName,
        "android:authorities": authority,
        "android:exported": "false",
        "android:grantUriPermissions": "true",
      },
      "meta-data": [
        {
          $: {
            "android:name": "android.support.FILE_PROVIDER_PATHS",
            "android:resource": "@xml/lumicode_updates",
          },
        },
      ],
    });
    return next;
  });
  return withDangerousMod(manifest, [
    "android",
    async (next) => {
      const dir = path.join(
        next.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "xml",
      );
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "lumicode_updates.xml"),
        '<?xml version="1.0" encoding="utf-8"?>\n<paths>\n  <cache-path name="updates" path="updates/" />\n</paths>\n',
      );
      return next;
    },
  ]);
};
