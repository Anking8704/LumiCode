import type { ClientSettings, WallpaperPosition } from "@t3tools/contracts/settings";

const focalPoints: Record<WallpaperPosition, string> = { left: "20%", center: "50%", right: "78%" };

export function applyWallpaperComposition(
  root: HTMLElement,
  {
    wallpaperPosition,
    wallpaperScale,
  }: Pick<ClientSettings, "wallpaperPosition" | "wallpaperScale">,
) {
  root.style.setProperty("--wallpaper-pos-x", focalPoints[wallpaperPosition]);
  root.style.setProperty("--wallpaper-scale", String(wallpaperScale / 100));
}
