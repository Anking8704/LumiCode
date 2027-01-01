import { useNavigation } from "@react-navigation/native";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { LUMICODE_MARK_SOURCE } from "../../components/brandAssets";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useResolveClassNames } from "uniwind";

export function ConnectComputer(props: {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { color: accent } = useResolveClassNames("text-primary-text");

  return (
    <ScreenScrollView
      className="flex-1"
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: "center",
        alignItems: "center",
        paddingTop: props.top + 24,
        paddingBottom: props.bottom + 32,
        paddingLeft: props.left + 28,
        paddingRight: props.right + 28,
      }}
    >
      <View className="w-full max-w-[380px] items-center">
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          className="h-28 w-full items-center justify-center"
        >
          <Svg width="100%" height={112} viewBox="0 0 300 112" style={{ position: "absolute" }}>
            <Path
              d="M10 56H26Q37 56 41 50L54 33Q59 26 70 26H120M35 77H64L77 62H120M180 50H223L236 35H265M180 86H230Q241 86 246 79L259 62Q263 56 274 56H290"
              stroke={accent}
              strokeOpacity={0.28}
              strokeWidth={1.25}
              fill="none"
            />
            <Circle cx={35} cy={77} r={2.5} fill={accent} opacity={0.6} />
            <Circle cx={265} cy={35} r={2.5} fill={accent} opacity={0.6} />
          </Svg>
          <Image
            source={LUMICODE_MARK_SOURCE}
            accessibilityIgnoresInvertColors
            style={{ width: 82, height: 82 }}
          />
        </View>
        <Text
          accessibilityRole="header"
          className="mt-4 text-center text-[30px] font-t3-bold leading-tight tracking-[-0.8px] text-foreground"
        >
          {gt`Connect your computer`}
        </Text>
        <Text className="mt-3 text-center text-base leading-relaxed text-foreground-secondary">
          {gt`On your computer, open LumiCode → Settings → Sharing & access → Connect a phone.`}
        </Text>
        <View className="mt-9 w-full gap-3">
          <Button
            fullWidth
            tone="primary"
            icon="qrcode.viewfinder"
            label={gt`Scan QR code`}
            onPress={() => navigation.navigate("ConnectionsNew", { mode: "direct", scan: true })}
          />
          <Button
            fullWidth
            icon="link"
            label={gt`Paste a link or enter an address`}
            onPress={() => navigation.navigate("ConnectionsNew", { mode: "direct" })}
          />
        </View>
        <Text className="mt-5 text-center text-sm leading-normal text-foreground-muted">
          {gt`At home, pair on the same Wi-Fi. For access away from home, connect both devices to Tailscale and add the computer’s Tailscale address as a backup route. Public addresses require HTTPS.`}
        </Text>
      </View>
    </ScreenScrollView>
  );
}
