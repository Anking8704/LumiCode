import "~/index.css";
import { createModelCapabilities } from "@t3tools/shared/model";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
  NodeId,
  ProviderInstanceId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  WS_METHODS,
  type OrchestrationV2ShellThreadStatus,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { DraftId, readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { rulesKey, SavedRules } from "~/lib/crossModelRules";
import { writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { SquadStrip } from "./chat/SquadStrip";
import { collaborationKey, rosterKey } from "./chat/subagentRoster";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CODEX_PROVIDER,
  CLAUDE_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  dispatchedCommands,
  fakeTurnItem,
  installFakeEnvironment,
  replaceFakeShell,
  answerRpc,
  projectionOf,
  shellOf,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const workspace = { ...threadWithHistory("workspace", 4), title: "Workspace navigation" };
const helper = {
  ...threadWithHistory("accessibility", 1),
  title: "Keyboard review",
  providerSubagentOf: workspace.id,
};
const active = threadWithHistory("sidebar", 1);
const running = {
  ...active,
  title: "Sidebar layout",
  runs: active.runs.map((run) => ({ ...run, status: "running" as const, completedAt: null })),
};

// Its own file: the app's shell subscription outlives a test, and it must list this thread.
it("a model picked for an existing thread reaches the server before any message is sent", async () => {
  const stored = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", value: "high" }],
  };
  const thread = { ...threadWithHistory("thread-model-pick", 1), modelSelection: stored };
  const aliasThread = {
    ...threadWithHistory("thread-model-alias", 1),
    modelSelection: { ...stored, model: "gpt-5-codex" },
  };
  using _environment = installFakeEnvironment([thread, aliasThread, workspace, helper, running], {
    acceptCommands: true,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText("Answer 0 for thread-model-pick.")).toBeVisible();

  const modelSets = () =>
    dispatchedCommands().filter((command) => command.type === "thread.model-selection.set");

  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.5/ }).click();
  await vi.waitFor(() =>
    expect(modelSets()).toEqual([
      expect.objectContaining({
        threadId: thread.id,
        modelSelection: { instanceId: "codex", model: "gpt-5.5" },
      }),
    ]),
  );

  // A thread stored under an alias keeps its options when its canonical model is picked.
  await userEvent.keyboard("{Escape}");
  await router.navigate({ href: `/${ENVIRONMENT_ID}/${aliasThread.id}` });
  await expect.element(page.getByText("Answer 0 for thread-model-alias.")).toBeVisible();
  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.4/ }).click();
  await vi.waitFor(() =>
    expect(modelSets().at(-1)).toEqual(
      expect.objectContaining({ threadId: aliasThread.id, modelSelection: stored }),
    ),
  );
});

it("scrolls mini history, opens the native attachment picker and preserves drafts across window sizes", async () => {
  await page.viewport(1320, 820);
  const thread = workspace;
  using _environment = installFakeEnvironment([thread, helper, running]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: ["/" + ENVIRONMENT_ID + "/" + thread.id] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  await expect.element(page.getByText("Answer 3 for workspace.")).toBeVisible();
  await expect.element(button("Working 1")).toHaveAttribute("aria-expanded", "true");
  await expect.element(button("Mini companion")).toBeVisible();
  const miniButton = button("Mini window");
  await expect.element(miniButton).toBeVisible();
  await expect.element(miniButton).toHaveAttribute("type", "button");
  const editor = page.getByRole("textbox", { name: "Message " + thread.title, exact: true });
  await editor.click();
  await userEvent.keyboard("Keep this draft");
  const resize = vi.fn(async ({ enabled, alwaysOnTop }) => ({ enabled, alwaysOnTop }));
  vi.stubGlobal("desktopBridge", {
    getWindowZoomFactor: () => 1,
    getLocalEnvironmentBootstraps: () => [],
    getLocalEnvironmentEnabled: () => true,
    setMiniDialogMode: resize,
  });
  try {
    await miniButton.click();
    await page.viewport(500, 360);
    await expect.element(miniButton).not.toBeInTheDocument();
    await expect.element(button("Hide latest reply")).toBeVisible();
    await expect.element(editor).toHaveTextContent("Keep this draft");
    const preview = document.querySelector<HTMLElement>("[data-mini-messages]")!;
    await vi.waitFor(() => {
      expect(preview.scrollTop).toBeGreaterThan(0);
      expect(preview.scrollHeight - preview.scrollTop - preview.clientHeight).toBeLessThanOrEqual(
        2,
      );
    });
    const box = preview.getBoundingClientRect();
    const wheel = (deltaY: number) =>
      cdp().send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: Math.round(box.left + box.width / 2),
        y: Math.round(box.top + box.height / 2),
        deltaX: 0,
        deltaY,
      });
    const bottom = preview.scrollTop;
    await wheel(-120);
    await vi.waitFor(() => expect(preview.scrollTop).toBeLessThan(bottom));
    const above = preview.scrollTop;
    await wheel(120);
    await vi.waitFor(() => expect(preview.scrollTop).toBeGreaterThan(above));
    expect(resize).toHaveBeenLastCalledWith({ enabled: true, alwaysOnTop: true, height: 360 });
    await button("Always on top").click();
    await button("Hide latest reply").click();
    await page.viewport(440, 84);
    await expect.element(editor).toBeVisible();
    await expect.element(editor).toHaveTextContent("Keep this draft");
    expect(resize).toHaveBeenLastCalledWith({
      enabled: true,
      alwaysOnTop: false,
      height: 84,
      collapsed: true,
    });
    expect(document.querySelector("[data-chat-composer-footer]")).toBeNull();
    for (const [width, height] of [
      [440, 84],
      [360, 72],
    ] as const) {
      await page.viewport(width, height);
      const capsule = document.querySelector("[data-chat-composer-body]")!.getBoundingClientRect();
      const dragStrip = document.querySelector("[data-mini-drag]")!.getBoundingClientRect();
      expect(dragStrip.height).toBeGreaterThanOrEqual(24);
      expect(capsule.top).toBeGreaterThanOrEqual(dragStrip.bottom);
      expect(capsule.bottom).toBeLessThanOrEqual(height);
      expect(capsule.left).toBeGreaterThan(0);
      expect(capsule.right).toBeLessThan(width);
    }
    const pickFiles = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    await button("Attach files").click();
    expect(pickFiles).toHaveBeenCalledOnce();
    pickFiles.mockRestore();
    expect(document.querySelector("[data-slot=popover-popup]")).toBeNull();
    await button("Show latest reply").click();
    await page.viewport(440, 360);
    expect(resize).toHaveBeenLastCalledWith({ enabled: true, alwaysOnTop: false, height: 360 });
    await button("Restore full window").click();
    expect(resize).toHaveBeenLastCalledWith({ enabled: false });
  } finally {
    vi.unstubAllGlobals();
  }
  await page.viewport(1320, 820);
  await expect.element(miniButton).toBeVisible();
  await userEvent.keyboard("{Control>}{Shift>}m{/Shift}{/Control}");
  await expect.element(button("Restore full window")).toBeVisible();
  await button("Switch thread").click();
  await button("Sidebar layout").click();
  await expect.element(page.getByRole("textbox", { name: "Message Sidebar layout" })).toBeVisible();
  await button("Switch thread").click();
  await button("Workspace navigation").click();
  await expect.element(editor).toHaveTextContent("Keep this draft");

  await button("Restore full window").click();
});

it("sends the multiline mini draft with only the enabled roster models", async ({
  onTestFinished,
}) => {
  const key = rosterKey(ENVIRONMENT_ID);
  localStorage.setItem(
    key,
    JSON.stringify([
      { providerInstanceId: "offline", model: "missing", purpose: "Retain me", enabled: true },
    ]),
  );
  onTestFinished(() => localStorage.removeItem(key));
  onTestFinished(() => localStorage.removeItem(collaborationKey(ENVIRONMENT_ID)));
  await page.viewport(1320, 820);
  const thread = threadWithHistory("roster-draft", 1);
  const provider = {
    ...CODEX_PROVIDER,
    models: CODEX_PROVIDER.models.map((model) => ({
      ...model,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "reasoningEffort",
            type: "select",
            label: "Reasoning effort",
            role: "reasoning",
            currentValue: "medium",
            options: [
              { id: "medium", label: "Medium", isDefault: true },
              { id: "high", label: "High" },
            ],
          },
        ],
      }),
    })),
  };
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [provider, CLAUDE_PROVIDER],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: ["/" + ENVIRONMENT_ID + "/" + thread.id] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const miniButton = button("Mini window");
  const editor = page.getByRole("textbox", { name: "Message " + thread.title, exact: true });
  await editor.click();
  await userEvent.keyboard("Keep this draft");
  const roster = button("Subagent roster");
  const collaboration = button("Multi-agent collaboration");
  await expect.element(collaboration).toHaveAttribute("aria-pressed", "false");
  await collaboration.click();
  await expect.element(collaboration).toHaveAttribute("aria-pressed", "true");
  await roster.click();
  const dialog = page.getByRole("dialog", { name: "Subagent roster" });
  await expect
    .element(dialog.getByRole("switch", { name: "Multi-agent collaboration" }))
    .toBeChecked();
  const purpose = dialog.getByRole("textbox", { name: "Primary responsibility" });
  await expect.element(purpose.last()).toHaveValue("Retain me");
  await purpose.first().fill("Review user interfaces");
  await button("Add current model").click();
  await dialog.getByRole("combobox", { name: "Model", exact: true }).click();
  await page.getByRole("option", { name: /Claude Opus/ }).click();
  await purpose.first().fill("Write tests");
  await button("Add subagent").click();
  await dialog.getByRole("switch", { name: /Claude Opus/ }).click();
  await dialog.getByRole("combobox", { name: "Reasoning effort" }).last().click();
  await page.getByRole("option", { name: "High" }).click();
  await purpose.nth(2).fill("Final review");
  await dialog.getByRole("button", { name: "Add level" }).last().click();
  await expect.element(page.getByRole("menuitem", { name: "High" })).not.toBeInTheDocument();
  await page.getByRole("menuitem", { name: "Medium" }).click();
  await purpose.nth(3).fill("Quick fixes");
  await expect.element(purpose.nth(2)).toHaveValue("Final review");
  await dialog.getByRole("switch", { name: /GPT.*medium/i }).click();
  await button("Done").click();
  await expect.element(roster).toHaveTextContent("1");
  await collaboration.click();
  await expect.element(collaboration).toHaveAttribute("aria-pressed", "false");
  await expect.element(roster).toHaveTextContent("1");
  await roster.click();
  await expect.element(purpose.nth(2)).toHaveValue("Final review");
  await expect.element(purpose.nth(3)).toHaveValue("Quick fixes");
  await dialog.getByRole("switch", { name: /GPT.*medium/i }).click();
  await dialog.getByRole("switch", { name: "Multi-agent collaboration" }).click();
  await button("Done").click();
  await expect.element(roster).toHaveTextContent("2");
  await expect.element(collaboration).toHaveAttribute("aria-pressed", "true");
  await miniButton.click();
  await button("Hide latest reply").click();
  await page.viewport(440, 84);
  await editor.click();
  await userEvent.keyboard("{Control>}{End}{/Control}{Shift>}{Enter}{/Shift}Second line");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: "Keep this draft\nSecond line",
        context: {
          version: 1,
          records: [],
          agentCollaboration: true,
          subagentRoster: [
            {
              providerInstanceId: "codex",
              model: "gpt-5.4",
              effort: { id: "reasoningEffort", value: "high" },
              purpose: "Final review",
            },
            {
              providerInstanceId: "codex",
              model: "gpt-5.4",
              effort: { id: "reasoningEffort", value: "medium" },
              purpose: "Quick fixes",
            },
          ],
        },
      }),
    ),
  );
  await userEvent.keyboard("{Control>}{Shift>}m{/Shift}{/Control}");
  await page.viewport(1320, 820);
  const squad = page.getByRole("navigation", { name: "Subagent status" });
  await expect.element(squad).not.toBeInTheDocument();
  await roster.click();
  await button(/Remove Claude Opus/).click();
  await button(/Remove GPT.*high/i).click();
  await expect.element(purpose.nth(1)).toHaveValue("Quick fixes");
  await button(/Remove GPT.*medium/i).click();
  await button("Done").click();
  await expect.element(roster).not.toHaveTextContent("1");
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject([{ purpose: "Retain me" }]);
});

it("keeps only active children in the status strip as their states change", async () => {
  const strip = (status: OrchestrationV2ShellThreadStatus) => (
    <SquadStrip
      environmentId={ENVIRONMENT_ID}
      currentThreadId={workspace.id}
      projection={null}
      shells={[{ ...shellOf(helper), status }]}
      onOpen={() => {}}
    />
  );
  await using screen = await render(strip("queued"));
  const chip = screen.getByRole("button", { name: /Keyboard review/ });
  await expect.element(chip).toBeVisible();
  for (const status of ["running", "waiting"] as const) {
    await screen.rerender(strip(status));
    await expect.element(chip).toBeVisible();
  }
  for (const status of ["completed", "failed", "cancelled", "interrupted", "idle"] as const) {
    await screen.rerender(strip(status));
    await expect.element(screen.getByRole("navigation")).not.toBeInTheDocument();
  }
});

it("sends plain-text approval feedback even when a subagent roster is enabled", async ({
  onTestFinished,
}) => {
  localStorage.setItem(collaborationKey(ENVIRONMENT_ID), "true");
  onTestFinished(() => localStorage.removeItem(collaborationKey(ENVIRONMENT_ID)));
  const key = rosterKey(ENVIRONMENT_ID);
  localStorage.setItem(
    key,
    JSON.stringify([
      {
        providerInstanceId: "codex",
        model: "gpt-5.4",
        effort: { id: "reasoningEffort", value: "high" },
        enabled: true,
        purpose: "Final review",
      },
    ]),
  );
  await page.viewport(1320, 820);
  const requestId = RuntimeRequestId.make("req-approval-feedback");
  const base = threadWithHistory("thread-approval-roster", 1);
  const approvalThread = {
    ...base,
    title: "Approval feedback with roster",
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-4-7",
      options: [{ id: "effort", value: "high" }],
    },
    runs: base.runs.map((run) => ({ ...run, status: "running" as const, completedAt: null })),
    runtimeRequests: [
      {
        id: requestId,
        nodeId: NodeId.make("node-approval-feedback"),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command" as const,
        status: "pending" as const,
        responseCapability: {
          type: "live" as const,
          providerSessionId: ProviderSessionId.make("claude-session-1"),
          supportsFeedback: true,
        },
        createdAt: DateTime.makeUnsafe("2026-10-19T00:00:00Z"),
        resolvedAt: null,
      },
    ],
  };
  const codexWithEffort = {
    ...CODEX_PROVIDER,
    models: CODEX_PROVIDER.models.map((model) => ({
      ...model,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "reasoningEffort",
            type: "select",
            label: "Reasoning effort",
            role: "reasoning",
            currentValue: "medium",
            options: [
              { id: "medium", label: "Medium", isDefault: true },
              { id: "high", label: "High" },
            ],
          },
        ],
      }),
    })),
  };
  using _environment = installFakeEnvironment([approvalThread], {
    acceptCommands: true,
    providers: [codexWithEffort, CLAUDE_PROVIDER],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${approvalThread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect
    .element(page.getByRole("button", { name: "Subagent roster" }))
    .toHaveTextContent("1");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Mini window").click();
  await button("Hide latest reply").click();
  await page.viewport(440, 84);
  await button("Waiting for approval").click();
  await page.viewport(440, 360);
  await expect.element(page.getByRole("group", { name: "Command approval" })).toBeVisible();
  await expect.element(button("Approve")).toBeVisible();
  expect(dispatchedCommands().some((command) => command.type === "runtime-request.respond")).toBe(
    false,
  );
  await button("Restore full window").click();
  await page.viewport(1320, 820);
  const editor = page.getByRole("textbox");
  await editor.click();
  await userEvent.type(editor, "Use a safer command instead.");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "runtime-request.respond",
        requestId,
        decision: "decline",
        feedback: "Use a safer command instead.",
      }),
    ),
  );
  await expect
    .element(page.getByText("Send approval feedback without attachments or added context."))
    .not.toBeInTheDocument();
  localStorage.removeItem(key);
});

it("keeps collaboration, model and primary actions independently clickable at narrow widths", async ({
  onTestFinished,
}) => {
  const models = Array.from({ length: 8 }, (_, index) => ({
    slug: index ? "helper-" + index : "gpt-6.3-astra",
    name: index ? "Helper " + index : "GPT-6.3 Astra",
    isCustom: false,
    supportsAudioInput: true,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning effort",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
            { id: "persistent", label: "Persistent" },
          ],
        },
        {
          id: "serviceTier",
          label: "Speed",
          type: "select",
          currentValue: "default",
          options: [
            { id: "default", label: "Standard" },
            { id: "priority", label: "Fast" },
          ],
        },
      ],
    }),
  }));
  const thread = {
    ...running,
    modelSelection: {
      instanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
      model: models[0]!.slug,
      options: [
        { id: "reasoningEffort", value: "persistent" },
        { id: "serviceTier", value: "priority" },
      ],
    },
  };
  const key = rosterKey(ENVIRONMENT_ID);
  const enabled = collaborationKey(ENVIRONMENT_ID);
  const audio = "t3code:voice-raw-audio:v1";
  localStorage.setItem(
    key,
    JSON.stringify(
      models.map((model) => ({
        providerInstanceId: "codex",
        model: model.slug,
        enabled: true,
        purpose: "Review",
      })),
    ),
  );
  localStorage.setItem(enabled, "true");
  localStorage.setItem(audio, "true");
  onTestFinished(() => {
    for (const entry of [key, enabled, audio]) localStorage.removeItem(entry);
  });
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [{ ...CODEX_PROVIDER, models }, CLAUDE_PROVIDER],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1320, 820);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect
    .element(page.getByRole("button", { name: "Subagent roster" }))
    .toHaveTextContent("8");
  const footer = document.querySelector<HTMLElement>("[data-chat-composer-footer]")!;
  const shell = footer.closest<HTMLElement>('[data-slot="composer-shell"]')!;
  const picker = footer.querySelector<HTMLButtonElement>("[data-chat-provider-model-picker]")!;
  const label = picker.querySelector<HTMLElement>("[data-chat-provider-model-picker-label]")!;
  const effort = picker.querySelector<HTMLElement>("[data-composer-model-traits]")!;
  expect(label.textContent).toBe("GPT-6.3 Astra");
  expect(effort.textContent).toContain("Persistent");
  expect(effort.querySelector("svg")).not.toBeNull();
  const visible = (node: HTMLElement) => node.checkVisibility({ visibilityProperty: true });
  for (const width of [520, 480, 440, 380, 340, 300, 280, 520]) {
    shell.style.width = width + "px";
    await vi.waitFor(() => {
      const buttons = Array.from(footer.querySelectorAll("button")).filter(visible);
      expect(buttons.map((element) => element.getAttribute("aria-label"))).toEqual([
        expect.stringMatching(/^Attach files/),
        "Multi-agent collaboration",
        "Subagent roster",
        expect.stringContaining("Astra"),
        "Record audio",
        "Mini window",
        "Stop generation",
      ]);
      const bounds = shell.getBoundingClientRect();
      expect(bounds.width).toBe(width);
      const rects = buttons.map((element) => element.getBoundingClientRect());
      for (const [index, rect] of rects.entries()) {
        expect(rect.left).toBeGreaterThanOrEqual(bounds.left);
        expect(rect.right).toBeLessThanOrEqual(bounds.right);
        expect(rect.width).toBeGreaterThan(0);
        for (const other of rects.slice(index + 1)) {
          expect(other.left).toBeGreaterThanOrEqual(rect.right);
        }
      }
      expect(rects[1]!.left - rects[0]!.right).toBeGreaterThanOrEqual(6);
      expect(label.clientWidth).toBeGreaterThan(0);
      expect(visible(buttons[5]!.querySelector("span")!)).toBe(width === 520);
      expect(visible(buttons[1]!.querySelector("span")!)).toBe(width >= 480);
      expect(footer.scrollWidth).toBeLessThanOrEqual(footer.clientWidth);
      for (const button of buttons) {
        expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
        const edge = button.getBoundingClientRect();
        for (const text of button.querySelectorAll("span")) {
          if (!visible(text) || !text.textContent) continue;
          const box = text.getBoundingClientRect();
          expect(box.left).toBeGreaterThanOrEqual(edge.left);
          expect(box.right).toBeLessThanOrEqual(edge.right);
          if (text.scrollWidth > text.clientWidth) {
            expect(getComputedStyle(text).textOverflow).toBe("ellipsis");
            expect(getComputedStyle(text).overflowX).toBe("hidden");
          }
        }
      }
      if (width === 520 || width <= 340) expect(visible(effort)).toBe(width === 520);
    });
  }
  await userEvent.click(picker);
  await expect.element(page.getByRole("slider")).toBeVisible();
  await userEvent.click(document.querySelector<HTMLButtonElement>("[data-effort-model]")!);
  const list = document.querySelector<HTMLElement>("[data-model-picker-content]")!;
  expect(list.getBoundingClientRect().width).toBeLessThanOrEqual(320);
  expect(list.querySelector("kbd")).toBeNull();
  await page.getByRole("option", { name: /Helper 1/ }).click();
  await expect.element(page.getByRole("slider")).toHaveFocus();
  expect(picker.textContent).toContain("Helper 1");
  await userEvent.keyboard("{Escape}");
});

it("uses a saved project rule when a pasted error is sent and dismisses stale suggestions", async () => {
  const thread = threadWithHistory("paste-actions", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1320, 820);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const editor = page.getByTestId("composer-editor");
  const paste = (text: string) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
  };
  const clear = async () => {
    await editor.click();
    await userEvent.keyboard("{Control>}a{/Control}{Backspace}");
  };
  const error = "TypeError: cannot read property 'name'";
  try {
    await expect.element(page.getByText("Answer 0 for paste-actions.")).toBeVisible();
    await page.getByText("paste-actions: question 0").hover();
    await button("Save as rule").first().click();
    await expect.element(button("This project")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("textbox", { name: "Rule", exact: true }).fill("Run checks");
    await button("Save").click();
    await editor.click();
    paste("just a sentence");
    await expect.element(editor).toHaveTextContent("just a sentence");
    expect(document.querySelector("[data-paste-actions]")).toBeNull();
    await clear();
    await button("Mini window").click();
    await button("Hide latest reply").click();
    await page.viewport(440, 84);
    await editor.click();
    paste(error);
    await expect.element(button("Explain the error")).toBeVisible();
    const strip = document.querySelector("[data-paste-actions]")!.getBoundingClientRect();
    expect(strip.top).toBeGreaterThanOrEqual(0);
    expect(strip.bottom).toBeLessThanOrEqual(
      document.querySelector("[data-chat-composer-body]")!.getBoundingClientRect().top,
    );
    await userEvent.keyboard("{Escape}");
    await expect.element(button("Explain the error")).not.toBeInTheDocument();
    await button("Restore full window").click();
    await page.viewport(1320, 820);
    await clear();
    paste(error);
    await expect.element(button("Find the cause")).toBeVisible();
    await userEvent.keyboard("{Control>}a{/Control}Changed the goal");
    await expect.element(button("Find the cause")).not.toBeInTheDocument();
    await clear();
    paste(error);
    await expect.element(button("Find the cause")).toBeVisible();
    await page.getByRole("button", { name: "Dismiss", exact: true }).last().click();
    await expect.element(button("Find the cause")).not.toBeInTheDocument();
    await clear();
    paste(error);
    await expect.element(button("Find the cause")).toBeVisible();
    await clear();
    await expect.element(button("Find the cause")).not.toBeInTheDocument();
    paste("https://github.com/example/app/pull/42");
    await expect.element(button("Review PR")).toBeVisible();
    button("Review PR")
      .element()
      .dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    await vi.waitFor(() =>
      expect(readComposerDraftPrompt({ environmentId: ENVIRONMENT_ID, threadId: thread.id })).toBe(
        "Review PR\n\nhttps://github.com/example/app/pull/42",
      ),
    );
    expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(false);
    await clear();
    paste(error);
    await button("Fix this error").click();
    await vi.waitFor(() =>
      expect(dispatchedCommands()).toContainEqual(
        expect.objectContaining({
          type: "message.dispatch",
          text: "Fix this error\n\n" + error,
          context: expect.objectContaining({
            userRules: [{ scope: "project", text: "Run checks" }],
          }),
        }),
      ),
    );
  } finally {
    localStorage.removeItem(rulesKey(ENVIRONMENT_ID));
  }
});

it("opens the actual waiting child, follows resolved shell requests and collapses only its queue", async () => {
  const request = (id: string, kind: "command" | "user_input") => ({
    id: RuntimeRequestId.make(id),
    kind,
    createdAt: DateTime.makeUnsafe("2026-10-19T00:00:00Z"),
  });
  const main = threadWithHistory("queue-main", 1);
  const child = { ...threadWithHistory("queue-child", 1), providerSubagentOf: main.id };
  const asking = threadWithHistory("queue-question", 1);
  const childRequest = request("approval-queue", "command");
  const approval = {
    ...child,
    pendingRequest: childRequest,
    runtimeRequests: [
      {
        ...childRequest,
        nodeId: NodeId.make("queue-node"),
        providerTurnId: null,
        nativeRequestRef: null,
        status: "pending" as const,
        responseCapability: {
          type: "live" as const,
          providerSessionId: ProviderSessionId.make("queue-session"),
        },
        resolvedAt: null,
      },
    ],
  };
  const inputRequest = request("input-queue", "user_input");
  const inputNode = NodeId.make("question-node");
  const question = {
    ...asking,
    pendingRequest: inputRequest,
    runtimeRequests: [
      {
        ...inputRequest,
        nodeId: inputNode,
        providerTurnId: null,
        nativeRequestRef: null,
        status: "pending" as const,
        responseCapability: {
          type: "live" as const,
          providerSessionId: ProviderSessionId.make("question-session"),
        },
        resolvedAt: null,
      },
    ],
    items: [
      asking.items[0]!,
      {
        ...fakeTurnItem(asking.id, asking.runs[0]!.id, "question-card", 1),
        nodeId: inputNode,
        type: "user_input_request" as const,
        requestId: inputRequest.id,
        questions: [
          {
            id: "scope",
            header: "Scope",
            question: "Which panel?",
            options: [{ label: "Navigation", description: "Sidebar only" }],
            multiSelect: false,
          },
        ],
      },
    ],
  };
  using _environment = installFakeEnvironment([main, approval, question], {
    acceptCommands: true,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1320, 820);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Mini window").click();
  await button("Hide latest reply").click();
  await page.viewport(440, 84);
  await button("2 waiting for you").click();
  await page.viewport(440, 360);
  await expect.element(page.getByText("Pending 1/2")).toBeVisible();
  await expect.element(button("Approve")).toBeVisible();
  await button("Next").click();
  await expect.element(page.getByText("Pending 2/2")).toBeVisible();
  await expect.element(page.getByText("Which panel?")).toBeVisible();
  await page.getByRole("button", { name: /Navigation.*Sidebar only/ }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "runtime-request.respond", requestId: inputRequest.id }),
    ),
  );
  replaceFakeShell([main, approval, asking]);
  await expect.element(button("Approve")).toBeVisible();
  await button("Approve").click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "runtime-request.respond", requestId: childRequest.id }),
    ),
  );
  replaceFakeShell([main, child, asking]);
  await expect.element(button("Show latest reply")).toBeVisible();
  await expect
    .element(page.getByRole("textbox", { name: "Message " + main.title, exact: true }))
    .toBeVisible();
  expect(document.querySelector("[data-mini-waiting]")).toBeNull();
  await button("Restore full window").click();
  await page.viewport(1320, 820);
});

it("starts a clean review on the current branch and returns the verdict without sending or replacing a draft", async () => {
  const source = threadWithHistory("review-start", 2);
  using _environment = installFakeEnvironment([source], {
    acceptCommands: true,
    providers: [CODEX_PROVIDER, CLAUDE_PROVIDER],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const calls: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      calls.push(input);
      if (!input.threadId) throw new Error("Missing review thread ID");
      const review = threadWithHistory(input.threadId, 1, input.modelSelection);
      replaceFakeShell([source, review]);
      return Effect.succeed({
        threadId: review.id,
        projection: projectionOf(review),
        resumed: false,
      });
    },
  );
  await page.viewport(1320, 820);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${source.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const editor = page.getByTestId("composer-editor");
  await editor.click();
  await userEvent.keyboard("Existing notes");
  await button("Subagent roster").click();
  await button("Independent review").click();
  await expect
    .element(page.getByRole("textbox", { name: "Review goal" }))
    .toHaveValue("review-start: question 1");
  await button("Start independent review").click();
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  const request = calls[0]!;
  expect(request.threadId).not.toBe(source.id);
  expect(request.modelSelection.instanceId).toBe("claudeAgent");
  expect(request.runtimeMode).toBe("approval-required");
  expect(request.workspaceStrategy).toEqual({ type: "root", branch: "main" });
  expect(request.initialMessage?.context).toBeUndefined();
  expect(request.initialMessage?.text).toContain("review-start: question 1");
  expect(request.initialMessage?.text).not.toContain("Answer 1");
  await button("Bring back for fixes").click();
  await vi.waitFor(() =>
    expect(readComposerDraftPrompt({ environmentId: ENVIRONMENT_ID, threadId: source.id })).toMatch(
      /Existing notes.*Answer 0 for/s,
    ),
  );
  expect(dispatchedCommands().some((c) => c.type === "message.dispatch")).toBe(false);
  // Launching without manually picking a model must not lock the auto-recommendation as a saved preference.
  expect(localStorage.getItem(`lumicode.reviewer.v1.${ENVIRONMENT_ID}.openai`)).toBeNull();
});

it("omits root directory rules on first New worktree send while keeping project and global rules", async () => {
  using _environment = installFakeEnvironment([], { acceptCommands: true });
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  const calls: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      calls.push(input);
      const created = threadWithHistory(input.threadId ?? "wt-first", 1, input.modelSelection);
      replaceFakeShell([created]);
      return Effect.succeed({
        threadId: created.id,
        projection: projectionOf(created),
        resumed: false,
      });
    },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  writeLocalStorageValue(
    rulesKey(ENVIRONMENT_ID),
    [
      {
        id: "r-dir",
        scope: "directory",
        cwd: "/workspace/render",
        text: "Root dir only",
        enabled: true,
        createdAt: "2026-12-29",
      },
      {
        id: "r-proj",
        scope: "project",
        projectId: PROJECT_ID,
        text: "Project rule",
        enabled: true,
        createdAt: "2026-12-29",
      },
      {
        id: "r-glob",
        scope: "global",
        text: "Global rule",
        enabled: true,
        createdAt: "2026-12-29",
      },
    ],
    [],
    SavedRules,
  );
  const draftId = DraftId.make("draft-wt-rules");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-wt-rules"),
      envMode: "worktree",
      workspaceExplicit: true,
    });
  try {
    await page.viewport(1320, 820);
    const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
    await router.load();
    await using _app = await render(<AppRoot router={router} />, { router: false });
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
    await editor.click();
    await userEvent.keyboard("Create worktree task{Enter}");
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.workspaceStrategy).toEqual({ type: "worktree" });
    expect(calls[0]?.initialMessage?.context?.userRules).toEqual([
      { scope: "project", text: "Project rule" },
      { scope: "global", text: "Global rule" },
    ]);
  } finally {
    localStorage.removeItem(rulesKey(ENVIRONMENT_ID));
  }
});

it("skips tag-hidden waiting threads and returns to an unsent local draft when the 84px queue clears", async () => {
  const makeReq = (id: string) => ({
    id: RuntimeRequestId.make(id),
    kind: "command" as const,
    createdAt: DateTime.makeUnsafe("2026-10-19T00:00:00Z"),
  });
  const visibleBase = threadWithHistory("queue-visible", 1);
  const visibleReq = makeReq("approval-visible");
  const visibleWaiting = {
    ...visibleBase,
    pendingRequest: visibleReq,
    runtimeRequests: [
      {
        ...visibleReq,
        nodeId: NodeId.make("visible-node"),
        providerTurnId: null,
        nativeRequestRef: null,
        status: "pending" as const,
        responseCapability: {
          type: "live" as const,
          providerSessionId: ProviderSessionId.make("visible-session"),
        },
        resolvedAt: null,
      },
    ],
  };
  const hiddenReq = makeReq("approval-hidden");
  const hiddenWaiting = {
    ...threadWithHistory("queue-hidden", 1),
    tags: ["private"],
    pendingRequest: hiddenReq,
    runtimeRequests: [
      {
        ...hiddenReq,
        nodeId: NodeId.make("hidden-node"),
        providerTurnId: null,
        nativeRequestRef: null,
        status: "pending" as const,
        responseCapability: {
          type: "live" as const,
          providerSessionId: ProviderSessionId.make("hidden-session"),
        },
        resolvedAt: null,
      },
    ],
  };
  using _environment = installFakeEnvironment([visibleWaiting, hiddenWaiting], {
    acceptCommands: true,
    settings: { hideTaggedThreads: true, hiddenThreadTags: ["private"] },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make("draft-mini-return");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-mini-return"),
    });
  await page.viewport(1320, 820);
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await editor.click();
  await userEvent.keyboard("Unsent draft notes");
  await button("Mini window").click();
  await button("Hide latest reply").click();
  await page.viewport(440, 84);
  // Only the visible thread should appear; the tag-hidden thread must be excluded.
  await expect.element(button("1 waiting for you")).toBeVisible();
  await button("1 waiting for you").click();
  await page.viewport(440, 360);
  await expect.element(page.getByText("Pending 1/1")).toBeVisible();
  await button("Approve").click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "runtime-request.respond", requestId: visibleReq.id }),
    ),
  );
  replaceFakeShell([visibleBase, hiddenWaiting]);
  // After resolving the queue, return to /draft/$draftId with the unsent prompt intact.
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/draft/${draftId}`));
  await expect.element(button("Show latest reply")).toBeVisible();
  await expect.element(editor).toHaveTextContent("Unsent draft notes");
  expect(document.querySelector("[data-mini-waiting]")).toBeNull();
  await button("Restore full window").click();
  await page.viewport(1320, 820);
});
