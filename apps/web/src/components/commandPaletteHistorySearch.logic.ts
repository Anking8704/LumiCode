import type { ThreadHistorySearchHit } from "@t3tools/contracts";

export function historyExcerptParts(hit: Pick<ThreadHistorySearchHit, "snippet" | "matchRanges">) {
  const parts: Array<{ start: number; text: string; matched: boolean }> = [];
  let offset = 0;
  for (const { start, end } of hit.matchRanges) {
    if (start < offset || end <= start || end > hit.snippet.length) continue;
    if (start > offset) parts.push({ start: offset, text: hit.snippet.slice(offset, start), matched: false });
    parts.push({ start, text: hit.snippet.slice(start, end), matched: true });
    offset = end;
  }
  if (offset < hit.snippet.length) {
    parts.push({ start: offset, text: hit.snippet.slice(offset), matched: false });
  }
  return parts;
}

export function historyQuote(
  hit: Pick<ThreadHistorySearchHit, "threadTitle" | "sourceProjectName" | "snippet" | "occurredAt">,
) {
  const source = [hit.sourceProjectName, hit.threadTitle, hit.occurredAt]
    .filter(Boolean).join(" · ").replace(/\s+/g, " ");
  return `> **${source}**\n> ${hit.snippet.trim().replace(/\r\n?|\n/g, "\n> ")}\n\n`;
}
