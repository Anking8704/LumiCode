import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";

const state = vi.hoisted(() => ({
  providers: [] as ServerProvider[],
  local: [] as ServerProvider[],
  update: vi.fn(),
  manageable: new Set<string>(),
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => state.update }));
vi.mock("~/state/environments", () => ({
  useEnvironments: () => ({
    environments: [
      { environmentId: "remote", label: "Remote", connection: { phase: "connected" } },
      { environmentId: "local", label: "Local", connection: { phase: "connected" } },
      { environmentId: "offline", label: "Offline", connection: { phase: "disconnected" } },
    ],
  }),
  useEnvironmentProviders: () =>
    new Map([
      ["remote", state.providers],
      ["local", state.local],
      ["offline", state.providers],
    ]),
}));
vi.mock("~/state/session", () => ({
  useEnvironmentsWithScope: () => state.manageable,
}));
vi.mock("../../state/server", () => ({ serverEnvironment: { updateProvider: {} } }));

const checkedAt = "2026-10-19T03:00:00.000Z";

function provider(status: "queued" | "running" | "succeeded" | "failed"): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("claude"),
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: "2.1.303",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    updateState: {
      status,
      startedAt: checkedAt,
      finishedAt: status === "running" || status === "queued" ? null : "2026-10-19T04:00:00.000Z",
      message: status === "failed" ? "Update failed." : "Provider updated.",
      output: null,
    },
  };
}

function offer(
  name: string,
  version: string,
  latestVersion: string,
  canUpdate = true,
): ServerProvider {
  const { updateState: _, ...base } = provider("running");
  return {
    ...base,
    displayName: name,
    instanceId: ProviderInstanceId.make(name.toLowerCase()),
    driver: ProviderDriverKind.make(name === "Codex" ? "codex" : "acpRegistry"),
    version,
    versionAdvisory: {
      status: "behind_latest",
      currentVersion: version,
      latestVersion,
      canUpdate,
      updateCommand: null,
      checkedAt,
      message: null,
    },
  };
}

function setup(providers: ServerProvider[]) {
  state.providers = providers;
  state.local = [];
  state.manageable = new Set(["remote", "local"]);
  state.update.mockReset();
  localStorage.removeItem("lumicode:dismissed-provider-updates");
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

it("dismisses the current versions until a new one is available, including manual providers", async () => {
  setup([offer("Codex", "0.178.0", "0.180.0", false)]);
  await using screen = await render(<SidebarProviderUpdatePill />);
  const toggle = screen.getByRole("button", { name: "Codex 0.180.0 available" });
  await userEvent.click(toggle);
  await expect.element(page.getByText("Manual update required")).toBeVisible();
  expect(document.body.textContent).not.toContain("Update all providers");
  await userEvent.click(page.getByRole("button", { name: "Dismiss for now" }));
  expect(localStorage.getItem("lumicode:dismissed-provider-updates")).toContain("0.180.0");
  await screen.rerender(<SidebarProviderUpdatePill key="remounted" />);
  expect(screen.container.textContent).toBe("");
  state.providers = [offer("Codex", "0.178.0", "0.181.0", false)];
  await screen.rerender(<SidebarProviderUpdatePill key="remounted" />);
  await userEvent.click(screen.getByRole("button", { name: "Codex 0.181.0 available" }));
  await userEvent.click(page.getByRole("button", { name: "Go to settings" }));
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/providers"),
  );
  expect(screen.router?.state.location.search).toMatchObject({
    environmentId: "remote",
    instanceId: "codex",
  });
  expect(state.update).not.toHaveBeenCalled();
});

it("starts a single provider and keeps the live cancel control ahead of reminders and receipts", async () => {
  const codex = offer("Codex", "0.178.0", "0.180.0");
  setup([codex, offer("CodeBuddy", "2.189.0", "2.192.0")]);
  const gate = Promise.withResolvers<void>();
  state.update.mockReturnValueOnce(gate.promise);
  await using screen = await render(<SidebarProviderUpdatePill />);
  await userEvent.click(screen.getByRole("button", { name: "Provider updates · 2" }));
  await userEvent.click(page.getByRole("button", { name: "Update Codex" }));
  expect(document.querySelector('[data-slot="popover-popup"]')).toBeNull();
  expect(screen.container.textContent).toContain("Queued 1");
  expect(state.update.mock.calls.map(([request]) => request)).toEqual([
    { environmentId: "remote", input: { provider: "codex", instanceId: "codex" } },
  ]);
  state.providers[0] = { ...codex, updateState: provider("running").updateState! };
  await screen.rerender(<SidebarProviderUpdatePill />);
  expect(screen.container.textContent).toContain("Updating 1");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(state.update.mock.calls[1]?.[0]).toEqual({
    environmentId: "remote",
    input: { provider: "codex", instanceId: "codex", targetVersion: "cancel" },
  });
  await act(async () => gate.resolve());
  using _timers = fakeTimers();
  state.providers[0] = { ...codex, updateState: provider("failed").updateState! };
  await screen.rerender(<SidebarProviderUpdatePill />);
  await advance(180);
  expect(screen.container.textContent).toContain("update failed");
  await advance(8_000);
  await advance(180);
  expect(screen.container.textContent).toContain("Provider updates · 2");
});

it("settles provider updates independently and omits manual, offline and unauthorized targets", async () => {
  setup([
    offer("Codex", "0.178.0", "0.180.0"),
    offer("CodeBuddy", "2.189.0", "2.192.0"),
    offer("Manual", "1", "2", false),
  ]);
  state.local = [offer("Codex", "0.178.0", "0.180.0")];
  state.manageable.delete("local");
  const second = Promise.withResolvers<void>();
  state.update.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(second.promise);
  await using screen = await render(<SidebarProviderUpdatePill />);
  await userEvent.click(screen.getByRole("button", { name: "Provider updates · 4" }));
  await expect.element(page.getByText("Provider management permission required")).toBeVisible();
  expect(document.body.textContent).not.toContain("Offline");
  await userEvent.click(page.getByRole("button", { name: "Update all providers" }));
  expect(state.update.mock.calls.map(([request]) => request)).toEqual([
    { environmentId: "remote", input: { provider: "codex", instanceId: "codex" } },
    { environmentId: "remote", input: { provider: "acpRegistry", instanceId: "codebuddy" } },
  ]);
  expect(screen.container.textContent).toContain("Queued 1");
  await act(async () => second.resolve());
});

// Fake timers move past the exit before any real transitionend can fire, like a skipped or
// cancelled transition in the app.
describe("SidebarProviderUpdatePill exit", () => {
  it("replaces a finished update's spinner with success, then dismisses it", async () => {
    setup([provider("running")]);
    await using screen = await render(<SidebarProviderUpdatePill />);
    using _timers = fakeTimers();
    expect(screen.container.querySelector('[role="status"]')).not.toBeNull();

    setup([provider("succeeded")]);
    await screen.rerender(<SidebarProviderUpdatePill />);
    await advance(180);
    expect(screen.container.textContent).toContain("Claude updated: v2.1.303");
    expect(screen.container.querySelector('[role="status"]')).toBeNull();

    await advance(3_000);
    await advance(180);
    expect(screen.container.textContent).toBe("");
  });
});

it("shows running and queued updates across connected machines and cancels only those instances", async () => {
  setup([provider("running")]);
  state.local = [provider("queued")];
  await using screen = await render(<SidebarProviderUpdatePill />);
  expect(screen.container.textContent).toContain("Updating 1 · Queued 1");
  const main = screen.container.querySelector("[data-provider-update-main]")!;
  expect(main.getAttribute("aria-label")).toContain("Remote");
  expect(main.getAttribute("aria-label")).toContain("Local");
  expect(main.getAttribute("aria-label")).not.toContain("Offline");
  await act(async () =>
    screen.container
      .querySelector<HTMLButtonElement>("button:not([data-provider-update-main])")!
      .click(),
  );
  expect(state.update.mock.calls.map(([request]) => request)).toEqual(
    ["remote", "local"].map((environmentId) => ({
      environmentId,
      input: { provider: "claudeAgent", instanceId: "claude", targetVersion: "cancel" },
    })),
  );
});
