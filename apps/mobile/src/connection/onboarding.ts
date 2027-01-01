import { ConnectionOnboarding } from "@t3tools/client-runtime/connection";
import {
  createAtomCommandScheduler,
  createRuntimeCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import {
  buildPairingUrl,
  computerOrigin,
  InvalidComputerAddress,
  parsePairingUrl,
} from "../features/connection/pairing";
import { connectionAtomRuntime } from "./runtime";

const onboardingScheduler = createAtomCommandScheduler();

export const connectPairingUrl = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:connection:connect-pairing-url",
  scheduler: onboardingScheduler,
  concurrency: {
    mode: "singleFlight",
    // The same link used for another machine needs its own expected-machine check.
    key: (input: { readonly pairingUrl: string; readonly expectedEnvironmentId?: EnvironmentId }) =>
      JSON.stringify([input.pairingUrl, input.expectedEnvironmentId ?? null]),
  },
  execute: Effect.fn("MobileConnection.connectPairingUrl")(function* (input: {
    readonly pairingUrl: string;
    readonly expectedEnvironmentId?: EnvironmentId;
  }) {
    const { host, code } = parsePairingUrl(input.pairingUrl);
    const pairingUrl = buildPairingUrl(host, code);
    if (!pairingUrl) return yield* new InvalidComputerAddress({});
    const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
    return yield* onboarding.registerPairing({ ...input, pairingUrl });
  }),
});

export const updateBearerConnection = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:connection:update-bearer",
  scheduler: onboardingScheduler,
  concurrency: {
    mode: "serial",
    key: (input: { readonly environmentId: EnvironmentId }) => input.environmentId,
  },
  execute: Effect.fn("MobileConnection.updateBearer")(function* (input: {
    readonly environmentId: EnvironmentId;
    readonly httpBaseUrl: string;
  }) {
    const httpBaseUrl = computerOrigin(input.httpBaseUrl);
    if (!httpBaseUrl) return yield* new InvalidComputerAddress({});
    const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
    return yield* onboarding.updateBearer({ ...input, httpBaseUrl });
  }),
});

export const reachesEnvironment = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:connection:reaches-environment",
  execute: (input: { readonly host: string; readonly environmentId: EnvironmentId }) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) =>
        computerOrigin(input.host) ? onboarding.reaches(input) : Effect.succeed(false),
      ),
    ),
});

export const pairRouteDirectly = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:connection:pair-route-directly",
  scheduler: onboardingScheduler,
  concurrency: {
    mode: "singleFlight",
    key: (input: ConnectionOnboarding.DirectPairingInput) => input.routeId,
  },
  execute: (input: ConnectionOnboarding.DirectPairingInput) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.pairDirectly(input)),
    ),
});
