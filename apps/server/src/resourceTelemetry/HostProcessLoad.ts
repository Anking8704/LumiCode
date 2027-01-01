import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { execFile } from "node:child_process";
import { readlink } from "node:fs/promises";
import { setImmediate, setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

interface ProcessLoad {
  readonly pid: number;
  readonly image: string;
  readonly residentBytes: number;
  readonly cpuPercent: number | null;
}

export interface HostProcessLoad {
  readonly processes: ReadonlyArray<ProcessLoad>;
  readonly fullScreen: boolean | null;
}

// Query-only handles, no WMI, command lines, window titles or privileged processes.
// Yield between batches so even a large desktop cannot pin the server's event loop.
function bindWindows() {
  const koffi = NodeModule.createRequire(import.meta.url)("koffi") as typeof import("koffi");
  const kernel = koffi.load("kernel32.dll");
  const enumerate = kernel.func("int __stdcall K32EnumProcesses(void *, uint32, void *)");
  const open = kernel.func("void * __stdcall OpenProcess(uint32, int, uint32)");
  const close = kernel.func("int __stdcall CloseHandle(void *)");
  const query = kernel.func(
    "int __stdcall QueryFullProcessImageNameW(void *, uint32, void *, void *)",
  );
  const memory = kernel.func("int __stdcall K32GetProcessMemoryInfo(void *, void *, uint32)");
  const times = kernel.func(
    "int __stdcall GetProcessTimes(void *, void *, void *, void *, void *)",
  );
  const state = koffi
    .load("shell32.dll")
    .func("int __stdcall SHQueryUserNotificationState(void *)");
  const word = koffi.sizeof("size_t");
  return async (measureCpu: boolean): Promise<HostProcessLoad> => {
    const pids = Buffer.alloc(65536);
    const size = Buffer.alloc(4);
    const image = Buffer.alloc(65536);
    const counters = Buffer.alloc(8 + 8 * word);
    const created = Buffer.alloc(8),
      exited = Buffer.alloc(8),
      system = Buffer.alloc(8),
      user = Buffer.alloc(8);
    const first = new Map<number, { ticks: number; at: number; created: bigint }>();
    const processes: ProcessLoad[] = [];
    for (const baseline of measureCpu ? [true, false] : [false]) {
      if (!enumerate(pids, pids.length, size)) throw new Error("Process list unavailable");
      const length = size.readUInt32LE();
      if (length >= pids.length) throw new Error("Incomplete process list");
      for (let offset = 0; offset < length; offset += 4) {
        if (offset % 128 === 0) await setImmediate();
        const pid = pids.readUInt32LE(offset);
        const handle = open(0x1000, 0, pid);
        if (!handle) continue;
        try {
          const ticks =
            measureCpu && times(handle, created, exited, system, user)
              ? Number(system.readBigUInt64LE() + user.readBigUInt64LE())
              : null;
          const at = performance.now();
          if (baseline) {
            if (ticks !== null) first.set(pid, { ticks, at, created: created.readBigUInt64LE() });
            continue;
          }
          size.writeUInt32LE(image.length / 2);
          if (!query(handle, 0, image, size)) continue;
          const before = first.get(pid);
          const cpuPercent =
            before && ticks !== null && before.created === created.readBigUInt64LE()
              ? Math.max(0, Math.round((ticks - before.ticks) / 100 / (at - before.at)))
              : null;
          const residentBytes =
            measureCpu && memory(handle, counters, counters.length)
              ? word === 8
                ? Number(counters.readBigUInt64LE(16))
                : counters.readUInt32LE(12)
              : 0;
          processes.push({
            pid,
            image: image.toString("utf16le", 0, size.readUInt32LE() * 2),
            residentBytes,
            cpuPercent,
          });
        } finally {
          close(handle);
        }
      }
      if (baseline) await setTimeout(150);
    }
    // QUNS_RUNNING_D3D_FULL_SCREEN and QUNS_PRESENTATION_MODE.
    const fullScreen =
      measureCpu && state(size) === 0 ? [3, 4].includes(size.readUInt32LE()) : null;
    return { processes, fullScreen };
  };
}

let windows: ReturnType<typeof bindWindows> | undefined;
export async function readHostProcesses(measureCpu: boolean): Promise<HostProcessLoad | null> {
  try {
    if (process.platform === "win32") {
      windows ??= bindWindows();
      return await windows(measureCpu);
    }
    const { stdout } = await promisify(execFile)("/bin/ps", ["-axo", "pid=,pcpu=,rss=,comm="], {
      timeout: 1200,
      maxBuffer: 2 * 1024 * 1024,
      env: { LC_ALL: "C" },
    });
    const processes = stdout.split("\n").flatMap((line) => {
      const m = /^\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/.exec(line);
      return m
        ? [
            {
              pid: Number(m[1]),
              cpuPercent: Number(m[2]),
              residentBytes: Number(m[3]) * 1024,
              image: m[4]!,
            },
          ]
        : [];
    });
    // Linux comm is truncated. Resolve executable paths for cleanup only, without reading arguments.
    if (!measureCpu && process.platform === "linux") {
      for (let i = 0; i < processes.length; i += 8) {
        await Promise.all(
          processes.slice(i, i + 8).map(async (proc) => {
            proc.image = await readlink(`/proc/${proc.pid}/exe`).catch(() => proc.image);
          }),
        );
      }
    }
    return processes.length ? { processes, fullScreen: null } : null;
  } catch {
    return null;
  }
}

export const HostLoadProbe = Context.Reference<Effect.Effect<HostProcessLoad | null>>(
  "lumicode/resourceTelemetry/HostLoadProbe",
  {
    defaultValue: () =>
      Effect.promise(() => readHostProcesses(true)).pipe(
        Effect.timeout("1500 millis"),
        Effect.orElseSucceed(() => null),
      ),
  },
);

export function highLoadProcesses(
  sample: HostProcessLoad | null,
  own: ReadonlySet<number>,
  cpuCount: number,
) {
  return (sample?.processes ?? [])
    .flatMap(({ image, pid, residentBytes, cpuPercent }) => {
      const name = NodePath.win32
        .basename(image)
        .replace(/[\p{C}]/gu, "")
        .slice(0, 80);
      if (
        !name ||
        own.has(pid) ||
        /^(?:lumicode(?: helper.*)?|idle|system idle process)(?:\.exe)?$/i.test(name)
      )
        return [];
      if (residentBytes < 1.5 * 1024 ** 3 && (cpuPercent ?? 0) < Math.min(150, 25 * cpuCount))
        return [];
      return [{ name, residentBytes, cpuPercent }];
    })
    .sort((a, b) => b.residentBytes - a.residentBytes)
    .slice(0, 8);
}
