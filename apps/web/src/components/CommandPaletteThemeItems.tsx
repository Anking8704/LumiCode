import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";
import {
  BotIcon,
  FocusIcon,
  GitCompareIcon,
  GlassWaterIcon,
  LayoutDashboardIcon,
  LayersIcon,
  MonitorIcon,
  PaletteIcon,
  SquareIcon,
  TerminalIcon,
} from "lucide-react";

import { updateClientSettings, useClientSettings } from "../hooks/useSettings";
import { useTheme } from "../hooks/useTheme";
import {
  applyWorkspaceLayoutPreset,
  toggleWorkspaceFocusMode,
  useWorkspaceFocusMode,
  type WorkspaceLayoutPreset,
} from "../lib/workspaceFocusMode";
import { getThemeDefinition } from "../themePalette";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";
import {
  APPEARANCE_OPTIONS,
  notifyThemeSaveFailure,
  useThemeCards,
} from "./settings/useThemeCards";
import { toggleThemeEditorForTheme } from "./settings/themeEditorStore";
import { ThemePreviewCircle } from "./settings/ThemePreviewCircles";

const GLASS_MATERIAL_OPTIONS = [
  { mode: "liquid", label: msg("Liquid Glass"), icon: GlassWaterIcon },
  { mode: "lite", label: msg("Lite"), icon: LayersIcon },
  { mode: "solid", label: msg("Solid"), icon: SquareIcon },
] as const;

export function useCommandPaletteThemeItems(
  input: { readonly activeThreadRef?: ScopedThreadRef | null | undefined } = {},
) {
  const activeThreadRef = input.activeThreadRef ?? null;
  const {
    theme,
    themeHalves,
    resolvedTheme,
    appearanceMode,
    setAppearanceMode,
    setTheme,
    setThemeHalf,
  } = useTheme();
  const themeCards = useThemeCards();
  const gt = useGT();
  const messages = useMessages();
  const focusMode = useWorkspaceFocusMode();
  const glassMaterial = useClientSettings((settings) => settings.glassMaterial);

  const changeThemeItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:change-theme",
    searchTerms: ["change theme", "appearance", "colors", "palette"],
    title: gt`Change theme`,
    icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <PaletteIcon className={ADDON_ICON_CLASS} />,
    shortcutCommand: "theme.select",
    groups: [
      {
        value: "themes",
        label: gt`Change theme`,
        items: themeCards.map(({ id, label, previews }) => ({
          kind: "action",
          value: id === null ? "theme:standard" : `theme:palette:${id}`,
          title: label,
          description:
            previews.length === 1
              ? previews[0]!.mode === "light"
                ? gt`For light mode`
                : gt`For dark mode`
              : undefined,
          searchTerms: [label, "theme", "appearance"],
          icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
          titleTrailingContent: (
            <span className="flex shrink-0 items-center gap-2">
              {(themeHalves?.[resolvedTheme] ?? getThemeDefinition(theme)?.id ?? null) === id ? (
                <span className="text-xs text-muted-foreground/70">
                  <T context="the theme or mode in use now">Current</T>
                </span>
              ) : null}
              <span className="flex items-center gap-1" aria-hidden>
                {previews.map((preview) => (
                  <ThemePreviewCircle
                    key={preview.mode}
                    colors={preview.colors}
                    mode={preview.mode}
                    className="size-3 border-0"
                  />
                ))}
              </span>
            </span>
          ),
          run: async () => {
            const saved =
              previews.length === 1 && id !== null
                ? setThemeHalf(previews[0]!.mode, id)
                : setTheme(id ?? appearanceMode);
            if (!saved) notifyThemeSaveFailure(messages);
          },
        })),
      },
    ],
  };

  const changeAppearanceItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:change-appearance",
    searchTerms: ["change appearance", "light", "dark", "system", "mode", "toggle"],
    title: gt`Change appearance`,
    icon: <MonitorIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <MonitorIcon className={ADDON_ICON_CLASS} />,
    shortcutCommand: "appearance.cycle",
    groups: [
      {
        value: "appearance",
        label: gt`Change appearance`,
        items: APPEARANCE_OPTIONS.map(({ mode, label, icon: Icon }) => ({
          kind: "action",
          value: `appearance:${mode}`,
          title: messages(label),
          searchTerms: [messages(label), label, "appearance", "mode"],
          icon: <Icon className={ITEM_ICON_CLASS} />,
          titleTrailingContent:
            appearanceMode === mode ? (
              <span className="text-xs text-muted-foreground/70">
                <T context="the theme or mode in use now">Current</T>
              </span>
            ) : undefined,
          run: async () => {
            if (!setAppearanceMode(mode)) notifyThemeSaveFailure(messages);
          },
        })),
      },
    ],
  };

  const themeEditorItem: CommandPaletteActionItem = {
    kind: "action",
    value: "action:theme-editor",
    searchTerms: ["theme", "appearance", "colors", "palette", "customize"],
    title: gt`Toggle theme editor`,
    icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
    shortcutCommand: "themeEditor.toggle",
    run: async () => {
      toggleThemeEditorForTheme({
        theme,
        themeHalves,
        initialAppearance: resolvedTheme,
      });
    },
  };

  const toggleFocusModeItem: CommandPaletteActionItem = {
    kind: "action",
    value: "action:toggle-focus-mode",
    searchTerms: ["toggle focus mode", "focus mode", "focus", "zen", "distraction", "专注"],
    title: gt`Toggle focus mode`,
    description: focusMode
      ? gt`Focus mode is on`
      : gt`Hide distractions and focus on the conversation`,
    checked: focusMode,
    icon: <FocusIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      toggleWorkspaceFocusMode(activeThreadRef);
    },
  };

  const changeGlassMaterialItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:change-glass-material",
    searchTerms: [
      "change glass material",
      "glass",
      "material",
      "liquid glass",
      "lite",
      "solid",
      "blur",
      "transparency",
    ],
    title: gt`Change glass material`,
    icon: <GlassWaterIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <GlassWaterIcon className={ADDON_ICON_CLASS} />,
    groups: [
      {
        value: "glass-material",
        label: gt`Change glass material`,
        items: GLASS_MATERIAL_OPTIONS.map(({ mode, label, icon: Icon }) => ({
          kind: "action",
          value: `glass-material:${mode}`,
          title: messages(label),
          searchTerms: [messages(label), label, "glass", "material", mode],
          icon: <Icon className={ITEM_ICON_CLASS} />,
          titleTrailingContent:
            glassMaterial === mode ? (
              <span className="text-xs text-muted-foreground/70">
                <T context="the glass material in use now">Current</T>
              </span>
            ) : undefined,
          run: async () => {
            await updateClientSettings({ glassMaterial: mode });
          },
        })),
      },
    ],
  };

  const workspaceLayoutOptions: ReadonlyArray<{
    readonly preset: WorkspaceLayoutPreset;
    readonly value: string;
    readonly title: string;
    readonly description: string;
    readonly searchTerms: ReadonlyArray<string>;
    readonly icon: ReactNode;
  }> = [
    {
      preset: "development",
      value: "workspace-layout:development",
      title: gt`Development`,
      description: gt`Exit focus mode and use the standard workspace`,
      searchTerms: ["development", "standard", "default", "daily"],
      icon: <TerminalIcon className={ITEM_ICON_CLASS} />,
    },
    {
      preset: "agents",
      value: "workspace-layout:agents",
      title: gt`Agent Deck`,
      description: gt`Open the subagents panel to monitor agents`,
      searchTerms: ["agent deck", "agents", "subagents", "monitor", "orchestration"],
      icon: <BotIcon className={ITEM_ICON_CLASS} />,
    },
    {
      preset: "review",
      value: "workspace-layout:review",
      title: gt`Code Review`,
      description: gt`Open the diff panel for code review`,
      searchTerms: ["code review", "review", "diff", "changes", "files"],
      icon: <GitCompareIcon className={ITEM_ICON_CLASS} />,
    },
  ];

  const workspaceLayoutItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:workspace-layout",
    searchTerms: [
      "workspace layout",
      "layout",
      "preset",
      "development",
      "agent deck",
      "code review",
      "subagents",
      "diff",
    ],
    title: gt`Workspace layout`,
    icon: <LayoutDashboardIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <LayoutDashboardIcon className={ADDON_ICON_CLASS} />,
    groups: [
      {
        value: "workspace-layout",
        label: gt`Workspace layout`,
        items: workspaceLayoutOptions.map(
          ({ preset, value, title, description, searchTerms, icon }) => ({
            kind: "action",
            value,
            title,
            description,
            searchTerms: [title, ...searchTerms],
            icon,
            run: async () => {
              applyWorkspaceLayoutPreset(preset, activeThreadRef);
            },
          }),
        ),
      },
    ],
  };

  return {
    changeThemeItem,
    changeAppearanceItem,
    themeEditorItem,
    toggleFocusModeItem,
    changeGlassMaterialItem,
    workspaceLayoutItem,
  };
}
