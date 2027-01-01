import { ModelSelection, ScopedProjectRef, type ProviderOptionDescriptor } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";

export const PLAYBOOK_ICONS = ["layers", "bug", "review", "design"] as const;
export const PLAYBOOK_COLORS = ["blue", "amber", "green", "rose"] as const;

export const Playbook = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  icon: Schema.Literals(PLAYBOOK_ICONS),
  color: Schema.Literals(PLAYBOOK_COLORS),
  project: Schema.NullOr(ScopedProjectRef),
  template: Schema.String,
  modelSelection: Schema.NullOr(ModelSelection),
  preferredEffort: Schema.optional(Schema.Literals(["medium", "high"])),
  roles: Schema.String,
  rules: Schema.String,
  checks: Schema.String,
});
export type Playbook = typeof Playbook.Type;
export const PlaybookLibrary = Schema.Array(Playbook);

export function blankPlaybook(id: string): Playbook {
  return {
    id, name: "", icon: "layers", color: "blue", project: null, template: "",
    modelSelection: null, roles: "", rules: "", checks: "",
  };
}

export function builtInPlaybooks(names: Record<"feature" | "bug" | "review" | "design", string>): Playbook[] {
  return [
    {
      ...blankPlaybook("feature"),
      name: names.feature,
      preferredEffort: "high",
      template: "Deliver {{goal}} on {{branch}}. Trace the request from the UI through the API and storage. Define acceptance cases, implement one complete path, then cover errors and backwards compatibility. Report changed behavior and remaining risks.",
      roles: "An implementation model owns the change. An independent reviewer should read the final diff against the acceptance cases. If independent review is unavailable, label the final pass as self-review.",
      rules: "AGENTS.md, API compatibility, accessibility",
      checks: "git diff --check\ngit status --short",
    },
    {
      ...blankPlaybook("bug"), name: names.bug, icon: "bug", color: "amber",
      preferredEffort: "high",
      template: "Investigate {{goal}} in {{environment}}. Record the first failing observation and isolate the smallest reproducer. Compare plausible causes against evidence. Check the failing case before and after a narrow fix. Keep production inspection read-only.",
      roles: "The investigator traces the failure. A second model challenges the diagnosis and checks for regressions when available.",
      rules: "AGENTS.md, redact sensitive data, no production writes",
      checks: "git diff --check",
    },
    {
      ...blankPlaybook("review"), name: names.review, icon: "review", color: "green",
      preferredEffort: "high",
      template: "Review {{branch}} against {{base}} without changing files. Map the affected components. Check API compatibility, authorization boundaries, input validation, data integrity and rollback behavior. Prioritize actionable findings by impact and include file references, evidence and a validation plan.",
      roles: "Use separate architecture and defensive security review passes. Consolidate duplicates and clearly mark unverified concerns.",
      rules: "AGENTS.md, read-only review",
      checks: "git diff --stat {{base}}...{{branch}}\ngit diff --check {{base}}...{{branch}}",
    },
    {
      ...blankPlaybook("design"), name: names.design, icon: "design", color: "rose",
      preferredEffort: "medium",
      template: "Polish {{goal}} in the Frostveil visual language. Follow existing tokens and controls. Refine hierarchy, spacing, keyboard navigation and motion. Check light and dark themes, narrow screens, long translations, empty states and reduced motion.",
      roles: "The design pass defines the changes. The implementation pass preserves behavior. The final accessibility pass reviews focus, contrast and touch targets.",
      rules: "AGENTS.md, Frostveil, accessibility, i18n",
      checks: "git diff --check",
    },
  ];
}

export function isPlaybookInScope(book: Playbook, project: ScopedProjectRef | null): boolean {
  return book.project === null || (
    project !== null && book.project.environmentId === project.environmentId
      && book.project.projectId === project.projectId
  );
}

// A template can suggest a reasoning level across providers. A user's explicit choice
// wins, and prompt-injected options are never silently written to a scheduled prompt.
export function playbookModel(
  book: Playbook,
  projectModel: ModelSelection | null,
  descriptors: readonly ProviderOptionDescriptor[] | undefined,
): ModelSelection | null {
  if (book.modelSelection) return book.modelSelection;
  const effort = book.preferredEffort;
  if (!projectModel || !effort) return projectModel;
  const option = descriptors?.find((item) => item.id === "reasoningEffort" || item.role === "reasoning");
  if (option?.type !== "select" || option.promptInjectedValues?.includes(effort)
    || !option.options.some((choice) => choice.id === effort)
    || projectModel.options?.some((choice) => choice.id === option.id)) return projectModel;
  return createModelSelection(projectModel.instanceId, projectModel.model, [
    ...(projectModel.options ?? []), { id: option.id, value: effort },
  ]);
}

const VARIABLE = /\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)\s*\}\}/gu;

export function playbookVariables(book: Playbook): string[] {
  return [...new Set([book.template, book.roles, book.rules, book.checks]
    .flatMap((text) => Array.from(text.matchAll(VARIABLE), (match) => match[1]!)))];
}

export function renderPlaybook(book: Playbook, values: Readonly<Record<string, string>>): string | null {
  if (!book.template.trim() || playbookVariables(book).some((key) =>
    !Object.hasOwn(values, key) || !values[key]?.trim())) return null;
  const fill = (text: string) => text.trim().replace(VARIABLE, (_match, key: string) => values[key]!.trim());
  const checks = book.checks.split(/\r?\n/).map(fill).filter(Boolean);
  return [
    fill(book.template),
    book.roles.trim() && `Division of work\n${fill(book.roles)}`,
    book.rules.trim() && `Project rules\n${fill(book.rules)}`,
    checks.length && `Verification commands\n${checks.map((line) => `- ${line}`).join("\n")}`,
  ].filter(Boolean).join("\n\n");
}
