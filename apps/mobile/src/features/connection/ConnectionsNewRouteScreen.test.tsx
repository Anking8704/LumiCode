import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import { fixture as updateFixture } from "../updates/androidUpdate.test-support";
import type { AndroidSelfUpdater } from "../updates/androidSelfUpdate";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";

const { Children, harness } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  harness: {
    // The app-wide error slot other features (composer sends, branch refreshes) write to.
    pendingConnectionError: null as string | null,
    updater: null as AndroidSelfUpdater | null,
    connectPress: vi.fn(),
    select: vi.fn(),
    reach: vi.fn(),
    scan: null as null | ((event: { data: string }) => void),
    paste: vi.fn(),
    isFocused: true,
    appState: "active",
    appListeners: new Set<() => void>(),
    cameraGranted: true,
    requestCamera: vi.fn(),
    navigation: {
      canGoBack: () => true,
      navigate: vi.fn(),
      getParent: () => undefined,
      getState: () => ({
        key: "root",
        index: 1,
        routes: [{ name: "Home", key: "existing-home" }, { name: "SettingsEnvironments" }],
      }),

      goBack: vi.fn(),
      dispatch: vi.fn(),
      isFocused: () => harness.isFocused,
    },
    leaveSettingsPage: vi.fn(),
    haptics: vi.fn(async () => {}),
  },
}));

vi.mock("../updates/androidUpdateClient", () => ({
  get androidUpdater() {
    return harness.updater;
  },
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return harness.appState;
    },
    addEventListener: (_event: string, listener: () => void) => {
      harness.appListeners.add(listener);
      return { remove: () => harness.appListeners.delete(listener) };
    },
  },
  ActivityIndicator: () => null,
  View: Children,
  Pressable: ({
    children,
    accessibilityLabel,
    onPress,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    onPress?(): void;
  }) =>
    accessibilityLabel && onPress ? (
      <button aria-label={accessibilityLabel} onClick={onPress}>
        {children}
      </button>
    ) : (
      children
    ),
  Linking: { openSettings: vi.fn() },
  StyleSheet: { absoluteFill: {} },
}));
vi.mock("react-native-svg", () => ({
  default: Children,
  Defs: Children,
  Circle: () => null,
  Path: () => null,
  RadialGradient: Children,
  Rect: () => null,
  Stop: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: vi.fn() },
  useIsFocused: () => harness.isFocused,
  useNavigation: () => harness.navigation,
  useRoute: () => ({ name: "ConnectionsNew" }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("@clerk/expo", () => ({ useAuth: () => ({ isLoaded: false, isSignedIn: false }) }));
vi.mock("expo-camera", () => ({
  CameraView: ({ onBarcodeScanned }: { onBarcodeScanned: typeof harness.scan }) => {
    harness.scan = onBarcodeScanned;
    return <div data-camera="active" />;
  },
  useCameraPermissions: () => [{ granted: harness.cameraGranted }, harness.requestCamera],
}));
vi.mock("expo-clipboard", () => ({ getStringAsync: harness.paste }));
vi.mock("../home/home-list-options", () => ({ useSelectHomeComputer: () => harness.select }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("expo-haptics", () => ({
  notificationAsync: harness.haptics,
  NotificationFeedbackType: { Success: "success", Error: "error" },
}));
vi.mock("../../components/ui/ListRow", () => ({ ListRow: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  AppTextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
  }: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (value: string) => void;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      onChange={(event) => onChangeText(event.currentTarget.value)}
    />
  ),
}));
vi.mock("../../components/ui/FrostedCutout", () => ({ FrostedCutout: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("../settings/components/SettingsScreen", () => ({
  SettingsScreen: ({
    children,
    actions,
  }: {
    children?: ReactNode;
    actions?: ReadonlyArray<{ disabled?: boolean; onPress?: () => void }>;
  }) => (
    <>
      <button
        aria-label="submit"
        disabled={actions?.[0]?.disabled}
        onClick={actions?.[0]?.onPress}
      />
      {children}
    </>
  ),
}));
vi.mock("../settings/settings-navigation", () => ({
  leaveSettingsPage: harness.leaveSettingsPage,
  openSettings: vi.fn(),
}));
vi.mock("../layout/workspace/workspace-selection-store", () => ({
  workspaceHasColumns: () => false,
}));
vi.mock("../cloud/publicConfig", () => ({ hasCloudPublicConfig: () => false }));
vi.mock("../layout/account-presentation", () => ({ openAccount: vi.fn() }));
vi.mock("./CloudEnvironmentRows", () => ({ CloudEnvironmentRows: () => null }));
vi.mock("./environmentSections", () => ({
  splitEnvironmentSections: () => ({ connectedCloudEnvironments: [] }),
}));
vi.mock("./devAutoConnect", () => ({
  autoConnectReport: () => ({ connecting: false, error: null }),
  devAutoConnectAttemptAtom: {},
  pairingLinksAllowed: () => __DEV__,
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  setPendingConnectionError: (message: string | null) => {
    harness.pendingConnectionError = message;
  },
  useRemoteConnections: () => ({
    connectedEnvironments: [],
    pairingConnectionError: harness.pendingConnectionError,
    onConnectPress: harness.connectPress,
    onSetEnvironmentEnabled: vi.fn(),
    onRemoveEnvironmentPress: vi.fn(),
  }),
}));

vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({ color: "#123456" }) }));
vi.mock("../../components/brandAssets", () => ({ LUMICODE_MARK_SOURCE: 1 }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => harness.reach }));
vi.mock("../../connection/onboarding", () => ({ reachesEnvironment: {} }));

import { ConnectionsNewRouteScreen } from "./ConnectionsNewRouteScreen";
import { ConnectComputer } from "./ConnectComputer";
import { SavedComputerStatus } from "./SavedComputerStatus";

it("links the update banner to About without dropping a partly entered pairing code", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__DEV__", false);
  const { updater } = updateFixture();
  harness.updater = updater;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
    const code = host.querySelector<HTMLInputElement>('input[aria-label="Code"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        code,
        "pending",
      );
      code.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => updater.check(false));
    const banner = host.querySelector<HTMLButtonElement>(
      '[aria-label="LumiCode 0.2.3 is available"]',
    );
    expect(banner).not.toBeNull();
    act(() => banner?.click());
    expect(harness.navigation.navigate).toHaveBeenCalledWith("SettingsAbout");
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="Skip this version"]')?.click(),
    );
    expect(host.textContent).not.toContain("0.2.3");
    expect(code.value).toBe("pending");
  } finally {
    act(() => root.unmount());
    harness.updater = null;
    harness.navigation.navigate.mockClear();
  }
});

it("splits a pasted pairing link and preserves the code during address edits", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__DEV__", false);
  harness.pendingConnectionError = null;
  const container = document.createElement("div");
  const root = createRoot(container);

  try {
    act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
    const address = container.querySelector<HTMLInputElement>('input[aria-label="Address"]')!;
    const code = container.querySelector<HTMLInputElement>('input[aria-label="Code"]')!;
    const enter = (input: HTMLInputElement, value: string) => {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    enter(code, "manual-code");
    enter(address, "  http://100.82.53.91:3773/pair#token=test-pairing-code\n");
    expect(address.value).toBe("http://100.82.53.91:3773");
    expect(code.value).toBe("test-pairing-code");

    enter(address, "https://other.example.org");
    expect(code.value).toBe("");
    enter(code, "replacement-code");
    for (const value of ["", "100.82.53.92:3773", "http://100.82.53.92:3773/"]) {
      enter(address, value);
      expect(address.value).toBe(value);
      expect(code.value).toBe("replacement-code");
    }
    enter(address, "http://public.example.org/pair#token=secret");
    expect(address.value).toBe("");
    expect(code.value).toBe("");
  } finally {
    act(() => root.unmount());
  }
});

it("prefills external links without a request and submits an in-app QR only once", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__DEV__", false);
  const container = document.createElement("div");
  const root = createRoot(container);
  const pairingUrl = "http://192.168.1.11:3773/pair#token=single-use";
  harness.connectPress
    .mockReset()
    .mockResolvedValue({ ok: true, error: null, environmentId: "pc" });
  harness.scan = null;
  try {
    await act(async () =>
      root.render(
        <ConnectionsNewRouteScreen route={{ params: { pairingUrl, autoConnect: "1" } }} />,
      ),
    );
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Address"]')?.value).toBe(
      "http://192.168.1.11:3773",
    );
    expect(harness.connectPress).not.toHaveBeenCalled();
    expect(harness.scan).toBeNull();
    await act(async () =>
      root.render(<ConnectionsNewRouteScreen route={{ params: { mode: "direct", scan: true } }} />),
    );
    expect(container.querySelector("[data-camera]")).not.toBeNull();
    act(() => {
      harness.appState = "background";
      for (const notify of harness.appListeners) notify();
    });
    expect(container.querySelector("[data-camera]")).toBeNull();
    act(() => {
      harness.appState = "active";
      for (const notify of harness.appListeners) notify();
    });
    expect(container.querySelector("[data-camera]")).not.toBeNull();
    const scan = harness.scan as ((event: { data: string }) => void) | null;
    expect(scan).toBeTypeOf("function");
    await act(async () => {
      const event = { data: "lumicode://pair?pairingUrl=" + encodeURIComponent(pairingUrl) };
      scan?.(event);
      scan?.(event);
    });
    expect(harness.connectPress).toHaveBeenCalledExactlyOnceWith(
      "http://192.168.1.11:3773/#token=single-use",
      undefined,
    );
    expect(harness.select).toHaveBeenCalledWith("pc");
  } finally {
    act(() => root.unmount());
  }
});

it("keeps manual pairing usable after permission failure and only reads the clipboard on tap", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__DEV__", false);
  const container = document.createElement("div");
  const root = createRoot(container);
  harness.cameraGranted = false;
  harness.requestCamera.mockRejectedValueOnce(new Error("camera unavailable"));
  harness.paste
    .mockReset()
    .mockResolvedValue(
      "lumicode://pair?pairingUrl=" +
        encodeURIComponent("https://pc.tailnet.ts.net/pair#token=fresh"),
    );
  harness.connectPress.mockReset();
  try {
    await act(async () =>
      root.render(<ConnectionsNewRouteScreen route={{ params: { mode: "direct", scan: true } }} />),
    );
    expect(container.textContent).toContain("Camera access needed");
    expect(container.textContent).not.toContain("Windows Firewall");
    expect(container.querySelector("[data-camera]")).toBeNull();
    expect(harness.paste).not.toHaveBeenCalled();
    const paste = [...container.querySelectorAll("button")].find(
      (item) => item.textContent === "Paste pairing link",
    );
    await act(async () => paste!.click());
    expect(harness.paste).toHaveBeenCalledOnce();
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Address"]')?.value).toBe(
      "https://pc.tailnet.ts.net",
    );
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Code"]')?.value).toBe(
      "fresh",
    );
    expect(harness.connectPress).not.toHaveBeenCalled();
  } finally {
    harness.cameraGranted = true;
    act(() => root.unmount());
  }
});

describe("Connecting and switching computers", () => {
  const pc: ConnectedEnvironmentSummary = {
    environmentId: EnvironmentId.make("studio"),
    environmentLabel: "Studio",
    displayUrl: "http://192.168.1.11:3773/",
    isEnabled: true,
    isPinned: false,
    isRelayManaged: false,
    connectionState: "connected",
    connectionError: null,
    connectionErrorTraceId: null,
  };

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("__DEV__", false);
    harness.appState = "active";
    harness.isFocused = true;
    harness.reach.mockResolvedValue({ _tag: "Success", value: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("offers scan and manual pairing immediately without loading an account or reaching a host", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(<ConnectComputer top={20} bottom={18} left={0} right={0} />),
      );
      expect(container.textContent).toContain("Connect your computer");
      expect(container.textContent).not.toContain("Sign in");
      const buttons = [...container.querySelectorAll("button")];
      expect(buttons.map((button) => button.textContent)).toEqual([
        "Scan QR code",
        "Paste a link or enter an address",
      ]);
      for (const button of buttons) act(() => button.click());
      expect(harness.navigation.navigate.mock.calls).toEqual([
        ["ConnectionsNew", { mode: "direct", scan: true }],
        ["ConnectionsNew", { mode: "direct" }],
      ]);
      expect(harness.reach).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });

  it("measures the saved desktop only in the foreground and switches to its existing Home route", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const render = () => act(async () => root.render(<SavedComputerStatus environment={pc} />));
    try {
      harness.appState = "background";
      await render();
      expect(harness.reach).not.toHaveBeenCalled();
      harness.appState = "active";
      await render();
      expect(harness.reach).toHaveBeenCalledExactlyOnceWith(
        { host: "http://192.168.1.11:3773", environmentId: pc.environmentId },
        { signal: expect.any(AbortSignal) },
      );
      expect(container.textContent).toMatch(/Local network · \d+ ms/);
      act(() => container.querySelector("button")!.click());
      expect(harness.select).toHaveBeenCalledWith(pc.environmentId);
      expect(harness.navigation.dispatch).toHaveBeenCalledWith({
        type: "RESET",
        target: "root",
        payload: {
          key: "root",
          index: 0,
          routes: [{ name: "Home", key: "existing-home" }],
        },
      });
      harness.isFocused = false;
      await render();
      expect(harness.reach.mock.calls[0]![1].signal.aborted).toBe(true);
    } finally {
      act(() => root.unmount());
    }
  });

  it.each([
    ["http://10.1.2.3:3773", "Windows Firewall"],
    ["https://studio.example.ts.net", "Check that Tailscale"],
    ["https://studio.example.com", "certificate"],
  ])(
    "explains an unreachable %s without offering to switch to an offline machine",
    async (displayUrl, hint) => {
      const container = document.createElement("div");
      const root = createRoot(container);
      harness.reach.mockResolvedValueOnce({ _tag: "Success", value: false });
      try {
        await act(async () =>
          root.render(
            <SavedComputerStatus environment={{ ...pc, displayUrl, connectionState: "offline" }} />,
          ),
        );
        expect(container.textContent).toContain(hint);
        expect(container.querySelector("button")).toBeNull();
      } finally {
        act(() => root.unmount());
      }
    },
  );
});
