import { useGT } from "gt-react";
import { ChevronRightIcon, InfinityIcon, RotateCcwIcon } from "lucide-react";
import { type PointerEvent, type ReactNode, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { registerModelPickerContent } from "../../modelPickerVisibility";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { effortPosition, type effortSliderChoices } from "./composerEffort";

type Choice = ReturnType<typeof effortSliderChoices>[number];

function registerEffortPanel(element: HTMLDivElement | null) {
  if (element) return registerModelPickerContent(element.ownerDocument);
}

// Selecting a model may mount the slider after the popup has already taken focus.
function focusEffortTrack(element: HTMLDivElement | null) {
  element?.focus({ preventScroll: true });
}

function useEffortHint(choice: Choice) {
  const gt = useGT();
  switch (choice.id.toLowerCase()) {
    case "extra high":
    case "xhigh":
    case "max":
    case "ultra":
    case "persistent":
      return gt`Uses your quota faster`;
    case "false":
    case "off":
    case "none":
      return gt`Reasoning off`;
    case "minimal":
    case "low":
      return gt`Faster responses`;
    case "medium":
      return gt`Balances speed and depth`;
    case "high":
    case "true":
      return gt`More thorough reasoning`;
    default:
      return choice.description || gt`Model-specific reasoning`;
  }
}

export function EffortSlider(props: {
  label: string;
  displayLabel: string;
  choices: readonly Choice[];
  current: Choice;
  defaultChoice: Choice;
  disabled: boolean;
  hint: string | undefined;
  modelLabel: string;
  onShowModels: () => void;
  onClose: () => void;
  speedControl: ReactNode;
  onPick: (value: string | boolean) => void;
}) {
  const { current, disabled } = props;
  // Unnamed provider levels can borrow the top tier's palette without being Persistent.
  const persistent = props.choices.find((item) => item.persistent);
  const choices = props.choices.filter((item) => item !== persistent);
  const previous = useRef<Choice["value"] | null>(null);
  const gt = useGT();
  const [drag, setDrag] = useState<ReturnType<typeof effortPosition> | null>(null);
  const activePointer = useRef<{ id: number; bounds: DOMRect } | null>(null);
  const path = useRef<HTMLDivElement>(null);
  const last = Math.max(0, choices.length - 1);
  const railDisabled = disabled || choices.length === 0;
  const infinite = current === persistent && drag === null;
  const index = drag?.index ?? (infinite ? last : Math.max(0, choices.indexOf(current)));
  const choice = drag ? choices[index]! : current;
  const hint = useEffortHint(choice);
  const description = props.hint ?? (choice.description || hint);
  const reset = gt`Reset to model default`;
  const fraction = drag?.fraction ?? index / Math.max(last, 1);

  function commit(next: Choice) {
    if (disabled) return;
    activePointer.current = null;
    setDrag(null);
    props.onPick(next.value);
    props.onClose();
  }
  function togglePersistent() {
    if (!persistent || disabled) return;
    if (infinite) {
      const ordinary =
        choices.find((item) => item.value === previous.current) ??
        (props.defaultChoice === persistent ? choices[last] : props.defaultChoice);
      if (ordinary) props.onPick(ordinary.value);
    } else {
      previous.current = current.value;
      props.onPick(persistent.value);
    }
  }
  function position(event: PointerEvent<HTMLDivElement>) {
    const { bounds } = activePointer.current!;
    return effortPosition(event.clientX - bounds.left, bounds.width, choices.length);
  }
  function cancel(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId !== activePointer.current?.id) return;
    activePointer.current = null;
    setDrag(null);
  }

  return (
    <div
      ref={registerEffortPanel}
      data-effort-popup
      data-effort-tier={choice.level}
      className="relative w-[18rem] max-w-[calc(100vw-1.25rem)] select-none px-3 pt-2.5 pb-3 motion-safe:animate-step-in"
    >
      <div className="grid grid-cols-[2rem_minmax(0,1fr)_2rem] items-start">
        {props.speedControl}
        <div className="min-w-0 text-center">
          <SharedTooltipTrigger
            label={description}
            render={
              <div
                data-effort-heading
                className="mx-auto w-fit max-w-full truncate font-semibold text-base leading-5"
              />
            }
          >
            {drag ? choice.label : props.displayLabel}
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={props.modelLabel}
            render={
              <button
                type="button"
                data-effort-model
                disabled={!!drag}
                onClick={props.onShowModels}
                className="mx-auto flex max-w-full cursor-pointer items-center justify-center gap-0.5 rounded-md px-1 text-foreground/70 text-sm leading-5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              />
            }
          >
            <span className="truncate">{drag ? description : props.modelLabel}</span>
            {!drag && <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />}
          </SharedTooltipTrigger>
        </div>
        <SharedTooltipTrigger
          label={reset}
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm-pill"
              aria-label={reset}
              disabled={disabled}
              onClick={() => commit(props.defaultChoice)}
            />
          }
        >
          <RotateCcwIcon aria-hidden="true" />
        </SharedTooltipTrigger>
      </div>
      <div className="mt-2.5 flex items-center gap-2.5">
        <div
          role="slider"
          aria-disabled={railDisabled}
          tabIndex={0}
          aria-label={props.label}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={index}
          aria-valuetext={drag ? choice.label : props.displayLabel}
          aria-description={description}
          ref={focusEffortTrack}
          data-effort-track
          data-dragging={drag !== null || undefined}
          className="relative h-8 min-w-0 flex-1 touch-none cursor-pointer aria-disabled:cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
          onPointerDown={(event) => {
            if (
              railDisabled ||
              !event.isPrimary ||
              event.button !== 0 ||
              activePointer.current !== null
            )
              return;
            event.currentTarget.setPointerCapture(event.pointerId);
            activePointer.current = {
              id: event.pointerId,
              bounds: path.current!.getBoundingClientRect(),
            };
            setDrag(position(event));
          }}
          onPointerMove={(event) => {
            if (event.pointerId === activePointer.current?.id) setDrag(position(event));
          }}
          onPointerUp={(event) => {
            if (event.pointerId !== activePointer.current?.id) return;
            commit(choices[position(event).index]!);
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing)
              return;
            if (activePointer.current !== null || railDisabled) return;
            let next: number;
            switch (event.key) {
              case "ArrowLeft":
              case "ArrowDown":
                next = Math.max(0, index - 1);
                break;
              case "ArrowRight":
              case "ArrowUp":
                next = Math.min(last, index + 1);
                break;
              case "Home":
                next = 0;
                break;
              case "End":
                next = last;
                break;
              case "Enter":
              case " ":
                next = index;
                break;
              default:
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Enter" || event.key === " ") props.onClose();
            else if (next !== index || infinite) props.onPick(choices[next]!.value);
          }}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 inset-y-0.5 overflow-hidden rounded-full"
            data-effort-rail
          >
            <div
              className={infinite ? "absolute inset-0" : "absolute inset-y-0 inset-x-4"}
              style={{ transform: `translateX(${fraction * 100}%)` }}
            >
              <div data-effort-fill className="absolute inset-y-0 right-full w-[calc(100%+1rem)]" />
            </div>
          </div>
          <div
            ref={path}
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 inset-x-4"
          >
            {choices.map((item, i) => (
              <span
                key={item.id}
                data-effort-tick=""
                className={cn(
                  "absolute top-1/2 size-1.25 -translate-x-1/2 -translate-y-1/2 rounded-full",
                  i / Math.max(last, 1) <= fraction && choice.level !== "off"
                    ? "bg-white/55"
                    : "bg-foreground/30",
                )}
                style={{ left: `${(i / Math.max(last, 1)) * 100}%` }}
              />
            ))}
            {!infinite && (
              <div
                className="absolute inset-0"
                style={{ transform: `translateX(${fraction * 100}%)` }}
              >
                <div
                  data-effort-thumb
                  className="absolute size-8 -translate-x-1/2 rounded-full bg-white"
                />
              </div>
            )}
          </div>
        </div>
        {persistent && (
          <SharedTooltipTrigger
            label={persistent.description || persistent.label}
            render={
              <button
                type="button"
                aria-label={persistent.label}
                aria-pressed={infinite}
                data-effort-thumb={infinite || undefined}
                onClick={togglePersistent}
                disabled={railDisabled}
                className="relative grid size-8 shrink-0 cursor-pointer place-items-center rounded-full bg-white text-black/65 shadow-sm outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-95 motion-reduce:transition-none"
              />
            }
          >
            <InfinityIcon aria-hidden="true" className="size-5" strokeWidth={1.65} />
          </SharedTooltipTrigger>
        )}
      </div>
    </div>
  );
}
