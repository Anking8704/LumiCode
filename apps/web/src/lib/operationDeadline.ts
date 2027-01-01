/** Also bounds APIs (notably the desktop bridge) that cannot accept an AbortSignal. */
export function withDeadline<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export const refreshDeadline = () => AbortSignal.timeout(60_000);
export const updateDeadline = () => AbortSignal.timeout(5 * 60_000);
/** Exceeds the 30-minute default server timeout for large provider binaries (e.g. 320 MB agy). */
export const PROVIDER_UPDATE_DEADLINE_MS = 35 * 60_000;
export const providerUpdateDeadline = () => AbortSignal.timeout(PROVIDER_UPDATE_DEADLINE_MS);
