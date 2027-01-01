import * as NodeOS from "node:os";
import type { HostMemorySnapshot, HostPressure, HostResourcesSnapshot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { HostResources } from "./HostResources.ts";

const GiB = 1024 ** 3;
type Workload = "test" | "build" | "browser" | "heavy_script";

export function computeBudget(
  memory: HostMemorySnapshot,
  pressure: Pick<HostPressure, "memory" | "cpu">,
  cpu: Pick<HostResourcesSnapshot, "cpuCount" | "cpuUtilization">,
  options: {
    readonly workload?: Workload;
    readonly highLoad?: boolean;
    readonly fullScreen?: boolean;
    readonly processesUnavailable?: boolean;
  } = {},
) {
  const free = memory.availableMemoryBytes / GiB;
  const commit = memory.commit;
  const ratio = commit && commit.limitBytes > 0 ? commit.usedBytes / commit.limitBytes : null;
  const critical =
    pressure.memory === "severe" ||
    pressure.cpu === "severe" ||
    free < 1.5 ||
    (ratio ?? 0) >= 0.96 ||
    (cpu.cpuUtilization ?? 0) >= 0.98;
  const constrained =
    pressure.memory !== "none" ||
    pressure.cpu !== "none" ||
    free < (options.workload === "browser" ? 6 : 4) ||
    (ratio ?? 0) >= 0.9 ||
    (cpu.cpuUtilization ?? 0) >= 0.85;
  const verdict =
    critical || options.fullScreen
      ? ("defer_and_ask" as const)
      : constrained || options.highLoad || options.processesUnavailable
        ? ("throttle" as const)
        : ("ok" as const);
  const recommendedMaxWorkers =
    verdict !== "ok" || options.workload === "browser" || cpu.cpuCount < 4 || free < 6
      ? (1 as const)
      : free >= 12 && cpu.cpuCount >= 8
        ? (4 as const)
        : (2 as const);
  // Leave headroom for the OS, each worker's native memory and the test runner.
  const perWorker = (free - 2) / recommendedMaxWorkers;
  const recommendedNodeHeapMb =
    critical || perWorker < 2
      ? (1024 as const)
      : verdict !== "ok" || perWorker < 2.5
        ? (1536 as const)
        : perWorker >= 5
          ? (4096 as const)
          : (2048 as const);
  const reason = critical
    ? "Critical memory, Commit or CPU pressure. Pause and ask before starting."
    : options.fullScreen
      ? "A full-screen application is active. Pause and ask before starting."
      : constrained
        ? "Limited headroom or elevated pressure. Use one worker and cap heap and threads."
        : options.highLoad
          ? "A resource-intensive application is active. Avoid parallel work."
          : options.processesUnavailable
            ? "Application load is unknown. Check foreground activity and use one worker."
            : "Current headroom permits work within the recommended worker and heap limits.";
  return {
    availableMemoryBytes: memory.availableMemoryBytes,
    totalMemoryBytes: memory.totalMemoryBytes,
    commitUsedPercent: ratio === null ? null : Math.round(ratio * 1000) / 10,
    pressure: { memory: pressure.memory, cpu: pressure.cpu },
    verdict,
    recommendedMaxWorkers,
    recommendedNodeHeapMb,
    reason,
  };
}

export type ComputeBudget = ReturnType<typeof computeBudget>;

// The shared pressure stream already contains memory and Commit. Avoid disk enumeration
// and a second CPU sampling interval on every turn.
export const turnResourceBudget = (host: HostResources["Service"]) =>
  host.readPressure.pipe(
    Effect.timeoutOption("750 millis"),
    Effect.map(Option.getOrUndefined),
    Effect.map((pressure) =>
      pressure?.memorySnapshot
        ? computeBudget(pressure.memorySnapshot, pressure, {
            cpuCount: NodeOS.availableParallelism(),
            cpuUtilization: null,
          })
        : undefined,
    ),
  );
