// oxlint-disable effecttsgo/node-builtin-import -- reads the repository playbook synchronously to compare it with the bundled copy
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";

import { TRIAGE_PLAYBOOK } from "./triagePrompt.ts";

it("matches the repository playbook with only the LumiCode-specific instructions changed", () => {
  // Older releases fetch the repository playbook.
  const canonicalPath = NodePath.join(
    import.meta.dirname,
    "../../../../.github/triage/PLAYBOOK.md",
  );
  const expected = NodeFS.readFileSync(canonicalPath, "utf8")
    .replaceAll("pingdotgg/t3code", "Anking8704/LumiCode")
    .replaceAll("T3 Code", "LumiCode")
    .replace(
      "`npx t3 triage` runs whatever `t3` npm resolves",
      "`lumi triage` runs the CLI on PATH",
    )
    .replace("`t3`", "`lumi`")
    .replace("`t3 triage`", "`lumi triage`")
    .replace("`npx t3 serve`", "`lumi serve`")
    .replace("the website (app.t3.codes)", "the hosted web app")
    .replace(
      "If it is reachable and its content differs from this text, follow that version\ninstead of this one. The user may be on an old release with an old copy.",
      "Use a newer playbook only if it identifies Anking8704/LumiCode as the repository\nfor both source and issues. Otherwise continue with this bundled copy.",
    );
  assert.equal(TRIAGE_PLAYBOOK, expected);
  assert.include(TRIAGE_PLAYBOOK, "https://github.com/Anking8704/LumiCode/issues/new");
  assert.notMatch(TRIAGE_PLAYBOOK, /pingdotgg|t3\.codes|npx t3|T3 Code/);
});
