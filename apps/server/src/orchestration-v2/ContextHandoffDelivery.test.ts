import { DEFAULT_SERVER_SETTINGS, OrchestrationMessageContext } from "@t3tools/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { runtimeGuardrailsInstructions, userRulesInstructions } from "./ContextHandoffDelivery.ts";
import { computeBudget } from "../resourceTelemetry/ComputeGuard.ts";

const decodeContext = Schema.decodeUnknownSync(OrchestrationMessageContext);
const message = { role: "user" as const, text: "Refactor the parser." };

describe("runtimeGuardrailsInstructions", () => {
  const memory = {
    totalMemoryBytes: 16 * 1024 ** 3,
    availableMemoryBytes: 8 * 1024 ** 3,
    commit: { usedBytes: 75, limitBytes: 100 },
  };
  const cpu = { cpuCount: 8, cpuUtilization: 0.25 };
  const calm = { memory: "none", cpu: "none" } as const;
  const snapshot = computeBudget(memory, calm, cpu);

  it("defaults to both guards, with a bounded real-time budget and explicit red lines", () => {
    const text = runtimeGuardrailsInstructions(message, DEFAULT_SERVER_SETTINGS, snapshot);
    for (const needle of [
      "8.00 of 16.00 GiB",
      "Commit 75%",
      "memory none, CPU none",
      "max 2 worker",
      "2048 MB",
      "lumi_host_resources_check",
      "lumi_cleanup_artifacts",
      ".git",
      "DPAPI",
      "files in use",
      "MB freed",
    ])
      assert.include(text, needle);
    assert.include(
      runtimeGuardrailsInstructions(message, DEFAULT_SERVER_SETTINGS),
      "snapshot unavailable",
    );
  });

  it("keeps native commands and non-user messages intact, and switches independently", () => {
    const render = (enforceResourceGuard: boolean, enforcePostTaskCleanup: boolean) =>
      runtimeGuardrailsInstructions(
        message,
        { enforceResourceGuard, enforcePostTaskCleanup },
        snapshot,
      );
    assert.equal(render(false, false), "");
    assert.notInclude(render(false, true), "Host now");
    assert.notInclude(render(true, false), "cleanup");
    assert.equal(
      runtimeGuardrailsInstructions(
        { ...message, text: " /compact please" },
        DEFAULT_SERVER_SETTINGS,
      ),
      "",
    );
    assert.equal(
      runtimeGuardrailsInstructions({ ...message, role: "assistant" }, DEFAULT_SERVER_SETTINGS),
      "",
    );
    assert.include(
      runtimeGuardrailsInstructions({ ...message, text: "/usr/bin/node" }, DEFAULT_SERVER_SETTINGS),
      "lumi_host_resources_check",
    );
  });

  it("never recommends parallel work under pressure or high external load", () => {
    for (const budget of [
      computeBudget(memory, { ...calm, cpu: "elevated" }, cpu),
      computeBudget(memory, calm, cpu, { highLoad: true }),
      computeBudget({ ...memory, availableMemoryBytes: 2 * 1024 ** 3 }, calm, cpu),
    ]) {
      assert.equal(budget.verdict, "throttle");
      assert.equal(budget.recommendedMaxWorkers, 1);
    }
    assert.equal(computeBudget(memory, calm, cpu, { fullScreen: true }).verdict, "defer_and_ask");
    assert.equal(
      computeBudget({ ...memory, commit: { usedBytes: 97, limitBytes: 100 } }, calm, cpu).verdict,
      "defer_and_ask",
    );
    assert.equal(
      computeBudget(memory, { ...calm, memory: "severe" }, cpu).verdict,
      "defer_and_ask",
    );
  });
});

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
