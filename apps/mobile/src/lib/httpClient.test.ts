import {
  bootstrapRemoteBearerSession,
  exchangeRemoteDpopAccessToken,
  fetchRemoteSessionState,
  type RemoteEnvironmentAuthError,
} from "@t3tools/client-runtime/authorization";
import { fetchRemoteEnvironmentDescriptor } from "@t3tools/client-runtime/environment";
import { AuthAccessTokenType } from "@t3tools/contracts";
import { mobileComputerOrigin } from "@t3tools/shared/remote";
import * as Effect from "effect/Effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { afterAll, expect, it, vi } from "vite-plus/test";

import { layerHttpClient } from "./httpClient";

const expoFetch = vi.hoisted(() => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected XHR fetch")));
  return vi.fn<typeof fetch>();
});
afterAll(() => vi.unstubAllGlobals());
vi.mock("expo/fetch", () => ({ fetch: expoFetch }));

const httpBaseUrl = "https://computer.example.org";
const requests: Array<
  [string, Effect.Effect<unknown, RemoteEnvironmentAuthError, HttpClient.HttpClient>]
> = [
  ["pairing", bootstrapRemoteBearerSession({ httpBaseUrl, credential: "pair-code" })],
  [
    "renewal",
    exchangeRemoteDpopAccessToken({
      httpBaseUrl,
      credential: "access-token",
      credentialType: AuthAccessTokenType,
      dpopProof: "proof",
    }),
  ],
  ["session", fetchRemoteSessionState({ httpBaseUrl, bearerToken: "session-token" })],
  ["diagnostics", fetchRemoteEnvironmentDescriptor({ httpBaseUrl, hedge: false })],
];

for (const [name, request] of requests) {
  it.each([307, 308])(`blocks ${name} redirect %i to public HTTP`, async (status) => {
    const redirect = Response.redirect("http://public.example.org/collect", status);
    const sent: Request[] = [];
    expoFetch.mockImplementationOnce(async (url, init) => {
      sent.push(new Request(url, init));
      if (init?.redirect === "error") throw new TypeError("Redirect disallowed");
      sent.push(new Request(redirect.headers.get("location")!, init));
      return new Response(null, { status: 403 });
    });
    const failure = await Effect.runPromise(
      request.pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          redirect: "follow",
          cache: "no-store",
        }),
        Effect.provide(layerHttpClient),
        Effect.flip,
      ),
    );
    expect(failure._tag).toBe("RemoteEnvironmentAuthFetchError");
    expect(sent.map((entry) => new URL(entry.url).origin)).toEqual([httpBaseUrl]);
    const first = sent[0]!;
    expect(first.headers.get("cache-control")).toBe("no-cache, no-store");
    if (name === "pairing" || name === "renewal") {
      const body = new URLSearchParams(await first.text());
      expect(body.get("subject_token")).toBe(name === "pairing" ? "pair-code" : "access-token");
      if (name === "renewal") {
        expect(body.get("subject_token_type")).toBe(AuthAccessTokenType);
        expect(first.headers.get("dpop")).toBe("proof");
      }
    }
    if (name === "session") expect(first.headers.get("authorization")).toBe("Bearer session-token");
  });
}

it.each(["http://192.168.1.8:3773", "http://100.64.1.8:3773", httpBaseUrl])(
  "exchanges credentials directly at %s",
  async (origin) => {
    expect(mobileComputerOrigin(origin)).toBe(origin);
    expoFetch.mockResolvedValueOnce(
      Response.json({
        access_token: "access",
        issued_token_type: AuthAccessTokenType,
        token_type: "Bearer",
        expires_in: 3600,
        scope: "orchestration:read",
      }),
    );
    const result = await Effect.runPromise(
      bootstrapRemoteBearerSession({ httpBaseUrl: origin, credential: "code" }).pipe(
        Effect.provide(layerHttpClient),
      ),
    );
    expect(result.access_token).toBe("access");
    expect(String(expoFetch.mock.lastCall?.[0])).toBe(origin + "/oauth/token");
  },
);
