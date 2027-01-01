import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  buildPairingAppLink,
  readPairingAppLink,
  resolveRemotePairingTarget,
} from "@t3tools/shared/remote";
import { resolveDesktopPairingUrl, resolveHostedPairingUrl } from "./pairingUrls";

describe("settings pairing URL helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("round-trips the mobile QR without forwarding query parameters or user info", () => {
    const url = resolveDesktopPairingUrl("http://user@192.168.10.9:4780/?host=other", "code+/=");
    const link = buildPairingAppLink(url);
    expect(link).toMatch(/^lumicode:\/\/pair\?/);
    expect(resolveRemotePairingTarget({ pairingUrl: readPairingAppLink(link)! })).toEqual({
      credential: "code+/=",
      httpBaseUrl: "http://192.168.10.9:4780/",
      wsBaseUrl: "ws://192.168.10.9:4780/",
    });
  });

  it("uses direct backend pairing URLs for HTTP endpoints", () => {
    expect(resolveHostedPairingUrl("http://192.168.1.44:3773", "PAIRCODE")).toBeNull();
    expect(resolveDesktopPairingUrl("http://192.168.1.44:3773", "PAIRCODE")).toBe(
      "http://192.168.1.44:3773/pair#token=PAIRCODE",
    );
  });

  it.each(["", "http://127.0.0.1:3773", "https://localhost", "https://app.localhost", "bad"])(
    "keeps HTTPS pairing direct without a usable hosted frontend (%s)",
    (site) => {
      vi.stubEnv("VITE_HOSTED_APP_URL", site);
      const endpoint = "https://host.tailnet.example.ts.net:3773";
      expect(resolveHostedPairingUrl(endpoint, "PAIRCODE")).toBeNull();
      expect(resolveDesktopPairingUrl(endpoint + "/?host=other", "PAIRCODE")).toBe(
        endpoint + "/pair#token=PAIRCODE",
      );
    },
  );

  it("uses hosted pairing URLs for HTTPS endpoints", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://preview.example.org");

    expect(resolveHostedPairingUrl("https://host.tailnet.example.ts.net:3773", "PAIRCODE")).toBe(
      "https://preview.example.org/pair?host=https%3A%2F%2Fhost.tailnet.example.ts.net%3A3773#token=PAIRCODE",
    );
  });
});
