export type PasteContentKind = "image" | "diff" | "error" | "url" | "json";

export interface PasteContentClassification {
  readonly kind: PasteContentKind;
  /** Lightweight identifier only (line/image count, host); UI copy is localized by clients. */
  readonly summary: string;
  readonly isGitHubPrOrIssue?: boolean;
}

export interface PasteContentInput {
  readonly text?: string;
  readonly imageCount?: number;
}

const IMAGE_WITH_SHORT_TEXT_MAX_CHARS = 40;
const JSON_MIN_CHARS = 40;

const DIFF_GIT_HEADER = /^diff --git \S+ \S+/m;
const DIFF_OLD_FILE = /^--- a\/\S+/m;
const DIFF_NEW_FILE = /^\+\+\+ b\/\S+/m;
const DIFF_HUNK = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m;

const STRONG_ERROR_PATTERNS: ReadonlyArray<RegExp> = [
  /^(?:Uncaught\s+)?(?:\w*Error):\s/m,
  /^\s*at\s+.+:\d+:\d+\)?\s*$/m,
  /\bTS\d{4,5}: /,
  /^Traceback \(most recent call last\):/m,
  /^(?:thread '[^']*'\s+)?panicked at\b/m,
  /^panic:\s/m,
  /\berror\[E\d{4,5}\]:/,
  /\bCommand exited with code [1-9]\d*\b/,
  /\bERR_[A-Z0-9_]{2,}\b/,
  /\bUnhandledPromiseRejection\b/,
  /^Exception in thread\b/m,
];

const WEAK_ERROR_PATTERNS: ReadonlyArray<RegExp> = [
  /^\s+at\s+\S+/m,
  /^Caused by:\s/m,
  /^File "[^"]+", line \d+/m,
  /\bException\b/,
  /^\s*error:\s/m,
  /\bexit(?:ed)? (?:with )?code\s+[1-9]\d*/i,
];

const HTTP_URL = /^https?:\/\/[^\s]+$/i;

const lineCount = (text: string): number => (text === "" ? 0 : text.split(/\r?\n/).length);

function looksLikeDiff(text: string): boolean {
  if (DIFF_GIT_HEADER.test(text)) return true;
  if (DIFF_OLD_FILE.test(text) && DIFF_NEW_FILE.test(text)) return true;
  if (!DIFF_HUNK.test(text)) return false;
  return text
    .split(/\r?\n/)
    .some(
      (line) =>
        (line.startsWith("+") && !line.startsWith("+++")) ||
        (line.startsWith("-") && !line.startsWith("---")),
    );
}

function looksLikeError(text: string): boolean {
  if (STRONG_ERROR_PATTERNS.some((pattern) => pattern.test(text))) return true;
  let weakHits = 0;
  for (const pattern of WEAK_ERROR_PATTERNS) {
    if (pattern.test(text)) weakHits += 1;
    if (weakHits >= 2) return true;
  }
  return false;
}

function standaloneHttpUrl(text: string): URL | null {
  if (!HTTP_URL.test(text)) return null;
  try {
    const url = new URL(text);
    return url.hostname === "" ? null : url;
  } catch {
    return null;
  }
}

function isGitHubPrOrIssue(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return false;
  const segments = url.pathname.split("/").filter(Boolean);
  return (
    segments.length >= 4 &&
    (segments[2] === "pull" || segments[2] === "issues") &&
    /^\d+$/.test(segments[3]!)
  );
}

function looksLikeJson(text: string): boolean {
  if (text.length < JSON_MIN_CHARS) return false;
  const first = text[0];
  const last = text[text.length - 1];
  if (!((first === "{" && last === "}") || (first === "[" && last === "]"))) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Classifies pasted content for a "paste to act" suggestion. Deliberately conservative:
 * ordinary chat text, short phrases and plain code snippets must return null.
 */
export function classifyPastedContent(input: PasteContentInput): PasteContentClassification | null {
  const text = input.text?.trim() ?? "";
  const imageCount = input.imageCount ?? 0;

  if (imageCount > 0 && text.length < IMAGE_WITH_SHORT_TEXT_MAX_CHARS) {
    return {
      kind: "image",
      summary: imageCount === 1 ? "1 image" : `${imageCount} images`,
    };
  }
  if (text === "") return null;

  if (looksLikeDiff(text)) {
    return { kind: "diff", summary: `${lineCount(text)} lines` };
  }

  if (looksLikeError(text)) {
    return { kind: "error", summary: `${lineCount(text)} lines` };
  }

  const url = standaloneHttpUrl(text);
  if (url !== null) {
    return {
      kind: "url",
      summary: url.hostname,
      isGitHubPrOrIssue: isGitHubPrOrIssue(url),
    };
  }

  if (looksLikeJson(text)) {
    return { kind: "json", summary: `${lineCount(text)} lines` };
  }

  return null;
}
