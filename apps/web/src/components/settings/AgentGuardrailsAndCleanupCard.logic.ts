import {
  ARTIFACT_CATEGORIES,
  type ArtifactCleanupCandidate,
  type ArtifactCleanupInput,
  type ArtifactCleanupResult,
} from "@t3tools/contracts";

export function cleanupSelection(report: ArtifactCleanupResult | null, ids: ReadonlySet<string>) {
  const items = report?.dryRun ? report.candidates : [];
  const groups = ARTIFACT_CATEGORIES.flatMap((category) => {
    const rows = items.filter((item) => item.category === category);
    if (!rows.length) return [];
    return [{ category, rows, checked: rows.filter((row) => ids.has(row.id)).length }];
  });
  const selected = items.filter((row) => ids.has(row.id));
  const input: ArtifactCleanupInput | null =
    report && selected.length > 0
      ? {
          dryRun: false,
          categories: groups.filter((group) => group.checked > 0).map((group) => group.category),
          selectedIds: selected.map((row) => row.id),
          keepLatestCount: report.keepLatestCount,
        }
      : null;
  return {
    groups,
    input,
    bytes: selected.reduce((sum, row) => sum + row.bytes, 0),
    count: selected.length,
  };
}

export function setCleanupChecked(
  previous: ReadonlySet<string>,
  items: ReadonlyArray<ArtifactCleanupCandidate>,
  checked: boolean,
) {
  const next = new Set(previous);
  for (const { id } of items) {
    if (checked) next.add(id);
    else next.delete(id);
  }
  return next;
}
