import { describe, expect, it } from "vite-plus/test";
import { historyExcerptParts, historyQuote } from "./commandPaletteHistorySearch.logic";

describe("history search", () => {
  it("keeps UTF-16 offsets and renders slices as text even for HTML in a stack trace", () => {
    const snippet = "🛠错误 <script>";
    const parts = historyExcerptParts({
      snippet,
      matchRanges: [{ start: 2, end: 4 }, { start: 5, end: 13 }],
    });
    expect(parts.filter((part) => part.matched).map((part) => part.text)).toEqual(["错误", "<script>"]);
    expect(parts.map((part) => part.text).join("")).toBe(snippet);
  });

  it("keeps every line quoted and leaves the next line for the user's own draft", () => {
    expect(historyQuote({
      threadTitle: "Crash\ntriage",
      sourceProjectName: "API",
      occurredAt: "2026-10-01T00:00:00Z",
      snippet: "Fix\n\n# details",
    })).toBe("> **API · Crash triage · 2026-10-01T00:00:00Z**\n> Fix\n> \n> # details\n\n");
  });
});
