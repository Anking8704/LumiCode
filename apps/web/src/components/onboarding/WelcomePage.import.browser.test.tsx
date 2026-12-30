import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { nativeLanguageName } from "@t3tools/client-runtime/locales";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type AgentSessionProjectCandidate,
  type AuthEnvironmentScope,
  type AuthSessionState,
  type EnvironmentCloudLinkStateResult,
  type ServerProvider,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { AsyncResult, Atom } from "effect/reactivity";
import { getLocale } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";

type SessionResult = AsyncResult.AsyncResult<AuthSessionState, Error>;
type Project = { id: ProjectId; environmentId: EnvironmentId; workspaceRoot: string };
type CreateProjectInput = {
  environmentId: EnvironmentId;
  input: { projectId: ProjectId; workspaceRoot: string };
};
const state = vi.hoisted(() => ({
  sessions: new Map<string, unknown>(),
  projects: null as unknown,
  providers: null as unknown,
  config: null as unknown,
  settings: null as unknown,
  saveClientSettings: vi.fn(),
  updateSettings: vi.fn(),
  candidates: null as unknown,
  createProject: vi.fn(),
  importThreads: vi.fn(),
  refreshProviders: vi.fn(),
  mutateProviderInstance: vi.fn(),
  completeOnboarding: vi.fn(),
  onDone: vi.fn(),
  scan: vi.fn(),
  refreshScan: vi.fn(),
  waitForProject: vi.fn(),
  cloud: false,
  auth: { isLoaded: true, isSignedIn: false, userId: null as string | null },
  linkState: null as unknown,
  linkError: null as string | null,
  refreshLinkState: vi.fn(),
  scanError: null as string | null,
  scanPending: false,
  runningTerminalIds: null as unknown,
  openTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  closeTerminal: vi.fn(),
}));

vi.mock(import("@t3tools/client-runtime/state/session"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    createEnvironmentSessionAtoms: ((runtime: never) => ({
      ...actual.createEnvironmentSessionAtoms(runtime),
      sessionStateAtom: (id: EnvironmentId) => state.sessions.get(id),
    })) as never,
  };
});
vi.mock(import("../../cloud/publicConfig"), async (original) => ({
  ...(await original()),
  hasCloudPublicConfig: () => state.cloud,
}));
vi.mock(import("@clerk/react"), async (original) => ({
  ...(await original()),
  useAuth: (() => state.auth) as never,
}));
vi.mock(import("../clerk/clerkLoadFailure"), async (original) => ({
  ...(await original()),
  useClerkLoadFailed: () => false,
}));
vi.mock(import("../clerk/useT3ConnectAuthPrompt"), async (original) => ({
  ...(await original()),
  useT3ConnectAuthPrompt: (() => ({ openAuthPrompt: () => {} })) as never,
}));
vi.mock(import("../../cloud/cloudLinkState"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useCloudLinkState: (() => ({
      data: useAtomValue(state.linkState as Atom.Atom<EnvironmentCloudLinkStateResult | null>),
      error: state.linkError,
      isPending: false,
      refresh: state.refreshLinkState,
    })) as never,
  };
});
vi.mock(import("../../onboarding/firstRun"), async (original) => ({
  ...(await original()),
  completeOnboarding: state.completeOnboarding,
}));
vi.mock(import("../../hooks/useSettings"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    updateClientSettings: (patch: Parameters<typeof actual.updateClientSettings>[0]) =>
      actual.persistClientSettingsPatch(patch, state.saveClientSettings),
  };
});
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    isReady: true,
    environments: [
      { environmentId: "primary", label: "primary", connection: { phase: "disconnected" } },
    ],
  })) as never,
  usePrimaryEnvironmentId: (() => "primary") as never,
  useEnvironmentProviders: () =>
    new Map([
      [primaryId, useAtomValue(state.providers as Atom.Atom<ReadonlyArray<ServerProvider>>)],
    ]),
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: (() => state.providers) as never,
      configValueAtom: (() => state.config) as never,
      settingsValueAtom: (() => state.settings) as never,
      updateSettings: "updateSettings" as never,
      refreshProviders: "refreshProviders" as never,
      mutateProviderInstance: "mutateProviderInstance" as never,
    },
  };
});
vi.mock(import("../../state/entities"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useProjects: (() => useAtomValue(state.projects as Atom.Atom<Project[]>)) as never,
    readProjects: (() => appAtomRegistry.get(state.projects as Atom.Atom<Project[]>)) as never,
    waitForProject: ((ref: unknown) => state.waitForProject(ref)) as never,
  };
});
vi.mock(import("../../state/projects"), async (original) => ({
  ...(await original()),
  projectEnvironment: { create: "createProject" } as never,
}));
vi.mock(import("../../state/agentSessions"), async (original) => ({
  ...(await original()),
  agentSessionImport: "importThreads" as never,
}));
vi.mock(import("../../onboarding/useProjectScans"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useProjectScans: (ids: readonly EnvironmentId[]) => {
      const candidates = useAtomValue(
        state.candidates as Atom.Atom<AgentSessionProjectCandidate[]>,
      );
      return ids.map((environmentId) => {
        state.scan({ environmentId });
        return {
          environmentId,
          data: (state.scanPending ? null : { candidates, truncated: false }) as never,
          isPending: state.scanPending,
          error: state.scanError,
          refresh: state.refreshScan,
        };
      });
    },
  };
});
vi.mock(import("../../state/terminal"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    terminalEnvironment: {
      ...actual.terminalEnvironment,
      open: "openTerminal",
      write: "writeTerminal",
      close: "closeTerminal",
    } as never,
  };
});
vi.mock(import("../../state/terminalSessions"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useThreadRunningTerminalIds: (() =>
      useAtomValue(state.runningTerminalIds as Atom.Atom<ReadonlyArray<string>>)) as never,
  };
});
vi.mock(import("../ThreadTerminalDrawer"), async (original) => ({
  ...(await original()),
  TerminalViewport: () => <div />,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((
    command:
      | "createProject"
      | "importThreads"
      | "refreshProviders"
      | "updateSettings"
      | "mutateProviderInstance"
      | "openTerminal"
      | "writeTerminal"
      | "closeTerminal",
  ) => state[command]) as never,
}));

vi.mock(import("../../hooks/useHandleNewThread"), async (original) => ({
  ...(await original()),
  useNewThreadHandler: () => vi.fn(),
}));

import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../../hooks/useSettings";
import { readThemePreference, refreshTheme } from "../../hooks/useTheme";
import { startI18n, whenLocaleReady } from "../../i18n/runtime";
import { Route as WelcomeRoute } from "../../routes/welcome";
import {
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_FOLLOW_SYSTEM_STORAGE_KEY,
} from "../../themePalette";
import { onboardingProjectKey } from "../../onboarding/projectImport.logic";
import { welcomeImportSelectionKey } from "../../onboarding/welcomeState";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { collaborationKey } from "../chat/subagentRoster";
import { WelcomePage } from "./WelcomePage";

const primaryId = EnvironmentId.make("primary");
const readyClaude: ServerProvider = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};

function session(scopes: ReadonlyArray<AuthEnvironmentScope>): AuthSessionState {
  return {
    authenticated: true,
    scopes: [AuthOrchestrationReadScope, ...scopes],
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["bearer-access-token"],
      sessionCookieName: "t3_session",
    },
  };
}

function sessionAtom(environmentId: EnvironmentId) {
  return state.sessions.get(environmentId) as Atom.Writable<SessionResult>;
}

function projectsAtom() {
  return state.projects as Atom.Writable<ReadonlyArray<Project>>;
}

function candidatesAtom() {
  return state.candidates as Atom.Writable<ReadonlyArray<AgentSessionProjectCandidate>>;
}

function setGrant(environmentId: EnvironmentId, allowed: boolean) {
  appAtomRegistry.set(
    sessionAtom(environmentId),
    AsyncResult.success(session(allowed ? [AuthOrchestrationOperateScope] : [])),
  );
}

// Default selection only picks recently active projects, so pin "now".
const NOW = Date.parse("2026-01-01T00:00:00.000Z");

function candidate(
  path: string,
  overrides: Partial<AgentSessionProjectCandidate> = {},
): AgentSessionProjectCandidate {
  return {
    path,
    title: path.split("/").at(-1)!,
    sources: ["codex"],
    threadCount: 10,
    lastActiveAt: new Date(NOW - 60_000).toISOString(),
    alreadyImported: false,
    ...overrides,
  };
}

function recordProject({ environmentId, input }: CreateProjectInput) {
  appAtomRegistry.set(projectsAtom(), [
    ...appAtomRegistry.get(projectsAtom()),
    { id: input.projectId, environmentId, workspaceRoot: input.workspaceRoot },
  ]);
  return AsyncResult.success(undefined);
}

// Resolves once the project reaches the mocked projects atom; the real helper's timeout is
// replaced per test with a rejection.
function waitForRecordedProject(ref: { environmentId: EnvironmentId; projectId: string }) {
  const find = () =>
    appAtomRegistry
      .get(projectsAtom())
      .find(
        (project) => project.id === ref.projectId && project.environmentId === ref.environmentId,
      );
  return new Promise<Project>((resolve) => {
    const current = find();
    if (current) return resolve(current);
    const unsubscribe = appAtomRegistry.subscribe(projectsAtom(), () => {
      const project = find();
      if (!project) return;
      unsubscribe();
      resolve(project);
    });
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function pageText() {
  return document.body.textContent ?? "";
}

function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

async function click(label: string) {
  const target = button(label);
  expect(target.disabled).toBe(false);
  await act(async () => target.click());
}

// Agent history is read only after "Find my projects", so most cases press it right away.
async function mountWelcome({ findProjects = true, locale = "en" } = {}) {
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(
    await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <WelcomePage environmentId={primaryId} onDone={state.onDone} />
      </RegistryContext.Provider>,
      { locale },
    ),
  );
  if (findProjects && pageText().includes("Find my projects")) await click("Find my projects");
  const owned = stack.move();
  return Object.assign(screen, { [Symbol.asyncDispose]: () => owned.disposeAsync() });
}

// The mocked modules read `state`, so every test starts by replacing all of it.
// Returns the clock spy so each test can `using` it; the spy would otherwise outlive the test.
function setup() {
  const now = vi.spyOn(Date, "now").mockReturnValue(NOW);
  state.sessions.clear();
  for (const id of [primaryId]) {
    state.sessions.set(
      id,
      Atom.make<SessionResult>(AsyncResult.success(session([AuthOrchestrationOperateScope]))).pipe(
        Atom.keepAlive,
      ),
    );
  }
  state.projects = Atom.make<ReadonlyArray<Project>>([]).pipe(Atom.keepAlive);
  state.providers = Atom.make<ReadonlyArray<ServerProvider>>([readyClaude]).pipe(Atom.keepAlive);
  state.config = Atom.make(null).pipe(Atom.keepAlive);
  state.settings = Atom.make(DEFAULT_SERVER_SETTINGS).pipe(Atom.keepAlive);
  state.saveClientSettings.mockReset().mockResolvedValue(undefined);
  state.updateSettings.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.candidates = Atom.make<ReadonlyArray<AgentSessionProjectCandidate>>([
    candidate("/projects/first"),
    candidate("/projects/second"),
  ]).pipe(Atom.keepAlive);
  state.createProject
    .mockReset()
    .mockImplementation(async (input: CreateProjectInput) => recordProject(input));
  state.importThreads
    .mockReset()
    .mockResolvedValue(AsyncResult.success({ importedCount: 1, skippedCount: 0 }));
  state.refreshProviders.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.mutateProviderInstance.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.completeOnboarding.mockReset().mockResolvedValue(undefined);
  state.onDone.mockReset();
  state.scan.mockReset();
  state.refreshScan.mockReset();
  state.waitForProject.mockReset().mockImplementation(waitForRecordedProject);
  state.cloud = false;
  state.auth = { isLoaded: true, isSignedIn: false, userId: null };
  state.linkState = Atom.make<EnvironmentCloudLinkStateResult | null>(null).pipe(Atom.keepAlive);
  state.linkError = null;
  state.refreshLinkState.mockReset();
  state.scanError = null;
  state.scanPending = false;
  state.runningTerminalIds = Atom.make<ReadonlyArray<string>>([]).pipe(Atom.keepAlive);
  for (const command of [state.openTerminal, state.writeTerminal, state.closeTerminal]) {
    command.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  }
  localStorage.removeItem(welcomeImportSelectionKey(primaryId));
  return now;
}

function hydratedSettings(onboardingCompletedAt: string | null = null) {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt });
  return { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
}

it("starts in Chinese, switches themes and language, then keeps the model and collaboration through the tour", async () => {
  using _now = setup();
  using _settings = hydratedSettings();
  const key = collaborationKey(primaryId);
  localStorage.removeItem(key);
  using _storage = {
    [Symbol.dispose]() {
      for (const item of [
        key,
        "t3code:theme",
        THEME_APPEARANCE_MODE_STORAGE_KEY,
        THEME_FOLLOW_SYSTEM_STORAGE_KEY,
      ])
        localStorage.removeItem(item);
      refreshTheme();
    },
  };
  appAtomRegistry.set(
    sessionAtom(primaryId),
    AsyncResult.success(session([AuthOrchestrationOperateScope, AuthSettingsWriteScope])),
  );
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    {
      ...readyClaude,
      models: [
        { slug: "original", name: "Original model", isCustom: false, capabilities: {} },
        { slug: "target", name: "Target model", isCustom: false, capabilities: {} },
      ],
    },
  ]);
  startI18n();
  await whenLocaleReady();
  await using screen = await mountWelcome({ findProjects: false, locale: getLocale() });
  const language = screen.getByRole("combobox", { name: "语言" });
  await expect.element(language).toHaveTextContent(nativeLanguageName("zh"));
  await expect.element(screen.getByRole("heading", { name: "欢迎使用 LumiCode" })).toBeVisible();
  const root = document.documentElement;
  const wallpaper = () =>
    getComputedStyle(screen.container.querySelector(".welcome-backdrop")!).backgroundImage;
  const theme = (name: RegExp) => screen.getByRole("button", { name });
  await expect.element(theme(/Frostveil/)).toHaveAttribute("aria-pressed", "true");
  await click("浅色");
  expect(wallpaper()).toContain("frostveil-day.jpg");
  await theme(/Sakura Mist/).click();
  expect(readThemePreference()).toBe("sakura-mist");
  expect(wallpaper()).toContain("sakura-mist-day.jpg");
  await click("深色");
  expect(root.classList.contains("dark")).toBe(true);
  expect(wallpaper()).toContain("sakura-mist.jpg");
  await theme(/Rinko Nocturne/).click();
  expect(wallpaper()).toContain("rinko-nocturne.jpg");
  await theme(/Cyber Terminal/).click();
  expect(root.dataset.themeId).toBe("cyber-terminal");
  expect(wallpaper()).not.toContain(".jpg");
  await language.click();
  await expect.element(page.getByRole("option", { name: "跟随系统" })).toBeVisible();
  await page.getByRole("option", { name: nativeLanguageName("en") }).click();
  await vi.waitFor(() =>
    expect(state.saveClientSettings).toHaveBeenCalledWith(
      expect.objectContaining({ language: "en" }),
    ),
  );
  await expect.element(screen.getByRole("heading", { name: "Welcome to LumiCode" })).toBeVisible();
  await click("Choose a model");
  await screen.getByRole("button", { name: "Choose a provider and model" }).click();
  await page.getByPlaceholder("Search models...").fill("Target");
  await page.getByRole("option", { name: /Target model/i }).click();
  await vi.waitFor(() =>
    expect(state.updateSettings).toHaveBeenCalledWith({
      environmentId: primaryId,
      input: {
        patch: { defaultModelSelection: { instanceId: readyClaude.instanceId, model: "target" } },
      },
    }),
  );
  await click("Continue to subagents");
  const collaboration = screen.getByRole("switch", { name: "Multi-agent collaboration" });
  await collaboration.click();
  await click("Previous step");
  await click("Continue to subagents");
  await expect.element(collaboration).toBeChecked();
  expect(state.scan).not.toHaveBeenCalled();
  await click("Explore key features");
  await expect
    .element(screen.getByRole("heading", { name: "LumiCode in 15 seconds" }))
    .toBeVisible();
  expect(pageText()).toContain("Independent review");
  expect(pageText()).toContain("Save as rule");
  expect(pageText()).toContain("Pair phone");
  await expect.element(screen.getByLabelText("Ctrl+Shift+M")).toBeVisible();
  await screen.getByRole("button", { name: "Team and projects" }).click();
  await expect.element(collaboration).toBeChecked();
  await click("Explore key features");
  await click("Enter LumiCode");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
});

it("waits for final confirmation on the tour before importing selected projects", async () => {
  using _now = setup();
  using _settings = hydratedSettings();
  await using _screen = await mountWelcome({ findProjects: false });
  await click("Choose a model");
  await click("Continue to subagents");
  await click("Find my projects");
  await click("Explore key features");
  await click("Previous step");
  await click("Explore key features");
  expect(state.createProject).not.toHaveBeenCalled();
  await click("Import 2 projects and start");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).toHaveBeenCalledTimes(2);
  expect(state.importThreads).toHaveBeenCalledTimes(2);
});

it("opens /welcome?replay=1 after onboarding and returns without saving preferences or resuming an import", async () => {
  using _now = setup();
  using _settings = hydratedSettings("2026-01-01T00:00:00.000Z");
  const key = welcomeImportSelectionKey(primaryId);
  const first = onboardingProjectKey(primaryId, "/projects/first");
  const saved = JSON.stringify({ knownKeys: [first], keys: [first], optedOut: false });
  localStorage.setItem(key, saved);
  using _selection = { [Symbol.dispose]: () => localStorage.removeItem(key) };
  const root = createRootRoute();
  const welcome = createRoute({
    getParentRoute: () => root,
    path: "welcome",
    validateSearch: WelcomeRoute.options.validateSearch!,
    component: WelcomeRoute.options.component!,
  });
  const router = createRouter({
    routeTree: root.addChildren([
      welcome,
      createRoute({ getParentRoute: () => root, path: "/" }),
      createRoute({ getParentRoute: () => root, path: "settings/about" }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/settings/about"] }),
  });
  await router.load();
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <RouterProvider router={router} />
    </RegistryContext.Provider>,
    // Use the real welcome route and search parser rather than the render helper's empty router.
    { router: false, locale: "zh" },
  );
  await act(() =>
    router.navigate({ to: "/welcome", search: { replay: 1 }, state: { welcomeFromAbout: true } }),
  );
  await expect.element(screen.getByRole("button", { name: "退出引导" })).toBeVisible();
  const original = readThemePreference();
  await screen.getByRole("button", { name: /Sakura Mist/ }).click();
  expect(document.documentElement.dataset.themeId).toBe("sakura-mist");
  expect(readThemePreference()).toBe(original);
  await screen.getByRole("combobox", { name: "语言" }).click();
  await page.getByRole("option", { name: nativeLanguageName("en") }).click();
  await expect.element(screen.getByRole("button", { name: "Choose a model" })).toBeVisible();
  await click("Choose a model");
  await click("Continue to subagents");
  await expect
    .element(screen.getByRole("switch", { name: "Multi-agent collaboration" }))
    .toBeDisabled();
  await click("Explore key features");
  await click("Finish and return");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/settings/about");
    expect(document.documentElement.dataset.themeId).toBe(original);
    expect(getLocale()).toBe("zh");
  });
  await act(() =>
    router.navigate({ to: "/welcome", search: { replay: 1 }, hash: "projects:primary" }),
  );
  await expect.element(screen.getByRole("button", { name: "退出引导" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/"));
  expect(state.completeOnboarding).not.toHaveBeenCalled();
  expect(state.scan).not.toHaveBeenCalled();
  expect(state.createProject).not.toHaveBeenCalled();
  expect(state.importThreads).not.toHaveBeenCalled();
  expect(state.updateSettings).not.toHaveBeenCalled();
  expect(state.saveClientSettings).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBe(saved);
});

it("skips read-only setup without importing a previously selected project", async () => {
  using _now = setup();
  using _settings = hydratedSettings();
  setGrant(primaryId, false);
  const key = welcomeImportSelectionKey(primaryId);
  const first = onboardingProjectKey(primaryId, "/projects/first");
  const saved = JSON.stringify({ knownKeys: [first], keys: [first], optedOut: false });
  localStorage.setItem(key, saved);
  using _selection = { [Symbol.dispose]: () => localStorage.removeItem(key) };
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    {
      ...readyClaude,
      models: [{ slug: "original", name: "Original model", isCustom: false, capabilities: {} }],
    },
  ]);
  await using screen = await mountWelcome({ findProjects: false });
  await click("Choose a model");
  expect(pageText()).toContain("This connection cannot change the default model.");
  await expect
    .element(screen.getByRole("button", { name: "Choose a provider and model" }))
    .toBeDisabled();
  await click("Skip setup");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
  expect(state.updateSettings).not.toHaveBeenCalled();
  expect(state.createProject).not.toHaveBeenCalled();
  expect(state.importThreads).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBe(saved);
});

it("reads no agent history until Find my projects is pressed, which can also allow usage stats", async () => {
  using _now = setup();
  using _settings = hydratedSettings("2026-01-01T00:00:00.000Z");
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    environment: { platform: { os: "darwin" } },
    settings: { providerInstances: {} },
  });
  await using _screen = await mountWelcome({ findProjects: false });
  expect(pageText()).toContain("Bring in your projects");
  expect(state.scan).not.toHaveBeenCalled();

  await click("Find my projects");
  expect(state.scan).toHaveBeenCalledWith({ environmentId: primaryId });
  expect(state.mutateProviderInstance).toHaveBeenCalledWith({
    environmentId: primaryId,
    input: {
      patch: {},
      providerInstanceMutation: {
        operation: "upsert",
        instanceId: readyClaude.instanceId,
        instance: { driver: readyClaude.driver, usageAccess: "allowed" },
      },
    },
  });
  await vi.waitFor(() => button("Import 2 projects and start"));
});

it("completes accepted imports when permission is revoked after the final server write", async () => {
  using _now = setup();
  using _settings = hydratedSettings("2026-01-01T00:00:00.000Z");
  appAtomRegistry.set(candidatesAtom(), [candidate("/projects/first")]);
  const imported = deferred<{ importedCount: number; skippedCount: number }>();
  state.importThreads.mockImplementationOnce(async () =>
    AsyncResult.success(await imported.promise),
  );
  await using _screen = await mountWelcome();
  await click("Import 1 project and start");
  await act(async () => {
    setGrant(primaryId, false);
    imported.resolve({ importedCount: 1, skippedCount: 0 });
    await imported.promise;
  });
  expect(state.createProject).toHaveBeenCalledOnce();
  expect(state.importThreads).toHaveBeenCalledOnce();
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
  expect(state.onDone).toHaveBeenCalledOnce();
});

it("leaves the Settings import with Back or Escape without importing or finishing setup", async () => {
  using _now = setup();
  using _settings = hydratedSettings();
  const onCancel = vi.fn();
  await using _screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <WelcomePage
        environmentId={primaryId}
        onDone={state.onDone}
        onCancel={onCancel}
        reviewProjects
      />
    </RegistryContext.Provider>,
  );
  await vi.waitFor(() => button("Import 2 projects and start"));

  await click("Back");
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(onCancel).toHaveBeenCalledTimes(2);
  expect(state.createProject).not.toHaveBeenCalled();
  expect(state.completeOnboarding).not.toHaveBeenCalled();
  expect(state.onDone).not.toHaveBeenCalled();
});

it("waits for a ready agent to start, and Start without an agent still finishes setup", async () => {
  using _now = setup();
  using _settings = hydratedSettings("2026-01-01T00:00:00.000Z");
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, []);
  await using _screen = await mountWelcome();
  expect(button("Start").disabled).toBe(true);
  // With no agent turned on there is no history to look through.
  expect(pageText()).not.toContain("Find my projects");
  expect(state.scan).not.toHaveBeenCalled();

  await click("Start without an agent");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).not.toHaveBeenCalled();
});

it("checks an agent again once its install command finishes in the setup terminal", async () => {
  using _now = setup();
  using _settings = hydratedSettings("2026-01-01T00:00:00.000Z");
  appAtomRegistry.set(
    sessionAtom(primaryId),
    AsyncResult.success(session([AuthOrchestrationOperateScope, AuthTerminalOperateScope])),
  );
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    cwd: "/Users/dev",
    environment: { platform: { os: "darwin" } },
    keybindings: [],
    settings: { providerInstances: {}, projectSettingsOverrides: {} },
  });
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    { ...readyClaude, installed: false, status: "error", auth: { status: "unknown" } },
  ]);
  await using _screen = await mountWelcome();
  // An older server cannot install Claude Code itself, so its install step opens the terminal.
  await vi.waitFor(() => button("Set up"));
  await click("Set up");
  await click("Open terminal");
  await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledOnce());
  const { terminalId } = state.openTerminal.mock.calls[0]![0].input;
  const runningTerminalIds = state.runningTerminalIds as Atom.Writable<ReadonlyArray<string>>;
  const recheck = { environmentId: primaryId, input: { instanceId: readyClaude.instanceId } };

  await act(async () => appAtomRegistry.set(runningTerminalIds, [terminalId]));
  expect(state.refreshProviders).not.toHaveBeenCalledWith(recheck, {
    signal: expect.any(AbortSignal),
  });
  // The shell stays open at its prompt after the install, so only the command exits.
  await act(async () => appAtomRegistry.set(runningTerminalIds, []));
  expect(state.refreshProviders).toHaveBeenCalledWith(recheck, { signal: expect.any(AbortSignal) });
  expect(state.closeTerminal).not.toHaveBeenCalled();
});

it.each(["Cancel", "Skip"])(
  "shows project progress and ignores late replies after %s",
  async (action) => {
    using _now = setup();
    using _settings = hydratedSettings("2026-01-01T00:00:00.000Z");
    appAtomRegistry.set(candidatesAtom(), [
      candidate("/projects/first"),
      candidate("/projects/second"),
    ]);
    const gate = deferred<{ importedCount: number; skippedCount: number }>();
    state.importThreads.mockImplementationOnce(async () => AsyncResult.success(await gate.promise));
    await using _screen = await mountWelcome();
    await click("Import 2 projects and start");
    expect(pageText()).toContain("Importing project 1 of 2");
    await click(action);
    expect(pageText()).not.toContain("Importing project 1 of 2");
    await act(async () => {
      gate.resolve({ importedCount: 1, skippedCount: 0 });
      await gate.promise;
    });
    expect(state.createProject).toHaveBeenCalledOnce();
    expect(state.importThreads).toHaveBeenCalledOnce();
    expect(state.onDone).toHaveBeenCalledTimes(action === "Skip" ? 1 : 0);
    // The first project already exists. Only the other one is new on retry.
    if (action === "Cancel") expect(button("Import 1 project and start").disabled).toBe(false);
  },
);
