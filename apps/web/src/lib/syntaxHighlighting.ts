import "@t3tools/client-runtime/highlighting-extensions";
import type { DiffsHighlighter, HighlighterTypes, SupportedLanguages } from "@pierre/diffs";

import { DIFF_THEME_NAMES } from "./codeTheme";

let engine: Promise<typeof import("./highlightEngine")> | undefined;
export function loadHighlightEngine() {
  return (engine ??= import("./highlightEngine").catch((error: unknown) => {
    engine = undefined;
    throw error;
  }));
}

/**
 * Highlights' hand-written WASM lexers tokenize large files 10-40x faster than
 * Shiki and never backtrack like Shiki's JS regex engine. Only one highlighter
 * type can be active per thread, so every creation site must pass this value.
 */
export const PREFERRED_HIGHLIGHTER: HighlighterTypes = "highlights";

const highlighterPromiseCache = new Map<string, Promise<DiffsHighlighter>>();

export function getSyntaxHighlighterPromise(language: string): Promise<DiffsHighlighter> {
  const cached = highlighterPromiseCache.get(language);
  if (cached) return cached;

  const promise = loadHighlightEngine()
    .then(({ getSharedHighlighter }) =>
      getSharedHighlighter({
        // Both palettes, so switching appearance never needs a new highlighter.
        themes: Object.values(DIFF_THEME_NAMES),
        langs: [language as SupportedLanguages],
        preferredHighlighter: PREFERRED_HIGHLIGHTER,
      }),
    )
    .catch((error) => {
      if (language === "text") {
        highlighterPromiseCache.delete(language);
        throw error;
      }
      return getSyntaxHighlighterPromise("text");
    });
  highlighterPromiseCache.set(language, promise);
  return promise;
}
