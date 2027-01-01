import { DatabaseSync } from "node:sqlite";
import { it } from "vite-plus/test";

// Isolate the SQL work saved by coalescing adjacent snapshots. No event log,
// provider, disk or IPC time is included. EventSink.test checks real statement counts.
it("64 projected updates of a single thread in one transaction", async ({ bench }) => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE threads (
      thread_id TEXT PRIMARY KEY, updated_at TEXT, payload_json TEXT NOT NULL
    )`);
    db.prepare("INSERT INTO threads VALUES (?, ?, ?)").run(
      "thread",
      "",
      JSON.stringify({ id: "thread", title: "Session", metadata: "a".repeat(1024), updatedAt: "" }),
    );
    const touch = db.prepare(`UPDATE threads
      SET updated_at = ?, payload_json = json_set(payload_json, '$.updatedAt', ?)
      WHERE thread_id = ?`);
    const stamps = Array.from({ length: 64 }, (_, i) => new Date(1760000000000 + i).toISOString());
    const run = (first: number) => () => {
      db.exec("BEGIN");
      for (let i = first; i < stamps.length; i++) {
        const at = stamps[i]!;
        touch.run(at, at, "thread");
      }
      db.exec("COMMIT");
    };
    await bench.compare(
      bench("every snapshot", run(0)),
      bench("last snapshot", run(stamps.length - 1)),
      { time: 1000, iterations: 5 },
    );
    const saved = db
      .prepare("SELECT updated_at, json_extract(payload_json, '$.updatedAt') AS stamp FROM threads")
      .get();
    if (saved?.updated_at !== stamps.at(-1) || saved?.stamp !== stamps.at(-1))
      throw new Error("Incorrect timestamp");
  } finally {
    db.close();
  }
});
