import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import type { AndroidSelfUpdater } from "./androidSelfUpdate";

// Both the banner and About subscribe to the same offer. Skipping a version only hides the banner.
export function useAndroidUpdateOffer(updater: AndroidSelfUpdater) {
  const gt = useGT();
  const state = useSyncExternalStore(updater.subscribe, updater.getSnapshot);
  const { manifest, dismissed, status } = state;
  const title =
    manifest && status !== "checking"
      ? gt`LumiCode ${{ version: manifest.version }} is available`
      : null;
  return {
    state,
    title,
    banner:
      title && !dismissed && status === "available"
        ? {
            title,
            hint: gt`View update details`,
            skip: {
              label: gt`Skip this version`,
              onPress: () => {
                void updater.dismiss();
              },
            },
          }
        : null,
  };
}

export function useAndroidUpdateControls(updater: AndroidSelfUpdater) {
  const gt = useGT();
  const { state, title } = useAndroidUpdateOffer(updater);
  const { manifest, status, error, percent, usingMirror } = state;
  const transferring = status === "downloading" || status === "verifying";
  const downloaded = status === "permission" || status === "ready";
  const failure =
    error === "check"
      ? gt`Could not check for updates. Try again later.`
      : error === "download"
        ? gt`Download failed. Check your connection and try again.`
        : error === "integrity"
          ? gt`The update failed verification and was deleted. Download it again.`
          : error === "settings"
            ? gt`Open Android settings and allow LumiCode to install unknown apps.`
            : error === "install"
              ? gt`Could not start installation. Download the update again.`
              : null;
  const check = {
    label: gt`Check for updates`,
    value:
      status === "checking" ? gt`Checking…` : status === "current" ? gt`Up to date` : undefined,
    disabled: status === "checking" || transferring || downloaded || status === "installing",
    onPress: () => {
      void updater.check();
    },
  };
  if (!manifest || !title) return { check, failure, offer: null };
  const action =
    status === "permission"
      ? { label: gt`Open installation settings`, onPress: updater.openSettings }
      : status === "ready" || status === "installing"
        ? {
            label: status === "ready" ? gt`Install update` : gt`Preparing installation…`,
            onPress: updater.install,
          }
        : { label: gt`Download and install`, onPress: updater.download };
  return {
    check,
    failure,
    offer: {
      title,
      releaseNotes: manifest.releaseNotes,
      mirror:
        usingMirror && transferring ? gt`GitHub is unavailable. Using the download mirror.` : null,
      permission:
        status === "permission" && !failure
          ? gt`Allow LumiCode to install apps from this source, then return here to continue.`
          : null,
      progress: transferring
        ? {
            label: status === "verifying" ? gt`Verifying update…` : gt`Downloading ${{ percent }}%`,
            accessibilityLabel: status === "verifying" ? gt`Verifying update…` : gt`Downloading…`,
            value: { min: 0, max: 100, now: percent },
          }
        : null,
      action: transferring
        ? null
        : {
            label: action.label,
            loading: status === "installing",
            onPress: () => {
              void action.onPress();
            },
          },
      cancel:
        transferring || downloaded
          ? {
              label: gt`Cancel`,
              onPress: () => {
                void updater.cancel();
              },
            }
          : null,
    },
  };
}
