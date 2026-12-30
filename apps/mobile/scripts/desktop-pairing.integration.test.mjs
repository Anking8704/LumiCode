// Run after building apps/server. No user profile, external listener, browser or cloud account.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import {
  bootstrapRemoteBearerSession,
  exchangeRemoteDpopAccessToken,
  resolveRemoteDpopWebSocketConnectionUrl,
  fetchRemoteSessionState,
  resolveRemoteWebSocketConnectionUrl,
} from "@t3tools/client-runtime/authorization";
import { fetchRemoteEnvironmentDescriptor } from "@t3tools/client-runtime/environment";
import { DpopProof } from "@t3tools/client-runtime/relay";
import { layerHttpClient } from "../src/lib/httpClient";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
  WS_METHODS,
  WsRpcGroup,
} from "@t3tools/contracts";
import { buildPairingAppLink, resolveRemotePairingTarget } from "@t3tools/shared/remote";
import { Effect, Layer, Schedule, Stream } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { RpcClient, RpcSerialization } from "effect/rpc";
import * as Socket from "effect/socket/Socket";
import { it } from "@effect/vitest";
import { expect, vi } from "vite-plus/test";
import {
  buildPairingUrl,
  extractPairingUrlFromQrPayload,
  parsePairingUrl,
} from "../src/features/connection/pairing";

vi.mock("expo/fetch", () => ({ fetch: globalThis.fetch }));

const isolatedServer = process.env.LUMICODE_MOBILE_TEST_SERVER?.trim();
const bin = isolatedServer
  ? NodePath.resolve(isolatedServer)
  : NodeURL.fileURLToPath(new URL("../../server/dist/bin.mjs", import.meta.url));
const clientMetadata = {
  surface: "mobile",
  label: "LumiCode Mobile",
  deviceType: "mobile",
  os: "Android",
};

async function temporaryPort() {
  const listener = NodeNet.createServer().listen(0, "127.0.0.1");
  await NodeEvents.once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

async function startDesktop() {
  const port = await temporaryPort();
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "lumicode-android-pair-"));
  const httpBaseUrl = `http://127.0.0.1:${port}/`;
  const desktopBootstrapToken = NodeCrypto.randomUUID();
  const child = NodeChildProcess.spawn(
    process.execPath,
    [bin, "--bootstrap-fd", "0", "--base-dir", home],
    {
      cwd: home,
      windowsHide: true,
      stdio: ["pipe", "ignore", "pipe"],
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        ComSpec: process.env.ComSpec,
        NODE_OPTIONS: process.env.NODE_OPTIONS,
        TEMP: home,
        TMP: home,
        TMPDIR: home,
        HOME: home,
        USERPROFILE: home,
        LOCALAPPDATA: home,
        APPDATA: home,
        LUMICODE_HOME: home,
        LUMICODE_TELEMETRY_ENABLED: "false",
        CI: "1",
      },
    },
  );
  const closed = NodeEvents.once(child, "close");
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2000);
  });
  child.stdin.end(
    JSON.stringify({
      mode: "desktop",
      noBrowser: true,
      t3Home: home,
      host: "127.0.0.1",
      port,
      desktopBootstrapToken,
      shellEnvironmentPrepared: true,
      tailscaleServeEnabled: false,
      tailscaleServePort: 443,
    }) + "\n",
  );
  const workspaceRoot = NodePath.join(home, "phone-project");
  const ready = async () => {
    try {
      await expect
        .poll(
          async () => {
            if (child.exitCode !== null) return "Exited " + child.exitCode;
            const response = await fetch(httpBaseUrl + ".well-known/t3/environment", {
              signal: AbortSignal.timeout(1000),
            }).catch(() => null);
            return response?.status;
          },
          { timeout: 30_000, interval: 250 },
        )
        .toBe(200);
      await NodeFSP.mkdir(workspaceRoot);
    } catch (error) {
      if (child.exitCode !== null) {
        throw new Error(
          "Isolated backend exited " +
            child.exitCode +
            " " +
            stderr.replaceAll(desktopBootstrapToken, "[redacted]"),
          { cause: error },
        );
      }
      throw error;
    }
  };
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    // Wait for stdio and let the filesystem retry transient Windows handle contention.
    child.stderr.destroy();
    await closed;
    await NodeFSP.rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
  };
  return { httpBaseUrl, desktopBootstrapToken, workspaceRoot, ready, stop };
}

// Use the production proof encoder with a temporary platform key, as on Android.
function platformSigner() {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = {
    publicJwk: publicKey.export({ format: "jwk" }),
    sign: (data) =>
      Effect.sync(() =>
        NodeCrypto.sign("sha256", data, { key: privateKey, dsaEncoding: "ieee-p1363" }),
      ),
  };
  return (input) =>
    DpopProof.createProof({ ...input, key }).pipe(
      Effect.provide(Layer.merge(Digest.layerWebCrypto, SecureRandom.layerWebCrypto)),
    );
}

async function assertMobileHttp(httpBaseUrl) {
  // Native fetch is originless. A webview preflight must also admit the protocol
  // header and both proof and bearer headers without requiring a browser cookie.
  const headers = [ORCHESTRATION_PROTOCOL_HEADER, "authorization", "content-type", "dpop"];
  const preflight = await fetch(httpBaseUrl + "oauth/token", {
    method: "OPTIONS",
    headers: {
      origin: new URL(httpBaseUrl).origin,
      "access-control-request-method": "POST",
      "access-control-request-headers": headers.join(", "),
    },
  });
  expect(preflight.status).toBe(204);
  expect(
    preflight.headers.get("access-control-allow-headers")?.toLowerCase().split(/,\s*/),
  ).toEqual(expect.arrayContaining(headers));
  const unauthenticated = await fetch(httpBaseUrl + "api/auth/pairing-token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ label: clientMetadata.label, scopes: ["orchestration:read"] }),
  });
  expect(unauthenticated.status).toBe(401);
  await unauthenticated.body?.cancel();
}

for (const status of [307, 308]) {
  it("does not replay an OAuth POST on HTTP " + status, async () => {
    const requests = [];
    const server = NodeHttp.createServer((request, response) => {
      requests.push(request.url);
      request.resume();
      if (request.url === "/oauth/token") response.writeHead(status, { location: "/collect" });
      response.end();
    }).listen(0, "127.0.0.1");
    try {
      await NodeEvents.once(server, "listening");
      const failure = await Effect.runPromise(
        bootstrapRemoteBearerSession({
          httpBaseUrl: "http://127.0.0.1:" + server.address().port,
          credential: "pair-code",
        }).pipe(Effect.provide(layerHttpClient), Effect.flip),
      );
      expect(requests).toEqual(["/oauth/token"]);
      expect(failure._tag).toBe("RemoteEnvironmentAuthFetchError");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

for (const mode of ["Bearer", "DPoP"]) {
  // The isolated integration fixture requires the local desktop server build.
  it.live.skipIf(!isolatedServer && !NodeFS.existsSync(bin))(
    "pairs a phone with " + mode + " and receives project and access streams",
    () =>
      Effect.gen(function* () {
        const { WebSocket } = NodeModule.createRequire(bin)("undici");
        const { httpBaseUrl, desktopBootstrapToken, workspaceRoot, ready } =
          yield* Effect.acquireRelease(Effect.promise(startDesktop), (fixture) =>
            Effect.promise(fixture.stop),
          );
        yield* Effect.promise(ready);
        const descriptor = yield* fetchRemoteEnvironmentDescriptor({ httpBaseUrl });
        expect(descriptor.environmentId).toBeTruthy();
        yield* Effect.promise(() => assertMobileHttp(httpBaseUrl));
        const desktop = yield* bootstrapRemoteBearerSession({
          httpBaseUrl,
          credential: desktopBootstrapToken,
        });
        const issue = async () => {
          const response = await fetch(httpBaseUrl + "api/auth/pairing-token", {
            method: "POST",
            headers: {
              authorization: "Bearer " + desktop.access_token,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              label: "LumiCode Mobile",
              scopes: ["orchestration:read", "orchestration:operate", "access:read"],
            }),
          });
          expect(response.status).toBe(200);
          return response.json();
        };
        const { credential } = yield* Effect.promise(issue);
        const url = new URL("pair", httpBaseUrl);
        url.hash = new URLSearchParams({ token: credential }).toString();
        const qr = buildPairingAppLink(url.href);
        const { host, code } = parsePairingUrl(extractPairingUrlFromQrPayload(qr));
        const target = resolveRemotePairingTarget({ pairingUrl: buildPairingUrl(host, code) });
        expect(target.httpBaseUrl).toBe(httpBaseUrl);
        const createProof = platformSigner();
        const mobile =
          mode === "DPoP"
            ? yield* exchangeRemoteDpopAccessToken({
                ...target,
                clientMetadata,
                dpopProof: yield* createProof({ method: "POST", url: httpBaseUrl + "oauth/token" }),
              })
            : yield* bootstrapRemoteBearerSession({ ...target, clientMetadata });
        expect(mobile.token_type).toBe(mode);
        const session = { ...target, bearerToken: mobile.access_token, clientMetadata };
        if (mode === "Bearer")
          expect((yield* fetchRemoteSessionState(session)).authenticated).toBe(true);
        expect(
          yield* Effect.isFailure(bootstrapRemoteBearerSession({ ...target, clientMetadata })),
        ).toBe(true);
        const socketUrl = new URL(
          yield* mode === "DPoP"
            ? resolveRemoteDpopWebSocketConnectionUrl({
                ...target,
                clientMetadata,
                accessToken: mobile.access_token,
                createProof,
              })
            : resolveRemoteWebSocketConnectionUrl(session),
        );
        socketUrl.searchParams.set(
          ORCHESTRATION_PROTOCOL_QUERY_PARAM,
          String(ORCHESTRATION_PROTOCOL_VERSION),
        );
        const protocol = RpcClient.layerProtocolSocket({ retryPolicy: Schedule.recurs(0) }).pipe(
          Layer.provide(RpcSerialization.layerJson),
          Layer.provide(Socket.layerWebSocket(socketUrl.href)),
          // Android's native WebSocket supplies the matching HTTP Origin on upgrade.
          Layer.provide(
            Layer.succeed(
              Socket.WebSocketConstructor,
              (url) => new WebSocket(url, { headers: { origin: new URL(httpBaseUrl).origin } }),
            ),
          ),
        );
        const events = yield* Effect.gen(function* () {
          const rpc = yield* RpcClient.make(WsRpcGroup);
          const project = yield* rpc[WS_METHODS.projectsMutate]({
            type: "project.create",
            commandId: NodeCrypto.randomUUID(),
            projectId: NodeCrypto.randomUUID(),
            title: "Phone workspace",
            workspaceRoot,
          });
          const threadId = NodeCrypto.randomUUID();
          const dispatch = rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand];
          const creation = { createdBy: "user", creationSource: "mobile" };
          yield* dispatch({
            type: "thread.create",
            ...creation,
            commandId: NodeCrypto.randomUUID(),
            threadId,
            projectId: project.id,
            title: "Phone pairing check",
            modelSelection: { instanceId: "codex", model: "gpt-5.1-codex" },
            runtimeMode: "approval-required",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
          });
          // Exercise the production message path without starting a provider or requiring any keys.
          const messageId = NodeCrypto.randomUUID();
          const text = "Round trip from LumiCode Mobile";
          yield* dispatch({
            type: "message.dispatch",
            ...creation,
            commandId: NodeCrypto.randomUUID(),
            threadId,
            messageId,
            text,
            attachments: [],
            dispatchMode: { type: "defer_start" },
          });
          const projection = yield* rpc[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
            threadId,
            fields: ["messages", "runs", "subagents", "runtimeRequests", "checkpoints"],
          });
          expect(projection.thread.projectId).toBe(project.id);
          expect(projection.messages).toContainEqual(
            expect.objectContaining({
              id: messageId,
              role: "user",
              creationSource: "mobile",
              text,
            }),
          );
          expect(projection.runs[0]?.status).toBe("preparing");
          const shell = yield* rpc[ORCHESTRATION_V2_WS_METHODS.subscribeShell]({
            requestCompletionMarker: true,
          }).pipe(
            Stream.takeUntil((item) => item.kind === "synchronized"),
            Stream.runCollect,
          );
          expect(shell.at(0)?.kind).toBe("snapshot");
          expect(shell.at(0).snapshot.projects.some((item) => item.id === project.id)).toBe(true);
          expect(shell.at(0).snapshot.threads.some((item) => item.id === threadId)).toBe(true);
          expect(shell.at(-1)?.kind).toBe("synchronized");
          const events = [];
          yield* rpc[WS_METHODS.subscribeAuthAccess]({}).pipe(
            Stream.take(2),
            Stream.runForEach((event) =>
              Effect.promise(async () => {
                events.push(event.type);
                if (events.length === 1) await issue();
              }),
            ),
          );
          return events;
        }).pipe(Effect.provide(protocol), Effect.scoped, Effect.timeout("15 seconds"));
        expect(events).toEqual(["snapshot", "pairingLinkUpserted"]);
      }).pipe(Effect.provide(layerHttpClient), Effect.scoped),
  );
}
