import { expect, it } from "@effect/vitest";
import {
  CALM_HOST_PRESSURE,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  SecretRef,
  ThreadId,
  type OrchestrationV2DomainEvent,
  type ServerSettings,
} from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import * as McpSignIn from "../../../mcpApps/McpSignIn.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as ProjectStore from "../../../orchestration-v2/ProjectStore.ts";
import * as HostResources from "../../../resourceTelemetry/HostResources.ts";
import { HostLoadProbe } from "../../../resourceTelemetry/HostProcessLoad.ts";
import * as Cleanup from "../../../maintenance/ArtifactCleanupService.ts";
import * as NativeTelemetryClient from "../../../resourceTelemetry/NativeTelemetryClient.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpSignInNotices from "../../McpSignInNotices.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { idleThreadProjection, liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as EnvironmentHandlers from "./handlers.ts";
import { EnvironmentToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:preferences");
const threadId = ThreadId.make("thread:preferences");
const projectId = ProjectId.make("project:preferences");
const runId = RunId.make("run:preferences");

const seedState = Layer.effectDiscard(
  Effect.gen(function* () {
    const projectStore = yield* ProjectStore.ProjectStoreV2;
    yield* projectStore.apply({
      sequence: 1,
      eventId: EventId.make("seed:project:preferences"),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: "2026-10-18T00:00:00.000Z",
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title: "Preferences",
        workspaceRoot: "/workspace/preferences",
        defaultModelSelection: null,
        scripts: [],
        createdAt: "2026-10-18T00:00:00.000Z",
        updatedAt: "2026-10-18T00:00:00.000Z",
      },
    });
    const eventSink = yield* EventSink.EventSinkV2;
    const shell = { ...liveThreadShell(threadId), projectId };
    const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
      {
        id: EventId.make("seed:thread:preferences"),
        type: "thread.created",
        threadId,
        occurredAt: DateTime.makeUnsafe(0),
        payload: idleThreadProjection(shell).thread,
      },
      {
        id: EventId.make("seed:run:preferences"),
        type: "run.created",
        threadId,
        runId,
        occurredAt: DateTime.makeUnsafe(0),
        payload: {
          id: runId,
          threadId,
          ordinal: 1,
          providerInstanceId: ProviderInstanceId.make("codex"),
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
          providerThreadId: null,
          userMessageId: MessageId.make("msg:preferences:1"),
          rootNodeId: null,
          activeAttemptId: null,
          status: "running",
          requestedAt: DateTime.makeUnsafe(0),
          startedAt: null,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      },
    ];
    yield* eventSink.write({ events });
  }),
);

const layerEnvironment = (
  overrides: {
    readonly sampleHost?: boolean;
    readonly readOnly?: boolean;
    readonly consumeSecret?: SecretRequests.SecretRequests["Service"]["consume"];
    readonly settings?: Partial<ServerSettings>;
  } = {},
) => {
  const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "t3-mcp-environment-",
    name: "mcp-environment",
    environmentDescriptor: {
      environmentId,
      label: "Test",
      platform: { os: "linux", arch: "x64" },
      serverVersion: "0.0.0",
      capabilities: { repositoryIdentity: false },
    },
    ...(overrides.settings === undefined ? {} : { settings: overrides.settings }),
  });
  const layerSupport = seedState.pipe(Layer.provideMerge(layerBase));
  const layerSecrets =
    overrides.consumeSecret === undefined
      ? layerSupport
      : Layer.effect(
          SecretRequests.SecretRequests,
          Effect.map(SecretRequests.SecretRequests, (real) =>
            SecretRequests.SecretRequests.of({
              ...real,
              consume: overrides.consumeSecret!,
            }),
          ),
        ).pipe(Layer.provideMerge(layerSupport));
  const layerSignIn = Layer.merge(
    layerSecrets,
    Layer.fresh(McpSignIn.layer).pipe(
      Layer.provide(McpSignInNotices.layer),
      Layer.provide(McpProviderSessions.layer),
      Layer.provide(layerSecrets),
    ),
  );

  return McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        layerSignIn,
        Cleanup.layer.pipe(Layer.provide(layerSignIn)),
        Layer.succeed(
          HostLoadProbe,
          Effect.succeed({
            fullScreen: false,
            processes: [
              {
                pid: 42,
                image: "C:\\private\\game.exe",
                residentBytes: 3 * 1024 ** 3,
                cpuPercent: 110,
              },
              {
                pid: 43,
                image: "C:\\private\\LumiCode.exe",
                residentBytes: 3 * 1024 ** 3,
                cpuPercent: 300,
              },
              { pid: 44, image: "C:\\private\\idle.exe", residentBytes: 1024, cpuPercent: 0 },
            ],
          }),
        ),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId,
          requestNamespace: "provider:preferences",
          thread: overrides.readOnly
            ? undefined
            : {
                threadId,
                providerSessionId: "provider:preferences",
                providerInstanceId: ProviderInstanceId.make("codex"),
              },
          client: overrides.readOnly
            ? { sessionId: "preferences-client", label: "Review", access: "read-only" }
            : undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        overrides.sampleHost
          ? Layer.succeed(HostResources.HostResources, {
              read: Effect.succeed({
                sampledAt: 1,
                cpuCount: 8,
                cpuUtilization: 0.12,
                availableMemoryBytes: 8 * 1024 ** 3,
                totalMemoryBytes: 16 * 1024 ** 3,
              }),
              pressure: Stream.empty,
              readPressure: Effect.succeed({
                ...CALM_HOST_PRESSURE,
                memorySnapshot: {
                  availableMemoryBytes: 8 * 1024 ** 3,
                  totalMemoryBytes: 16 * 1024 ** 3,
                  commit: { usedBytes: 3, limitBytes: 4 },
                },
              }),
            })
          : HostResources.layer.pipe(
              Layer.provide(NativeTelemetryClient.layerTest()),
              Layer.provide(layerSignIn),
            ),
      ),
    ),
  );
};

it.effect("checks host pressure and reports only anonymized heavy external process summaries", () =>
  Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const values = yield* toolkit
      .handle("lumi_host_resources_check", { workload: "build" })
      .pipe(Stream.unwrap, Stream.runCollect);
    const result = values.at(-1)?.result;
    expect(result).toMatchObject({
      verdict: "throttle",
      recommendedMaxWorkers: 1,
      recommendedNodeHeapMb: 1536,
      commitUsedPercent: 75,
      cpuUsedPercent: 12,
      highLoadProcesses: [{ name: "game.exe", residentBytes: 3 * 1024 ** 3, cpuPercent: 110 }],
    });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(JSON.stringify(result)).not.toContain("pid");
  }).pipe(Effect.provide(layerEnvironment({ sampleHost: true }))),
);

it.effect("a read-only caller may check host resources but cannot even preview cleanup paths", () =>
  Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const host = yield* toolkit
      .handle("lumi_host_resources_check", {})
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(host.at(-1)?.result).toMatchObject({ verdict: "throttle" });
    const denied = yield* toolkit
      .handle("lumi_cleanup_artifacts", { dryRun: true })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(denied.at(-1)?.result).toMatchObject({ code: "capability_denied" });
  }).pipe(Effect.provide(layerEnvironment({ readOnly: true, sampleHost: true }))),
);

it.effect("cleanup defaults to preview and rejects unregistered workspaces", () =>
  Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const values = yield* toolkit
      .handle("lumi_cleanup_artifacts", { categories: ["tempBuildArtifacts"] })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(values.at(-1)?.result).toMatchObject({
      dryRun: true,
      deletedItems: 0,
      reclaimedBytes: 0,
    });
    const refused = yield* toolkit
      .handle("lumi_cleanup_artifacts", { workspaceRoot: "/unregistered", dryRun: false })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(refused.at(-1)?.result).toMatchObject({ code: "invalid_request" });
    const omittedSelection = yield* toolkit
      .handle("lumi_cleanup_artifacts", { dryRun: false })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(omittedSelection.at(-1)?.result).toMatchObject({
      dryRun: false,
      deletedItems: 0,
      reclaimedBytes: 0,
      candidates: [],
    });
  }).pipe(Effect.provide(layerEnvironment())),
);

it.effect("lumi_mcp_server_update saves a secretRef as a secret and never shows it back", () => {
  const ref = SecretRef.make("secret-ref:linear");
  const clientRef = SecretRef.make("secret-ref:linear-client");
  return Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const settings = yield* Settings.ServerSettingsService;
    const result = yield* toolkit
      .handle("lumi_mcp_server_update", {
        name: "linear",
        server: {
          url: "https://mcp.linear.app/mcp",
          headers: {
            Authorization: { secretRef: ref, prefix: "Bearer " },
            "X-Team": "${LINEAR_TEAM}",
          },
          oauth: { clientId: "lin-client", clientSecret: { secretRef: clientRef } },
        },
      })
      .pipe(Stream.unwrap, Stream.runCollect);

    expect(result.at(-1)?.result).toEqual({
      servers: {
        linear: {
          enabled: true,
          url: "https://mcp.linear.app/mcp",
          headers: { Authorization: { stored: true }, "X-Team": "${LINEAR_TEAM}" },
          oauth: { clientId: "lin-client", clientSecret: { stored: true } },
        },
      },
    });
    const saved = yield* settings.getSettings;
    expect(saved.mcpServers).toEqual({
      linear: {
        enabled: true,
        transport: {
          type: "http",
          url: "https://mcp.linear.app/mcp",
          headers: [
            { name: "Authorization", value: "Bearer lin-secret", sensitive: true },
            { name: "X-Team", value: "${LINEAR_TEAM}", sensitive: false },
          ],
          oauth: {
            clientId: "lin-client",
            clientSecret: { value: "client-secret", sensitive: true },
          },
        },
      },
    });
  }).pipe(
    Effect.provide(
      layerEnvironment({
        consumeSecret: (input) =>
          input.ref === ref
            ? Effect.succeed("lin-secret")
            : input.ref === clientRef
              ? Effect.succeed("client-secret")
              : Effect.die("unexpected secretRef"),
      }),
    ),
  );
});

it.effect("lumi_mcp_server_update refuses to keep a secret across a change of transport", () => {
  const existing = {
    enabled: true,
    transport: {
      type: "http" as const,
      url: "https://mcp.linear.app/mcp",
      headers: [{ name: "Authorization", value: "Bearer lin-secret", sensitive: true }],
    },
  };
  return Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const settings = yield* Settings.ServerSettingsService;
    const result = yield* toolkit
      .handle("lumi_mcp_server_update", {
        name: "linear",
        server: { command: "linear-mcp", env: { Authorization: { stored: true } } },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(result.at(-1)?.result).toMatchObject({ code: "invalid_request" });
    expect((yield* settings.getSettings).mcpServers.linear).toEqual(existing);
  }).pipe(
    Effect.provide(
      layerEnvironment({
        settings: {
          mcpServers: { linear: existing },
        },
      }),
    ),
  );
});

it.effect("lumi_mcp_server_update with projectId switches the environment's server there", () => {
  const linear = {
    enabled: true,
    transport: {
      type: "http" as const,
      url: "https://mcp.linear.app/mcp",
      headers: [{ name: "Authorization", value: "Bearer lin-secret", sensitive: true }],
    },
  };
  return Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const settings = yield* Settings.ServerSettingsService;
    const result = yield* toolkit
      .handle("lumi_mcp_server_update", { projectId, name: "docs", server: { enabled: false } })
      .pipe(Stream.unwrap, Stream.runCollect);

    const saved = yield* settings.getSettings;
    expect(saved.projectSettingsOverrides[projectId]?.mcpServers).toEqual({
      linear,
      docs: { enabled: false },
    });
    expect(result.at(-1)?.result).toEqual({
      servers: {
        linear: {
          enabled: true,
          url: "https://mcp.linear.app/mcp",
          headers: { Authorization: { stored: true } },
        },
        docs: { enabled: false },
      },
    });
  }).pipe(
    Effect.provide(
      layerEnvironment({
        settings: {
          mcpServers: {
            docs: {
              enabled: true,
              transport: { type: "stdio", command: "docs-mcp", args: [], env: [] },
            },
          },
          projectSettingsOverrides: {
            [projectId]: { defaultAutoPull: false, mcpServers: { linear } },
          },
        },
      }),
    ),
  );
});

it("preferences cuts writing-style instructions at a whole grapheme", () => {
  const view = (customInstructions: string) =>
    EnvironmentHandlers.preferences({
      ...DEFAULT_SERVER_SETTINGS,
      sourceControlWritingStyle: {
        ...DEFAULT_SERVER_SETTINGS.sourceControlWritingStyle,
        customInstructions,
      },
    }).sourceControlWritingStyle;

  expect(view(`${"a".repeat(3999)}🇺🇸`)).toMatchObject({
    customInstructions: "a".repeat(3999),
    truncated: true,
  });
  expect(view(`${"a".repeat(3999)}ကါ`)).toMatchObject({
    customInstructions: "a".repeat(3999),
    truncated: true,
  });
});
