import * as Schema from "effect/Schema";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { clampSplitRatio } from "./splitWorkspace.logic";

const SplitLayoutSchema = Schema.Struct({
  mode: Schema.Literals(["single", "columns", "rows"]),
  columns: Schema.Number,
  rows: Schema.Number,
  swapped: Schema.Boolean,
});
type SplitLayout = typeof SplitLayoutSchema.Type;
const initialLayout: SplitLayout = { mode: "single", columns: 0.5, rows: 0.5, swapped: false };

export function useSplitLayout() {
  const [layout, setLayout] = useLocalStorage("lumicode:split-workspace", initialLayout, SplitLayoutSchema);
  const update = (patch: Partial<SplitLayout>) => setLayout((current) => ({ ...current, ...patch }));
  return {
    mode: layout.mode,
    swapped: layout.swapped,
    columns: clampSplitRatio(layout.columns),
    rows: clampSplitRatio(layout.rows),
    update,
  };
}
