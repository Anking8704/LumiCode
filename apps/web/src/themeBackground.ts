import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";

import { appAtomRegistry, subscribeAtomChanges } from "./rpc/atomRegistry";
import { assetEnvironment } from "./state/assets";
import { localEnvironmentIdAtom } from "./state/primaryEnvironment";
import { themeServerEnvironmentThemesAtom } from "./state/server";
import { environmentSession } from "./state/session";
import { getCustomThemes } from "./themePalette";

const THEME_BACKGROUND_VARIABLE = "--theme-background-image";
const DAY_BACKGROUND_VARIABLE = "--theme-background-image-day";
const PAIRED_THEMES = new Set(["frostveil", "sakura-mist", "rinko-nocturne"]);
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000];

// The editor's draft preview replaces the root's theme id, so retries track this instead.
let appliedThemeId: string | undefined;
let shownKey: string | null = null;
let loading: AbortController | null = null;
let nightUrl: string | null = null;
let dayUrl: string | null = null;

function showDay(url: string | null) {
  const root = document.documentElement;
  if (url === null) {
    delete root.dataset.themeBackgroundDay;
    root.style.removeProperty(DAY_BACKGROUND_VARIABLE);
  } else {
    root.style.setProperty(DAY_BACKGROUND_VARIABLE, `url("${url}")`);
    root.dataset.themeBackgroundDay = "true";
  }
  if (dayUrl?.startsWith("blob:")) URL.revokeObjectURL(dayUrl);
  dayUrl = url;
}

function show(nextUrl: string | null): void {
  const root = document.documentElement;
  if (nextUrl === null) {
    showDay(null);
    delete root.dataset.themeBackground;
    root.style.removeProperty(THEME_BACKGROUND_VARIABLE);
  } else {
    root.dataset.themeBackground = "true";
    root.style.setProperty(THEME_BACKGROUND_VARIABLE, `url("${nextUrl}")`);
  }
  if (nightUrl?.startsWith("blob:")) URL.revokeObjectURL(nightUrl);
  nightUrl = nextUrl;
}

async function loadBackground(
  environmentId: EnvironmentId,
  themeId: string,
  signal: AbortSignal,
): Promise<string | null> {
  const minted = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId,
      input: { resource: { _tag: "environment-theme-background", themeId } },
    }),
    { label: "theme background", reportFailure: false, refresh: true, signal },
  );
  const connection = appAtomRegistry.get(
    environmentSession.preparedConnectionValueAtom(environmentId),
  );
  if (minted._tag !== "Success" || connection._tag === "None") return null;
  const url = resolveAssetUrl(connection.value.httpBaseUrl, minted.value.relativeUrl);
  if (url === null) return null;
  const response = await fetch(url, { signal });
  if (!response.ok) return null;
  const image = await response.blob();
  return image.type.startsWith("image/") ? URL.createObjectURL(image) : null;
}

/**
 * Prefer published artwork over the bundled day/night pair.
 * The image is copied into a blob URL once per revision, so the signed URL may expire.
 */
export function applyThemeBackground(themeId: string | undefined): void {
  if (typeof document === "undefined") return;
  appliedThemeId = themeId;
  const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
  // A saved theme wins its id over a published one, so the published image is not its.
  const revision =
    themeId === undefined || getCustomThemes().some((theme) => theme.id === themeId)
      ? undefined
      : appAtomRegistry.get(themeServerEnvironmentThemesAtom)?.find((theme) => theme.id === themeId)
          ?.background;
  const published = environmentId !== null && themeId !== undefined && revision !== undefined;
  const key = published
    ? JSON.stringify([environmentId, themeId, revision])
    : themeId !== undefined && PAIRED_THEMES.has(themeId)
      ? `${import.meta.env.BASE_URL}wallpapers/${themeId}`
      : null;
  if (key === shownKey) return;
  shownKey = key;
  loading?.abort();
  loading = null;
  // The previous image must not show under the next theme while it loads.
  show(null);
  if (!published) {
    if (key !== null) {
      show(`${key}.jpg`);
      showDay(`${key}-day.jpg`);
    }
    return;
  }
  const controller = new AbortController();
  loading = controller;
  let retries = 0;
  const failed = () => {
    if (controller.signal.aborted) return;
    const delay = RETRY_DELAYS_MS[retries++];
    if (delay !== undefined) {
      // Transient HTTP failures may never produce a browser online event.
      const timer = setTimeout(load, delay);
      controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
      return;
    }
    loading = null;
    // Lets the next repaint or `online` event try again.
    shownKey = null;
  };
  const load = () => {
    loadBackground(environmentId, themeId, controller.signal).then((url) => {
      if (controller.signal.aborted) {
        if (url !== null) URL.revokeObjectURL(url);
        return;
      }
      if (url === null) failed();
      else {
        show(url);
        // Keep the signed base image mounted. A missing optional sibling never
        // invalidates it, and mode switches need no further network requests.
        if (PAIRED_THEMES.has(themeId)) {
          void loadBackground(environmentId, `${themeId}-day`, controller.signal).then(
            (day) => {
              if (day === null) return;
              if (controller.signal.aborted) URL.revokeObjectURL(day);
              else showDay(day);
            },
            () => undefined,
          );
        }
      }
    }, failed);
  };
  load();
}

/**
 * A new image revision does not change the palette, so it does not repaint the theme.
 * Coming back online retries a download that failed; a shown image is left alone.
 */
export function startThemeBackground(): () => void {
  const reapply = () => applyThemeBackground(appliedThemeId);
  const unsubscribe = subscribeAtomChanges(themeServerEnvironmentThemesAtom, reapply);
  window.addEventListener("online", reapply);
  return () => {
    unsubscribe();
    window.removeEventListener("online", reapply);
    loading?.abort();
    loading = null;
    shownKey = null;
    show(null);
  };
}
