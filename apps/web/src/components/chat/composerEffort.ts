import { selectableProviderOptionChoices } from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionChoice, ProviderOptionDescriptor } from "@t3tools/contracts";

export function effortPosition(offset: number, width: number, count: number) {
  const fraction = Math.min(1, Math.max(0, offset / Math.max(1, width)));
  return { fraction, index: Math.round(fraction * (count - 1)) };
}

export function effortChoices(
  descriptor: ProviderOptionDescriptor,
  selectValue: string | null,
  states: { on: string; off: string },
) {
  const choices: ReadonlyArray<ProviderOptionChoice & { value: boolean | string }> =
    descriptor.type === "boolean"
      ? [true, false].map((value) => ({
          id: String(value),
          value,
          label: value ? states.on : states.off,
          description: descriptor.description,
        }))
      : selectableProviderOptionChoices(descriptor).map((option) => ({
          ...option,
          value: option.id,
        }));
  const current = descriptor.type === "boolean" ? descriptor.currentValue === true : selectValue;
  const selected = choices.findIndex((choice) => choice.value === current);
  // Prompt-only levels have no matching radio. Keep the first choice reachable.
  return choices.map((choice, index) => ({
    ...choice,
    selected: selected === index,
    tabStop: index === Math.max(0, selected),
  }));
}

const levels = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"] as const;

function namedLevel(value: string): (typeof levels)[number] | "off" | undefined {
  const name = value.toLowerCase().replace(/[\s_-]/g, "");
  if (["off", "none", "minimal", "false"].includes(name)) return "off";
  if (name === "on" || name === "true") return "high";
  if (name === "extrahigh") return "xhigh";
  return levels.find((level) => level === name);
}

export function effortSliderChoices(rows: ReturnType<typeof effortChoices>) {
  const choices = rows.map((row) => {
    const level = namedLevel(row.id) ?? namedLevel(row.label);
    return { ...row, level, persistent: level === "persistent" };
  });
  // Some providers list the strongest choice first. Keep the picker's order untouched.
  const start = choices[0]?.level;
  const end = choices.at(-1)?.level;
  if (
    start !== "off" &&
    (end === "off" || (start && end && levels.indexOf(start) > levels.indexOf(end)))
  ) {
    choices.reverse();
  }
  const first = choices.findIndex((choice) => choice.level !== "off");
  const span = Math.max(1, choices.length - first - 1);
  return choices.map((choice, index) => ({
    ...choice,
    level: choice.level ?? levels[Math.round(((index - first) / span) * (levels.length - 1))]!,
  }));
}
