import { requireOptionalNativeModule } from "expo";
import * as Application from "expo-application";
import { Platform } from "react-native";
import { isAppActive, subscribeAppActive } from "../../lib/appState";
import { createAndroidSelfUpdater, type AndroidUpdateNative } from "./androidSelfUpdate";

const native =
  Platform.OS === "android" && Application.applicationId === "com.lumicode.app"
    ? requireOptionalNativeModule<AndroidUpdateNative>("LumiCodeUpdates")
    : null;
const storageKey = "lumicode.android-updates.v1";

export const androidUpdater = native
  ? createAndroidSelfUpdater({
      native,
      local: {
        version: Application.nativeApplicationVersion,
        build: Application.nativeBuildVersion,
      },
      manifestUrl: process.env.EXPO_PUBLIC_LUMICODE_MOBILE_UPDATE_URL,
      now: Date.now,
      isActive: isAppActive,
      readState: async () =>
        (await import("expo-sqlite/kv-store")).default.getItemAsync(storageKey),
      saveState: async (value) =>
        (await import("expo-sqlite/kv-store")).default.setItemAsync(storageKey, value),
    })
  : null;

export function installAndroidUpdateChecks() {
  const updater = androidUpdater;
  if (!updater) return () => {};
  void updater.check(false);
  const unsubscribe = subscribeAppActive(() => {
    void updater.onActive();
  });
  return () => {
    unsubscribe();
    void updater.cancel();
  };
}
