import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { providerUpdateDeadline, refreshDeadline, withDeadline } from "~/lib/operationDeadline";
import { useAtomSet } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { AuthProvidersManageScope, PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useRef, useState } from "react";
import { useMessages, T, useGT } from "gt-react";

import { useEnvironmentProviders, useEnvironments } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentsWithScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  canOneClickUpdateProviderCandidate,
  collectProviderUpdateCandidates,
  getProviderUpdateRunToastView,
  type ProviderUpdateRun,
} from "./ProviderUpdateLaunchNotification.logic";
import { Button } from "./ui/button";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export const providerUpdateCheckFailedAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("provider-update-check-failed"),
);

// `refreshModels` always drops the server's hour-long latest-version cache. `modelCatalogOnly`
// drops it only when the model manifest changed.
export function useCheckProviderUpdates() {
  const m = useMessages();
  const gt = useGT();
  const { environments } = useEnvironments();
  const manageableIds = useEnvironmentsWithScope(environments, AuthProvidersManageScope);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const inFlight = useRef<Promise<void> | null>(null);
  const setCheckFailed = useAtomSet(providerUpdateCheckFailedAtom);

  const check = async (quiet: boolean) => {
    const failures = await Promise.all(
      environments
        .filter(
          (environment) =>
            environment.connection.phase === "connected" &&
            manageableIds.has(environment.environmentId),
        )
        .map(async ({ environmentId, label }) => {
          const signal = refreshDeadline();
          try {
            const result = await withDeadline(
              refreshProviders({ environmentId, input: { refreshModels: true } }, { signal }),
              signal,
            );
            if (result._tag !== "Failure") return [];
            if (isAtomCommandInterrupted(result)) return null;
            throw squashAtomCommandFailure(result);
          } catch (error) {
            const reason = signal.aborted
              ? gt`Refresh timed out. Try again.`
              : (thrownErrorMessage(error, m) ?? gt`Refresh failed.`);
            return [`${label}: ${reason}`];
          }
        }),
    );
    const lines = failures.flatMap((failure) => failure ?? []);
    if (lines.length > 0 || (failures.length > 0 && !failures.includes(null))) {
      setCheckFailed(lines.length > 0);
    }
    if (quiet || lines.length === 0) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not check provider updates`,
        description: <span className="whitespace-pre-line">{lines.join("\n")}</span>,
      }),
    );
  };

  // A repeat click must not start a second model rediscovery while one is running.
  return ({ quiet = false }: { readonly quiet?: boolean } = {}) => {
    if (inFlight.current) return inFlight.current;
    const running = check(quiet).finally(() => {
      inFlight.current = null;
    });
    inFlight.current = running;
    return running;
  };
}

export function useProviderUpdates() {
  const m = useMessages();
  const { environments } = useEnvironments();
  const manageableIds = useEnvironmentsWithScope(environments, AuthProvidersManageScope);
  const providersByEnvironment = useEnvironmentProviders();
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider, {
    reportFailure: false,
  });
  const machines = environments.flatMap((environment) => {
    const providers = providersByEnvironment.get(environment.environmentId) ?? [];
    if (
      environment.connection.phase !== "connected" ||
      !manageableIds.has(environment.environmentId)
    ) {
      return [];
    }
    const candidates = collectProviderUpdateCandidates(providers).filter((candidate) =>
      canOneClickUpdateProviderCandidate(candidate, providers),
    );
    return candidates.length > 0
      ? [{ environmentId: environment.environmentId, label: environment.label, candidates }]
      : [];
  });

  const updateAll = async ({
    quiet = false,
    signal,
    onMachineFinished,
  }: {
    readonly quiet?: boolean;
    readonly signal?: AbortSignal;
    readonly onMachineFinished?: (
      environmentId: ProviderUpdateRun["environmentId"],
      runs: readonly ProviderUpdateRun[],
    ) => void;
  } = {}) => {
    const batches = await Promise.all(
      machines.map(async ({ environmentId, label, candidates }) => {
        const settled = await Promise.allSettled(
          candidates.map(async ({ driver: provider, instanceId }) => {
            const deadline = providerUpdateDeadline();
            const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
            const cancel = () => {
              void updateProvider(
                { environmentId, input: { provider, instanceId, targetVersion: "cancel" } },
                { signal: refreshDeadline() },
              );
            };
            stop.throwIfAborted();
            // Only an explicit caller cancel stops the server job; a local wait deadline must not
            // abort a healthy download (including when the server timeout is configured > 30m).
            signal?.addEventListener("abort", cancel, { once: true });
            try {
              return await withDeadline(
                updateProvider(
                  { environmentId, input: { provider, instanceId } },
                  { signal: stop },
                ),
                stop,
              );
            } finally {
              signal?.removeEventListener("abort", cancel);
            }
          }),
        );
        const runs = settled.map((outcome, index): ProviderUpdateRun => ({
          environmentId,
          machineLabel: label,
          driver: candidates[index]!.driver,
          instanceId: candidates[index]!.instanceId,
          result:
            outcome.status === "fulfilled"
              ? outcome.value
              : AsyncResult.failure(Cause.fail(outcome.reason)),
        }));
        if (!signal?.aborted) onMachineFinished?.(environmentId, runs);
        return runs;
      }),
    );
    const runs = batches.flat();
    const view = quiet || signal?.aborted ? null : getProviderUpdateRunToastView(runs, m);
    if (view) {
      toastManager.add(
        stackedThreadToast({
          ...view,
          description: <span className="whitespace-pre-line">{view.description}</span>,
        }),
      );
    }
    return runs;
  };

  return { machines, updateAll };
}

export function ProviderUpdatesAction() {
  const { machines, updateAll } = useProviderUpdates();
  const pending = useRef<AbortController | null>(null);
  const [isPending, setIsPending] = useState(false);
  if (machines.length === 0 && !isPending) {
    return null;
  }

  const handleUpdate = async () => {
    if (pending.current) {
      pending.current.abort();
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setIsPending(true);
    await settlePromise(() => updateAll({ signal: controller.signal }));
    pending.current = null;
    setIsPending(false);
  };

  return (
    <SharedTooltipTrigger
      render={
        <Button size="xs" variant="ghost-muted" onClick={() => void handleUpdate()}>
          {isPending ? <T>Cancel</T> : <T>Update all</T>}
        </Button>
      }
      label={machines.map((machine) => (
        <div key={machine.environmentId}>
          {machine.label}:{" "}
          {machine.candidates
            .map((candidate) => PROVIDER_DISPLAY_NAMES[candidate.driver] ?? candidate.driver)
            .join(", ")}
        </div>
      ))}
    />
  );
}
