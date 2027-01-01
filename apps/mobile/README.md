# LumiCode Mobile

This directory is the Expo 58 / React Native 0.88 client for Android and iOS. Its entry point is `index.ts`. The separate `mobile-nitro` experiment does not produce the release APK.

## Connect a phone

1. On your computer, open **LumiCode → Settings → Sharing & access → Connect a phone**. Enable network access if prompted and accept the desktop restart. Use a trusted Wi-Fi network. On Windows, allow the desktop app through the firewall on the private network.
2. Choose the advertised LAN or Tailscale endpoint, review the permissions and show the QR code. The port on screen is the port to use. A standalone server can also issue a pairing credential with `lumi auth pairing create`.
3. Open LumiCode on the phone and tap **Scan QR code**. Alternatively, paste the pairing link or type the computer address and one-time code. Confirm the address before connecting. Camera access is optional.
4. In **Settings → Saved computers**, check each connection and open its projects. On the desktop, use **Authorized clients** to revoke a lost phone or an unused link.

Treat QR codes and pairing links as secrets. The app accepts `lumicode://pair?pairingUrl=…` and direct URLs with the token in the fragment or query. The app sends credentials to the displayed computer origin. It uses HTTP for private addresses such as `192.168.1.8:3773`, supports Tailscale addresses and requires HTTPS for public servers. Prefer HTTPS or Tailscale on an untrusted network. Loopback on a phone refers to the phone itself. No hosted login, relay, over-the-air update project or telemetry endpoint is required.

## Channels

| APP_VARIANT          | App name         | Android and iOS identifier | Scheme           |
| -------------------- | ---------------- | -------------------------- | ---------------- |
| production (default) | LumiCode         | com.lumicode.app           | lumicode         |
| preview              | LumiCode Preview | com.lumicode.app.preview   | lumicode-preview |
| development          | LumiCode Dev     | com.lumicode.app.dev       | lumicode-dev     |

Frostveil is the default palette. Sakura Mist, Rinko Nocturne and Cyber Terminal are available in Appearance. Each follows the selected light, dark or system appearance.

## Standalone Android release

Use the workspace's Node and pnpm versions, JDK 21 and the Android SDK required by the checked-in React Native version. This release uses Android platform 37.0, build tools 37.0.0 and 36.0.0, NDK 27.1.12297006 and CMake 3.22.1. The Expo build properties select Kotlin 2.3.21 for the speech recognition library. Set `JAVA_HOME`, `ANDROID_HOME`, `GRADLE_USER_HOME`, `TEMP` and `TMP` before building. Use a short Windows workspace path. Set `LUMICODE_CXX_DIR` to a dedicated short directory on the build drive to cap Ninja concurrency and shorten generated object paths. Install workspace packages at the repository root before prebuilding.

From `apps/mobile`, use PowerShell to generate the ignored Android project and build the arm64 APK. The release task embeds the Hermes bundle and assets.

```powershell
$env:APP_VARIANT = "production"
$env:NODE_ENV = "production"
$env:EXPO_NO_DOTENV = "1"
$env:NODE_OPTIONS = "--max-old-space-size=2048"
$env:ORG_GRADLE_PROJECT_reactNativeArchitectures = "arm64-v8a"
$env:CMAKE_BUILD_PARALLEL_LEVEL = "2"
$env:RAYON_NUM_THREADS = $env:TOKIO_WORKER_THREADS = $env:UV_THREADPOOL_SIZE = "2"
& .\node_modules\.bin\expo.cmd prebuild --platform android --no-install
Set-Location android
& .\gradlew.bat --no-daemon --max-workers=2 --no-parallel '-Pkotlin.compiler.execution.strategy=in-process' :app:assembleRelease
```

For a low-memory Windows build, set `$env:LUMICODE_SPLIT_R8 = "1"` before prebuild so R8 can use a bounded 2 GB heap independently of the Gradle build graph. After prebuild, use the following variation in place of the regular assemble step. Run it from `apps/mobile` with the environment above. It runs the Expo exporter, Hermes compiler and Gradle in sequence. Separate Gradle invocations release the Kotlin compiler and Android lint classes before R8 starts. Use a fresh export directory for each build. Gradle must run the React Native bundle task so that Android can resolve the resource and deep link providers.

```powershell
$env:LUMICODE_ANDROID_BUNDLE_DIR = Join-Path $env:TEMP ("lumicode-" + [guid]::NewGuid().ToString("N"))
$output = $env:LUMICODE_ANDROID_BUNDLE_DIR
New-Item -ItemType Directory -Path "$output\assets","$output\res" -Force | Out-Null
$entry = node -e "require('expo/scripts/resolveAppEntry')" (Get-Location).Path android absolute
$cli = node --print "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json')] })"
$hermes = Split-Path (node --print "require.resolve('hermes-compiler/package.json', { paths: [require.resolve('react-native/package.json')] })")
$env:EXPO_NO_CLIENT_ENV_VARS = "1"
& node $cli export:embed --platform android --dev false --entry-file $entry --bundle-output "$output\index.android.bundle" --assets-dest "$output\res" --minify false --max-workers 1
if ($LASTEXITCODE -ne 0) { throw "Android export failed" }
& "$hermes\hermesc\win64-bin\hermesc.exe" -w -emit-binary -out "$output\assets\index.android.bundle" "$output\index.android.bundle" -O
if ($LASTEXITCODE -ne 0) { throw "Hermes compilation failed" }
Set-Location android
$gradleArgs = @("--no-daemon", "--max-workers=2", "--no-parallel", "-I", "..\scripts\standalone-bundle.gradle", "-Pkotlin.compiler.execution.strategy=in-process")
foreach ($task in @(":app:compileReleaseJavaWithJavac", ":app:lintVitalRelease")) {
  & .\gradlew.bat @gradleArgs $task
  if ($LASTEXITCODE -ne 0) { throw "Failed $task" }
}
& .\gradlew.bat @gradleArgs '-Dorg.gradle.jvmargs=-Xmx1408m -XX:MaxMetaspaceSize=512m -XX:ActiveProcessorCount=2 -XX:+UseParallelGC -XX:ParallelGCThreads=2 -XX:NewRatio=6' :app:assembleRelease
if ($LASTEXITCODE -ne 0) { throw "Android release build failed" }
```

Compare the SHA-256 of the APK's `assets/index.android.bundle` with the compiled bytecode before distribution.

The signing plugin produces `app/build/outputs/apk/release/app-release-unsigned.apk`. Keep the dedicated release keystore and its credentials outside this repository. Use Android build tools to run `zipalign -P 16 -f 4`, then `apksigner sign` with the release key and a protected password source. Keep the same key for all upgrades. Verify the result with `apksigner verify --verbose --print-certs`, `zipalign -c -P 16 4` and `aapt2 dump badging`. Install the signed APK on an arm64 device and launch with Metro stopped.

## Publish an in-app update

Increment both the display version and Android version code. Sign the APK with the existing release key. Put the final `LumiCode-Mobile-<version>-arm64.apk` and `LumiCode-<version>-x64.exe` in `release/`. Run this command from the repository root with the version and version code from `aapt2 dump badging`.

```powershell
node scripts/generate-lumicode-update-manifests.ts --release-version 0.2.2 --version-code 202 --notes "Release notes"
```

Upload the signed APK, `release/mobile-latest.json`, NSIS installer, its `.blockmap` and the desktop build’s `release/latest.yml` to the matching `v0.2.2` GitHub release. Keep the relative installer filename in that YAML. Once the assets are live, publish the contents of `gh-pages/updates/` at `https://anking8704.github.io/LumiCode/updates/` without redirects. That separate YAML uses an absolute mirror URL. Regenerate the manifests if either binary changes.

On Android, **Settings → About → Check for updates** bypasses the automatic check interval. Android asks for permission to install from LumiCode and confirms the installation. Earlier builds without this updater need one manual upgrade.

## Local development and verification

Run `vp run android:dev` or `vp run ios:dev` for a local dev client. After building the server, run the isolated desktop pairing tests from this directory.

```sh
vp test run --maxWorkers 1 --no-file-parallelism scripts/desktop-pairing.integration.test.mjs
node ../../scripts/i18n-check.ts
```

The integration suite starts a temporary desktop backend on loopback, tests both supported authentication methods and verifies live project and access streams. Set `LUMICODE_MOBILE_TEST_SERVER` to a separate `bin.mjs` when testing a fresh build alongside an existing desktop build. Without a configured binary or a local server build these tests are skipped.

Start Metro for an already verified dev client:

```bash
vp run dev:client
```

Metro keeps its transform cache between ordinary starts. If the cache itself is causing stale or
invalid output, clear it for one development-client start:

```bash
vp run dev:client:reset
```

Run that reset once after installing or changing the Uniwind dependency patch. Cached transforms
can otherwise reference its previous pnpm package path. Ordinary Metro starts still keep the cache.

Component edits use Fast Refresh. See [mobile development lifecycle](../../docs/internals/13_mobile-development.md)
before changing runtime ownership or refresh behavior.

Build and run the local iOS dev client:

```bash
vp run ios:dev
```

After changing a native dependency patch, rerun CocoaPods before rebuilding an existing iOS
project. pnpm gives each patch hash a new package path; Pods can otherwise keep compiling the
previous directory.

If your Xcode account only has a Personal Team, use a bundle identifier you control and opt into the
reduced-capability local build. Personal Team builds omit the widget and share extensions, push
entitlement, and native Sign in with Apple entitlement; builds without this opt-in are unchanged.

```bash
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.lumicode.dev \
vp run ios:dev
```

Build and install a self-contained Release app that does not need Metro:

```bash
vp run ios:release
```

The Personal Team equivalent also needs a unique bundle identifier:

```bash
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.lumicode \
vp run ios:release
```

Build and run the local iOS preview app:

```bash
vp run ios:preview
```

Inspect the resolved Expo config for a variant:

```bash
vp run config:dev
vp run config:preview
```

Run static checks for mobile native code:

```bash
node ../../scripts/mobile-native-static-check.ts
```

The native lint task runs SwiftLint for Swift plus ktlint and detekt for Kotlin. Missing native tools are reported as warnings and skipped locally. CI installs the default toolset from `apps/mobile/Brewfile` before running the native checks.
