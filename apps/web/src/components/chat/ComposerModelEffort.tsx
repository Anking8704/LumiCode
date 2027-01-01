import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  isReasoningControl,
  selectableProviderOptionChoices,
  serviceTierSpeed,
} from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionDescriptor, RuntimeMode } from "@t3tools/contracts";
import type { EffortDisplay } from "@t3tools/contracts/settings";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import { mSource, msg, useGT, useMessages } from "gt-react";
import { ChevronRightIcon, ChevronUpIcon, WorkflowIcon, ZapIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, use, useRef, useState } from "react";

import type { MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { UltrafastIcon } from "../Icons";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Switch } from "../ui/switch";
import type { ComposerControlSize } from "./ComposerControl";
import { ComposerPermissionsSection, type RuntimeModeOption } from "./ComposerFooterControls";
import { composerFloatingLayerProps, focusCheckedPermission } from "./composerEventScope";
import { EffortSlider } from "./EffortSlider";
import { effortChoices, effortSliderChoices } from "./composerEffort";
import { EffortGlyph, FastBolt, resolveEffortGlyph } from "./EffortGlyph";
import { DockedPickerContext } from "./ProviderModelPicker";
import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  ULTRATHINK_IN_BODY_NOTE,
  useTraitsSelection,
} from "./TraitsPicker";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;
type BooleanDescriptor = Extract<ProviderOptionDescriptor, { type: "boolean" }>;

function modelControls(
  selects: ReadonlyArray<SelectDescriptor>,
  toggles: ReadonlyArray<BooleanDescriptor>,
) {
  return {
    reasoning: selects.find(isReasoningControl) ?? toggles.find(isReasoningControl),
    speedSelect: selects.find((descriptor) => descriptor.id === "serviceTier"),
    fastToggle: toggles.find((descriptor) => descriptor.id === "fastMode"),
    ultracodeToggle: toggles.find((descriptor) => descriptor.id === "ultracode"),
    options: [
      ...selects.filter(
        (descriptor) => descriptor.id !== "serviceTier" && !isReasoningControl(descriptor),
      ),
      ...toggles.filter(
        (descriptor) =>
          descriptor.id !== "fastMode" &&
          descriptor.id !== "ultracode" &&
          !isReasoningControl(descriptor),
      ),
    ],
  };
}

/**
 * What the model trigger shows after the model name: the effort word (or bars, per the
 * Appearance setting), a bolt for Fast, a workflow icon for Ultracode, and other traits such as a
 * context window.
 */
export function describeComposerEffort(
  traits: TraitsSelectionInput | null,
  effortDisplay: EffortDisplay,
  size: ComposerControlSize,
  resolve: MessageResolver = mSource,
  showSuffix = true,
): { suffix: ReactNode; detail: string | null; panel: ReactNode } {
  if (!traits) return { suffix: null, detail: null, panel: null };
  const visibility = getTraitsSectionVisibility({ ...traits, resolve });
  if (!visibility.hasAnyControls) return { suffix: null, detail: null, panel: null };
  const modelSelection =
    traits.instanceId && traits.model
      ? { instanceId: traits.instanceId, model: traits.model, options: traits.modelOptions ?? [] }
      : null;
  const primary = visibility.primarySelectDescriptor;
  const display = buildTraitsTriggerDisplay(
    {
      descriptors: visibility.descriptors,
      primarySelectDescriptorId: primary?.id ?? null,
      ultrathinkPromptControlled: visibility.ultrathinkPromptControlled,
      modelSelection,
      reportedModelSelection: traits.reportedModelSelection,
    },
    resolve,
  );
  const { reasoning } = modelControls(visibility.selectDescriptors, visibility.booleanDescriptors);
  const ultrathink = visibility.ultrathinkPromptControlled && reasoning === primary;
  const value =
    reasoning?.type === "select"
      ? getDescriptorStringValue(reasoning, modelSelection, traits.reportedModelSelection)
      : null;
  const glyph =
    reasoning?.type === "select"
      ? resolveEffortGlyph(reasoning, ultrathink ? "ultrathink" : value)
      : null;
  const choices = reasoning
    ? effortSliderChoices(
        effortChoices(reasoning, value, {
          on: resolve(msg({ context: "option state" })`On`),
          off: resolve(msg({ context: "option state" })`Off`),
        }),
      )
    : [];
  const catalog = visibility.caps.optionDescriptors?.find((item) => item.id === reasoning?.id);
  const defaultChoice =
    choices.find((choice) => choice.isDefault) ??
    choices.find((choice) => choice.value === catalog?.currentValue) ??
    choices[0];
  const current = choices.find((choice) => choice.selected) ?? defaultChoice;
  const word = ultrathink
    ? "Ultrathink"
    : glyph
      ? (glyph.special ?? (effortDisplay === "label" ? glyph.label : null))
      : (current?.label ??
        (reasoning &&
          getProviderOptionCurrentLabel(reasoning, modelSelection, traits.reportedModelSelection)));
  const panel =
    reasoning && current && defaultChoice && !visibility.modelIsUnavailable ? (
      <ComposerEffortPanel
        key={traits.instanceId + ":" + traits.model + ":" + reasoning.id}
        traits={traits}
        descriptor={reasoning}
        choices={choices}
        current={current}
        defaultChoice={defaultChoice}
      />
    ) : null;
  // Agent options such as modes live in the picker; the trigger adds only the context window.
  const contextWindow =
    visibility.contextWindowDescriptor &&
    getProviderOptionCurrentLabel(
      visibility.contextWindowDescriptor,
      modelSelection,
      traits.reportedModelSelection,
    );
  if (!word && !glyph && !display.speedIcon && !display.ultracode && !contextWindow)
    return { suffix: null, detail: display.label, panel };
  return {
    panel,
    detail: display.label,
    suffix: (
      <span
        className={cn(
          "flex min-w-0 shrink-0 items-center overflow-hidden text-muted-foreground group-hover/model-trigger:text-foreground group-data-pressed/model-trigger:text-foreground group-data-popup-open/model-trigger:text-foreground",
          !showSuffix && "invisible w-0",
        )}
        data-composer-model-traits=""
        aria-hidden
      >
        <span className="flex w-max shrink-0 items-center gap-1">
          {word ? (
            <span className="min-w-0 truncate" data-effort-tier={current?.level}>
              <span
                data-composer-control-label
                className="block max-w-28 truncate"
                key={current?.level}
              >
                {word}
              </span>
            </span>
          ) : glyph ? (
            <EffortGlyph count={glyph.count} filled={glyph.filled} size={size} />
          ) : null}
          {display.speedIcon ? <FastBolt ultra={display.speedIcon === "ultrafast"} /> : null}
          {display.ultracode ? (
            <WorkflowIcon aria-hidden="true" data-composer-control-icon className="size-3" />
          ) : null}
          {contextWindow ? (
            <span
              // A label, so icon-only footers drop it; compacted rows drop it before the model.
              data-composer-control-label
              data-composer-secondary-trait
              className="hidden max-w-24 truncate text-xs @min-[32rem]/composer-actions:inline"
            >
              {contextWindow}
            </span>
          ) : null}
        </span>
      </span>
    ),
  };
}

const OPTION_ROW =
  "flex h-7 w-full shrink-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-xs text-foreground outline-none hover:bg-foreground/[0.07] focus-visible:bg-foreground/[0.07] disabled:cursor-not-allowed disabled:opacity-64";

function moveBetweenRows(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  // An option's side menu is a React child here, but it moves through its own items.
  if (!event.currentTarget.contains(event.target as Node)) return;
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-model-option]:not(:disabled)"),
  );
  const index = rows.findIndex((row) => row === event.currentTarget.ownerDocument.activeElement);
  const next =
    rows[Math.min(rows.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))];
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
  next.scrollIntoView({ block: "nearest" });
}

type TraitsSelection = ReturnType<typeof useTraitsSelection>;

function pickEffort(
  traits: TraitsSelection,
  descriptor: ProviderOptionDescriptor,
  value: boolean | string,
) {
  if (typeof value === "boolean") traits.changeBoolean(descriptor.id, value);
  else if (descriptor.type === "select") traits.changeSelect(descriptor, value);
}

type SliderChoices = ReturnType<typeof effortSliderChoices>;

function ComposerEffortPanel(props: {
  traits: TraitsSelectionInput;
  descriptor: ProviderOptionDescriptor;
  choices: SliderChoices;
  current: SliderChoices[number];
  defaultChoice: SliderChoices[number];
}) {
  const traits = useTraitsSelection(props.traits);
  const { descriptor, choices, current, defaultChoice } = props;
  const messages = useMessages();
  const picker = use(DockedPickerContext);
  const primary = descriptor.id === traits.primarySelectDescriptor?.id;
  const locked = primary && traits.ultrathinkInBodyText;
  const displayLabel = primary && traits.ultrathinkPromptControlled ? "Ultrathink" : current.label;
  return (
    <EffortSlider
      label={descriptor.label}
      modelLabel={picker.modelLabel}
      choices={choices}
      current={current}
      displayLabel={displayLabel}
      defaultChoice={defaultChoice}
      speedControl={<EffortSpeedButton traits={traits} />}
      disabled={locked || choices.length < 2}
      hint={locked ? messages(ULTRATHINK_IN_BODY_NOTE) : undefined}
      onShowModels={picker.showModels}
      onClose={picker.close}
      onPick={(value) => pickEffort(traits, descriptor, value)}
    />
  );
}

function OptionRowText(props: { label: string; value: string }) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{props.label}</span>
      <span className="max-w-[56%] truncate">{props.value}</span>
    </>
  );
}

function OptionMenuRow(props: {
  descriptor: SelectDescriptor;
  traits: TraitsSelection;
  tabStop: boolean;
}) {
  const gt = useGT();
  const { descriptor, traits } = props;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const choices = selectableProviderOptionChoices(descriptor);
  const value = traits.selectValue(descriptor);
  const current = choices.find((choice) => choice.id === value)?.label ?? "";
  return (
    <Menu
      open={open}
      // A modal menu would cover the picker, so the next click there would only close it.
      modal={false}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) return;
        const checked = popupRef.current?.querySelector<HTMLElement>(
          '[role="menuitemradio"][aria-checked="true"]',
        );
        checked?.focus({ preventScroll: true });
        checked?.scrollIntoView({ block: "nearest" });
      }}
    >
      {/* No hover opening: an opened menu takes focus, which would steal typing from search. */}
      <MenuTrigger
        render={
          <button
            ref={triggerRef}
            type="button"
            data-model-option
            tabIndex={props.tabStop ? 0 : -1}
            aria-label={`${descriptor.label}: ${current}`}
            className={cn(OPTION_ROW, "data-popup-open:bg-foreground/[0.09]")}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight") return;
              event.preventDefault();
              event.stopPropagation();
              setOpen(true);
            }}
          />
        }
      >
        <OptionRowText label={descriptor.label} value={current} />
        <ChevronRightIcon
          aria-hidden="true"
          className="-me-1 size-3.5 shrink-0 text-muted-foreground"
        />
      </MenuTrigger>
      <MenuPopup
        ref={popupRef}
        side="right"
        align="start"
        sideOffset={6}
        collisionAvoidance={{ fallbackAxisSide: "end" }}
        className="max-w-72"
        data-model-picker-option-menu
        {...composerFloatingLayerProps}
        onBlur={(event) => {
          // Base UI skips focus-out dismissal when a shortcut moves focus programmatically.
          // Check the positioner, not the popup, so Tab through its focus guards still works.
          const container = event.currentTarget.parentElement ?? event.currentTarget;
          if (
            event.relatedTarget instanceof Node &&
            !container.contains(event.relatedTarget) &&
            !triggerRef.current?.contains(event.relatedTarget)
          ) {
            setOpen(false);
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft") return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }}
      >
        <MenuRadioGroup
          aria-label={descriptor.label}
          value={value}
          onValueChange={(next: string) => {
            if (next !== value) traits.changeSelect(descriptor, next);
          }}
        >
          {choices.map((choice) => (
            <MenuRadioItem key={choice.id} value={choice.id} closeOnClick>
              <span className="flex items-center gap-3">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{choice.label}</span>
                  {choice.description ? (
                    <span className="line-clamp-2 text-muted-foreground text-xs">
                      {choice.description}
                    </span>
                  ) : null}
                </span>
                {choice.isDefault ? (
                  <span className="text-muted-foreground/70 text-xs">
                    {gt({ context: "marks the default option" })`Default`}
                  </span>
                ) : null}
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** A two-state option toggles in place; a menu would add a click for nothing. */
function OptionSwitchRow(props: {
  descriptor: BooleanDescriptor;
  traits: TraitsSelection;
  tabStop: boolean;
}) {
  const gt = useGT();
  const { descriptor, traits } = props;
  const checked = descriptor.currentValue === true;
  return (
    <label className={cn(OPTION_ROW, "has-focus-visible:bg-foreground/[0.09]")}>
      <OptionRowText
        label={descriptor.label}
        value={checked ? gt({ context: "option state" })`On` : gt({ context: "option state" })`Off`}
      />
      <Switch
        size="sm"
        checked={checked}
        onCheckedChange={(next) => traits.changeBoolean(descriptor.id, next)}
        aria-label={descriptor.label}
        data-model-option
        tabIndex={props.tabStop ? 0 : -1}
      />
    </label>
  );
}

export function ComposerModelOptions({ traits: input }: { traits: TraitsSelectionInput }) {
  const traits = useTraitsSelection(input);
  const { options } = modelControls(traits.selectDescriptors, traits.booleanDescriptors);
  if (traits.modelIsUnavailable || !options.length) return null;
  return (
    <div
      data-model-picker-options=""
      className="flex max-h-24 shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-contain border-t border-border/60 px-2 py-1"
      onKeyDownCapture={moveBetweenRows}
    >
      {options.map((descriptor, index) =>
        descriptor.type === "boolean" ? (
          <OptionSwitchRow
            key={descriptor.id}
            descriptor={descriptor}
            traits={traits}
            tabStop={index === 0}
          />
        ) : (
          <OptionMenuRow
            key={descriptor.id}
            descriptor={descriptor}
            traits={traits}
            tabStop={index === 0}
          />
        ),
      )}
    </div>
  );
}

function useSpeedOptions(traits: TraitsSelection) {
  const gt = useGT();
  const { speedSelect, fastToggle } = modelControls(
    traits.selectDescriptors,
    traits.booleanDescriptors,
  );
  const choices = speedSelect ? selectableProviderOptionChoices(speedSelect) : [];
  if (speedSelect && (choices.length >= 2 || !fastToggle)) {
    const current = traits.selectValue(speedSelect);
    return {
      label: speedSelect.label,
      options: choices.map((option) => ({
        id: option.id,
        checked: option.id === current,
        speed: serviceTierSpeed(option),
        label: option.label,
        description: option.description,
        onPick: () => traits.changeSelect(speedSelect, option.id),
      })),
    };
  }
  if (!fastToggle) return null;
  return {
    label: fastToggle.label,
    options: [false, true].map((value) => ({
      id: String(value),
      checked: (fastToggle.currentValue === true) === value,
      speed: value ? ("fast" as const) : null,
      label: value
        ? gt({ context: "response speed" })`Fast`
        : gt({ context: "response speed" })`Standard`,
      onPick: () => traits.changeBoolean(fastToggle.id, value),
    })),
  };
}

function EffortSpeedButton({ traits }: { traits: TraitsSelection }) {
  const gt = useGT();
  const options = useSpeedOptions(traits)?.options;
  if (!options || options.length < 2) {
    return <span aria-hidden="true" className="size-8 sm:size-7" />;
  }
  const index = Math.max(
    0,
    options.findIndex((option) => option.checked),
  );
  const current = options[index]!;
  const next = options[(index + 1) % options.length]!;
  const SpeedIcon = current.speed === "ultrafast" ? UltrafastIcon : ZapIcon;
  const label = gt`Speed: ${{ current: current.label }}. Switch to ${{ next: next.label }}`;
  return (
    <Tooltip>
      <TooltipTrigger
        closeOnClick={false}
        render={
          <Button
            variant={current.speed ? "warning-outline" : "ghost-muted"}
            size="icon-sm-pill"
            aria-label={label}
            aria-pressed={current.speed !== null}
            onClick={next.onPick}
          />
        }
      >
        <SpeedIcon aria-hidden="true" className={current.speed ? "fill-current" : undefined} />
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

function ExtraControls({ traits: input }: { traits: TraitsSelectionInput }) {
  const traits = useTraitsSelection(input);
  const { reasoning, speedSelect, fastToggle, ultracodeToggle } = modelControls(
    traits.selectDescriptors,
    traits.booleanDescriptors,
  );
  if (traits.modelIsUnavailable) return null;
  return (
    <>
      {!reasoning && (speedSelect || fastToggle) ? <EffortSpeedButton traits={traits} /> : null}
      {ultracodeToggle ? (
        <button
          type="button"
          aria-pressed={ultracodeToggle.currentValue === true}
          className="flex h-7 min-w-0 items-center gap-1 rounded-lg px-2 text-xs hover:bg-foreground/5 aria-pressed:bg-foreground/10"
          onClick={() =>
            traits.changeBoolean(ultracodeToggle.id, ultracodeToggle.currentValue !== true)
          }
        >
          <WorkflowIcon aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{ultracodeToggle.label}</span>
        </button>
      ) : null}
    </>
  );
}

/** Permissions change rarely, so the footer names the mode and nests the choice in a menu. */
function PermissionsMenu(props: {
  runtimeMode: RuntimeMode;
  options: ReadonlyArray<RuntimeModeOption>;
  onChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const current = props.options.find((option) => option.mode === props.runtimeMode);
  if (!current) return null;
  const CurrentIcon = current.icon;
  return (
    <Menu
      open={menuOpen}
      onOpenChange={setMenuOpen}
      onOpenChangeComplete={(open) => {
        if (open) focusCheckedPermission(triggerRef.current);
      }}
    >
      <MenuTrigger
        render={
          <button
            ref={triggerRef}
            type="button"
            data-composer-permissions-trigger
            aria-label={gt`Permissions: ${{ mode: current.label }}`}
            className="ms-auto flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-muted-foreground text-xs outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-foreground/[0.09] data-popup-open:text-foreground"
          />
        }
      >
        <CurrentIcon aria-hidden="true" className="size-3.5" />
        <span className="truncate">{current.label}</span>
        <ChevronUpIcon aria-hidden="true" className="size-3" />
      </MenuTrigger>
      <MenuPopup
        side="top"
        align="end"
        {...composerFloatingLayerProps}
        onBlur={(event) => {
          // Base UI skips focus-out dismissal when focus returns to the pre-open trigger.
          if (
            event.relatedTarget instanceof Node &&
            !event.currentTarget.contains(event.relatedTarget) &&
            !triggerRef.current?.contains(event.relatedTarget)
          ) {
            setMenuOpen(false);
          }
        }}
        onKeyDown={(event) => {
          const modified = event.shiftKey || event.altKey || event.ctrlKey || event.metaKey;
          if (event.key !== "Tab" || modified) return;
          // Tab past the last footer item hits the popover's guard and focuses its trigger.
          event.preventDefault();
          setMenuOpen(false);
          triggerRef.current?.focus();
        }}
      >
        <ComposerPermissionsSection
          runtimeMode={props.runtimeMode}
          runtimeModeOptions={props.options}
          onRuntimeModeChange={props.onChange}
        />
      </MenuPopup>
    </Menu>
  );
}

export function ComposerPickerFooter(props: {
  traits: TraitsSelectionInput | null;
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  return (
    <>
      {props.traits ? <ComposerModelOptions traits={props.traits} /> : null}
      <div className="flex shrink-0 items-center gap-1 border-t border-border/60 px-2 py-1.5">
        {props.traits ? <ExtraControls traits={props.traits} /> : null}
        <PermissionsMenu
          runtimeMode={props.runtimeMode}
          options={props.runtimeModeOptions}
          onChange={props.onRuntimeModeChange}
        />
      </div>
    </>
  );
}
