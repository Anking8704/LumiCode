import * as Schema from "effect/Schema";

export const THEME_STUDIO_KEY = "lumicode:theme-studio";
export const ThemeStudioSchema = Schema.Struct({
  blur: Schema.Number,
  vignette: Schema.Number,
  accent: Schema.NullOr(Schema.String),
  wallpaper: Schema.Literals(["theme", "local", "frostveil"]),
  revision: Schema.Number,
});
export type ThemeStudio = typeof ThemeStudioSchema.Type;
export const defaultStudio: ThemeStudio = {
  blur: 100,
  vignette: 0,
  accent: null,
  wallpaper: "theme",
  revision: 0,
};

export function normalizeStudio(value: ThemeStudio): ThemeStudio {
  return {
    ...value,
    blur: Number.isFinite(value.blur) ? Math.max(0, Math.min(150, value.blur)) : 100,
    vignette: Number.isFinite(value.vignette) ? Math.max(0, Math.min(100, value.vignette)) : 0,
    accent: value.accent && /^#[a-f0-9]{6}$/i.test(value.accent) ? value.accent : null,
  };
}

export function studioGlassIsOpaque(material: string, opacity: number, blur: number) {
  return material === "solid" || opacity >= 100 || blur === 0;
}

// Choose the higher contrast of black and white on the user's solid action color.
export function accentForeground(hex: string) {
  const linear = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

export function validWallpaperDimensions(width: number, height: number) {
  return width >= 320 && height >= 240 && width <= 8192 && height <= 8192 && width * height <= 24_000_000;
}

export function wallpaperMediaType(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return "image/png";
  if (String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

const MAX_WALLPAPER_BYTES = 8 * 1024 * 1024;

export async function validateWallpaper(file: File): Promise<Blob | "size" | "format" | "dimensions"> {
  if (file.size > MAX_WALLPAPER_BYTES) return "size";
  const type = wallpaperMediaType(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!type || (file.type && type !== file.type) ||
      !(type === "image/jpeg" ? /\.jpe?g$/i : type === "image/png" ? /\.png$/i : /\.webp$/i).test(file.name)) {
    return "format";
  }
  const image = new Image();
  const blob = file.slice(0, file.size, type);
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    return validWallpaperDimensions(image.naturalWidth, image.naturalHeight) ? blob : "dimensions";
  } catch {
    return "format";
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Keep image bytes separate from the preferences read on every slider change.
// Undefined reads the current image, null removes it, and a Blob replaces it atomically.
export function studioWallpaper(value?: Blob | null): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("lumicode:theme-studio", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("wallpapers");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const transaction = db.transaction("wallpapers", value === undefined ? "readonly" : "readwrite");
        const store = transaction.objectStore("wallpapers");
        const read = value === undefined ? store.get("active") : null;
        if (value === null) store.delete("active");
        else if (value !== undefined) store.put(value, "active");
        transaction.oncomplete = () => {
          const blob: unknown = read?.result;
          resolve(blob instanceof Blob && blob.size <= MAX_WALLPAPER_BYTES &&
            ["image/png", "image/jpeg", "image/webp"].includes(blob.type) ? blob : null);
        };
        transaction.onabort = () => reject(transaction.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export function createStudioPainter(root: HTMLElement) {
  let source: string | undefined;
  let objectUrl: string | null = null;
  let generation = 0;
  function paintWallpaper(mode: ThemeStudio["wallpaper"], image: Blob | null) {
    const previous = objectUrl;
    objectUrl = image ? URL.createObjectURL(image) : null;
    const frostveil = mode === "frostveil" ? `${import.meta.env.BASE_URL}wallpapers/frostveil` : null;
    const night = frostveil ? `${frostveil}.jpg` : objectUrl;
    const day = frostveil ? `${frostveil}-day.jpg` : objectUrl;
    if (night && day) {
      root.style.setProperty("--lumi-wallpaper-night", `url("${night}")`);
      root.style.setProperty("--lumi-wallpaper-day", `url("${day}")`);
      root.dataset.lumiWallpaper = mode;
    } else {
      delete root.dataset.lumiWallpaper;
      root.style.removeProperty("--lumi-wallpaper-night");
      root.style.removeProperty("--lumi-wallpaper-day");
    }
    if (previous) URL.revokeObjectURL(previous);
  }

  return (studio: ThemeStudio) => {
    root.style.setProperty("--lumi-glass-blur-scale", String(studio.blur / 100));
    root.style.setProperty("--lumi-vignette", `${studio.vignette}%`);
    root.toggleAttribute("data-lumi-accent", Boolean(studio.accent));
    if (studio.accent) {
      root.style.setProperty("--lumi-accent", studio.accent);
      root.style.setProperty("--lumi-accent-ink", accentForeground(studio.accent));
    } else {
      root.style.removeProperty("--lumi-accent");
      root.style.removeProperty("--lumi-accent-ink");
    }

    const key = `${studio.wallpaper}:${studio.revision}`;
    if (source === key) return;
    source = key;
    const token = ++generation;
    if (studio.wallpaper !== "local") {
      paintWallpaper(studio.wallpaper, null);
      return;
    }
    void studioWallpaper().then(
      (image) => {
        if (token === generation) paintWallpaper("local", image);
      },
      () => {
        if (token === generation) paintWallpaper("theme", null);
      },
    );
  };
}
