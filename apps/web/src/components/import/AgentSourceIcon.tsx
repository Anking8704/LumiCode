import { type AgentSessionSource, ProviderDriverKind } from "@t3tools/contracts";
import { BotIcon, FileTextIcon, SparklesIcon } from "lucide-react";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { IMPORT_SOURCE_NAMES } from "./agentImport.logic";

export function AgentSourceIcon({ source }: { source: AgentSessionSource }) {
  if (source === "customFile") return <FileTextIcon className="size-4 text-muted-foreground" />;
  if (source === "geminiCli") return <SparklesIcon className="size-4 text-blue-500 dark:text-blue-300" />;
  if (source === "codebuddy") return <BotIcon className="size-4 text-teal-700 dark:text-teal-300" />;
  return <ProviderInstanceIcon driverKind={ProviderDriverKind.make(source)}
    displayName={IMPORT_SOURCE_NAMES[source]} iconClassName="size-4" size="compact" />;
}
