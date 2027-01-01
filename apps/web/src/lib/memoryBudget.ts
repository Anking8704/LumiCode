import type { ClientSettings, HostPressureLevel } from "@t3tools/contracts";

export type MemoryProfile = ClientSettings["memoryBudgetProfile"];
const MiB = 1024 ** 2;

export function resolveMemoryBudget(
  profile: MemoryProfile,
  pressure: HostPressureLevel,
  totalMemoryBytes?: number,
) {
  const constrained = profile === "saver" ||
    (profile === "auto" && !!totalMemoryBytes && totalMemoryBytes <= 16 * 1024 * MiB);
  const severe = pressure === "severe";
  const elevated = pressure === "elevated";
  const fast = profile === "fast";
  const tier = severe ? 0 : elevated ? 1 : constrained ? 2 : fast ? 4 : 3;
  const maxBuffers = [4, 8, 16, 32, 64][tier]!;
  return {
    pressure,
    hiddenDrawers: severe ? (constrained ? 1 : 2) : elevated ? (constrained ? 2 : 3) : constrained ? 3 : fast ? 10 : 6,
    timelines: [2, 4, 6, 10, 16][tier]!,
    timelineBytes: [4, 8, 16, 32, 64][tier]! * MiB,
    snapshotIdleMs: [15, 30, 60, 180, 300][tier]! * 1000,
    terminal: { maxBuffers, maxBytes: [1, 2, 4, 12, 32][tier]! * MiB },
    workerLimit: [1, 2, 2, 4, 6][tier]!,
    workerIdleMs: [20, 25, 30, 90, 120][tier]! * 1000,
    previewIdleMs: severe ? 60_000 : elevated ? 180_000 : null,
  };
}

export type MemoryBudget = ReturnType<typeof resolveMemoryBudget>;
let current = resolveMemoryBudget("auto", "none");
const listeners = new Set<() => void>();
export const getMemoryBudget = () => current;
export function subscribeMemoryBudget(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function applyMemoryBudget(budget: MemoryBudget) {
  if (budget.pressure === current.pressure && budget.hiddenDrawers === current.hiddenDrawers &&
      budget.timelineBytes === current.timelineBytes) return;
  current = budget;
  for (const listener of listeners) listener();
}

type IdleResource = "drawers" | "timelines" | "buffers" | "workers" | "previews";
type Release = () => number | Promise<number>;
const reclaimers = new Map<Release, IdleResource>();
export function onReleaseIdleMemory(resource: IdleResource, release: Release) {
  reclaimers.set(release, resource);
  return () => { reclaimers.delete(release); };
}

async function collectIdleMemory() {
  const counts = { drawers: 0, timelines: 0, buffers: 0, workers: 0, previews: 0 };
  const results = await Promise.allSettled(Array.from(reclaimers, async ([release, key]) => {
    const released = await release();
    counts[key] += released;
  }));
  return {
    counts,
    total: Object.values(counts).reduce((sum, n) => sum + n, 0),
    incomplete: results.some((result) => result.status === "rejected"),
  };
}

let pending: ReturnType<typeof collectIdleMemory> | undefined;
export function releaseIdleMemory() {
  pending ??= collectIdleMemory().finally(() => { pending = undefined; });
  return pending;
}

export function canHibernatePreview(input: {
  visible: boolean;
  activity: boolean;
  recording: boolean;
  automated: boolean;
  playing: boolean;
  pictureInPicture: boolean;
  loading: boolean;
  idleMs: number;
  thresholdMs: number | null;
}) {
  return input.thresholdMs !== null && input.idleMs >= input.thresholdMs &&
    !input.visible && !input.activity && !input.recording && !input.automated &&
    !input.playing && !input.pictureInPicture && !input.loading;
}

// Estimate immutable rows without serializing prompts, images or whole histories
// again on each streamed token. Bound both depth and work for arbitrary tool data.
const entryBytes = new WeakMap<object, number>();
function estimateRow(value: unknown, depth = 0, work = { left: 512 }): number {
  if (typeof value === "string") return 24 + value.length * 2;
  if (value === null || typeof value !== "object") return 8;
  if (depth >= 5 || --work.left < 0) return 128;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  const known = depth === 0 ? entryBytes.get(value) : undefined;
  if (known !== undefined) return known;
  let bytes = 64;
  if (Array.isArray(value)) {
    const take = Math.min(12, value.length);
    for (let i = 0; i < take; i++) bytes += estimateRow(value[i], depth + 1, work);
    if (take > 0) bytes *= value.length / take;
  } else {
    let keys = 0;
    for (const key in value) {
      if (++keys > 48) break;
      bytes += 16 + estimateRow((value as Record<string, unknown>)[key], depth + 1, work);
    }
  }
  if (depth === 0) entryBytes.set(value, bytes);
  return bytes;
}

type CachedTimeline = { entries: readonly unknown[]; bytes: number; usedAt: number };
export function createTimelineCache() {
  const rows = new Map<string, CachedTimeline>();
  let latest: string | null = null;
  const trim = (budget: MemoryBudget, shown: (key: string) => boolean, clear = false, now = Date.now()) => {
    let bytes = 0;
    const idle: [string, CachedTimeline][] = [];
    for (const [key, row] of rows) {
      // A visible transcript cannot be evicted. Don't let one large active
      // thread evict all the switch targets until it actually becomes idle.
      if (shown(key)) continue;
      bytes += row.bytes;
      idle.push([key, row]);
    }
    const before = rows.size;
    // Age breaks ties for small rows, while a large old transcript can free the budget alone.
    idle.sort(([, a], [, b]) => (b.bytes + 65536) * (now - b.usedAt + 1000) -
      (a.bytes + 65536) * (now - a.usedAt + 1000));
    for (const [key, row] of idle) {
      if (!clear && bytes <= budget.timelineBytes && rows.size <= budget.timelines &&
          now - row.usedAt < budget.snapshotIdleMs) continue;
      rows.delete(key);
      bytes -= row.bytes;
    }
    return before - rows.size;
  };
  return {
    trim,
    get: (key: string) => rows.get(key)?.entries,
    clear: () => { latest = null; rows.clear(); },
    remember(key: string, entries: readonly unknown[], budget: MemoryBudget, shown: (key: string) => boolean) {
      const now = Date.now();
      const previous = rows.get(key);
      // Streaming rewrites the last row frequently. Reweigh in full on a thread switch.
      const changed = latest !== key;
      if (changed && latest !== null) {
        const last = rows.get(latest);
        if (last) last.bytes = last.entries.reduce<number>((n, row) => n + estimateRow(row), 0);
      }
      latest = key;
      const bytes = !changed && previous ? previous.bytes :
        entries.reduce<number>((n, row) => n + estimateRow(row), 0);
      rows.set(key, { entries, bytes, usedAt: now });
      if (changed || !previous) trim(budget, (candidate) => key === candidate || shown(candidate), false, now);
    },
  };
}
