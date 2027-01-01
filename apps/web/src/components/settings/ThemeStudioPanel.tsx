import {
  DEFAULT_UNIFIED_SETTINGS,
  MAX_GLASS_OPACITY,
  MAX_WALLPAPER_SCALE,
  MIN_GLASS_OPACITY,
  MIN_WALLPAPER_SCALE,
  type GlassMaterial,
} from "@t3tools/contracts/settings";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon, ImagePlusIcon, RotateCcwIcon } from "lucide-react";
import { useRef, useState, type CSSProperties } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { ThemeColorPicker } from "./ThemeColorPicker";
import { SettingResetButton, SettingsRow, SettingsSection, useSettingsControlLock } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  accentForeground,
  defaultStudio,
  normalizeStudio,
  studioGlassIsOpaque,
  studioWallpaper,
  THEME_STUDIO_KEY,
  ThemeStudioSchema,
  validateWallpaper,
  type ThemeStudio,
} from "./themeStudio.logic";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const GLASS_MATERIAL_LABELS: Record<GlassMaterial, string> = {
  liquid: msg("Liquid Glass"),
  lite: msg("Lite"),
  solid: msg("Solid"),
};

function StudioSlider({
  id, label, value, onChange, min = 0, max = 100, step = 5, disabled = false,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  const ratio = (value - min) / (max - min);
  return (
    <div className="flex w-full items-center gap-3 sm:w-52">
      <output className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums" htmlFor={id}>
        {value}%
      </output>
      <input
        aria-label={label}
        aria-valuetext={`${value}%`}
        id={id}
        type="range"
        className="settings-slider min-w-0 flex-1 disabled:cursor-not-allowed disabled:opacity-50"
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{
          "--settings-slider-progress": `${ratio * 100}%`,
          "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
        } as CSSProperties}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
    </div>
  );
}

function WallpaperDropTarget({
  wallpaper, opaque, onChange,
}: {
  wallpaper: ThemeStudio["wallpaper"];
  opaque: boolean;
  onChange: (wallpaper: ThemeStudio["wallpaper"]) => void;
}) {
  const gt = useGT();
  const { writable } = useSettingsControlLock({ devicePreference: true });
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disabled = busy || !writable;

  const apply = async (mode: ThemeStudio["wallpaper"], file?: File) => {
    if (disabled) return;
    setError(null);
    setBusy(true);
    const image = file ? await validateWallpaper(file).catch(() => "format" as const) : null;
    if (typeof image === "string" || (mode === "local" && image === null)) {
      setBusy(false);
      setError(image === "size" ? gt`Choose an image up to 8 MB.`
        : image === "dimensions" ? gt`Use an image from 320 × 240 to 8192 × 8192 pixels, up to 24 megapixels.`
        : gt`Choose one valid PNG, JPEG or WebP image.`);
      return;
    }
    const saved = mode !== "local" && wallpaper !== "local"
      ? true
      : await studioWallpaper(image)
          .then(() => true, () => false);
    setBusy(false);
    if (saved) onChange(mode);
    else setError(gt`Could not save the wallpaper. Check available storage on this device.`);
  };
  const choose = (files: FileList | null) => {
    if (files?.length) void apply("local", files.length === 1 ? files[0] : undefined);
  };

  return (
    <SettingsRow
      devicePreference
      title={gt`Wallpaper`}
      description={opaque ? gt`Wallpaper is hidden while glass is opaque or blur is off.` : gt`Local images stay on this device.`}
      control={
        <div className="flex flex-wrap gap-1.5">
          {wallpaper !== "theme" ? (
            <Button type="button" size="xs-multiline" variant="ghost-muted" disabled={disabled} onClick={() => void apply("theme")}>
              <T>Use theme artwork</T>
            </Button>
          ) : null}
          <Button type="button" size="xs-multiline" variant="outline" disabled={disabled || wallpaper === "frostveil"} onClick={() => void apply("frostveil")}>
            <RotateCcwIcon aria-hidden />
            <T>Restore Frostveil day & night</T>
          </Button>
        </div>
      }
    >
      <input
        hidden
        ref={input}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        onChange={(event) => {
          choose(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />
      <button
        type="button"
        disabled={disabled}
        aria-busy={busy}
        className={cn(
          "group/wallpaper relative my-2 flex min-h-32 w-full cursor-pointer items-center overflow-hidden rounded-xl bg-muted p-4 text-start outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default",
          over && "ring-2 ring-ring",
        )}
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          if (disabled) return;
          event.dataTransfer.dropEffect = "copy";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOver(false);
          choose(event.dataTransfer.files);
        }}
      >
        <span aria-hidden className="lumi-wallpaper-preview pointer-events-none absolute inset-0" />
        <span className="pointer-events-none relative flex min-w-0 items-center gap-3 rounded-lg border border-dashed border-border bg-background/95 px-3 py-2.5 text-foreground transition-colors group-hover/wallpaper:border-ring">
          <ImagePlusIcon aria-hidden className="size-5 shrink-0" />
          <span className="flex flex-col gap-0.5">
            <span className="text-sm font-medium">{busy ? gt`Saving wallpaper…` : gt`Drop an image or choose a file`}</span>
            <span className="text-xs text-muted-foreground"><T>PNG, JPEG or WebP · Up to 8 MB</T></span>
          </span>
        </span>
      </button>
      {error ? <p role="alert" className="pb-2 text-xs text-destructive">{error}</p> : null}
    </SettingsRow>
  );
}

export function ThemeStudioPanel() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const [stored, setStudio] = useLocalStorage(THEME_STUDIO_KEY, defaultStudio, ThemeStudioSchema);
  const studio = normalizeStudio(stored);
  const originalAccent = useRef<string | null>(null);
  const update = (change: Partial<ThemeStudio>) => setStudio((current) => normalizeStudio({ ...current, ...change }));
  const opaque = studioGlassIsOpaque(settings.glassMaterial, settings.glassOpacity, studio.blur);
  const solid = settings.glassMaterial === "solid";
  const palette = [
    { label: gt`Aurora`, color: "#087f84" },
    { label: gt`Cherry snow`, color: "#c34474" },
    { label: gt`Ink blue`, color: "#34569b" },
    { label: gt`Amber`, color: "#d99326" },
  ];

  return (
    <SettingsSection id="theme-studio" title={gt`Theme studio`}>
      <WallpaperDropTarget
        wallpaper={studio.wallpaper}
        opaque={opaque}
        onChange={(wallpaper) => setStudio((current) => ({
          ...current, wallpaper, revision: current.revision + 1,
        }))}
      />
      <SettingsRow
        {...searchableSetting("wallpaper-position")}
        resetAction={
          settings.wallpaperPosition !== DEFAULT_UNIFIED_SETTINGS.wallpaperPosition ? (
            <SettingResetButton
              ariaLabel={gt`Reset wallpaper position`}
              onClick={() =>
                updateSettings({
                  wallpaperPosition: DEFAULT_UNIFIED_SETTINGS.wallpaperPosition,
                })
              }
            />
          ) : null
        }
        control={
          <div
            role="group"
            aria-label={gt`Wallpaper position`}
            className="flex w-full rounded-lg bg-muted p-0.5 sm:w-52"
          >
            {(
              [
                ["left", gt`Left`],
                ["center", gt`Center`],
                ["right", gt`Right`],
              ] as const
            ).map(([position, label]) => (
              <button
                key={position}
                type="button"
                aria-pressed={settings.wallpaperPosition === position}
                onClick={() => updateSettings({ wallpaperPosition: position })}
                className="min-h-7 flex-1 rounded-md px-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
              >
                {label}
              </button>
            ))}
          </div>
        }
      />
      <SettingsRow
        {...searchableSetting("setting-wallpaper-scale")}
        resetAction={settings.wallpaperScale !== DEFAULT_UNIFIED_SETTINGS.wallpaperScale ? (
          <SettingResetButton ariaLabel={gt`Reset wallpaper zoom`} onClick={() => updateSettings({ wallpaperScale: DEFAULT_UNIFIED_SETTINGS.wallpaperScale })} />
        ) : null}
        control={<StudioSlider id="wallpaper-scale" label={gt`Wallpaper zoom`} value={settings.wallpaperScale}
          min={MIN_WALLPAPER_SCALE} max={MAX_WALLPAPER_SCALE} step={1}
          onChange={(wallpaperScale) => updateSettings({ wallpaperScale })} />}
      />
      <SettingsRow
        devicePreference
        title={gt`Edge shading`}
        resetAction={studio.vignette !== 0 ? <SettingResetButton ariaLabel={gt`Reset edge shading`} onClick={() => update({ vignette: 0 })} /> : null}
        control={<StudioSlider id="studio-vignette" label={gt`Edge shading`} value={studio.vignette} onChange={(vignette) => update({ vignette })} />}
      />
      <SettingsRow
        {...searchableSetting("glass-material")}
        description={gt`Liquid Glass adds reflections and blur. Lite reduces blur. Solid removes transparency.`}
        resetAction={
          settings.glassMaterial !== DEFAULT_UNIFIED_SETTINGS.glassMaterial ? (
            <SettingResetButton
              ariaLabel={gt`Reset glass material to default`}
              onClick={() =>
                updateSettings({ glassMaterial: DEFAULT_UNIFIED_SETTINGS.glassMaterial })
              }
            />
          ) : null
        }
        control={
          <div className="w-full sm:w-40">
            <Select
              value={settings.glassMaterial}
              onValueChange={(value) => {
                if (value === "liquid" || value === "lite" || value === "solid") {
                  updateSettings({ glassMaterial: value });
                }
              }}
            >
              <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Glass material`}>
                <SelectValue>{m(GLASS_MATERIAL_LABELS[settings.glassMaterial])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="liquid">{m(GLASS_MATERIAL_LABELS.liquid)}</SelectItem>
                <SelectItem value="lite">{m(GLASS_MATERIAL_LABELS.lite)}</SelectItem>
                <SelectItem value="solid">{m(GLASS_MATERIAL_LABELS.solid)}</SelectItem>
              </SelectPopup>
            </Select>
          </div>
        }
      />
      <SettingsRow
        {...searchableSetting("setting-glass-opacity")}
        description={solid ? gt`Choose Liquid Glass or Lite to adjust opacity.` : gt`Higher values make menus, dialogs, and the composer more solid.`}
        resetAction={!solid && settings.glassOpacity !== DEFAULT_UNIFIED_SETTINGS.glassOpacity ? (
          <SettingResetButton ariaLabel={gt`Reset glass opacity to default`} onClick={() => updateSettings({ glassOpacity: DEFAULT_UNIFIED_SETTINGS.glassOpacity })} />
        ) : null}
        control={<StudioSlider id="glass-opacity" label={gt`Glass opacity`} disabled={solid}
          value={solid ? MAX_GLASS_OPACITY : settings.glassOpacity} min={MIN_GLASS_OPACITY} max={MAX_GLASS_OPACITY}
          onChange={(glassOpacity) => updateSettings({ glassOpacity })} />}
      />
      <SettingsRow
        devicePreference
        title={gt`Blur intensity`}
        description={gt`Set blur to 0% to turn off transparency, background blur and reflections.`}
        resetAction={studio.blur !== defaultStudio.blur ? <SettingResetButton ariaLabel={gt`Reset blur intensity`} onClick={() => update({ blur: defaultStudio.blur })} /> : null}
        control={<StudioSlider id="studio-blur" label={gt`Blur intensity`} value={studio.blur} max={150} onChange={(blur) => update({ blur })} />}
      />
      <SettingsRow
        devicePreference
        title={gt`Accent color`}
        resetAction={studio.accent ? <SettingResetButton ariaLabel={gt`Reset accent color`} onClick={() => update({ accent: null })} /> : null}
        control={
          <div className="flex flex-wrap items-center gap-1">
            {palette.map(({ label, color }) => (
              <button
                key={color}
                type="button"
                aria-label={label}
                aria-pressed={studio.accent === color}
                title={label}
                onClick={() => update({ accent: color })}
                className="grid size-8 cursor-pointer place-items-center rounded-full outline-offset-1 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:ring-1 aria-pressed:ring-ring"
              >
                <span className="grid size-6 place-items-center rounded-full" style={{ backgroundColor: color, color: accentForeground(color) }}>
                  {studio.accent === color ? <CheckIcon aria-hidden className="size-3.5" /> : null}
                </span>
              </button>
            ))}
            <span className="ms-1 flex items-center gap-2 border-s border-border ps-3">
              <ThemeColorPicker
                label={gt`Accent`}
                value={studio.accent ?? "#087f84"}
                onEditStart={() => { originalAccent.current = studio.accent; }}
                onEditCancel={() => update({ accent: originalAccent.current })}
                onChange={(accent) => update({ accent })}
              />
              <span className="font-mono text-xs text-muted-foreground">{studio.accent ?? gt`Default`}</span>
            </span>
          </div>
        }
      />
    </SettingsSection>
  );
}
