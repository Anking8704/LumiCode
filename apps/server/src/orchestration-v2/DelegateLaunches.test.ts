import { assert, it } from "@effect/vitest";
import { CALM_HOST_PRESSURE, ProviderInstanceId, RunAttemptId, ThreadId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import { HostResources } from "../resourceTelemetry/HostResources.ts";
import * as DelegateLaunches from "./DelegateLaunches.ts";

it.effect("queues new delegates across providers during severe pressure and releases on recovery", () =>
  Effect.gen(function* () {
    const sampled = yield* Deferred.make<void>();
    let severe = true;
    const started: number[] = [];
    const layer = DelegateLaunches.layer.pipe(Layer.provide(Layer.merge(
      ProviderInstanceRegistry.layerEmpty,
      Layer.succeed(HostResources, {
        readPressure: Deferred.succeed(sampled, undefined).pipe(Effect.map(() => ({ ...CALM_HOST_PRESSURE, memory: severe ? "severe" as const : "none" as const }))),
        pressure: Stream.empty, read: Effect.die("unexpected full diagnostics"),
      }),
    )));
    yield* Effect.gen(function* () {
      const launches = yield* DelegateLaunches.DelegateLaunches;
      const batch = yield* Effect.forEach([1, 2, 3], (n) => Effect.gen(function* () {
        const id = RunAttemptId.make(String(n));
        const grant = yield* launches.acquire(ProviderInstanceId.make("agent-" + n), ThreadId.make("parent"), id,
          { capacity: 4, release: Effect.void });
        assert.isTrue(yield* grant.valid);
        started.push(n);
        yield* launches.accepted(id);
      }).pipe(Effect.scoped), { concurrency: "unbounded" }).pipe(Effect.forkScoped);
      yield* Deferred.await(sampled);
      yield* TestClock.adjust(4999);
      assert.strictEqual(started.length, 0);
      yield* TestClock.adjust(1);
      assert.strictEqual(started.length, 1);
      yield* TestClock.adjust(15000);
      assert.strictEqual(started.length, 2);
      severe = false;
      yield* TestClock.adjust(5000);
      yield* Fiber.join(batch);
      assert.strictEqual(started.length, 3);
    }).pipe(Effect.provide(layer));
  }),
);
