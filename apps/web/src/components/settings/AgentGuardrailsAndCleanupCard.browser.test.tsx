import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { AgentGuardrailsAndCleanupCard } from "./AgentGuardrailsAndCleanupCard";

const api = vi.hoisted(() => ({ save: vi.fn(), cleanup: vi.fn(), writable: true }));
vi.mock("../../state/server", async (original) => {
  const actual = await original<typeof import("../../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make({
    settings: { enforceResourceGuard: true, enforcePostTaskCleanup: true },
    environment: { capabilities: { artifactCleanup: true } },
  });
  const allowed = Atom.make(true);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: () => config,
      updateSettings: { label: "guard", permissionAtom: () => allowed },
      cleanupArtifacts: { label: "artifacts", permissionAtom: () => allowed },
    },
  };
});
vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => api.writable,
}));
vi.mock("../../state/use-atom-command", async (original) => ({
  ...(await original<typeof import("../../state/use-atom-command")>()),
  useAtomCommand: (command: { label: string }) =>
    command.label === "guard" ? api.save : api.cleanup,
}));

const id = EnvironmentId.make("review");
const installer = "D:\\Projects\\Application\\release\\LumiCode-0.2.0-x64.exe";
const tool = "D:\\Managed\\tools\\codex\\0.1.0";
const preview = {
  dryRun: true,
  scannedItems: 5,
  skippedItems: 0,
  skipped: [],
  keepLatestCount: 1,
  candidates: [
    {
      id: "a",
      path: installer,
      companions: [installer + ".sha256"],
      category: "oldReleasePackages",
      bytes: 8 * 1024 ** 2,
      version: "0.2.0",
      keptVersions: ["0.3.0"],
    },
    {
      id: "b",
      path: tool,
      companions: [],
      category: "unusedManagedTools",
      bytes: 4 * 1024 ** 2,
      version: "0.1.0",
      keptVersions: ["0.2.0"],
    },
  ],
};

it("saves a guard and executes only the selected preview rows on the displayed host", async () => {
  api.writable = true;
  api.save.mockResolvedValue({ _tag: "Success" });
  api.cleanup.mockResolvedValueOnce({ _tag: "Success", value: preview }).mockResolvedValueOnce({
    _tag: "Success",
    value: { ...preview, dryRun: false, deletedItems: 1, reclaimedBytes: 4 * 1024 ** 2 },
  });
  const previous = { width: window.innerWidth, height: window.innerHeight };
  await using restore = {
    [Symbol.asyncDispose]: () => page.viewport(previous.width, previous.height),
  };
  await page.viewport(850, 860);
  await using screen = await render(<AgentGuardrailsAndCleanupCard environmentId={id} />);
  const toggle = screen.getByRole("switch", { name: /resource check/ });
  await expect.element(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  expect(api.save).toHaveBeenCalledWith({
    environmentId: id,
    input: { patch: { enforceResourceGuard: false } },
  });
  await screen.getByRole("button", { name: /Scan for old installers/ }).click();
  expect(api.cleanup).toHaveBeenCalledWith({ environmentId: id, input: { dryRun: true } });
  await expect.element(screen.getByText(installer + ".sha256")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /free 12.00 MB/ })).toBeEnabled();
  await page.viewport(320, 860);
  expect(screen.container.scrollWidth).toBeLessThanOrEqual(screen.container.clientWidth);
  await screen.getByRole("checkbox", { name: installer, exact: true }).click();
  await screen.getByRole("button", { name: /free 4.00 MB/ }).click();
  expect(api.cleanup).toHaveBeenLastCalledWith({
    environmentId: id,
    input: {
      dryRun: false,
      selectedIds: ["b"],
      categories: ["unusedManagedTools"],
      keepLatestCount: 1,
    },
  });
  await expect
    .element(screen.getByRole("button", { name: /Clean safely/ }))
    .not.toBeInTheDocument();
  const status = screen.getByRole("status").element().textContent;
  expect(
    status
      ?.replace(/\p{Cf}/gu, "")
      .replace(/\s+/g, " ")
      .trim(),
  ).toBe("1 removed · 4.00 MB freed");
});

it("disables settings and scanning without settings write access", async () => {
  api.writable = false;
  await using screen = await render(<AgentGuardrailsAndCleanupCard environmentId={id} />);
  await expect.element(screen.getByRole("switch", { name: /task finishes/ })).toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: /Scan for old installers/ }))
    .toBeDisabled();
});
