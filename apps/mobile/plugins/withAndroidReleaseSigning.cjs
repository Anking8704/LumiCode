const { withAppBuildGradle } = require("expo/config-plugins");

// Produce an unsigned release for apksigner. Never silently ship the template debug key.
module.exports = function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (next) => {
    const { contents } = next.modResults;
    const release = /(\brelease\s*\{(?:(?!\}).)*?)signingConfig signingConfigs\.debug/s;
    next.modResults.contents = contents.replace(release, "$1signingConfig null");
    if (!/\brelease\s*\{(?:(?!\}).)*?signingConfig null/s.test(next.modResults.contents)) {
      throw new Error("Could not confirm unsigned Android release configuration.");
    }
    return next;
  });
};
