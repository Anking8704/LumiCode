import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";

type Shell = Pick<OrchestrationV2ThreadShell,"id"|"title"|"latestRunId"|"status"|"pendingRuntimeRequest"|"lastError"|"latestVisibleMessage"|"latestRunQuiet">;
export function companionEvent(thread:Shell, previous:Shell|undefined) {
  const request = thread.pendingRuntimeRequest;
  if(request && request.kind !== "auth_refresh"){
    return {kind:request.kind==="user_input"?"question" as const:"approval" as const, id:request.id, request:request.id};
  }
  if (!previous || thread.latestRunQuiet || !thread.latestRunId ||
    (previous.latestRunId===thread.latestRunId && previous.status===thread.status)) return null;
  if(thread.status==="completed") return {kind:"completed" as const,id:thread.latestRunId};
  if(["failed","cancelled","interrupted"].includes(thread.status))return {kind:"failed" as const,id:thread.latestRunId};
  return null;
}

export function companionThreadPath(environmentId:string, threadId:string) {
  return "/threads/"+encodeURIComponent(environmentId)+"/"+encodeURIComponent(threadId);
}
