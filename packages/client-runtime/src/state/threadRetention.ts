let snapshotIdleMs = 5 * 60_000;

// RcMap accepts a TTL function, evaluated for each new resume entry.
// Existing readers keep their leases until the last consumer detaches.
export const THREAD_SNAPSHOT_IDLE_TTL_MS = () => snapshotIdleMs;

export function setThreadSnapshotIdleMs(ms: number) {
  snapshotIdleMs = Math.max(0, ms);
}
