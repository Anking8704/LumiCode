import {
  DEFAULT_MOBILE_THEME_ID as BASE_MOBILE_THEME_ID,
  MOBILE_THEME_OPTIONS as sharedOptions,
  resolveMobileThemeIds as resolveSharedThemeIds,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeIds,
} from "@t3tools/shared/mobileTheme";

import type { BuiltInThemeId } from "@t3tools/shared/themePalettes";
export * from "@t3tools/shared/mobileTheme";

// Uniwind's unscoped light/dark variables remain the neutral base for Material You.
// The product default is a named palette, with its own light and dark tokens.
export { BASE_MOBILE_THEME_ID };
export const DEFAULT_MOBILE_THEME_ID = "frostveil";
export const LUMICODE_THEMES = [
  "frostveil",
  "sakura-mist",
  "rinko-nocturne",
  "cyber-terminal",
] as const satisfies readonly MobileThemeId[];
// Keep the four product palettes first. Android's optional system palette follows them.
export const MOBILE_THEME_OPTIONS = [
  ...sharedOptions.filter(({ id }) => LUMICODE_THEMES.some((name) => name === id)),
  ...sharedOptions.filter(({ id }) => id === "material-you"),
];

export type MobileUniwindThemeName =
  | MobileThemeAppearance
  | `${BuiltInThemeId}-${MobileThemeAppearance}`;

export function getMobileUniwindThemeName(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): MobileUniwindThemeName {
  return themeId === BASE_MOBILE_THEME_ID || themeId === "material-you"
    ? appearance
    : `${themeId}-${appearance}`;
}

export function resolveMobileThemeIds(
  preferences: Parameters<typeof resolveSharedThemeIds>[0],
): MobileThemeIds {
  const selected = resolveSharedThemeIds(preferences);
  const migrate = (id: MobileThemeId) =>
    id === BASE_MOBILE_THEME_ID || id === "t3-chat" ? DEFAULT_MOBILE_THEME_ID : id;
  return { light: migrate(selected.light), dark: migrate(selected.dark) };
}
