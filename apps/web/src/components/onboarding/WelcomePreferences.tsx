import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type EnvironmentId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { pickModelSelection } from "@t3tools/shared/model";
import { getLocale, msg, setLocale, useGT, useMessages } from "gt-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { CheckIcon, TerminalIcon } from "lucide-react";
import { BUILT_IN_THEMES, getThemeColorsForAppearance } from "@t3tools/shared/themePalettes";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { refreshTheme, useTheme } from "../../hooks/useTheme";
import { resolveWebLocaleSelection } from "../../i18n/locales";
import {
  applyThemePalette,
  getThemeDefinition,
  resolveThemeHalf,
  type ThemePreferenceMode,
} from "../../themePalette";
import { T3AppIcon } from "../T3AppIcon";
import { APPEARANCE_OPTIONS, notifyThemeSaveFailure } from "../settings/useThemeCards";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useManagedPolicy } from "../../state/managedPolicy";
import { useEnvironmentScope } from "../../state/session";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { resolveDefaultModelSettingsPresentation } from "../settings/ProjectDefaultsSettings.logic";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Button, InlineButton } from "../ui/button";
import { WelcomeLanguageSelect } from "./WelcomeLanguageSelect";

export type WelcomeStep = "language" | "model" | "subagents" | "tour";

export const WELCOME_STEPS = [
  { id: "language", label: msg("Language and appearance") },
  { id: "model", label: msg("AI engines") },
  { id: "subagents", label: msg("Team and projects") },
  { id: "tour", label: msg("Key features") },
] as const;

export function WelcomeProgress({
  step,
  disabled,
  onSkip,
  onStep,
  replay,
}: {
  readonly step: WelcomeStep;
  readonly disabled: boolean;
  readonly onSkip: () => void;
  readonly onStep: (step: WelcomeStep) => void;
  readonly replay: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const current = WELCOME_STEPS.findIndex((item) => item.id === step);
  return (
    <nav
      aria-label={gt`Setup progress`}
      className="mb-4 flex flex-wrap items-center justify-end gap-x-2 gap-y-1 border-b border-foreground/10 pb-2 @lg:mb-6 @lg:gap-x-4 @lg:pb-4 @xl:mb-8"
    >
      <ol className="@container/steps flex min-w-36 flex-1 items-center">
        {WELCOME_STEPS.map(({ id, label }, index) => {
          const done = index < current;
          const active = step === id;
          const content = (
            <>
              <span
                aria-hidden
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums",
                  active
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : done
                      ? "bg-primary/12 text-primary group-hover:bg-primary/20"
                      : "bg-foreground/6 text-foreground/75",
                )}
              >
                {done ? <CheckIcon className="size-3.5" strokeWidth={2.5} /> : index + 1}
              </span>
              <span
                className={cn(
                  "sr-only text-balance",
                  active ? "@min-[13rem]/steps:not-sr-only" : "@min-[30rem]/steps:not-sr-only",
                )}
              >
                {m(label)}
              </span>
            </>
          );
          return (
            <li
              key={id}
              aria-current={active ? "step" : undefined}
              className={cn(
                "flex min-w-min items-center text-xs font-medium",
                index !== 0 && "grow",
                active ? "text-foreground" : "text-foreground/75",
              )}
            >
              {index !== 0 && (
                <span
                  aria-hidden
                  className={cn(
                    "mx-1.5 h-px min-w-1 grow @xl/steps:mx-2.5",
                    index <= current ? "bg-primary/50" : "bg-foreground/16",
                  )}
                />
              )}
              {done ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onStep(id)}
                  className="group flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full text-start outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default pointer-coarse:min-h-11"
                >
                  {content}
                </button>
              ) : (
                <span className="flex min-h-9 items-center gap-1.5">{content}</span>
              )}
            </li>
          );
        })}
      </ol>
      <Button variant="ghost" size="sm-touch" disabled={disabled} onClick={onSkip}>
        {replay ? gt`Exit tour` : gt`Skip setup`}
      </Button>
    </nav>
  );
}

const themes = [
  { id: "frostveil", name: msg("Frostveil") },
  { id: "sakura-mist", name: msg("Sakura Mist") },
  { id: "rinko-nocturne", name: msg("Rinko Nocturne") },
  { id: "cyber-terminal", name: msg("Cyber Terminal") },
].flatMap(({ id, name }) => {
  const theme = BUILT_IN_THEMES.find((item) => item.id === id);
  return theme ? [{ theme, name }] : [];
});

// Preview only the rendered palette and catalog. Leaving the route restores the saved choices,
// including mixed light/dark themes, without writing the client's preferences.
export function useWelcomeAppearance(replay: boolean) {
  const saved = useTheme();
  const [language, setLanguage] = useState<string>();
  const [theme, setTheme] = useState<string>();
  const [mode, setMode] = useState<ThemePreferenceMode>();
  const systemDark = useMediaQuery("(prefers-color-scheme: dark)");
  const appearanceMode = mode ?? saved.appearanceMode;
  const resolvedTheme =
    mode === undefined
      ? saved.resolvedTheme
      : mode === "system"
        ? systemDark
          ? "dark"
          : "light"
        : mode;
  const palette = theme ?? resolveThemeHalf(saved.theme, saved.themeHalves, resolvedTheme);
  const previewing = replay && (theme !== undefined || mode !== undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- paint a temporary palette on the document while replay is open
  useLayoutEffect(() => {
    if (!previewing) return;
    applyThemePalette(palette, resolvedTheme);
    document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
  }, [previewing, palette, resolvedTheme]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restore the stored palette on exit, not between preview selections
  useLayoutEffect(() => {
    if (previewing) return () => refreshTheme();
  }, [previewing]);
  const [initialLocale] = useState(() => getLocale());
  const previewLanguage = replay && language !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- GT owns the current catalog outside React
  useEffect(() => {
    if (!previewLanguage) return;
    return () => {
      void setLocale(initialLocale);
    };
  }, [previewLanguage, initialLocale]);
  return {
    activeId: getThemeDefinition(palette)?.id,
    appearanceMode,
    resolvedTheme,
    setTheme: (id: string) => {
      if (!replay) return saved.setTheme(id);
      setTheme(id);
      return true;
    },
    setAppearanceMode: (next: ThemePreferenceMode) => {
      if (!replay) return saved.setAppearanceMode(next);
      setMode(next);
      return true;
    },
    language,
    onPreview: replay
      ? (next: string) => {
          setLanguage(next);
          const selection = resolveWebLocaleSelection(
            next,
            navigator.languages,
            window.desktopBridge?.getPreferredSystemLanguages(),
          );
          void setLocale(selection.catalogLocale);
        }
      : undefined,
  };
}

export function WelcomeLanguage({
  appearance,
}: {
  readonly appearance: ReturnType<typeof useWelcomeAppearance>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { activeId, resolvedTheme, appearanceMode, setTheme, setAppearanceMode } = appearance;
  return (
    <div className="motion-safe:animate-step-in">
      <div className="mb-5 flex items-center gap-2.5 @xs:gap-4 @lg:mb-7 @xl:mb-9">
        <T3AppIcon className="size-10 @xs:size-12 @lg:size-16" />
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-balance @xs:text-2xl @lg:text-3xl">{gt`Welcome to LumiCode`}</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-pretty text-foreground/75">
            {gt`Work with multiple AI models in one place to write, test and review code.`}
          </p>
        </div>
      </div>
      <div className="grid gap-3 @lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] @lg:gap-8">
        <div>
          <h2 className="mb-1.5 text-sm font-medium @lg:mb-2.5">{gt`Interface language`}</h2>
          <WelcomeLanguageSelect preview={appearance.language} onPreview={appearance.onPreview} />
        </div>
        <div>
          <h2 className="mb-1.5 text-sm font-medium @lg:mb-2.5">{gt`Appearance mode`}</h2>
          <div
            role="group"
            aria-label={gt`Appearance mode`}
            className="grid grid-cols-3 gap-0.5 rounded-xl bg-foreground/7 p-0.5"
          >
            {APPEARANCE_OPTIONS.map(({ mode, label, icon: Icon }) => (
              <button
                key={mode}
                type="button"
                aria-pressed={appearanceMode === mode}
                className="flex min-h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-1.5 text-xs font-medium text-foreground/75 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-safe:transition-colors aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm pointer-coarse:min-h-10"
                onClick={() => {
                  if (!setAppearanceMode(mode)) notifyThemeSaveFailure(m);
                }}
              >
                <Icon aria-hidden className="size-3.5 shrink-0" />
                <span className="wrap-anywhere">{m(label)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <h2 className="mt-4 mb-2 text-sm font-medium @lg:mt-6 @lg:mb-3">{gt`Theme`}</h2>
      <div
        role="group"
        aria-label={gt`Change theme`}
        className="grid grid-cols-2 gap-3 @xl:grid-cols-4 @2xl:gap-4"
      >
        {themes.map(({ theme: definition, name }) => {
          const { id, label } = definition;
          const active = activeId === id;
          const colors =
            getThemeColorsForAppearance(definition, resolvedTheme) ?? definition.colors;
          const title = m(name);
          return (
            <button
              type="button"
              key={id}
              aria-pressed={active}
              className="group relative flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl bg-card/80 text-start shadow-sm outline-none after:pointer-events-none after:absolute after:inset-0 after:rounded-xl after:ring-1 after:ring-inset after:ring-foreground/12 hover:after:ring-primary/65 focus-visible:after:outline-2 focus-visible:after:-outline-offset-4 focus-visible:after:outline-ring motion-safe:transition-[translate,box-shadow] motion-safe:duration-200 motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0 aria-pressed:after:ring-2 aria-pressed:after:ring-primary"
              onClick={() => {
                if (!active && !setTheme(id)) notifyThemeSaveFailure(m);
              }}
            >
              <span
                className="relative block aspect-[2.05] w-full overflow-hidden @xl:aspect-[1.65]"
                aria-hidden
                style={{ backgroundColor: colors.canvas }}
              >
                {id === "cyber-terminal" ? (
                  <span
                    className="flex size-full items-center justify-center gap-1.5 font-mono text-base font-semibold"
                    style={{
                      color: colors.accent,
                      backgroundImage: `radial-gradient(ellipse at 18% 24%, ${colors.accent}30, transparent 76%), linear-gradient(135deg, ${colors.canvas}, ${colors.messageSurface})`,
                    }}
                  >
                    <TerminalIcon className="size-5" />
                    <code>lumi</code>
                  </span>
                ) : (
                  <img
                    className="size-full object-cover object-[65%_30%] motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.03]"
                    alt=""
                    draggable={false}
                    src={`${import.meta.env.BASE_URL}wallpapers/${id}${resolvedTheme === "light" ? "-day" : ""}.jpg`}
                  />
                )}
              </span>
              {active && (
                <span
                  aria-hidden
                  className="absolute end-2 top-2 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm ring-1 ring-background/80"
                >
                  <CheckIcon className="size-3.5" strokeWidth={3} />
                </span>
              )}
              <span className="flex w-full grow items-center justify-between gap-1 px-2.5 py-2 @xl:py-2.5 @2xl:px-3">
                <span className="min-w-0">
                  <span className="block text-sm font-medium wrap-anywhere">{title}</span>
                  {title !== label && (
                    <span className="mt-0.5 block text-xs text-foreground/70" lang="en">
                      {label}
                    </span>
                  )}
                </span>
                <span aria-hidden className="hidden shrink-0 -space-x-1 @2xl:flex">
                  {(["accentSurface", "messageAction", "accent"] as const).map((role) => (
                    <span
                      key={role}
                      className="size-2.5 rounded-full ring-1 ring-card"
                      style={{ backgroundColor: colors[role] }}
                    />
                  ))}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function WelcomeDefaultModel({
  environmentId,
  providers,
  saving,
  readOnly,
  onSavingChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly saving: boolean;
  readonly readOnly: boolean;
  readonly onSavingChange: (saving: boolean) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const update = useUpdateEnvironmentSettings(environmentId);
  const policy = useManagedPolicy(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const locked = policy !== undefined && isManagedSettingPath(policy, "defaultModelSelection");
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const { selection, providerNote } = resolveDefaultModelSettingsPresentation(
    { entries, providers, settings, projectId: null },
    messages,
  );
  const options = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
  );
  const firstAvailable = entries.find((entry) =>
    options.get(entry.instanceId)?.some((option) => !option.isUnavailable),
  );
  const save = (value: ModelSelection | null) => {
    if (readOnly || !canWrite || locked || saving) return;
    onSavingChange(true);
    const done = () => onSavingChange(false);
    update({ defaultModelSelection: value }, { onSaved: done, onFailed: done });
  };
  const active = entries.find((entry) => entry.instanceId === selection?.instanceId);
  const hint = locked
    ? gt`Your organization manages the default model.`
    : !canWrite
      ? gt`This connection cannot change the default model.`
      : providers.length === 0
        ? gt`Connect a provider above to choose a model, or continue and set it up later.`
        : !firstAvailable
          ? gt`No models are available yet. You can choose one later in Settings.`
          : (providerNote ??
            (settings.defaultModelSelection === null
              ? gt`LumiCode chooses a model automatically for new threads.`
              : gt`Default model for new threads. Projects can override it.`));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3" aria-busy={saving}>
      <div className="min-w-0 flex-[1_1_14rem]">
        {active && <p className="text-sm font-medium wrap-anywhere">{active.displayName}</p>}
        <p className="mt-1 text-sm text-muted-foreground" role="status">
          {saving ? gt`Saving…` : hint}
        </p>
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        {firstAvailable ? (
          <ProviderModelPicker
            environmentId={environmentId}
            activeInstanceId={selection?.instanceId ?? firstAvailable.instanceId}
            model={selection?.model ?? ""}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={options}
            triggerClassName={cn(SETTINGS_PICKER_TRIGGER_CLASSNAME, "max-w-full shrink")}
            triggerAriaLabel={gt`Choose a provider and model`}
            disabled={readOnly || saving || !canWrite || locked}
            onInstanceModelChange={(instanceId, model) =>
              save(pickModelSelection(selection, instanceId, model))
            }
          />
        ) : null}
        {!readOnly && canWrite && !locked && settings.defaultModelSelection !== null ? (
          <InlineButton tone="muted" disabled={saving} onClick={() => save(null)}>
            {gt`Use automatic selection`}
          </InlineButton>
        ) : null}
      </div>
    </div>
  );
}
