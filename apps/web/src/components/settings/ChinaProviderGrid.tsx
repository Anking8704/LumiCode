import {
  deriveAvailableInstanceId,
  deriveInstanceId,
} from "@t3tools/client-runtime/provider-instance-ids";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  ProviderDriverKind,
  ProviderInstanceEnvironmentVariableName,
  ProviderInstanceId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { CHINA_PROVIDER_PRESETS, type ChinaProviderPreset } from "@t3tools/shared/chinaProviders";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, LaptopMinimalCheckIcon, PlusIcon, TerminalIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "~/hooks/useSettings";
import { updateDeadline, withDeadline } from "~/lib/operationDeadline";
import { managedInstanceLocks, useManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Spinner } from "../ui/spinner";
import { isConfiguredAcpRegistryAgent } from "./AddProviderInstanceDialog.logic";

const driver = ProviderDriverKind.make("acpRegistry");
const marks = {
  qoder: "Qo",
  "kimi-code": "K",
  "qwen-code": "Qw",
  "minimax-code": "M",
  "codebuddy-code": "Cb",
  "glm-acp-agent": "GL",
  "deepseek-harness": "Ds",
  workbuddy: "W",
};

export function ChinaProviderGrid({
  environmentId,
  disabled,
  onManual,
  onCreated,
  onBusyChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly disabled?: boolean;
  readonly onManual: (preset: ChinaProviderPreset) => void;
  readonly onCreated: (id: ProviderInstanceId, signIn: boolean) => void;
  readonly onBusyChange?: (busy: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const policy = useManagedPolicy(environmentId);
  const locks = managedInstanceLocks(policy, driver, m);
  const settings = useEnvironmentSettings(environmentId);
  const instances = settings.providerInstances ?? {};
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const prepare = useAtomCommand(serverEnvironment.prepareAcpRegistryAgent, {
    reportFailure: false,
  });
  const detection = useEnvironmentQuery(
    allowed ? serverEnvironment.detectChinaProviders({ environmentId, input: {} }) : null,
    m,
  );
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Closing the picker during preparation must not create an instance afterwards.
  useEffect(() => () => operation.current?.abort(), [environmentId]);

  const choose = async (preset: ChinaProviderPreset, name: string) => {
    if (operation.current || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setError(null);
    const local = detection.data?.detected[preset.id];
    if (preset.kind === "localAcp" && !local) {
      onManual(preset);
      return;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, updateDeadline()]);
    operation.current = controller;
    setPending(preset.id);
    onBusyChange?.(true);
    try {
      const config: Record<string, unknown> = {};
      if (preset.kind === "acpRegistry") {
        const prepared = await withDeadline(
          prepare({ environmentId, input: { agentId: preset.agentId ?? preset.id } }, { signal }),
          signal,
        );
        if (prepared._tag === "Failure") throw squashAtomCommandFailure(prepared);
        config.agentId = prepared.value.agentId;
        config.distribution = "auto";
      } else if (local) {
        config.source = "local";
        config.commandPath = local.command;
        config.commandArgs = local.args;
      }
      signal.throwIfAborted();
      if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
      const id = ProviderInstanceId.make(
        deriveAvailableInstanceId(
          (label) => deriveInstanceId(driver, label),
          preset.id,
          new Set(Object.keys(instances)),
        ),
      );
      const environment =
        preset.kind === "localAcp" && local?.env
          ? Object.entries(local.env).map(([envName, value]) => ({
              name: ProviderInstanceEnvironmentVariableName.make(envName),
              value,
              sensitive: false,
            }))
          : undefined;
      const result = await withDeadline(
        persist({
          operation: "create",
          instanceId: id,
          instance: {
            driver,
            enabled: true,
            displayName: name,
            accentColor: preset.accent,
            ...(environment && environment.length > 0 ? { environment } : {}),
            config,
          },
        }),
        signal,
      );
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      if (!signal.aborted) onCreated(id, preset.kind === "acpRegistry");
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          signal.aborted
            ? gt`The provider took too long to respond. Try again.`
            : cause instanceof Error
              ? cause.message
              : gt`Could not add provider instance`,
        );
    } finally {
      operation.current = null;
      setPending(null);
      onBusyChange?.(false);
    }
  };

  return (
    <section data-china-providers="" className="@container mt-4 mb-2">
      <h3 className="mb-2 text-sm font-medium text-foreground">{gt`Popular providers in China`}</h3>
      <div className="grid grid-cols-1 gap-1 rounded-2xl bg-linear-to-br from-primary/7 via-card/70 to-sky-400/8 p-1.5 ring-1 ring-inset ring-foreground/8 backdrop-blur-md @min-[32rem]:grid-cols-2 dark:from-primary/10 dark:via-card/50">
        {CHINA_PROVIDER_PRESETS.map((preset) => {
          const local = detection.data?.detected[preset.id];
          const name =
            preset.id === "glm-acp-agent"
              ? gt`Zhipu GLM Agent`
              : preset.id === "codebuddy-code"
                ? "CodeBuddy"
                : preset.nameEn;
          const isLocal = preset.kind === "localAcp";
          const added = isLocal
            ? Object.values(instances).some((instance) => {
                const config = instance.config as Record<string, unknown> | undefined;
                if (instance.driver !== driver || config?.source !== "local") return false;
                const commandPath = String(config.commandPath ?? "")
                  .replaceAll("\\", "/")
                  .toLowerCase();
                const commandArgs = Array.isArray(config.commandArgs)
                  ? config.commandArgs.map((arg) => String(arg).replaceAll("\\", "/").toLowerCase())
                  : [];
                if (
                  local &&
                  commandPath === local.command.replaceAll("\\", "/").toLowerCase() &&
                  local.args.every(
                    (arg, index) => commandArgs[index] === arg.replaceAll("\\", "/").toLowerCase(),
                  )
                ) {
                  return true;
                }
                const combined = [commandPath, ...commandArgs];
                return preset.id === "workbuddy"
                  ? combined.some(
                      (token) =>
                        /(?:^|\/)codebuddy(?:\.exe)?$/.test(token) ||
                        token.includes("/workbuddy/"),
                    )
                  : combined.some(
                      (token) =>
                        /(?:^|\/)dsh(?:\.exe)?$/.test(token) ||
                        /(?:^|\/)deepseek harness\.exe$/.test(token) ||
                        token.includes("dsh-desktop-host"),
                    );
              })
            : isConfiguredAcpRegistryAgent(instances, preset.agentId ?? preset.id);
          const locked = (
            isLocal ? ["source", "commandPath", "commandArgs"] : ["agentId", "distribution"]
          ).some((key) => locks?.configKeys.has(key));
          const busy = pending === preset.id;
          const subtitle =
            preset.id === "glm-acp-agent"
              ? gt`Official Zhipu GLM / ZCode ACP`
              : isLocal
                ? gt`Set executable path`
                : "ACP Registry";
          return (
            <button
              key={preset.id}
              type="button"
              data-provider-preset={preset.id}
              disabled={!allowed || locked || disabled || pending !== null}
              aria-busy={busy}
              aria-label={added ? gt`Add another ${{ provider: name }} instance` : name}
              title={
                locked
                  ? locks?.reason
                  : local
                    ? [local.command, ...local.args].join(" ")
                    : undefined
              }
              onClick={() => void choose(preset, name)}
              className="group flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl bg-background/55 px-3 py-2.5 text-left outline-none hover:bg-background/95 hover:shadow-xs focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-primary/10 disabled:cursor-default disabled:opacity-60 aria-busy:opacity-100 motion-safe:transition-colors dark:bg-white/4 dark:hover:bg-white/10"
            >
              <span
                aria-hidden
                className="grid size-8 shrink-0 place-items-center rounded-lg text-sm font-semibold tracking-tight"
                style={{
                  backgroundColor: preset.accent + "1c",
                  color: `color-mix(in srgb, ${preset.accent} 60%, var(--foreground))`,
                }}
              >
                {marks[preset.id]}
              </span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="flex flex-wrap items-center gap-x-1.5 text-sm leading-5 font-medium text-foreground">
                  {name}
                  {added ? (
                    <span className="inline-flex items-center gap-0.5 text-2xs font-normal text-muted-foreground">
                      <CheckIcon className="size-3" />
                      {gt`Added`}
                    </span>
                  ) : null}
                </span>
                {local ? (
                  <span className="flex w-fit items-center gap-1 rounded-md bg-success/10 px-1.5 py-0.5 text-2xs font-medium text-success-foreground">
                    <LaptopMinimalCheckIcon className="size-3 shrink-0" />
                    {gt`Detected on this machine`}
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-xs leading-4 text-muted-foreground">
                    {isLocal ? <TerminalIcon className="size-3" /> : null}
                    {subtitle}
                  </span>
                )}
              </span>
              {busy ? (
                <Spinner size="sm" />
              ) : (
                <PlusIcon className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
              )}
            </button>
          );
        })}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
    </section>
  );
}
