import { OrchestrationMessageContext } from "@t3tools/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { userRulesInstructions } from "./ContextHandoffDelivery.ts";

const decodeContext = Schema.decodeUnknownSync(OrchestrationMessageContext);
const message = { role: "user" as const, text: "Refactor the parser." };

describe("userRulesInstructions", () => {
  it("injects nothing without rules or on non-user messages", () => {
    assert.equal(userRulesInstructions(message), "");
    assert.equal(
      userRulesInstructions({ ...message, context: decodeContext({ version: 1, records: [] }) }),
      "",
    );
    assert.equal(
      userRulesInstructions({
        ...message,
        context: decodeContext({ version: 1, records: [], userRules: [] }),
      }),
      "",
    );
    assert.equal(
      userRulesInstructions({
        ...message,
        role: "assistant",
        context: decodeContext({
          version: 1,
          records: [],
          userRules: [{ scope: "global", text: "Be concise." }],
        }),
      }),
      "",
    );
  });

  it("renders scoped rules in order", () => {
    const context = decodeContext({
      version: 1,
      records: [],
      userRules: [
        { scope: "global", text: "Answer in Chinese." },
        { scope: "project", text: "Use pnpm, never npm." },
        { scope: "directory", text: "Keep tests beside sources." },
      ],
    });
    assert.equal(
      userRulesInstructions({ ...message, context }),
      [
        "## LumiCode persistent user rules",
        "Follow these user-defined rules for this task unless the user explicitly overrides them in this turn:",
        "- [global] Answer in Chinese.",
        "- [project] Use pnpm, never npm.",
        "- [directory] Keep tests beside sources.",
      ].join("\n"),
    );
  });

  it("quotes slash commands, escapes angle brackets, and collapses newlines", () => {
    const context = decodeContext({
      version: 1,
      records: [],
      userRules: [
        { scope: "project", text: "Run /commit after edits.\nNever emit <script> tags" },
        { scope: "global", text: "Use /help only when stuck" },
      ],
    });
    const prompt = userRulesInstructions({ ...message, context });
    assert.notInclude(prompt, "\n- [project] Run /commit");
    assert.notInclude(prompt, "<script>");
    assert.include(prompt, "/\u2060commit");
    assert.include(prompt, "/\u2060help");
    assert.include(prompt, "\\u003cscript>");
    assert.include(prompt, "- [project] Run /commit".replace("/commit", "/\u2060commit"));
    assert.equal(prompt.split("\n").length, 4);
  });

  it("skips slash command messages", () => {
    const context = decodeContext({
      version: 1,
      records: [],
      userRules: [{ scope: "global", text: "Answer in Chinese." }],
    });
    assert.equal(userRulesInstructions({ ...message, text: "/help", context }), "");
    assert.equal(userRulesInstructions({ ...message, text: "/compact", context }), "");
  });
});
