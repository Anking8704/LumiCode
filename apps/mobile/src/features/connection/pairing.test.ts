import { buildPairingAppLink, resolveRemotePairingTarget } from "@t3tools/shared/remote";
import { describe, expect, it } from "vite-plus/test";

import {
  buildPairingUrl,
  computerNetwork,
  computerOrigin,
  extractPairingUrlFromQrPayload,
  parsePairingUrl,
} from "./pairing";

describe("buildPairingUrl", () => {
  it("uses HTTP for a schemeless IP address", () => {
    expect(buildPairingUrl("192.168.1.100:3773", "pairing-token")).toBe(
      "http://192.168.1.100:3773/#token=pairing-token",
    );
  });

  it("keeps HTTPS as the default for a schemeless hostname", () => {
    expect(buildPairingUrl("remote.example.com", "pairing-token")).toBe(
      "https://remote.example.com/#token=pairing-token",
    );
  });

  it("pairs with the address's own origin when the address carries a query", () => {
    const pairingUrl = buildPairingUrl(
      "https://remote.example.com/?host=https%3A%2F%2Fother.example.com",
      "pairing-token",
    );

    expect(pairingUrl).toBe("https://remote.example.com/#token=pairing-token");
    expect(resolveRemotePairingTarget({ pairingUrl })).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });
});

describe("extractPairingUrlFromQrPayload", () => {
  it("unwraps mobile deep links that carry an encoded pairing url", () => {
    expect(
      extractPairingUrlFromQrPayload(
        "t3code://pair?pairingUrl=https%3A%2F%2Fremote.example.com%2Fpair%23token%3Dpairing-token",
      ),
    ).toBe("https://remote.example.com/pair#token=pairing-token");
  });
});

describe("parsePairingUrl", () => {
  it("reads hosted pairing links into backend host fields", () => {
    expect(
      parsePairingUrl(
        "https://app.example.org/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%2F#token=pairing-token",
      ),
    ).toEqual({
      host: "https://desktop.tailnet.ts.net",
      code: "pairing-token",
    });
  });
});

describe("LumiCode direct pairing", () => {
  it.each(["lumicode", "lumicode-dev", "lumicode-preview", "t3code"])(
    "decodes a %s QR and pasted link identically, without sending the token in a query",
    (scheme) => {
      const inner = "http://192.168.4.12:3773/pair#token=code%2B%2F%3D";
      const link = buildPairingAppLink(inner).replace("lumicode:", scheme + ":");
      expect(extractPairingUrlFromQrPayload(link)).toBe(inner);
      const { host, code } = parsePairingUrl(link);
      expect(host).toBe("http://192.168.4.12:3773");
      expect(code).toBe("code+/=");
      const pairingUrl = buildPairingUrl(host, code);
      expect(new URL(pairingUrl).search).toBe("");
      expect(resolveRemotePairingTarget({ pairingUrl })).toEqual({
        httpBaseUrl: host + "/",
        wsBaseUrl: "ws://192.168.4.12:3773/",
        credential: code,
      });
    },
  );

  it.each([
    "192.168.1.3",
    "10.2.1.8",
    "172.16.0.1",
    "172.31.255.254",
    "100.64.0.1",
    "100.127.255.254",
    "localhost",
    "machine.local",
    "[::1]",
    "[fd7a:115c:a1e0::1]",
  ])("permits private HTTP and WS to %s", (host) => {
    expect(computerOrigin("http://" + host + ":3773/")).toBe("http://" + host + ":3773");
    expect(computerOrigin("ws://" + host + ":3773/")).toBe("http://" + host + ":3773");
  });
  it("recognizes Tailscale DNS, HTTPS, a query token and an IPv4 tailnet address", () => {
    expect(computerOrigin("machine.personal.ts.net")).toBe("https://machine.personal.ts.net");
    expect(computerNetwork("machine.personal.ts.net")).toBe("tailscale");
    expect(computerNetwork("100.85.1.1:3773")).toBe("tailscale");
    expect(computerNetwork("pc.local:3773")).toBe("lan");
    expect(parsePairingUrl("https://office.example.net/pair?token=a%2Bb")).toEqual({
      host: "https://office.example.net",
      code: "a+b",
    });
  });
  it.each([
    "",
    "hello",
    "https://remote.example.org",
    "lumicode://other?pairingUrl=abc",
    "https://user@host.example.net/#token=x",
    "javascript:alert(1)#token=x",
    "http://example.com/pair?token=x",
    "http://172.15.0.1/#token=x",
    "ws://172.32.0.1/#token=x",
    "http://100.63.255.255/#token=x",
    "http://100.128.0.1/#token=x",
    "http://0.0.0.0/#token=x",
    "https://example.org/?host=http%3A%2F%2Fpublic.example.org#token=x",
  ])("rejects unusable or unsafe QR %s", (input) => {
    expect(() => extractPairingUrlFromQrPayload(input)).toThrow();
  });
});
