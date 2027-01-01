import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { Linking, Platform } from "react-native";

interface AndroidAgentNotifications {
  startCompanionService?(data:Record<string,string>):void;
  stopCompanionService?():void;
  postLocalAlert?(scheme:string,data:Record<string,string>):void;
  updateLocalActivity?(data:Record<string,string>):void;
  isCompanionRunning?():boolean;
  addListener?(event:"onCompanionChange"|"onCompanionProbe"|"onDefaultNetworkChanged",listener:(value:{running:boolean})=>void):{remove():void};
  configure(deviceId: string, userId: string, scheme: string, ongoingEnabled: boolean): void;
  clear(): void;
  setThreadOnScreen?(path: string | null): void;
  openLiveUpdateSettings?(): boolean;
  showShowcaseActivity?(scheme: string, data: Record<string, string>): void;
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<AndroidAgentNotifications>("T3AgentNotifications")
    : null;

export function supportsAndroidAgentNotifications(): boolean {
  return typeof native?.configure === "function" && typeof native?.clear === "function";
}

function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? "lumicode";
}

export function configureAndroidAgentNotifications(
  deviceId: string,
  userId: string,
  ongoingEnabled: boolean,
): void {
  native?.configure?.(deviceId, userId, appScheme(), ongoingEnabled);
}

export function showAndroidShowcaseAgentActivity(data: Record<string, string>): boolean {
  if (!native?.showShowcaseActivity) return false;
  native.showShowcaseActivity(appScheme(), data);
  return true;
}

export function clearAndroidAgentNotifications(): void {
  native?.clear?.();
}

export function setAndroidThreadOnScreen(path: string | null): void {
  native?.setThreadOnScreen?.(path);
}

export function supportsAndroidLiveUpdateSettings(): boolean {
  return Platform.OS === "android" && Number(Platform.Version) >= 36;
}

export async function openAndroidLiveUpdateSettings(): Promise<void> {
  if (!native?.openLiveUpdateSettings?.()) {
    await Linking.openSettings();
  }
}

export const supportsCompanion = !!native?.startCompanionService;
export const isCompanionRunning = () => native?.isCompanionRunning?.() ?? false;
export function subscribeCompanion(listener:()=>void) {
  const sub = native?.addListener?.("onCompanionChange",listener);
  return () => sub?.remove();
}
export function startCompanionService(data:Record<string,string>) {
  native?.startCompanionService?.({...data,scheme:appScheme()});
}
export function stopCompanionService(){ native?.stopCompanionService?.(); }
export function postLocalAlert(data:Record<string,string>){ native?.postLocalAlert?.(appScheme(),data); }
export function updateLocalActivity(data:Record<string,string>){ native?.updateLocalActivity?.({...data,scheme:appScheme()}); }
export function subscribeCompanionProbe(listener:()=>void){return native?.addListener?.("onCompanionProbe",listener);}
export function subscribeDefaultNetwork(listener:()=>void){return native?.addListener?.("onDefaultNetworkChanged",listener);}
