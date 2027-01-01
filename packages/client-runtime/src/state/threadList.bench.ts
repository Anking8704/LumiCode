import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { it } from "vite-plus/test";
import type { EnvironmentThreadShell } from "./models.ts";
import { createThreadListPartitioner, partitionThreadList } from "./threadList.ts";

const now = "2026-04-10T12:00:00.000Z";
const threads = Array.from({ length: 500 }, (_, i) => {
  const id = ThreadId.make(String(i));
  const shell: Partial<EnvironmentThreadShell> = {
    id,
    environmentId: EnvironmentId.make("env"),
    projectId: ProjectId.make("proj"),
    archivedAt: null,
    latestRun: null,
    updatedAt: now,
    createdAt: new Date(Date.parse(now) - ((i * 173) % 500) * 1000).toISOString(),
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
  };
  return shell as EnvironmentThreadShell;
});
const changes = Array.from({ length: 50 }, (_, i) =>
  threads.with(10, { ...threads[10]!, title: String(i) }),
);

it("500 sidebar rows, 50 single-row updates", async ({ bench }) => {
  const run =
    (partition: ReturnType<typeof createThreadListPartitioner<EnvironmentThreadShell>>) => () => {
      for (const rows of changes) {
        const result = partition({ threads: rows, now });
        if (
          result.activeThreads.length !== 500 ||
          result.activeThreads[0]?.id !== "0" ||
          result.activeThreads[230] !== rows[10]
        )
          throw new Error("Wrong order");
      }
    };
  await bench.compare(
    bench("full partition", run(partitionThreadList)),
    bench("reuse unchanged order", run(createThreadListPartitioner())),
    { time: 1000, iterations: 5 },
  );
});
