import type { ProcessMemoryBreakdown, ResourceAttributionEntry, ResourceAttributionSnapshot, ResourceTelemetryProcess } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import { providerProcessGroup } from "./Model.ts";

export function isPreviewRenderer(process: ResourceTelemetryProcess) {
  return process.category === "electron-renderer" &&
    /\b(?:webview|preview|guest)\b/i.test(process.electronServiceName ?? "");
}

export function agentGroup(process: ResourceTelemetryProcess) {
  return providerProcessGroup(process.name, process.command) ??
    /^(agy|kiro(?:-cli)?|pi|muse|fx)(?:\.exe)?$/i.exec(process.name)?.[1]?.toLowerCase();
}

// RSS is additive per PID, not unique physical pages. Electron helpers belong
// to the shell, and non-provider backend children stay in the server bucket.
export function processMemoryBreakdown(processes: readonly ResourceTelemetryProcess[]): ProcessMemoryBreakdown {
  const totals = { main: 0, renderer: 0, server: 0, agents: 0, preview: 0, totalBytes: 0 };
  const children = new Map<number, number[]>();
  const queue: number[] = [];
  for (const process of processes) {
    if (process.category === "provider-root" || (process.category === "server-child" && agentGroup(process))) {
      queue.push(process.identity.pid);
    }
    if (process.category === "server-child") {
      const siblings = children.get(process.ppid) ?? [];
      siblings.push(process.identity.pid);
      children.set(process.ppid, siblings);
    }
  }
  const agents = new Set<number>();
  for (const pid of queue) {
    if (agents.has(pid)) continue;
    agents.add(pid);
    for (const child of children.get(pid) ?? []) queue.push(child);
  }
  for (const process of processes) {
    const group = isPreviewRenderer(process) ? "preview"
      : process.category === "electron-renderer" ? "renderer"
      : process.category.startsWith("electron-") ? "main"
      : agents.has(process.identity.pid) ? "agents" : "server";
    totals[group] += process.residentBytes;
    totals.totalBytes += process.residentBytes;
  }
  return totals;
}

export interface ResourceAttributionRecord {
  readonly component: string;
  readonly operation: string;
  readonly logicalReadBytes?: number;
  readonly logicalWriteBytes?: number;
  readonly count?: number;
  readonly durationMs?: number;
}

export class ResourceAttribution extends Context.Service<
  ResourceAttribution,
  {
    readonly record: (input: ResourceAttributionRecord) => Effect.Effect<void>;
    readonly snapshot: Effect.Effect<ResourceAttributionSnapshot>;
  }
>()("t3/resourceTelemetry/ResourceAttribution") {}

function key(input: Pick<ResourceAttributionRecord, "component" | "operation">): string {
  return `${input.component}\u0000${input.operation}`;
}

function nonNegativeInteger(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

const make = Effect.fn("resourceTelemetry.resourceAttribution.make")(function* () {
  const entries = yield* Ref.make(new Map<string, ResourceAttributionEntry>());

  const record: ResourceAttribution["Service"]["record"] = (input) =>
    Ref.update(entries, (current) => {
      const next = new Map(current);
      const entryKey = key(input);
      const existing = next.get(entryKey);
      next.set(entryKey, {
        component: input.component,
        operation: input.operation,
        logicalReadBytes:
          (existing?.logicalReadBytes ?? 0) + nonNegativeInteger(input.logicalReadBytes, 0),
        logicalWriteBytes:
          (existing?.logicalWriteBytes ?? 0) + nonNegativeInteger(input.logicalWriteBytes, 0),
        count: (existing?.count ?? 0) + nonNegativeInteger(input.count, 1),
        durationMs: (existing?.durationMs ?? 0) + nonNegativeInteger(input.durationMs, 0),
      });
      return next;
    });

  return ResourceAttribution.of({
    record,
    snapshot: Effect.gen(function* () {
      const readAt = yield* DateTime.now;
      const current = yield* Ref.get(entries);
      return {
        readAt,
        entries: [...current.values()].toSorted(
          (left, right) => right.logicalWriteBytes - left.logicalWriteBytes,
        ),
      };
    }),
  });
});

export const layer = Layer.effect(ResourceAttribution, make());
