import * as NodeModule from "node:module";
import type { HostMemorySnapshot } from "@t3tools/contracts";

type Commit = NonNullable<HostMemorySnapshot["commit"]>;
type Probe = () => Commit | undefined;

// Bind once, using the system-wide commit counters (GlobalMemoryStatusEx can
// report the calling process's smaller job limit instead).
function bind(): Probe {
  const koffi = NodeModule.createRequire(import.meta.url)("koffi") as typeof import("koffi");
  const info = koffi.struct({
    cb: "uint32", CommitTotal: "size_t", CommitLimit: "size_t", CommitPeak: "size_t",
    PhysicalTotal: "size_t", PhysicalAvailable: "size_t", SystemCache: "size_t",
    KernelTotal: "size_t", KernelPaged: "size_t", KernelNonpaged: "size_t", PageSize: "size_t",
    HandleCount: "uint32", ProcessCount: "uint32", ThreadCount: "uint32",
  });
  const size = koffi.sizeof(info);
  const read = koffi.load("kernel32.dll").func("__stdcall", "K32GetPerformanceInfo", "int", [
    koffi.out(koffi.pointer(info)), "uint32",
  ]);
  return () => {
    const counters = { CommitTotal: 0, CommitLimit: 0, PageSize: 0 };
    if (!read(counters, size)) return undefined;
    const usedBytes = Number(counters.CommitTotal) * Number(counters.PageSize);
    const limitBytes = Number(counters.CommitLimit) * Number(counters.PageSize);
    if (!Number.isSafeInteger(usedBytes) || usedBytes < 0 ||
        !Number.isSafeInteger(limitBytes) || limitBytes <= 0) return undefined;
    return { usedBytes, limitBytes };
  };
}

let probe: Probe | undefined;
export function readWindowsCommit(): Commit | undefined {
  try {
    probe ??= bind();
    return probe();
  } catch {
    // Portable builds without the native extension still have libuv's physical readings.
    probe = () => undefined;
    return undefined;
  }
}
