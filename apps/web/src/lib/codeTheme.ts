import { useSyncExternalStore } from "react";
import {
  getAppliedThemeSyntax,
  notifyThemeSyntaxListeners,
  subscribeToThemeSyntax,
} from "../themePalette";

export const DIFF_THEME_NAMES = { light: "t3-light", dark: "pierre-dark" } as const;

let customTheme: typeof import("./diffRendering").resolveDiffThemeName | undefined;
let loading = false;

// Chat and the composer read the theme even when they contain no code. Only custom
// palettes require the diff engine to register and resolve a theme at this point.
export function resolveCodeThemeName(theme: "light" | "dark"): string {
  if (!getAppliedThemeSyntax(theme)) return DIFF_THEME_NAMES[theme];
  if (customTheme) return customTheme(theme);
  if (!loading) {
    loading = true;
    void import("./diffRendering").then(
      ({ resolveDiffThemeName }) => {
        customTheme = resolveDiffThemeName;
        notifyThemeSyntaxListeners();
      },
      () => {
        loading = false;
      },
    );
  }
  return DIFF_THEME_NAMES[theme];
}

export function useCodeThemeName(theme: "light" | "dark"): string {
  return useSyncExternalStore(subscribeToThemeSyntax, () => resolveCodeThemeName(theme));
}
