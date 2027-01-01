import { it } from "vite-plus/test";
import { createMarkdownStreamSplitter, splitMarkdownStreamBlocks } from "./markdownStreamBlocks";
import { resolveTimelineMinimapCurrentIndex } from "./MessagesTimeline.logic";

const replies = Array.from({ length: 12 }, (_, id) =>
  Array.from(
    { length: 180 },
    (_, i) => `Thread ${id} paragraph ${i} with **emphasis**, \`code\` and [link](./file.ts).\n\n`,
  ).join(""),
);
const indices = Array.from({ length: 500 }, (_, i) => i * 4);

it("12 replies, 180 closed paragraphs each, 32 deltas per reply", async ({ bench }) => {
  const run = (make: () => typeof splitMarkdownStreamBlocks) => () => {
    const splitters = replies.map(make);
    let count = 0;
    for (let i = 1; i <= 32; i++) {
      for (const [index, text] of replies.entries()) {
        count += splitters[index]!(text + "x".repeat(i))?.finished.length ?? 0;
      }
    }
    if (count !== 12 * 180 * 32) throw new Error("Lost closed paragraphs");
  };
  await bench.compare(
    bench(
      "shared checkpoints",
      run(() => splitMarkdownStreamBlocks),
    ),
    bench("per reply", run(createMarkdownStreamSplitter)),
    { time: 1000, iterations: 5, warmupIterations: 2 },
  );
});

it("500 turns, 2000 minimap positions", async ({ bench }) => {
  const linear: typeof resolveTimelineMinimapCurrentIndex = ({
    visibleStart,
    visibleEnd,
    rowIndices,
  }) => {
    if (visibleStart == null || visibleEnd == null) return null;
    let previous: number | null = null;
    for (const [index, row] of rowIndices.entries()) {
      if (row >= visibleStart) return row <= visibleEnd ? index : previous;
      previous = index;
    }
    return previous;
  };
  const run = (lookup: typeof resolveTimelineMinimapCurrentIndex) => () => {
    let sum = 0;
    for (let i = 0; i < 2000; i++) {
      sum += lookup({ visibleStart: i, visibleEnd: i + 8, rowIndices: indices }) ?? -1;
    }
    if (sum !== 500 * 499 * 2 + 499 * 3) throw new Error("Wrong turn");
  };
  await bench.compare(
    bench("linear", run(linear)),
    bench("binary", run(resolveTimelineMinimapCurrentIndex)),
    { time: 1000, iterations: 5 },
  );
});
