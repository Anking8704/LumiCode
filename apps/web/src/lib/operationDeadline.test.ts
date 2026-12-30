import { expect, it } from "vite-plus/test";
import { withDeadline } from "./operationDeadline";

it("releases an operation even if its transport ignores cancellation", async () => {
  const abort = new AbortController();
  const pending = withDeadline(new Promise<void>(() => {}), abort.signal);
  abort.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await expect(withDeadline(Promise.resolve(42), new AbortController().signal)).resolves.toBe(42);
});
