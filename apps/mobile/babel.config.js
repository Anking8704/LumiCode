const { precomputeMessages, lowerTaggedTemplates } = require("@generaltranslation/compiler/babel");

// The standalone APK has one embedded bundle. React Native, Expo tooling and Worklets
// otherwise retain an HTTP dev-server fallback even for file-backed release bundles.
// Keep the actual dev-server discovery logic and all development clients unchanged.
const embeddedAndroidBundle = () => ({
  name: "lumicode-embedded-android-bundle",
  visitor: {
    VariableDeclarator({ node }, state) {
      const caller = state.file.opts.caller;
      if (caller?.platform !== "android" || caller.isDev !== false) return;
      if (
        node.id.type === "Identifier" &&
        ["FALLBACK", "FALLBACK_URL", "FALLBACK_DEV_SERVER_URL"].includes(node.id.name) &&
        node.init?.type === "StringLiteral" &&
        node.init.value === "http://localhost:8081/"
      ) {
        node.init.value = "file:///android_asset/";
      }
    },
  },
});

module.exports = function (api) {
  api.cache(true);
  return {
    // GT's plugins run before the preset's compiler. The first hashes each message at build time,
    // which Hermes is slow to do on a phone. The second turns tagged templates into calls: React
    // Compiler skips a component that holds a tagged template with a value in it.
    plugins: [precomputeMessages, lowerTaggedTemplates],
    overrides: [
      {
        test: (filename) =>
          typeof filename === "string" &&
          /[/\\]node_modules[/\\](?:@expo[/\\]devtools|expo|react-native|react-native-worklets)[/\\].*[/\\](?:getDevServer|getConnectionInfo|lazyBundles)(?:\.native)?\.[jt]s$/.test(
            filename,
          ),
        plugins: [embeddedAndroidBundle],
      },
    ],
    presets: [["babel-preset-expo", { unstable_transformImportMeta: true }]],
  };
};
