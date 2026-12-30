import { describe, expect, it } from "vite-plus/test";
import {
  isQrShareableEndpoint,
  isServerNetworkAccessible,
  resolveCurrentOriginPairingUrl,
  selectQrEndpointOption,
  togglePairingScopeSelection,
} from "./ConnectionsSettings.logic";

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "relay:read"],
      scope: "terminal:read",
      checked: false,
      expected: ["relay:read"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["t3code://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["http://t3.localhost:3773/settings/connections", null],
    ["http://t3.localhost.:3773/settings", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
  ])("from %s", (href, expected) => {
    expect(resolveCurrentOriginPairingUrl("abc", href)).toBe(expected);
  });
});

describe("isQrShareableEndpoint", () => {
  it.each([
    ["http://192.168.1.2:3773", true],
    ["http://100.84.12.7:4780", true],
    ["https://desktop.example.ts.net", true],
    ["https://mobile.example.org", true],
    ["http://localhost:3773", false],
    ["http://machine.localhost.:3773", false],
    ["http://127.4.5.6:3773", false],
    ["http://[::1]:3773", false],
    ["http://0.0.0.0:3773", false],
    ["http://mobile.example.org", false],
    ["https://user@mobile.example.org", false],
    ["bad", false],
  ] as const)("checks the actual URL even when marked as LAN (%s)", (httpBaseUrl, expected) => {
    expect(isQrShareableEndpoint({ status: "available", reachability: "lan", httpBaseUrl })).toBe(
      expected,
    );
  });

  it("hides stale or loopback entries regardless of the URL", () => {
    const httpBaseUrl = "https://desktop.example.ts.net";
    expect(
      isQrShareableEndpoint({
        status: "unavailable",
        reachability: "private-network",
        httpBaseUrl,
      }),
    ).toBe(false);
    expect(
      isQrShareableEndpoint({ status: "available", reachability: "loopback", httpBaseUrl }),
    ).toBe(false);
  });
});

describe("selectQrEndpointOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectQrEndpointOption(options, null, "desktop-core:loopback:http")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
    expect(selectQrEndpointOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });
});

describe("isServerNetworkAccessible", () => {
  const served = [{ kind: "tailnet", httpBaseUrl: "https://host.example.ts.net:8443/" }] as const;
  it.each([
    { authPolicy: "remote-reachable", directEndpoints: undefined, expected: true },
    { authPolicy: "loopback-browser", directEndpoints: undefined, expected: false },
    { authPolicy: "loopback-browser", directEndpoints: served, expected: true },
  ] as const)("$authPolicy with $directEndpoints.length endpoints", (row) => {
    expect(isServerNetworkAccessible(row)).toBe(row.expected);
  });
});
