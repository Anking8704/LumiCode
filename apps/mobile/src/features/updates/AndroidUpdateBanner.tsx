import { useNavigation } from "@react-navigation/native";
import { useAndroidUpdateOffer } from "./useAndroidUpdateControls";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { openSettings } from "../settings/settings-navigation";
import type { AndroidSelfUpdater } from "./androidSelfUpdate";
import { androidUpdater } from "./androidUpdateClient";

export function AndroidUpdateBanner({ home = false }: { readonly home?: boolean }) {
  return androidUpdater ? <UpdateNotice updater={androidUpdater} home={home} /> : null;
}

function UpdateNotice({
  updater,
  home,
}: {
  readonly updater: AndroidSelfUpdater;
  readonly home: boolean;
}) {
  const navigation = useNavigation();
  const { banner } = useAndroidUpdateOffer(updater);
  if (!banner) return null;
  return (
    <View className={home ? "mx-4 mt-3" : undefined}>
      <View className="flex-row items-center rounded-2xl bg-primary/10">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={banner.title}
          accessibilityHint={banner.hint}
          onPress={() => {
            if (home) openSettings(navigation, "SettingsAbout");
            else navigation.navigate("SettingsAbout");
          }}
          className="min-h-12 min-w-0 flex-1 flex-row items-center gap-2.5 py-2 pl-3 active:opacity-70"
        >
          <SymbolView name="arrow.down.circle" size={20} tintColorClassName="accent-primary-text" />
          <AppText className="flex-1 font-t3-medium text-primary-text">{banner.title}</AppText>
          <SymbolView name="chevron.right" size={15} tintColorClassName="accent-primary-text" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={banner.skip.label}
          onPress={banner.skip.onPress}
          className="size-12 items-center justify-center active:opacity-70"
        >
          <SymbolView name="xmark" size={17} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      </View>
    </View>
  );
}
