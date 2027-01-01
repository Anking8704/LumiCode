import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { GiftIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { countDueProviderPerks, resolveProviderPerks } from "./providerPerks.logic";
import { openProviderPerksDialog, useProviderPerks } from "./providerPerksStore";

export function ProviderPerksButton({
  environmentId,
  surface,
}: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly surface: "usage" | "settings";
}) {
  const gt = useGT();
  const [state] = useProviderPerks();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const due = Object.values(state.configs).some(
    (config) => config.reminderEnabled && !config.hidden,
  )
    ? countDueProviderPerks(resolveProviderPerks(state, nowMs))
    : 0;
  const usage = surface === "usage";
  const label = usage ? gt`Free credits & perks` : gt`Provider perks & free credits`;
  const accessibleLabel = due ? gt`${{ label }} (${{ count: due }} due)` : label;

  return (
    <Button
      size={usage ? "compact" : "xs-multiline"}
      variant={usage ? "ghost" : "outline"}
      aria-label={accessibleLabel}
      title={accessibleLabel}
      onClick={() => openProviderPerksDialog(environmentId ? { environmentId } : {})}
    >
      <GiftIcon />
      <span className={usage ? "hidden @5xl/usage-header:inline" : "hidden @sm/providers:inline"}>
        {label}
      </span>
      {due > 0 && <Badge variant="info">{due}</Badge>}
    </Button>
  );
}
