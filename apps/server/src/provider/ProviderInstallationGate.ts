import type { ProviderInstanceId } from "@t3tools/contracts";
import type { ProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";

import { fileInstallingMarker } from "./providerMaintenanceCommandCoordinator.ts";

export class InstallationBusy extends Schema.TaggedError<InstallationBusy>()("InstallationBusy", {
  message: Schema.String,
}) {}

interface RunningSession {
  readonly scope: Scope.Scope;
  readonly requestIdleRelease: Deferred.Deferred<void>;
  readonly closed: Deferred.Deferred<void>;
}

// Executions share `room` and an update drains it. A Semaphore lets a smaller request overtake a
// waiting larger one, so an update first holds `turnstile` and new executions queue behind it.
interface InstanceGate {
  readonly turnstile: Semaphore.Semaphore;
  readonly room: Semaphore.Semaphore;
  readonly sessions: Map<RunningSession, Effect.Effect<boolean>>;
}

const ROOM_PERMITS = Number.MAX_SAFE_INTEGER;

/** One driver's CLI at one location; a `null` location matches the driver's CLI anywhere. */
export interface Installation {
  readonly provider: string;
  readonly location: string | null;
}

/** An installation an update replaces, which always has a location. */
export type LocatedInstallation = Installation & { readonly location: string };

/** Tells other T3 servers on this machine that an installation is being replaced. */
export interface InstallingMarker {
  readonly isInstalling: (installation: Installation) => Effect.Effect<boolean>;
  readonly hold: (installation: LocatedInstallation) => Effect.Effect<void, never, Scope.Scope>;
}

export class ProviderInstallationGate extends Context.Service<
  ProviderInstallationGate,
  {
    /** Runs provider work once no update of the instance's installation is running or waiting. */
    readonly execute: {
      <A, E, R>(
        instanceId: ProviderInstanceId,
        effect: Effect.Effect<A, E, R>,
      ): Effect.Effect<A, E, R>;
      <A, E, R>(
        instanceId: ProviderInstanceId,
        effect: Effect.Effect<A, E, R>,
        session: RunningSession | undefined,
      ): Effect.Effect<A, E | InstallationBusy, R>;
    };
    /**
     * Runs an installation update after the instances' in-flight work, excluding new work. Naming
     * the `installation` also holds back new work on other T3 servers on this machine.
     */
    readonly update: <A, E, R>(
      instanceIds: ReadonlyArray<ProviderInstanceId>,
      effect: Effect.Effect<A, E, R>,
      installation?: LocatedInstallation | null,
      options?: { readonly automatic: boolean },
    ) => Effect.Effect<A, E | InstallationBusy, R>;
    /** Names the installation an instance runs, so `execute` can wait for another server's update. */
    readonly setInstallationResolver: (
      resolve: (instanceId: ProviderInstanceId) => Effect.Effect<Installation | null>,
    ) => Effect.Effect<void>;
  }
>()("t3/provider/ProviderInstallationGate") {}

type MaintenanceIdentity = Pick<
  ProviderMaintenanceCapabilities,
  "provider" | "update" | "commandPath"
>;

// Keyed by driver, not package: a driver whose version probe fails cannot name its package.
const installation = <Location extends string | null>(
  capabilities: MaintenanceIdentity,
  location: Location,
) => ({ provider: capabilities.provider, location });

/** The installation a command update replaces, named as the resolver names its command. */
export const installingIdentity = (capabilities: MaintenanceIdentity): LocatedInstallation | null =>
  capabilities.update
    ? installation(capabilities, capabilities.commandPath ?? capabilities.update.lockKey)
    : null;

/**
 * The installation an instance launches. A CLI not found now may be one an update is replacing, so
 * it waits on that package at any location: its launch would fail anyway.
 */
export const launchedInstallation = (
  capabilities: MaintenanceIdentity &
    Pick<ProviderMaintenanceCapabilities, "managedUpdate" | "installPath">,
): Installation | null => {
  if (capabilities.commandPath !== undefined) {
    return installation(capabilities, capabilities.commandPath);
  }
  const found =
    capabilities.update !== null ||
    capabilities.managedUpdate !== undefined ||
    capabilities.installPath !== undefined;
  return found ? installingIdentity(capabilities) : installation(capabilities, null);
};

export const make = (marker: InstallingMarker) => {
  // Instances are few and configured, so their gates are kept for the server's lifetime.
  const gates = new Map<ProviderInstanceId, InstanceGate>();
  const gateFor = (instanceId: ProviderInstanceId) =>
    Effect.sync(() => {
      const existing = gates.get(instanceId);
      if (existing) return existing;
      const gate = {
        turnstile: Semaphore.makeUnsafe(1),
        room: Semaphore.makeUnsafe(ROOM_PERMITS),
        sessions: new Map<RunningSession, Effect.Effect<boolean>>(),
      };
      gates.set(instanceId, gate);
      return gate;
    });
  let resolveInstallation = (_instanceId: ProviderInstanceId): Effect.Effect<Installation | null> =>
    Effect.succeed(null);

  const enter = Effect.fn("ProviderInstallationGate.enter")(function* (
    instanceId: ProviderInstanceId,
    gate: InstanceGate,
    scope: Scope.Scope,
  ) {
    const installation = yield* resolveInstallation(instanceId);
    if (installation !== null) {
      yield* marker.isInstalling(installation).pipe(
        Effect.repeat({
          while: (installing) => installing,
          schedule: Schedule.spaced("1 second"),
        }),
      );
    }
    yield* gate.turnstile.withPermit(gate.room.takeScoped(1).pipe(Scope.provide(scope)));
  });

  function execute<A, E, R>(
    id: ProviderInstanceId,
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R>;
  function execute<A, E, R>(
    id: ProviderInstanceId,
    effect: Effect.Effect<A, E, R>,
    session: RunningSession | undefined,
  ): Effect.Effect<A, E | InstallationBusy, R>;
  function execute<A, E, R>(
    id: ProviderInstanceId,
    effect: Effect.Effect<A, E, R>,
    ...args: [] | [RunningSession | undefined]
  ) {
    return Effect.scopedWith((scope) =>
      Effect.gen(function* () {
        const gate = yield* gateFor(id);
        const admission = enter(id, gate, scope).pipe(
          Effect.interruptible,
          Effect.timeoutOrElse({
            duration: "45 seconds",
            orElse: () =>
              Effect.fail(
                new InstallationBusy({
                  message:
                    "Provider installation is still being updated after 45s. Please retry shortly.",
                }),
              ),
          }),
        );
        // Session opens map a typed failure to ProviderSessionOpenError. Legacy non-session
        // callers have a closed error union, so preserve their existing defect boundary.
        yield* args.length ? admission : admission.pipe(Effect.orDie);
        const session = args[0];
        if (!session) return yield* effect;
        gate.sessions.set(session, Effect.succeed(false));
        yield* Scope.addFinalizer(
          session.scope,
          Effect.sync(() => gate.sessions.delete(session)),
        );
        const runtime = yield* effect;
        if (
          runtime &&
          typeof runtime === "object" &&
          "backgroundTasksEndWithProcess" in runtime &&
          runtime.backgroundTasksEndWithProcess === true &&
          "hasPendingBackgroundWork" in runtime &&
          Effect.isEffect(runtime.hasPendingBackgroundWork) &&
          gate.sessions.has(session)
        ) {
          gate.sessions.set(session, runtime.hasPendingBackgroundWork as Effect.Effect<boolean>);
        }
        return runtime;
      }),
    );
  }

  const update = Effect.fn("ProviderInstallationGate.update")(function* <A, E, R>(
    instanceIds: ReadonlyArray<ProviderInstanceId>,
    effect: Effect.Effect<A, E, R>,
    installation?: LocatedInstallation | null,
    options?: { readonly automatic: boolean },
  ) {
    const instanceGates = yield* Effect.forEach(Array.from(new Set(instanceIds)).sort(), gateFor);
    const busy = new InstallationBusy({
      message:
        "Provider is in use by a session, background task or development server. Stop that work and retry the update.",
    });
    return yield* Effect.scopedWith((scope) =>
      Effect.gen(function* () {
        const take = (semaphore: Semaphore.Semaphore, permits: number) =>
          options?.automatic
            ? Effect.uninterruptible(
                Effect.gen(function* () {
                  if (!(yield* semaphore.takeIfAvailable(permits))) return yield* busy;
                  yield* Scope.addFinalizer(scope, semaphore.release(permits));
                }),
              )
            : semaphore.takeScoped(permits).pipe(Scope.provide(scope));
        const drain = Effect.gen(function* () {
          // Automatic updates never wait behind or request teardown of a live session.
          if (options?.automatic && instanceGates.some((gate) => gate.sessions.size))
            return yield* busy;
          for (const gate of instanceGates) yield* take(gate.turnstile, 1);
          for (const gate of instanceGates) yield* take(gate.room, ROOM_PERMITS);
          const sessions = instanceGates.flatMap((gate) => [...gate.sessions.entries()]);
          if (options?.automatic && sessions.length) return yield* busy;
          for (const [, pinned] of sessions) {
            if (yield* pinned) return yield* busy;
          }
          for (const [{ requestIdleRelease }] of sessions) {
            // The session manager retains the same Deferred for subsequent idle checks.
            // Retract only our own wake-up on timeout, never an existing supersession signal.
            const wake = Effect.sync(() => {});
            yield* Effect.uninterruptible(
              Effect.gen(function* () {
                if (yield* Deferred.completeWith(requestIdleRelease, wake)) {
                  yield* Scope.addFinalizer(
                    scope,
                    Effect.sync(() => {
                      if (requestIdleRelease.effect === wake) delete requestIdleRelease.effect;
                    }),
                  );
                }
              }),
            );
          }
          for (const [{ closed }] of sessions) yield* Deferred.await(closed);
        });
        yield* drain.pipe(
          Effect.interruptible,
          Effect.timeoutOrElse({ duration: "15 seconds", orElse: () => Effect.fail(busy) }),
        );
        if (installation) yield* marker.hold(installation).pipe(Scope.provide(scope));
        return yield* effect;
      }),
    );
  });

  const setInstallationResolver = (
    resolve: (instanceId: ProviderInstanceId) => Effect.Effect<Installation | null>,
  ) =>
    Effect.sync(() => {
      resolveInstallation = resolve;
    });

  return ProviderInstallationGate.of({ execute, update, setInstallationResolver });
};

export const layer = Layer.sync(ProviderInstallationGate, () => make(fileInstallingMarker()));
