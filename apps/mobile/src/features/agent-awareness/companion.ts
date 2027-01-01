import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { getMessages, msg } from "gt-react-native";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";
import { environmentShell } from "../../state/shell";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import { workspaceConnections } from "../../state/workspace";
import { companionEvent,companionThreadPath } from "./companionEvents";
import { isCompanionRunning, postLocalAlert, subscribeCompanion, supportsCompanion, updateLocalActivity } from "./androidNotifications";

export const companionSnapshotAtom = Atom.make(get=>{
  const environments = get(workspaceConnections.environmentsAtom);
  const disabled = new Set(environments.filter((e) => !e.isEnabled).map((e) => e.environmentId));
  const hosts = environments.filter(e=>e.isEnabled && e.connectionState==="connected");
  const synced = new Map<EnvironmentId, ReadonlyMap<ThreadId, number>>();
  for (const { environmentId } of hosts) {
    const shell = get(environmentShell.stateValueAtom(environmentId));
    const transport = get(environmentSession.transportSessionAtom(environmentId));
    // The transport is a long-lived stream. Each emitted session stays "waiting"
    // for its successor, so match the actual session that finished shell replay.
    if (shell.status === "live" && Option.isSome(shell.snapshot) && Option.isNone(shell.error) &&
        transport._tag === "Success" && Option.isSome(transport.value) &&
        shell.commandHistory?.synchronizedSession === transport.value.value) {
      synced.set(environmentId, shell.removedAt);
    }
  }
  const rows = hosts.flatMap(({environmentId,environmentLabel})=>get(environmentThreadShells.environmentThreadsAtom(environmentId))
    .filter(t=>!t.archivedAt).map(thread=>{
      const path=companionThreadPath(environmentId,thread.id);
      const detail=thread.pendingRuntimeRequest ? get(environmentThreadDetails.pendingRequestsAtom({environmentId,threadId:thread.id})):null;
      return {environmentId,environmentLabel,path,thread,detail};
    }));
  return {names:hosts.map(h=>h.environmentLabel), rows, disabled, synced};
});

type Snapshot = ReturnType<typeof readSnapshot>;
function readSnapshot(){ return appAtomRegistry.get(companionSnapshotAtom); }

export function installCompanion(){
  if(!supportsCompanion) return ()=>{};
  let release:(()=>void)|undefined;
  let generation=0;
  function reset(){
    release?.();
    release=undefined;
    const session=++generation;
    if(!isCompanionRunning())return;
    let previous=new Map<string,Snapshot["rows"][number]>();
    let lastCard="";
    const live = new Map<string, {
      environmentId: EnvironmentId;
      threadId: ThreadId;
      requestId: string;
      path: string;
      body: string;
      approvals: number;
    }>();
    let tail=Promise.resolve();
    release=appAtomRegistry.subscribe(companionSnapshotAtom, snapshot=>{
      tail=tail.then(async ()=>{
        const m=await getMessages();
        if(session!==generation || !isCompanionRunning())return;
        let approvals=0;
        let running=0;
        const current=new Map<string,Snapshot["rows"][number]>();
        const requests=new Set<string>();
        for(const row of snapshot.rows){
          if (!snapshot.synced.has(row.environmentId)) continue;
          const {path,thread,detail}=row;
          current.set(path,row);
          if(thread.activeRunId || thread.activityRunStatus)running++;
          const event=companionEvent(thread,previous.get(path)?.thread);
          if(!event)continue;
          const pending=event.kind==="approval"||event.kind==="question";
          if(event.kind==="approval")approvals+=Math.max(1,detail?.approvals.length??0);
          const key=path+"/"+event.kind+"/"+encodeURIComponent(event.id);
          const group=pending?key:path+"/result";
          if(pending) requests.add(group);
          const summary=event.kind==="failed"?thread.lastError:
            event.kind==="question"?detail?.userInputs.find(q=>q.requestId===event.id)?.questions[0]?.question:
            event.kind==="approval"?detail?.approvals.find(a=>a.requestId===event.id)?.detail:
            thread.latestVisibleMessage?.role==="assistant"?thread.latestVisibleMessage.text:null;
          const body=(summary || thread.title).slice(0,320);
          const existing = live.get(group);
          if (pending && existing?.body === body) continue;
          const title=event.kind==="approval"?m(msg("Approval needed")):event.kind==="question"?m(msg("Question for you")):event.kind==="failed"?m(msg("Task failed or interrupted")):m(msg("Task completed"));
          const action=event.kind==="approval"?m(msg("Review approval")):event.kind==="failed"?m(msg("Resume task")):m(msg("Open thread"));
          postLocalAlert({kind:event.kind,alert_id:key,alert_group:group,alert_path:path,alert_title:title+" · "+row.environmentLabel,alert_body:body,action,
            ...(pending?{request:event.id,...(existing?{refresh:"true"}:{})}:{})});
          if (pending) {
            live.set(group, {
              environmentId: row.environmentId, threadId: thread.id, requestId: event.id, path, body,
              approvals: event.kind === "approval" ? Math.max(1, detail?.approvals.length ?? 0) : 0,
            });
          }
        }
        for (const [group, alert] of live) {
          if (requests.has(group)) continue;
          // A socket can reconnect before its shell catches up. A partial shell can also omit
          // an idle thread, so require its current row or an explicit removal.
          const removals = snapshot.synced.get(alert.environmentId);
          const detail = current.get(alert.path)?.detail;
          if (detail?.approvals.some((a) => a.requestId === alert.requestId) ||
              detail?.userInputs.some((q) => q.requestId === alert.requestId)) continue;
          const resolved = removals && (current.has(alert.path) || removals.has(alert.threadId));
          if ((!snapshot.disabled.has(alert.environmentId) && !resolved) || snapshot !== readSnapshot()) {
            approvals += alert.approvals;
            continue;
          }
          postLocalAlert({ alert_group: group, dismiss: "true" });
          live.delete(group);
        }
        // Keep the last connected snapshot across a route switch to catch a finish during reconnect.
        for(const [path,row] of previous)if(!current.has(path) && !snapshot.disabled.has(row.environmentId) && row.thread.activeRunId)current.set(path,row);
        previous=current;
        const card={title:snapshot.names.join(" · ")||m(msg("Reconnecting…")), body:m(msg`Running ${{running}} · Approvals ${{approvals}}`),stop:m(msg("Stop monitoring"))};
        const serialized=JSON.stringify(card);
        if(lastCard!==serialized){updateLocalActivity(card);lastCard=serialized;}
      }).catch((error:unknown)=>console.warn("[companion]",error));
    },{immediate:true});
  }
  const unsubscribe=subscribeCompanion(reset);
  reset();
  return ()=>{generation++;unsubscribe();release?.();};
}
