import { describe, expect, it } from "vite-plus/test";
import {
  ARTIFACT_CATEGORIES,
  AuthEnvironmentMaintainScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  requiredScopesForArtifactCleanup,
  type ArtifactCleanupResult,
} from "@t3tools/contracts";
import { cleanupSelection, setCleanupChecked } from "./AgentGuardrailsAndCleanupCard.logic";

const candidates = [...ARTIFACT_CATEGORIES, ARTIFACT_CATEGORIES[0]].map((category, index) => ({
  category,
  id: String(index).repeat(64),
  path: "/project/release/" + index,
  companions: index === 0 ? ["/project/release/0.sha256"] : [],
  version: index === 2 ? null : "0.2.0",
  keptVersions: ["0.3.0"],
  bytes: 1024 * (index + 1),
}));
const report: ArtifactCleanupResult = {
  candidates,
  dryRun: true,
  keepLatestCount: 2,
  deletedItems: 0,
  scannedItems: 8,
  reclaimableBytes: 10240,
  reclaimedBytes: 0,
  skippedItems: 0,
  deleted: [],
  skipped: [],
};

describe("artifact cleanup controls", () => {
  it("groups in display order and counts each installer with its companions once", () => {
    const all = setCleanupChecked(new Set(), candidates, true);
    const full = cleanupSelection(report, all);
    expect(full.groups.map((group) => group.category)).toEqual(ARTIFACT_CATEGORIES);
    expect(full.groups.map((group) => group.checked)).toEqual([2, 1, 1]);
    expect(full.bytes).toBe(report.reclaimableBytes);
    const partial = setCleanupChecked(all, [candidates[0]!], false);
    expect(all.size).toBe(4);
    const view = cleanupSelection(report, partial);
    expect(view.groups[0]?.checked).toBe(1);
    expect(view.bytes).toBe(9216);
    expect(view.count).toBe(3);
  });

  it("sends only current preview identifiers and preserves the preview's retention policy", () => {
    const chosen = setCleanupChecked(new Set(["stale"]), candidates, true);
    const groups = cleanupSelection(report, chosen).groups;
    const subset = setCleanupChecked(chosen, groups[0]!.rows, false);
    const view = cleanupSelection(report, subset);
    expect(view.input).toEqual({
      dryRun: false,
      keepLatestCount: 2,
      categories: ["unusedManagedTools", "tempBuildArtifacts"],
      selectedIds: [candidates[1]!.id, candidates[2]!.id],
    });
    expect(view.bytes).toBe(5120);
  });

  it("prevents an empty selection, a missing scan or a completed report from becoming a delete request", () => {
    const ids = new Set(candidates.map((row) => row.id));
    expect(cleanupSelection(null, ids).input).toBeNull();
    expect(cleanupSelection(report, new Set()).input).toBeNull();
    expect(cleanupSelection({ ...report, dryRun: false }, ids)).toEqual({
      input: null,
      groups: [],
      bytes: 0,
      count: 0,
    });
  });

  it("matches cleanup permission requirements for scan vs selected deletion categories", () => {
    const scanScopes = new Set(requiredScopesForArtifactCleanup({ dryRun: true }));
    expect(scanScopes.has(AuthSettingsWriteScope)).toBe(false);
    expect(scanScopes).toEqual(
      new Set([AuthFilesystemReadScope, AuthProvidersManageScope, AuthEnvironmentMaintainScope]),
    );
    const deleteReleaseScopes = new Set(
      requiredScopesForArtifactCleanup({
        dryRun: false,
        categories: ["oldReleasePackages"],
        selectedIds: [candidates[0]!.id],
      }),
    );
    expect(deleteReleaseScopes).toEqual(
      new Set([AuthFilesystemReadScope, AuthFilesystemWriteScope]),
    );
    const deleteTempScopes = new Set(
      requiredScopesForArtifactCleanup({
        dryRun: false,
        categories: ["tempBuildArtifacts"],
        selectedIds: [candidates[2]!.id],
      }),
    );
    expect(deleteTempScopes).toEqual(new Set([AuthEnvironmentMaintainScope]));
  });
});
