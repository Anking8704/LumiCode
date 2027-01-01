import { type EnvironmentId, type ThreadHistorySearchInput, WS_METHODS } from "@t3tools/contracts";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../connection/runtime";

const historySearch = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:thread-history-search",
  tag: WS_METHODS.threadsFullTextSearch,
  staleTimeMs: 0,
  idleTtlMs: 0,
});

export type HistoryTarget = {
  readonly environmentId: EnvironmentId;
  readonly input: ThreadHistorySearchInput;
};

// Skip empty windows automatically, especially for short CJK queries without trigram
// postings. Keep the work interruptible by a new keystroke, with an explicit continuation
// for very large histories. Never repeat a cursor from an incompatible host.
const AUTO_WINDOWS = 8;

// Each target has its own cursor. Dropping the last subscriber releases superseded searches.
export const historyPageAtom = Atom.family((key: string) => {
  const targets = JSON.parse(key) as HistoryTarget[];
  return Atom.make((get) => targets.map(({ environmentId, input }) => {
    let current = input;
    let result = get(historySearch({ environmentId, input: current }));
    for (let pass = 1; pass < AUTO_WINDOWS; pass++) {
      if (result._tag !== "Success" || result.waiting || result.value.hits.length) break;
      const cursor = result.value.nextCursor;
      if (!cursor || (current.cursor && cursor.through >= current.cursor.through)) break;
      current = { ...input, cursor };
      result = get(historySearch({ environmentId, input: current }));
    }
    return { environmentId, result };
  })).pipe(Atom.withLabel("web:history-page"));
});
