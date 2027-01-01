import * as Schema from "effect/Schema";
import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ARTIFACT_CATEGORIES = [
  "oldReleasePackages",
  "unusedManagedTools",
  "tempBuildArtifacts",
] as const;
export const ArtifactCategory = Schema.Literals(ARTIFACT_CATEGORIES);
export type ArtifactCategory = typeof ArtifactCategory.Type;

const CandidateId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
export const ArtifactCleanupInput = Schema.Struct({
  dryRun: Schema.optionalKey(Schema.Boolean),
  categories: Schema.optionalKey(Schema.Array(ArtifactCategory).check(Schema.isMaxLength(3))),
  workspaceRoot: Schema.optionalKey(TrimmedNonEmptyString),
  keepLatestCount: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
  ),
  /** Required (non-empty) when dryRun is false; omitted or empty selectedIds deletes nothing. Only re-discovered, unchanged items from the preview are eligible. Never accepts deletion paths. */
  selectedIds: Schema.optionalKey(Schema.Array(CandidateId).check(Schema.isMaxLength(4096))),
});
export type ArtifactCleanupInput = typeof ArtifactCleanupInput.Type;

export const ArtifactCleanupCandidate = Schema.Struct({
  id: CandidateId,
  category: ArtifactCategory,
  path: Schema.String,
  companions: Schema.Array(Schema.String),
  version: Schema.NullOr(Schema.String),
  keptVersions: Schema.Array(Schema.String),
  bytes: NonNegativeInt,
});
export type ArtifactCleanupCandidate = typeof ArtifactCleanupCandidate.Type;

const ArtifactCleanupSkip = Schema.Struct({
  path: Schema.String,
  reason: Schema.Literals(["unsafe", "busy", "changed", "unavailable"]),
});
export type ArtifactCleanupSkip = typeof ArtifactCleanupSkip.Type;

export const ArtifactCleanupResult = Schema.Struct({
  dryRun: Schema.Boolean,
  keepLatestCount: Schema.Int,
  /** Top-level files (including companions) and managed or temporary directories. */
  scannedItems: NonNegativeInt,
  deletedItems: NonNegativeInt,
  skippedItems: NonNegativeInt,
  reclaimableBytes: NonNegativeInt,
  reclaimedBytes: NonNegativeInt,
  candidates: Schema.Array(ArtifactCleanupCandidate),
  deleted: Schema.Array(Schema.String),
  skipped: Schema.Array(ArtifactCleanupSkip),
});
export type ArtifactCleanupResult = typeof ArtifactCleanupResult.Type;

export class ArtifactCleanupError extends Schema.TaggedError<ArtifactCleanupError>()(
  "ArtifactCleanupError",
  { code: Schema.Literals(["invalid_workspace", "unavailable"]) },
) {}
