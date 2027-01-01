import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  MoonIcon,
  PaletteIcon,
  SlidersHorizontalIcon,
  SunIcon,
} from "lucide-react";
import { useState } from "react";

import { useTheme } from "../../hooks/useTheme";
import { getThemeDefinition, resolveThemeHalf } from "../../themePalette";
import {
  APPEARANCE_OPTIONS,
  notifyThemeSaveFailure,
  useThemeCards,
} from "../settings/useThemeCards";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

const [system, light, dark] = APPEARANCE_OPTIONS;
const modes = [light, dark, system];
const featured = [null, "frostveil", "sakura-mist", "rinko-nocturne", "cyber-terminal"];

function priority(id: string | null) {
  const index = featured.indexOf(id);
  return index < 0 ? featured.length : index;
}

function ThemeChoices() {
  const gt = useGT();
  const m = useMessages();
  const cards = useThemeCards();
  const {
    theme,
    themeHalves,
    resolvedTheme,
    appearanceMode,
    setAppearanceMode,
    setTheme,
    setThemeHalf,
  } = useTheme();
  const activeId =
    getThemeDefinition(resolveThemeHalf(theme, themeHalves, resolvedTheme))?.id ?? null;

  return (
    <>
      <div
        role="group"
        aria-label={gt`Appearance mode`}
        className="m-2 grid shrink-0 grid-cols-3 gap-0.5 rounded-xl bg-foreground/6 p-1"
      >
        {modes.map(({ mode, label, icon: Icon }) => (
          <button
            key={mode}
            type="button"
            aria-pressed={appearanceMode === mode}
            className="flex min-h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-1 text-xs font-medium text-foreground/75 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm pointer-coarse:min-h-10"
            onClick={() => {
              if (!setAppearanceMode(mode)) notifyThemeSaveFailure(m);
            }}
          >
            <Icon aria-hidden className="size-3.5 shrink-0" />
            <span className="wrap-anywhere">{m(label)}</span>
          </button>
        ))}
      </div>
      <div
        role="group"
        aria-label={gt`Change theme`}
        className="min-h-0 max-h-90 overflow-y-auto overscroll-contain px-2"
      >
        {cards
          .toSorted((a, b) => priority(a.id) - priority(b.id))
          .map(({ id, label, previews }) => {
            const { colors, mode } =
              previews.find((item) => item.mode === resolvedTheme) ?? previews[0]!;
            const single = previews.length === 1;
            const ModeIcon = mode === "dark" ? MoonIcon : SunIcon;
            return (
              <button
                key={id ?? "theme:standard"}
                type="button"
                aria-pressed={id === activeId}
                className="flex h-9 w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 text-sm outline-none hover:bg-foreground/6 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-primary/12 aria-pressed:font-medium pointer-coarse:h-11"
                onClick={() => {
                  const saved =
                    single && id !== null
                      ? setThemeHalf(mode, id) &&
                        (mode === resolvedTheme || setAppearanceMode(mode))
                      : setTheme(id ?? appearanceMode);
                  if (!saved) notifyThemeSaveFailure(m);
                }}
              >
                <span
                  aria-hidden
                  className="flex h-5 w-8 shrink-0 items-center justify-end rounded-md px-1 ring-1 ring-inset ring-foreground/15"
                  style={{ backgroundColor: colors.canvas }}
                >
                  <span
                    className="size-3 rounded-full ring-1 ring-inset ring-foreground/10"
                    style={{ backgroundColor: id === null ? colors.messageAction : colors.accent }}
                  />
                </span>
                <span className="truncate" dir="auto">
                  {label}
                </span>
                {single ? (
                  <ModeIcon
                    aria-label={mode === "dark" ? gt`For dark mode` : gt`For light mode`}
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                ) : null}
                {id === activeId ? (
                  <CheckIcon aria-hidden className="ms-auto size-4 shrink-0" />
                ) : null}
              </button>
            );
          })}
      </div>
    </>
  );
}

export function SidebarThemeSwitcher({ onNavigate }: { onNavigate: () => void }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const label = gt`Switch theme`;
  return (
    <SidebarMenuItem className="shrink-0">
      <Popover open={open} onOpenChange={setOpen}>
        <SharedTooltipTrigger
          disabled={open}
          label={label}
          render={
            <PopoverTrigger
              render={
                <SidebarMenuButton size="icon" type="button" isActive={open} aria-label={label} />
              }
            />
          }
        >
          <PaletteIcon />
          <span
            aria-hidden
            className="absolute right-1 bottom-1 size-1.5 rounded-full bg-primary ring-1 ring-sidebar"
          />
        </SharedTooltipTrigger>
        <PopoverPopup
          side="top"
          align="start"
          sideOffset={7}
          padding="none"
          touchBackdrop
          aria-label={label}
          data-theme-switcher-popup
          className="w-72 max-w-[calc(100vw-1rem)]"
        >
          <div className="flex max-h-[calc(var(--available-height)-2px)] flex-col">
            <ThemeChoices />
            <div className="mt-2 shrink-0 border-t border-foreground/10 p-1.5">
              <Link
                to="/settings/appearance"
                onClick={() => {
                  setOpen(false);
                  onNavigate();
                }}
                className="flex min-h-8 items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-foreground/80 outline-none hover:bg-foreground/6 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11"
              >
                <SlidersHorizontalIcon aria-hidden className="size-3.5" />
                {gt`Appearance settings…`}
                <ChevronRightIcon aria-hidden className="ms-auto size-3.5 rtl:rotate-180" />
              </Link>
            </div>
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}
