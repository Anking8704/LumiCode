import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { reachesEnvironment } from "../../connection/onboarding";
import { useAppActive } from "../../lib/appState";
import { resetRootStack } from "../../lib/root-stack-reset";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectHomeComputer } from "../home/home-list-options";
import { computerNetwork, computerOrigin } from "./pairing";

export function SavedComputerStatus({
  environment,
}: {
  readonly environment: ConnectedEnvironmentSummary;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectComputer = useSelectHomeComputer();
  const active = useAppActive();
  const focused = useIsFocused();
  const { environmentId, displayUrl, connectionState } = environment;
  const host = computerOrigin(displayUrl);
  const reaches = useAtomCommand(reachesEnvironment, { reportFailure: false, reportDefect: false });
  const [latency, setLatency] = useState<number | null>();
  const refreshMs = connectionState === "connected" ? 20_000 : 30_000;
  const probe = useEffectEvent(
    async (address: string, id: typeof environmentId, signal: AbortSignal) => {
      const start = performance.now();
      const result = await reaches({ host: address, environmentId: id }, { signal });
      if (signal.aborted) return;
      setLatency(
        result._tag === "Success" && result.value
          ? Math.max(1, Math.round(performance.now() - start))
          : null,
      );
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the live descriptor endpoint only on a visible, foreground device list
  useEffect(() => {
    if (!active || !focused || !host) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      await probe(host, environmentId, controller.signal);
      if (!controller.signal.aborted) timeout = setTimeout(refresh, refreshMs);
    };
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [active, focused, host, environmentId, refreshMs]);

  const route = computerNetwork(displayUrl);
  const latencyLabel = typeof latency === "number" ? gt`${{ latency }} ms` : null;
  const label = route === "lan" ? gt`Local network` : route === "tailscale" ? "Tailscale" : "HTTPS";
  return (
    <View className="gap-2 px-4 pb-3">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="shrink text-sm text-foreground-secondary">
          {label}
          {latencyLabel ? ` · ${latencyLabel}` : null}
        </Text>
        {connectionState === "connected" ? (
          <Button
            tone="secondary"
            size="compact"
            label={gt`Open projects`}
            accessibilityLabel={gt`Open projects on ${{ computer: environment.environmentLabel }}`}
            onPress={() => {
              selectComputer(environmentId);
              resetRootStack(navigation, (state) => ({
                ...state,
                index: 0,
                routes: [state.routes.find((route) => route.name === "Home") ?? { name: "Home" }],
              }));
            }}
          />
        ) : null}
      </View>
      {latency === null && connectionState !== "connected" ? (
        <Text className="text-sm leading-normal text-foreground-muted">
          {route === "lan"
            ? gt`Check that both devices are on the same Wi-Fi, LAN access is on, and Windows Firewall allows LumiCode.`
            : route === "tailscale"
              ? gt`Check that Tailscale is connected on both devices and the computer is online.`
              : gt`Check the HTTPS address and certificate, and make sure LumiCode is running.`}
        </Text>
      ) : null}
    </View>
  );
}
