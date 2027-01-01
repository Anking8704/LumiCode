import { EnvironmentId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import {
  blankPlaybook, builtInPlaybooks, isPlaybookInScope, PlaybookLibrary, playbookModel,
  playbookVariables, renderPlaybook,
} from "./playbooks.logic";

describe("playbooks", () => {
  it("suggests an advertised reasoning level without overwriting project options", () => {
    const builtins = builtInPlaybooks({ feature: "Feature", bug: "Bug", review: "PR", design: "Design" });
    expect(builtins).toHaveLength(4);
    const book = builtins[0]!;
    const selection = { instanceId: ProviderInstanceId.make("codex"), model: "default" };
    const option = {
      id: "reasoningEffort", label: "Effort", type: "select" as const,
      options: [{ id: "high", label: "High" }],
    };
    expect(playbookModel(book, selection, undefined)).toBe(selection);
    expect(playbookModel(book, selection, [option])?.options).toEqual([{ id: option.id, value: "high" }]);
    const configured = { ...selection, options: [{ id: option.id, value: "medium" }] };
    expect(playbookModel(book, configured, [option])).toBe(configured);
  });

  it("fills all sections once without expanding pasted placeholders, replacements or inherited properties", () => {
    const book = {
      ...blankPlaybook("custom"),
      template: "Fix {{ goal }} on {{branch}} and report {{goal}}",
      roles: "Review {{目标}}",
      rules: "{{constructor}}",
      checks: "git diff {{branch}}\n\n{{check}}",
    };
    expect(playbookVariables(book)).toEqual(["goal", "branch", "目标", "constructor", "check"]);
    const values = { goal: "$& {{branch}}", branch: "main", 目标: "docs", check: "unit" };
    expect(renderPlaybook(book, values)).toBeNull();
    const prompt = renderPlaybook(book, { ...values, constructor: "internal" });
    expect(prompt).toContain("Fix $& {{branch}} on main and report $& {{branch}}");
    expect(prompt).toContain("Review docs");
    expect(prompt).toContain("- git diff main\n- unit");
  });

  it("keeps provider options and the environment boundary after a library round trip", () => {
    const project = { projectId: ProjectId.make("same"), environmentId: EnvironmentId.make("host-a") };
    const book = {
      ...blankPlaybook("custom"),
      project,
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "model",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    };
    const library = Schema.fromJsonString(PlaybookLibrary);
    const [saved] = Schema.decodeSync(library)(Schema.encodeSync(library)([book]));
    expect(saved?.modelSelection).toEqual(book.modelSelection);
    expect(isPlaybookInScope(saved!, { ...project, environmentId: EnvironmentId.make("host-b") })).toBe(false);
  });
});
