import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  buildHostedPairingUrl,
  configuredHostedAppUrl,
  hasHostedPairingRequest,
  isHostedStaticApp,
  readHostedPairingRequest,
} from "./hostedPairing";

describe("hostedPairing", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("keeps local authentication and discovery at the fallback link origin", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "");
    vi.stubEnv("VITE_HOSTED_APP_CHANNEL", "");
    const url = new URL("http://127.0.0.1:3773/");
    vi.stubGlobal("window", { location: url });
    expect(configuredHostedAppUrl()).toBe(url.origin);
    expect(isHostedStaticApp(url)).toBe(false);
    expect(isHostedStaticApp()).toBe(false);
  });

  it("requires a matching, explicitly hosted site even in a channel build", () => {
    vi.stubEnv("VITE_HOSTED_APP_CHANNEL", "latest");
    for (const origin of ["http://localhost:3773", "http://127.0.0.1:3773", "http://[::1]:3773"]) {
      vi.stubEnv("VITE_HOSTED_APP_URL", origin);
      expect(isHostedStaticApp(new URL(origin))).toBe(false);
    }
    const hosted = new URL("https://preview.example.com/pair");
    vi.stubEnv("VITE_HOSTED_APP_URL", "");
    expect(isHostedStaticApp(hosted)).toBe(false);
    vi.stubEnv("VITE_HOSTED_APP_URL", hosted.origin);
    expect(isHostedStaticApp(hosted)).toBe(true);
    expect(isHostedStaticApp(new URL("https://server.example.com/"))).toBe(false);
    vi.stubEnv("VITE_WS_URL", "wss://backend.example.com/ws");
    expect(isHostedStaticApp(hosted)).toBe(false);
  });

  it("reads hosted pairing host and query token parameters", () => {
    const url = new URL("https://app.t3.codes/pair?host=100.64.1.2:3773&token=ABCD1234");

    expect(readHostedPairingRequest(url)).toEqual({
      host: "100.64.1.2:3773",
      token: "ABCD1234",
      label: "",
    });
    expect(hasHostedPairingRequest(url)).toBe(true);
  });

  it("prefers hash tokens so generated hosted links do not put credentials in search params", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://preview.t3.codes");

    const url = new URL(
      buildHostedPairingUrl({
        host: "https://backend.example.com:3773",
        token: "pairing-token",
        label: "Workstation",
      }),
    );

    expect(url.origin).toBe("https://preview.t3.codes");
    expect(url.pathname).toBe("/pair");
    expect(url.searchParams.get("host")).toBe("https://backend.example.com:3773");
    expect(url.searchParams.get("label")).toBe("Workstation");
    expect(url.searchParams.has("token")).toBe(false);
    expect(url.hash).toBe("#token=pairing-token");
  });
});
