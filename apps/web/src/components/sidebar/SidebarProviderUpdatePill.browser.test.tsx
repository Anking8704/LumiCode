import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";

const state = vi.hoisted(() => ({
  providers: [] as ServerProvider[],
  local: [] as ServerProvider[],
  update: vi.fn(),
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
  useEnvironmentsWithScope: () => new Set(["remote", "local", "offline"]),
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

function setup(providers: ServerProvider[]) {
  state.providers = providers;
  state.local = [];
  state.update.mockClear();
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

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
