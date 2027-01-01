import { describe, expect, it } from "vite-plus/test";
import {
  accentForeground,
  defaultStudio,
  normalizeStudio,
  studioGlassIsOpaque,
  validWallpaperDimensions,
  wallpaperMediaType,
} from "./themeStudio.logic";

describe("theme studio", () => {
  it("disables glass for each independent GPU opt-out, including an opaque liquid theme", () => {
    expect(studioGlassIsOpaque("solid", 60, 150)).toBe(true);
    expect(studioGlassIsOpaque("liquid", 100, 150)).toBe(true);
    expect(studioGlassIsOpaque("lite", 60, 0)).toBe(true);
    expect(studioGlassIsOpaque("liquid", 95, 100)).toBe(false);
  });

  it("bounds persisted inputs and rejects CSS in an accent", () => {
    expect(normalizeStudio({ ...defaultStudio, blur: 200, vignette: -20, accent: "url(art)" }))
      .toMatchObject({ blur: 150, vignette: 0, accent: null });
    expect(accentForeground("#fefefe")).toBe("#000000");
    expect(accentForeground("#062135")).toBe("#ffffff");
  });

  it("rejects renamed vector documents and excessive decoded image sizes", () => {
    expect(wallpaperMediaType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    expect(wallpaperMediaType(new TextEncoder().encode("RIFF1234WEBP"))).toBe("image/webp");
    expect(validWallpaperDimensions(7680, 4320)).toBe(false);
    expect(validWallpaperDimensions(3840, 2160)).toBe(true);
  });
});
