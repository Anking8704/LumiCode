import { expect, it, vi } from "vite-plus/test";
import {
  PROVIDER_UPDATE_DEADLINE_MS,
  providerUpdateDeadline,
  withDeadline,
} from "./operationDeadline";

it("releases an operation even if its transport ignores cancellation", async () => {
  const abort = new AbortController();
  const pending = withDeadline(new Promise<void>(() => {}), abort.signal);
  abort.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await expect(withDeadline(Promise.resolve(42), new AbortController().signal)).resolves.toBe(42);
});

it("uses a 35-minute provider update deadline that exceeds the 30-minute server default", () => {
  expect(PROVIDER_UPDATE_DEADLINE_MS).toBe(35 * 60_000);
  const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
  try {
    const signal = providerUpdateDeadline();
    expect(timeoutSpy).toHaveBeenCalledWith(PROVIDER_UPDATE_DEADLINE_MS);
    expect(signal.aborted).toBe(false);
  } finally {
    timeoutSpy.mockRestore();
  }
});
