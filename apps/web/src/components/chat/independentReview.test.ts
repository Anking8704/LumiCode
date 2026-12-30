import { ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { modelIdentity, recommendReviewer, reviewPrompt } from "./independentReview";

it("uses a ready different vendor, respects its saved preference, and falls back to a different model", () => {
  const current = {
    driver: "codex",
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-6.3-astra",
  };
  const alt = { ...current, model: "other" };
  const peer = {
    driver: "antigravity",
    instanceId: ProviderInstanceId.make("ag"),
    model: "gemini-4-neon",
  };
  const fallback = {
    driver: "codebuddy",
    instanceId: ProviderInstanceId.make("buddy"),
    model: "deepseek-v4.1-flash",
  };
  const choices = [fallback, alt, current, peer];
  expect(recommendReviewer(choices, current, current.driver)).toBe(peer);
  expect(recommendReviewer(choices, peer, peer.driver)).toBe(current);
  expect(recommendReviewer(choices, current, current.driver, fallback)).toBe(fallback);
  expect(recommendReviewer(choices, current, current.driver, alt)).toBe(alt);
  expect(recommendReviewer([current, alt], current, current.driver)).toBe(alt);
  expect(recommendReviewer([], current, current.driver)).toBeUndefined();
});

it("treats aggregator mirrors of the same vendor/model as same vendor and distinguishes vendors within one aggregator", () => {
  const codexAstra = {
    driver: "codex",
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-6.3-astra",
  };
  const piAstra = {
    driver: "pi",
    subProvider: "openai",
    instanceId: ProviderInstanceId.make("pi"),
    model: "openai/gpt-6.3-astra",
  };
  const codexSol = {
    driver: "codex",
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-6.1-sol",
  };
  const piGemini = {
    driver: "pi",
    subProvider: "google",
    instanceId: ProviderInstanceId.make("pi"),
    model: "google/gemini-4-neon",
  };
  const buddyDeepSeek = {
    driver: "codebuddy",
    instanceId: ProviderInstanceId.make("codebuddy"),
    model: "deepseek-v4.1-flash",
  };
  const buddyMiniMax = {
    driver: "codebuddy",
    instanceId: ProviderInstanceId.make("codebuddy"),
    model: "minimax-m4",
  };

  expect(modelIdentity(codexAstra)).toEqual({ vendor: "openai", baseModel: "gpt-6.3-astra" });
  expect(modelIdentity(piAstra)).toEqual({ vendor: "openai", baseModel: "gpt-6.3-astra" });
  expect(modelIdentity(piGemini)).toEqual({ vendor: "google", baseModel: "gemini-4-neon" });
  expect(modelIdentity(buddyDeepSeek)).toEqual({
    vendor: "deepseek",
    baseModel: "deepseek-v4.1-flash",
  });
  expect(modelIdentity(buddyMiniMax)).toEqual({ vendor: "minimax", baseModel: "minimax-m4" });

  // Skip Pi's mirror of openai/gpt-6.3-astra and pick a truly different vendor.
  expect(recommendReviewer([piAstra, codexSol, piGemini], codexAstra, codexAstra.driver)).toBe(
    piGemini,
  );
  // If only OpenAI models exist, prefer a different OpenAI model over the exact same model on Pi.
  expect(recommendReviewer([piAstra, codexSol], codexAstra, codexAstra.driver)).toBe(codexSol);
  // Within one multi-vendor driver (CodeBuddy), DeepSeek and MiniMax count as different vendors.
  expect(
    recommendReviewer([buddyDeepSeek, buddyMiniMax], buddyDeepSeek, buddyDeepSeek.driver),
  ).toBe(buddyMiniMax);
  // Recommended models match normalized base slugs exposed through aggregators too.
  expect(recommendReviewer([buddyMiniMax, piAstra], piGemini, piGemini.driver)).toBe(piAstra);
});
it("keeps the goal quoted and read-only evidence requirements in both review modes", () => {
  const goal = 'check layout\n"commit"';
  for (const strict of [true, false]) {
    const text = reviewPrompt(goal, strict);
    expect(text).toContain(JSON.stringify(goal));
    expect(text).toContain("git status");
    expect(text).toContain("git diff --cached");
    expect(text).toContain("Do not edit");
    expect(text).toContain("file:line");
    expect(text.includes("P0/P1")).toBe(!strict);
  }
});
