const fs = require("node:fs");
const path = require("node:path");
const {
  withGradleProperties,
  withProjectBuildGradle,
  withSettingsGradle,
} = require("expo/config-plugins");

// Keep Gradle and the Kotlin compiler in the same bounded JVM on small build hosts.
const JVM_ARGS = "-Xmx2048m -XX:MaxMetaspaceSize=512m -XX:ActiveProcessorCount=2";

// Opt in to a short, external CMake staging directory on Windows. React Native attaches
// the app CMake script later in finalizeDsl, so include :app even before its path is set.
const WINDOWS_CMAKE = `// LumiCode Windows native build
def lumiCxxRoot = System.getenv("LUMICODE_CXX_DIR")
if (lumiCxxRoot && System.getProperty("os.name").startsWith("Windows")) {
  subprojects { p ->
    ["com.android.application", "com.android.library"].each { id ->
      p.plugins.withId(id) {
        p.extensions.getByName("androidComponents").finalizeDsl { dsl ->
          if (p.path == ":app" || dsl.externalNativeBuild.cmake.path != null) {
            dsl.externalNativeBuild.cmake.buildStagingDirectory =
              new File(lumiCxxRoot, Integer.toHexString(p.path.hashCode()))
            dsl.defaultConfig.externalNativeBuild.cmake.arguments.addAll([
              p.path == ":app" ? "-DCMAKE_OBJECT_PATH_MAX=245" : "-DCMAKE_OBJECT_PATH_MAX=185",
              "-DCMAKE_JOB_POOLS=lumi=1",
              "-DCMAKE_JOB_POOL_COMPILE=lumi",
              "-DCMAKE_JOB_POOL_LINK=lumi"
            ])
          }
        }
      }
    }
  }
}`;

// R8 otherwise retains the entire Gradle graph in its 2 GB heap. Opt in on small
// build machines during prebuild, before the settings plugins are resolved.
function withIsolatedR8(config) {
  if (process.env.LUMICODE_SPLIT_R8 !== "1") return config;
  return withSettingsGradle(config, (next) => {
    const source = next.modResults.contents;
    if (source.includes('profiles.create("lumicodeConstrained")')) return next;
    const catalog = path.join(
      path.dirname(require.resolve("react-native/package.json")),
      "gradle",
      "libs.versions.toml",
    );
    const version = fs.readFileSync(catalog, "utf8").match(/^agp\s*=\s*"([\d.]+)"/m)?.[1];
    if (!version || !/^pluginManagement \{/m.test(source) || !/^plugins \{/m.test(source)) {
      throw new Error("Could not identify the React Native Android settings template.");
    }
    next.modResults.contents =
      source
        .replace(
          /^pluginManagement \{/m,
          "pluginManagement {\n  repositories { google(); mavenCentral(); gradlePluginPortal() }",
        )
        .replace(/^plugins \{/m, `plugins {\n  id("com.android.settings") version "${version}"`)
        .trimEnd() +
      "\n\n" +
      R8_SETTINGS +
      "\n";
    return next;
  });
}

const R8_SETTINGS = `// Keep class shrinking separate from the Gradle build graph on a 2 GB heap.
def lumiExecution = extensions.getByName("android").execution
def lumiProfile = lumiExecution.profiles.create("lumicodeConstrained")
lumiProfile.r8.runInSeparateProcess = true
lumiProfile.r8.jvmOptions.addAll([
  "-Xmx2048m",
  "-XX:MaxMetaspaceSize=512m",
  "-XX:ActiveProcessorCount=2",
  "-XX:+UseParallelGC",
  "-XX:ParallelGCThreads=2",
  "-XX:ReservedCodeCacheSize=144m",
  "-Xms512m",
  "-XX:NewRatio=7",
  "-Dfile.encoding=UTF-8",
  "-Djava.io.tmpdir=" + System.getProperty("java.io.tmpdir")
])
lumiExecution.defaultProfile = "lumicodeConstrained"`;

const QUICK_ACTIONS_COMPAT = `// expo-quick-actions 6.0.2 returns both String and Boolean from setIcon. Kotlin 2.3
// rejects the inferred intersection type. Keep Expo's original language level here.
findProject(":expo-quick-actions")?.tasks?.withType(org.jetbrains.kotlin.gradle.tasks.KotlinCompile)?.configureEach {
  compilerOptions.languageVersion.set(org.jetbrains.kotlin.gradle.dsl.KotlinVersion.KOTLIN_2_2)
}`;
const BUILD_SETUP = QUICK_ACTIONS_COMPAT + "\n\n" + WINDOWS_CMAKE;

module.exports = function withAndroidGradleHeap(config) {
  const project = withProjectBuildGradle(withIsolatedR8(config), (next) => {
    // The React Native root plugin eagerly evaluates :app, so register the callbacks first.
    const contents = next.modResults.contents
      .replace(BUILD_SETUP, "")
      .replace(WINDOWS_CMAKE, "")
      .trimEnd();
    const anchor = contents.search(
      /^apply\s+plugin:\s*["'](?:expo-root-project|com\.facebook\.react\.rootproject)["']/m,
    );
    if (anchor === -1) {
      throw new Error("Could not locate the Expo or React Native root plugin.");
    }
    next.modResults.contents =
      contents.slice(0, anchor).trimEnd() +
      "\n\n" +
      BUILD_SETUP +
      "\n\n" +
      contents.slice(anchor) +
      "\n";
    return next;
  });
  return withGradleProperties(project, (nextConfig) => {
    const properties = nextConfig.modResults.filter(
      (item) =>
        !(
          item.type === "property" &&
          [
            "org.gradle.jvmargs",
            "kotlin.compiler.execution.strategy",
            "org.gradle.workers.max",
            "org.gradle.parallel",
          ].includes(item.key)
        ),
    );

    properties.push({
      type: "property",
      key: "org.gradle.jvmargs",
      value: JVM_ARGS,
    });

    properties.push(
      { type: "property", key: "kotlin.compiler.execution.strategy", value: "in-process" },
      { type: "property", key: "org.gradle.workers.max", value: "2" },
      { type: "property", key: "org.gradle.parallel", value: "false" },
    );

    nextConfig.modResults = properties;
    return nextConfig;
  });
};
