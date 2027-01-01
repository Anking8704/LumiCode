import { MOBILE_CONNECT_NAME } from "../../lib/mobileBranding";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useMessages, T, useGT } from "gt-react-native";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import * as Dialog from "../../components/ui/Dialog";
import { AndroidUpdateBanner } from "../updates/AndroidUpdateBanner";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAuth } from "@clerk/expo";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useRef, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppActive } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { AppText as Text, AppTextInput, type AppTextInputProps } from "../../components/ui/AppText";
import { useSelectHomeComputer } from "../home/home-list-options";
import {
  buildPairingUrl,
  computerNetwork,
  computerOrigin,
  extractPairingUrlFromQrPayload,
  parsePairingUrl,
} from "./pairing";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { CloudEnvironmentRows } from "./CloudEnvironmentRows";
import { autoConnectReport, devAutoConnectAttemptAtom } from "./devAutoConnect";
import { linkedEnvironmentPrefillAtom } from "./linkedEnvironmentPrefill";
import { splitEnvironmentSections } from "./environmentSections";
import { leaveSettingsPage } from "../settings/settings-navigation";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { openAccount } from "../layout/account-presentation";

type ConnectionsNewRouteParams = {
  readonly mode?: string;
  readonly scan?: boolean;
  readonly pairingUrl?: string;
  readonly autoConnect?: string;
  readonly routeFor?: EnvironmentId;
  /** A linked machine this app chose to pair with; its details come from app state, never the link. */
  readonly linked?: string;
};

export function ConnectionsNewRouteScreen({
  route,
}: StaticScreenProps<ConnectionsNewRouteParams | undefined>) {
  const params = route.params ?? {};
  // An external link may prefill the fields. Only the in-app scanner can submit a scan.
  const routePairingUrl = typeof params.pairingUrl === "string" ? params.pairingUrl.trim() : "";
  const known = useAtomValue(linkedEnvironmentPrefillAtom);
  const linked = known !== null && known.environmentId === params.linked ? known : null;
  const Form = hasCloudPublicConfig() && params.mode !== "direct" ? CloudPairingForm : PairingForm;
  // A new prefill link replaces whatever the form held.
  return (
    <Form
      key={`${routePairingUrl}:${linked?.environmentId ?? ""}`}
      scan={params.scan === true}
      routePairingUrl={routePairingUrl}
      routeFor={params.routeFor ?? linked?.environmentId}
      linked={linked}
    />
  );
}

type PairingFormProps = {
  readonly scan: boolean;
  readonly routePairingUrl: string;
  readonly routeFor: EnvironmentId | undefined;
  readonly linked: { readonly label: string; readonly host: string | null } | null;
};

function CloudPairingForm(props: PairingFormProps) {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  return (
    <PairingForm
      {...props}
      account={isSignedIn ? "signed-in" : isLoaded ? "signed-out" : "loading"}
    />
  );
}

function PairingForm({
  scan,
  routePairingUrl,
  routeFor,
  linked,
  account,
}: PairingFormProps & { readonly account?: "loading" | "signed-in" | "signed-out" }) {
  const m = useMessages();
  const gt = useGT();
  const { onConnectPress } = useRemoteConnections();
  const navigation = useNavigation();
  const selectComputer = useSelectHomeComputer();
  const insets = useSafeAreaInsets();
  const [initialPairing] = useState(() => parsePairingUrl(linked ? "" : routePairingUrl));
  const [hostInput, setHostInput] = useState(linked?.host ?? initialPairing.host);
  const [codeInput, setCodeInput] = useState(initialPairing.code);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [failedNetwork, setFailedNetwork] = useState<ReturnType<typeof computerNetwork> | null>(
    null,
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The user's own edit or submit dismisses the dev auto-connect report.
  const [ownAttempt, setOwnAttempt] = useState(false);
  const autoConnect = autoConnectReport(
    useAtomValue(devAutoConnectAttemptAtom),
    routePairingUrl,
    ownAttempt,
  );
  const connecting = isSubmitting || autoConnect.connecting;
  const pairingConnectionError = submitError ?? autoConnect.error;
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const screenFocused = useIsFocused();
  const appActive = useAppActive();
  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records unmount so a pairing that settles after this form is gone does not update or navigate
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const scanRequested = useRef(false);
  const submitting = useRef(false);
  const scanning = useRef(false);
  const linkCode = useRef(Boolean(initialPairing.code));
  const showSignIn = account === "signed-out" || account === "loading";
  const signInFirst = showSignIn && !routeFor && !routePairingUrl;
  const [scannerPaused, setScannerPaused] = useState(true);
  const cameraActive =
    cameraPermission?.granted === true &&
    screenFocused &&
    appActive &&
    !scannerPaused &&
    !connecting;

  const headerIconColor = useUniwindTheme()["--color-icon"];

  const connectDisabled = connecting || !hostInput.trim() || !codeInput.trim();

  const clearError = () => {
    setFailedNetwork(null);
    setSubmitError(null);
    setOwnAttempt(true);
  };

  const handleHostChange = (value: string) => {
    clearError();
    const pairing = parsePairingUrl(value);
    if (pairing.code) {
      linkCode.current = true;
      setHostInput(pairing.host);
      setCodeInput(pairing.code);
      setScannerPaused(true);
    } else {
      if (linkCode.current) setCodeInput("");
      linkCode.current = false;
      // A keyboard paste can bypass the Paste button. Never echo a malformed token as a host.
      if (/[?#@]/.test(value)) {
        setHostInput("");
        setCodeInput("");
        setOwnAttempt(true);
        setSubmitError(gt`Paste a pairing link or enter the computer address and code.`);
        return;
      }
      setHostInput(value);
    }
  };

  const handlePaste = async () => {
    if (submitting.current) return;
    clearError();
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (!mountedRef.current || submitting.current) return;
      if (parsePairingUrl(text).code || (computerOrigin(text) && !/[?#]/.test(text))) {
        handleHostChange(text);
        setScannerPaused(true);
        return;
      }
    } catch {
      // Some Android keyboards and iOS privacy settings deny clipboard access.
    }
    if (mountedRef.current && !submitting.current) {
      setSubmitError(gt`Paste a pairing link or enter the computer address and code.`);
    }
  };

  const handleCodeChange = (value: string) => {
    linkCode.current = false;
    setCodeInput(value);
    clearError();
  };

  const handleScanPress = async () => {
    if (connecting) return;
    clearError();
    scanning.current = false;
    const permission = cameraPermission?.granted
      ? cameraPermission
      : await requestCameraPermission().catch(() => null);
    if (!mountedRef.current) return;
    if (!permission) {
      setSubmitError(gt`Camera access needed`);
      return;
    }
    if (permission.granted) {
      setScannerPaused(false);
      return;
    }
    if (permission.canAskAgain) {
      setSubmitError(gt`Camera access needed`);
      return;
    }
    Dialog.alert(
      gt`Camera access needed`,
      gt`Camera access was denied for this app. Open Settings to enable it.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
      ],
    );
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests the native permission once after the user taps Scan on Home
  useEffect(() => {
    if (scan && screenFocused && !scanRequested.current) {
      scanRequested.current = true;
      void handleScanPress();
    }
  }, [scan, screenFocused, handleScanPress]);

  const handleQrScan = ({ data }: { readonly data: string }) => {
    if (!cameraActive || scanning.current || submitting.current) return;
    scanning.current = true;
    setScannerPaused(true);
    try {
      const { host, code } = parsePairingUrl(extractPairingUrlFromQrPayload(data));
      setHostInput(host);
      setCodeInput(code);
      linkCode.current = true;
      void handleSubmit(host, code);
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setSubmitError(errorDisplayMessage(error, m) ?? gt`Scanned QR code was not recognized.`);
    }
  };

  const handleSubmit = async (host = hostInput, code = codeInput) => {
    if (submitting.current || connecting) return;
    const pairingUrl = buildPairingUrl(host, code);
    if (!pairingUrl) {
      setSubmitError(gt`Use a local address or an HTTPS URL for a remote computer.`);
      return;
    }
    submitting.current = true;
    setScannerPaused(true);
    setOwnAttempt(true);
    setSubmitError(null);
    setIsSubmitting(true);
    setFailedNetwork(null);
    const outcome = await onConnectPress(pairingUrl, routeFor).catch(() => ({
      ok: false as const,
      error: gt`Failed to pair with the environment.`,
      environmentId: undefined,
    }));
    submitting.current = false;
    if (!mountedRef.current) return;
    setIsSubmitting(false);
    setFailedNetwork(outcome.error ? computerNetwork(host) : null);
    setSubmitError(outcome.error);
    if (!navigation.isFocused()) return;
    void Haptics.notificationAsync(
      outcome.ok
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Error,
    );
    if (outcome.ok) {
      const id = outcome.environmentId;
      const finish = () => {
        if (!navigation.canGoBack()) navigation.dispatch(StackActions.replace("Home"));
        else leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
      };
      if (id && !routeFor) {
        selectComputer(id);
        Dialog.alert(gt`Computer paired`, gt`Keep the current connection or add a Tailscale address for access away from home.`, [
          { text: gt`Home only (LAN)`, onPress:finish },
          { text: gt`Add a backup route`, onPress:()=>{
            navigation.dispatch(StackActions.replace("ConnectionsNew", {mode:"direct",routeFor:id}));
          }},
        ], {cancelable:false});
      } else finish();
    }
  };

  const signIn = showSignIn ? (
    <View className="gap-2">
      <Button
        fullWidth
        tone="primary"
        label={gt`Sign in to ${{ product: MOBILE_CONNECT_NAME }}`}
        disabled={account === "loading"}
        onPress={openAccount}
      />
      <Text className="px-2 text-center text-sm leading-normal text-foreground-muted">
        {gt`Connect to all your computers automatically.`}
      </Text>
    </View>
  ) : null;

  return (
    <SettingsScreen
      title={linked ? gt`Connect to ${{ environment: linked.label }}` : gt`Connect your computer`}
      actions={[
        {
          accessibilityLabel: connecting
            ? gt({ context: "connection status" })`Connecting`
            : gt`Add environment`,
          loading: connecting,
          icon: "checkmark",
          tintColor: headerIconColor,
          disabled: connectDisabled,
          onPress: () => {
            void handleSubmit();
          },
        },
      ]}
    >
      <ScrollView
        nestedScrollEnabled
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: signInFirst ? 16 : 4,
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        <View collapsable={false} className="gap-6.5">
          <AndroidUpdateBanner />
          {signInFirst ? signIn : null}
          <PairingScanCard
            cameraActive={cameraActive}
            onScan={handleQrScan}
            onCameraError={() => {
              setScannerPaused(true);
              setSubmitError(gt`Camera access needed`);
            }}
            onStop={() => setScannerPaused(true)}
            onScanPress={() => void handleScanPress()}
          />

          <View collapsable={false} className="gap-2">
            <Button
              fullWidth
              tone="secondary"
              label={gt`Paste pairing link`}
              disabled={connecting}
              onPress={() => void handlePaste()}
            />
            <Text className="mt-3 px-4 text-sm font-t3-medium text-foreground-muted">
              {gt`Or enter the address and code`}
            </Text>
            <View
              collapsable={false}
              className={cn(
                "overflow-hidden rounded-[26px] border-continuous border bg-grouped-card",
                pairingConnectionError ? "border-danger-foreground" : "border-transparent",
              )}
            >
              <PairingInputRow
                label={gt`Address`}
                keyboardType="url"
                editable={!connecting}
                placeholder="192.168.1.100:3773"
                value={hostInput}
                onChangeText={handleHostChange}
              />
              <View className="ml-4 border-t border-border-subtle" />
              <PairingInputRow
                label={gt({ context: "pairing code field" })`Code`}
                placeholder={gt`Pairing code`}
                returnKeyType="go"
                secureTextEntry
                autoComplete="off"
                editable={!connecting}
                value={codeInput}
                onChangeText={handleCodeChange}
                onSubmitEditing={() => {
                  if (!connectDisabled) void handleSubmit();
                }}
              />
            </View>
            <Text
              accessibilityLiveRegion="polite"
              className={cn(
                "px-4 text-sm leading-normal",
                pairingConnectionError ? "text-danger-foreground" : "text-foreground-muted",
              )}
            >
              {pairingConnectionError ??
                gt`Use the same Wi-Fi or a Tailscale address. Public addresses require HTTPS.`}
            </Text>
            {pairingConnectionError && failedNetwork ? (
              <Text className="px-4 text-sm leading-normal text-foreground-muted">
                {failedNetwork === "tailscale"
                  ? gt`Check that Tailscale is connected on both devices and the computer is online.`
                  : failedNetwork === "https"
                    ? gt`Check the HTTPS address and certificate, and make sure LumiCode is running.`
                    : gt`Check that both devices are on the same Wi-Fi, LAN access is on, and Windows Firewall allows LumiCode. If the code expired, create a new one.`}
              </Text>
            ) : null}
            <Button
              fullWidth
              tone="primary"
              label={gt`Connect`}
              disabled={connectDisabled}
              loading={connecting}
              onPress={() => void handleSubmit()}
            />
          </View>

          {account === "signed-in" ? <RelaySection /> : null}
          {!signInFirst ? signIn : null}
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

function PairingScanCard(props: {
  readonly cameraActive: boolean;
  readonly onScan: (result: { readonly data: string }) => void;
  readonly onScanPress: () => void;
  readonly onCameraError: () => void;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  const hint = gt`On your computer, open LumiCode → Settings → Sharing & access → Connect a phone.`;
  if (!props.cameraActive) {
    return (
      <View className="overflow-hidden rounded-[24px] border-continuous bg-grouped-card">
        <ListRow
          icon="qrcode.viewfinder"
          label={gt`Scan QR code`}
          description={hint}
          onPress={props.onScanPress}
        />
      </View>
    );
  }
  return (
    <View className="gap-2">
      <View className="h-[280px] items-center justify-center overflow-hidden rounded-[24px] border-continuous bg-black">
        <CameraView
          active
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={props.onScan}
          onMountError={props.onCameraError}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents="none"
          className="h-[202px] w-[202px] rounded-[24px] border-2 border-white/80"
        />
      </View>
      <Button label={gt`Cancel`} tone="text" fullWidth onPress={props.onStop} />
    </View>
  );
}

function RelaySection() {
  const { connectedEnvironments, onSetEnvironmentEnabled, onRemoveEnvironmentPress } =
    useRemoteConnections();
  const { connectedCloudEnvironments } = splitEnvironmentSections({
    connectedEnvironments,
    cloudEnvironments: null,
  });

  return (
    <View collapsable={false} className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">
        <T>Or use the managed relay</T>
      </Text>
      <CloudEnvironmentRows
        connectedCloudEnvironments={connectedCloudEnvironments}
        onSetEnvironmentEnabled={onSetEnvironmentEnabled}
        onRemoveEnvironment={onRemoveEnvironmentPress}
        showHeader={false}
      />
    </View>
  );
}

function PairingInputRow({
  label,
  ...inputProps
}: Omit<AppTextInputProps, "accessibilityLabel" | "className"> & {
  readonly label: string;
}) {
  return (
    <View collapsable={false} className="min-h-[48px] flex-row items-center gap-3 px-4">
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="w-20 text-base leading-[23px] text-foreground-muted"
      >
        {label}
      </Text>
      <AppTextInput
        {...inputProps}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        lineBreakModeIOS="middle"
        textAlignVertical="center"
        className="min-h-[48px] flex-1 self-stretch rounded-none border-0 bg-transparent p-0 text-base leading-[23px]"
      />
    </View>
  );
}
