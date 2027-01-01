import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type ArtifactCleanupInput,
  type ArtifactCleanupResult,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CheckCircle2Icon, ScanSearchIcon, ShieldCheckIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { formatFixed } from "../../lib/formatBytes";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Switch } from "../ui/switch";
import { cleanupSelection, setCleanupChecked } from "./AgentGuardrailsAndCleanupCard.logic";
import { SettingsRow, SettingsSection } from "./settingsLayout";

type Guard = "enforceResourceGuard" | "enforcePostTaskCleanup";
const megabytes = (bytes: number) => {
  const value = bytes / 1024 ** 2;
  return value > 0 && value < 0.01 ? "<" + formatFixed(0.01, 2) : formatFixed(value, 2);
};

export function AgentGuardrailsAndCleanupCard({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const [saving, setSaving] = useState<{ key: Guard; value: boolean } | null>(null);
  const [pending, setPending] = useState<"scan" | "delete" | null>(null);
  const [report, setReport] = useState<ArtifactCleanupResult | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [failure, setFailure] = useState<string | null>(null);
  const { groups, input, bytes, count } = cleanupSelection(report, selection);
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canScan = useAtomValue(
    serverEnvironment.cleanupArtifacts.permissionAtom(environmentId, { dryRun: true }),
  );
  const canDelete = useAtomValue(
    serverEnvironment.cleanupArtifacts.permissionAtom(environmentId, input ?? { dryRun: false }),
  );
  const canSave = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const cleanup = useAtomCommand(serverEnvironment.cleanupArtifacts, { reportFailure: false });

  if (!config?.environment.capabilities.artifactCleanup) return null;
  const save = async (key: Guard, value: boolean) => {
    if (saving || !canSave || !writable) return;
    setSaving({ key, value });
    setFailure(null);
    try {
      const result = await update({ environmentId, input: { patch: { [key]: value } } });
      if (result._tag !== "Success") setFailure(gt`Could not save the guard setting. Try again.`);
    } finally {
      setSaving(null);
    }
  };

  const run = async (request: ArtifactCleanupInput) => {
    const allowed = request.dryRun === false ? canDelete : canScan;
    if (pending || !allowed) return;
    setPending(request.dryRun === false ? "delete" : "scan");
    setFailure(null);
    try {
      const result = await cleanup({ environmentId, input: request });
      if (result._tag === "Success") {
        const next = result.value;
        const previousPaths = new Map(report?.candidates.map((row) => [row.id, row.path]));
        setReport(
          next.dryRun
            ? next
            : {
                ...next,
                skipped: next.skipped.map((item) => ({
                  ...item,
                  path: previousPaths.get(item.path) ?? item.path,
                })),
              },
        );
        setSelection(
          new Set(result.value.dryRun ? result.value.candidates.map((row) => row.id) : []),
        );
      } else {
        setReport(null);
        setSelection(new Set());
        setFailure(gt`Could not complete the request. Scan again to check the files.`);
      }
    } finally {
      setPending(null);
    }
  };

  const scanDisabled = pending !== null || !canScan;
  const deleteDisabled = pending !== null || !input || !canDelete;
  const labels = {
    oldReleasePackages: gt`Older installers`,
    unusedManagedTools: gt`Unused tool versions`,
    tempBuildArtifacts: gt`Temporary build files`,
  };
  const guard = (key: Guard, title: string, description: string) => {
    const managed = config.managedPolicy && isManagedSettingPath(config.managedPolicy, key);
    return (
      <SettingsRow
        title={title}
        description={description}
        status={managed ? gt`Managed by your organization` : undefined}
        control={
          <Switch
            aria-label={title}
            checked={saving?.key === key ? saving.value : config.settings[key]}
            onCheckedChange={(value) => void save(key, value)}
            disabled={!canSave || !writable || saving !== null || managed}
          />
        }
      />
    );
  };

  return (
    <SettingsSection
      title={gt`AI performance guard and automatic cleanup`}
      icon={<ShieldCheckIcon aria-hidden className="size-4 text-muted-foreground" />}
    >
      {guard(
        "enforceResourceGuard",
        gt`Require a resource check before heavy work`,
        gt`Every model gets live RAM, CPU and Commit readings. It must scale back tests and builds or pause when a game or another app needs resources.`,
      )}
      {guard(
        "enforcePostTaskCleanup",
        gt`Require cleanup when a task finishes`,
        gt`Every model must check for temporary files, obsolete installers and unused tool versions before handing over its work.`,
      )}
      <div className="space-y-3 bg-muted/15 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-prose text-xs leading-relaxed text-muted-foreground">
            <T>
              Scanning changes nothing. Cleanup keeps the newest versions, active and configured
              tools, and files in use.
            </T>
          </p>
          <Button
            variant="outline"
            size="multiline"
            className="max-w-full"
            disabled={scanDisabled}
            onClick={() => void run({ dryRun: true })}
          >
            <ScanSearchIcon aria-hidden />
            {pending === "scan" ? gt`Scanning…` : gt`Scan for old installers and unused tools`}
          </Button>
        </div>
        {!writable ? (
          <p className="text-xs text-muted-foreground">
            <T>Settings write access is required.</T>
          </p>
        ) : null}
        {!canScan || (input && !canDelete) ? (
          <p className="text-xs text-muted-foreground">
            <T>
              Filesystem, provider management and environment maintenance access is required to
              clean selected items.
            </T>
          </p>
        ) : null}
        {failure ? (
          <p role="alert" className="text-xs text-destructive-foreground">
            {failure}
          </p>
        ) : null}
        {report && (
          <div role="status" className="flex items-center gap-2 text-xs tabular-nums">
            {!report.dryRun && (
              <CheckCircle2Icon aria-hidden className="size-4 text-success-foreground" />
            )}
            {report.dryRun
              ? groups.length
                ? gt`${{ total: report.scannedItems }} scanned · ${{ count }} selected`
                : gt`No files are eligible for cleanup.`
              : gt`${{ count: report.deletedItems }} removed · ${{ size: megabytes(report.reclaimedBytes) }} MB freed`}
          </div>
        )}
        {groups.length > 0 && (
          <>
            <div className="max-h-96 overflow-y-auto overscroll-contain rounded-lg border border-border/60 bg-background/40">
              {groups.map(({ category, rows, checked }) => (
                <fieldset
                  key={category}
                  disabled={scanDisabled}
                  className="min-w-0 border-b border-border/60 last:border-0"
                >
                  <legend className="sr-only">{labels[category]}</legend>
                  <label className="flex cursor-pointer items-center gap-3 bg-muted/50 px-3 py-2.5 text-xs font-medium">
                    <Checkbox
                      aria-label={labels[category]}
                      checked={checked === rows.length}
                      indeterminate={checked > 0 && checked < rows.length}
                      disabled={scanDisabled}
                      onCheckedChange={(value) =>
                        setSelection((prev) => setCleanupChecked(prev, rows, value))
                      }
                    />
                    {labels[category]}
                    <span className="ml-auto tabular-nums text-muted-foreground">
                      {checked} / {rows.length}
                    </span>
                  </label>
                  {rows.map((row) => (
                    <label
                      key={row.id}
                      className="flex cursor-pointer items-start gap-3 border-t border-border/40 px-3 py-3 text-xs hover:bg-muted/35"
                    >
                      <Checkbox
                        aria-label={row.path}
                        checked={selection.has(row.id)}
                        disabled={scanDisabled}
                        onCheckedChange={(value) =>
                          setSelection((prev) => setCleanupChecked(prev, [row], value))
                        }
                      />
                      <span className="min-w-0 flex-1 space-y-1">
                        {[row.path, ...row.companions].map((path) => (
                          <bdi
                            key={path}
                            dir="ltr"
                            className="block font-mono leading-relaxed [overflow-wrap:anywhere]"
                          >
                            {path}
                          </bdi>
                        ))}
                        {row.version && (
                          <span className="block text-muted-foreground [overflow-wrap:anywhere]">
                            {gt`Version ${{ old: row.version }} · Keeping ${{ kept: row.keptVersions.join(", ") }}`}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 tabular-nums">{gt`${{ size: megabytes(row.bytes) }} MB`}</span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
            <div className="flex justify-end">
              <Button
                size="multiline"
                className="max-w-full"
                disabled={deleteDisabled}
                onClick={() => input && void run(input)}
              >
                <Trash2Icon aria-hidden />
                {pending === "delete"
                  ? gt`Cleaning…`
                  : gt`Clean safely now (free ${{ size: megabytes(bytes) }} MB)`}
              </Button>
            </div>
          </>
        )}
        {report && report.skippedItems > 0 && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">{gt`${{ count: report.skippedItems }} skipped · Busy, changed or protected`}</summary>
            <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto font-mono">
              {report.skipped.map(({ path }, index) => (
                <li key={path + index} dir="ltr" className="[overflow-wrap:anywhere]">
                  {path}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </SettingsSection>
  );
}
