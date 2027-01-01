import { T } from "gt-react";
import { ImportIcon } from "lucide-react";
import { lazy, Suspense } from "react";
import { Button } from "./ui/button";
import { openAgentImportDialog, useAgentImportDialog } from "./import/agentImportDialogStore";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { SidebarInset } from "./ui/sidebar";
import { isElectron } from "../env";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

const ImportDialog = lazy(() => import("./import/AgentConversationImportDialog").then((module) => ({
  default: module.AgentConversationImportDialog,
})));

export function NoActiveThreadState() {
  const showImport = useAgentImportDialog((state) => state.request !== null && state.hosts === 0);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b border-border">
          {isElectron ? (
            <span className="text-xs text-muted-foreground/50">
              <T>No active thread</T>
            </span>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-foreground md:text-muted-foreground/60">
                <T>No active thread</T>
              </span>
            </div>
          )}
        </WorkspacePageHeader>

        <Empty className="flex-1">
          <div className="w-full max-w-lg px-8 py-12">
            <EmptyHeader className="max-w-none">
              <EmptyTitle>
                <T>Pick a thread to continue</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Select an existing thread or create a new one to get started.</T>
              </EmptyDescription>
              <Button variant="glass" size="sm-multiline" className="mt-4" onClick={() => openAgentImportDialog()}>
                <ImportIcon />
                从 Codex / Claude Code / 反重力等导入对话
              </Button>
            </EmptyHeader>
          </div>
        </Empty>
        {showImport && <Suspense fallback={null}><ImportDialog fallback /></Suspense>}
      </div>
    </SidebarInset>
  );
}
