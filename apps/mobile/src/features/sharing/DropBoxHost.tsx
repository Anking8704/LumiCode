import {useAtomValue} from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  DROP_BOX_MAX_ATTACHMENTS,
  DROP_BOX_MAX_TEXT_LENGTH,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type EnvironmentId,
} from "@t3tools/contracts";
import {Atom} from "effect/reactivity";
import {useGT} from "gt-react-native";
import {useState,useEffect,useRef} from "react";
import {Modal,View,Pressable,ScrollView} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {AppText as Text,AppTextInput} from "../../components/ui/AppText";
import {Button} from "../../components/ui/Button";
import {isAppActive} from "../../lib/appState";
import {
  pickComposerImages,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "../../lib/composerImages";
import {appAtomRegistry} from "../../state/atom-registry";
import {environmentSession,sessionHasScope} from "../../state/session";
import {useWorkspaceEnvironments,workspaceConnections} from "../../state/workspace";
import {companionSnapshotAtom} from "../agent-awareness/companion";
import {companionThreadPath} from "../agent-awareness/companionEvents";
import {useIncomingShare} from "./IncomingShareProvider";
import {dropBoxRouteAtom,transferLimit,type DropBoxRoute} from "./dropBox";
import {localDraft,saveTransfer,sendTransfer,refreshTransfers,readTransfers,removeTransfer,transferActive,type Transfer} from "./dropBoxClient";

const close=()=>appAtomRegistry.set(dropBoxRouteAtom,null);
const connectedSessionsAtom=Atom.make(get=>{
  const sessions=new Map<EnvironmentId,string>();
  for(const host of get(workspaceConnections.environmentsAtom)){
    if(!host.isEnabled || host.connectionState!=="connected")continue;
    const state=get(environmentSession.sessionStateAtom(host.environmentId));
    if(state._tag!=="Success" || state.waiting || !sessionHasScope(state,AuthOrchestrationOperateScope))continue;
    const id=state.value.sessionId;
    if(id)sessions.set(host.environmentId,id);
  }
  return sessions;
}).pipe(Atom.withEquality<Map<EnvironmentId,string>>(
  (a,b)=>a.size===b.size && [...a].every(([id,session])=>b.get(id)===session),
));

export function DropBoxHost({open}:{open:(path:string)=>void}){
 const route=useAtomValue(dropBoxRouteAtom);
 if(!route)return null;
 return <Modal visible onRequestClose={close} animationType="slide">
   <SafeAreaView className="flex-1 bg-screen"><Inbox route={route} open={open}/></SafeAreaView>
 </Modal>
}
function Inbox({route,open}:{route:DropBoxRoute;open:(path:string)=>void}){
 const gt=useGT();
 const {rows}=useAtomValue(companionSnapshotAtom);
 const hosts=useWorkspaceEnvironments().filter(e=>e.isEnabled);
 const {pendingShare}=useIncomingShare();
 const approvals=route.mode==="approvals";
 const draft=route.mode==="draft"?route.draft:null;
 const [target,setTarget]=useState<{environmentId:EnvironmentId;threadId:string}|null>(draft?.threadId?draft:null);
 const [text,setText]=useState(draft?.text??"");
 const [files,setFiles]=useState<readonly DraftComposerAttachment[]>(draft?.attachments??[]);
 const [rejected,setRejected]=useState<ReturnType<typeof transferLimit>>(null);
 const limit=transferLimit(text,files.length);
 const warning=limit??rejected;
 const [transfers,setTransfers]=useState<readonly Transfer[]>([]);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(false);
 const [expanded,setExpanded]=useState("");
 const [query,setQuery]=useState("");
 const [confirm,setConfirm]=useState("");
 const inFlight=useRef(false);
 const env=target?.environmentId ?? draft?.environmentId;
 const sessions=useAtomValue(connectedSessionsAtom);
 const canSend=env!==undefined && sessions.has(env);
 const reload=()=>void readTransfers().then(setTransfers).catch(()=>setError(true));
 const [revision,refresh]=useState(0);
 // Synchronize the open inbox with the connected computers, without background polling.
 useEffect(()=>{
  if(approvals || busy)return;
  let alive=true;
  let reading=false;
  async function sync(){
   if(reading || !alive || !isAppActive())return;
   reading=true;
   try{
    const results=await Promise.allSettled([...sessions.keys()].map(refreshTransfers));
    if(alive && results.some(r=>r.status==="rejected"))setError(true);
    const latest=await readTransfers();
    if(alive)setTransfers(latest);
   }catch{if(alive)setError(true);}finally{reading=false;}
  }
  void readTransfers().then(r=>{if(alive)setTransfers(r);}).catch(()=>setError(true));
  void sync();
  const interval=setInterval(()=>void sync(),12000);
  return ()=>{alive=false;clearInterval(interval);};
 },[sessions,approvals,revision,busy]);
 async function run(action:()=>Promise<void>){
   if(inFlight.current)return;
   inFlight.current=true;setBusy(true);setError(false);
   try{await action();}catch{setError(true);}finally{reload();inFlight.current=false;setBusy(false);}
 }
 const save=async(send:boolean)=>{
   if(!target || limit)return;
   const row=await saveTransfer({...target,text,attachments:files});
   setText("");setFiles([]);setRejected(null);reload();
   if(send)await sendTransfer(row,reload);
 };
 const go=(path:string)=>{close();open(path);};
 const choice=rows.filter(row=>approvals?row.thread.pendingRuntimeRequest && !["user_input","auth_refresh"].includes(row.thread.pendingRuntimeRequest.kind):(!draft?.attachments.length || row.environmentId===draft.environmentId) && (row.thread.title+" "+row.environmentLabel).toLowerCase().includes(query.toLowerCase()));
 const current=rows.find(row=>row.thread.id===target?.threadId && row.environmentId===env);
 const label={
   saved_local:gt`Saved on phone`,sending:gt`Sending…`,received_desktop:gt`Received by computer`,
   running:gt`Loaded into a draft`,failed:gt`Transfer failed`,
   sent_mobile:gt`Sent to phone`,received_mobile:gt`Received on phone`,
 };
 return <>
  <View className="flex-row items-center gap-2 px-5 py-2">
    <Text className="flex-1 font-t3-bold text-xl">{approvals?gt`Review approvals`:gt`Drop Box`}</Text>
    {!approvals?<Button tone="text" label={gt`Refresh`} onPress={()=>{setError(false);refresh(v=>v+1);}}/>:null}
    <Button label={gt`Close`} onPress={close}/>
  </View>
  <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-5 pb-10">
    {!approvals?<View className="gap-3">
      {route.mode==="screenshot"?<Text className="font-t3-medium text-base">{gt`Send screenshot to computer`}</Text>:null}
      <AppTextInput multiline editable={!busy} className="min-h-24 max-h-56 rounded-2xl border border-border bg-card-alt p-4 text-base text-foreground" placeholder={gt`Write a draft`} value={text} onChangeText={value=>{setRejected(null);setText(value);}}/>
      {warning?<Text accessibilityRole="alert" className="text-sm text-warning-foreground">
        {warning==="attachments"
          ?gt`Choose up to ${{max:DROP_BOX_MAX_ATTACHMENTS}} attachments per transfer.`
          :gt`Shorten the text to ${{max:DROP_BOX_MAX_TEXT_LENGTH}} characters or fewer.`}
      </Text>:null}
      {files.map((file,index)=><View key={file.id} className="flex-row items-center gap-2">
        <Text numberOfLines={1} className="flex-1 text-sm text-foreground-muted">{file.name}</Text>
        <Button disabled={busy} tone="text" label={gt`Remove`} onPress={()=>{
          setRejected(null);setFiles(current=>current.filter((_,i)=>i!==index));
        }}/>
      </View>)}
      <View className="flex-row flex-wrap gap-2">
       <Button disabled={busy} label={gt`Photo Library`} onPress={()=>void run(async()=>{
         const blocked=transferLimit(text,files.length+1);
         if(blocked){setRejected(blocked);return;}
         // The shared picker derives its native selection limit from the composer's larger budget.
         const result=await pickComposerImages({
           existingCount:PROVIDER_SEND_TURN_MAX_ATTACHMENTS-DROP_BOX_MAX_ATTACHMENTS+files.length,
           source:"library",
         });
         const problem=transferLimit(text,files.length+result.images.length);
         setRejected(problem);
         if(problem){
           for(const image of result.images){
             if(image.fileUri)await removePersistedComposerAttachmentFile(image.fileUri);
           }
           return;
         }
         setFiles(old=>[...old,...result.images]);if(result.error)setError(true);
       })}/>
       {pendingShare?<Button disabled={busy} label={gt`Use shared content`} onPress={()=>{
         const problem=transferLimit(pendingShare.text,pendingShare.attachments.length);
         setRejected(problem);
         if(problem)return;
         setText(pendingShare.text);setFiles(pendingShare.attachments);
       }}/>:null}
      </View>
      {target?<Button label={current?current.environmentLabel+" · "+current.thread.title:target.threadId} onPress={()=>setTarget(null)}/>:
        <AppTextInput className="rounded-xl border border-border px-3 py-3 text-base text-foreground" value={query} onChangeText={setQuery} placeholder={gt`Choose computer and thread`}/>}
      {target?<View className="flex-row flex-wrap gap-2">
       <Button disabled={busy||!!limit||(!text.trim()&&!files.length)} label={gt`Save on phone`} onPress={()=>void run(()=>save(false))}/>
       <Button tone="primary" disabled={busy||!!limit||!canSend||(!text.trim()&&!files.length)} label={gt`Send to computer`} onPress={()=>void run(()=>save(true))}/>
      </View>:null}
    </View>:null}
    {approvals||!target?<View>
     {choice.length===0?<Text className="py-4 text-foreground-muted">{approvals?gt`No pending approvals`:gt`No matching threads`}</Text>:null}
     {choice.slice(0,approvals?undefined:12).map(row=>
      <Pressable key={row.path} accessibilityRole="button" className="min-h-14 justify-center border-b border-border py-3 active:opacity-60" onPress={()=>approvals?go(row.path+"?request="+encodeURIComponent(row.thread.pendingRuntimeRequest!.id)):setTarget({environmentId:row.environmentId,threadId:row.thread.id})}>
       <Text className="text-xs text-foreground-muted">{row.environmentLabel}</Text>
       <Text numberOfLines={2} className="font-t3-medium text-base">{row.thread.title}</Text>
      </Pressable>)}
    </View>:null}
    {error?<Text accessibilityRole="alert" className="text-sm text-warning-foreground">{gt`Could not sync. Check the connection and the computer’s Drop Box support, then retry.`}</Text>:null}
    {transfers.filter(({item,environmentId})=>{
      const host=hosts.find(h=>h.environmentId===environmentId);
      if(!host)return false;
      if(localDraft(item))return true;
      if(!item.sourceSessionId)return false;
      if(host.connectionState!=="connected")return true;
      const owner=item.direction==="to_mobile"?item.targetDeviceId:item.sourceSessionId;
      return !!owner && sessions.get(environmentId)===owner;
    }).map(row=>{
      const {item,environmentId}=row;
      const key=environmentId+"/"+item.id;
      const live=transferActive(row);
      const retry=!live && localDraft(item);
      return <View key={key} className="gap-2 rounded-2xl border border-border bg-card-alt p-4">
        <Text className="font-t3-medium text-sm text-primary-text">{item.direction==="to_mobile"
          ?gt`From computer · ${{status:label[item.status]}}`
          :label[item.status==="sending"&&!live?"failed":item.status]}</Text>
        <Text className="text-xs text-foreground-muted">{hosts.find(h=>h.environmentId===environmentId)?.environmentLabel} · {rows.find(r=>r.environmentId===environmentId && r.thread.id===item.threadId)?.thread.title??item.threadId}</Text>
        <Pressable accessibilityRole="button" accessibilityState={{expanded:expanded===key}} onPress={()=>setExpanded(expanded===key?"":key)}>
          <Text selectable={expanded===key} numberOfLines={expanded===key?undefined:5} className={item.kind==="diff"||item.kind==="code"?"font-mono text-sm":"text-base"}>{item.text}</Text>
          {(row.files.length?row.files:item.attachments).map(f=><Text key={f.id} className="text-sm text-foreground-muted">{f.name}</Text>)}
        </Pressable>
        <View className="flex-row flex-wrap gap-2">
          {retry?<Button disabled={busy||!sessions.has(environmentId)} label={gt`Send to computer`} onPress={()=>void run(()=>sendTransfer(row,reload))}/>:null}
          <Button tone="text" label={gt`Open thread`} onPress={()=>go(companionThreadPath(environmentId,item.threadId))}/>
          <Button disabled={busy||live} tone={confirm===key?"danger":"text"} label={confirm===key?gt`Confirm removal`:gt`Remove`} onPress={()=>confirm===key?void run(()=>removeTransfer(row)):setConfirm(key)}/>
        </View>
      </View>
    })}
  </ScrollView>
 </>
}
