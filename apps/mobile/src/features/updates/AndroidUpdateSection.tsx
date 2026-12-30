import { useGT } from "gt-react-native";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { AndroidSelfUpdater } from "./androidSelfUpdate";
import { useAndroidUpdateControls } from "./useAndroidUpdateControls";

export function AndroidUpdateSection({ updater }: { readonly updater: AndroidSelfUpdater }) {
  const gt = useGT();
  const { check, offer, failure } = useAndroidUpdateControls(updater);
  const alert = failure ? (
    <AppText accessibilityRole="alert" className="text-danger">
      {failure}
    </AppText>
  ) : null;
  return (
    <SettingsSection title={gt`App updates`}>
      <SettingsRow icon="arrow.clockwise" {...check} />
      {offer ? (
        <View className="gap-3 p-4">
          <AppText className="font-t3-medium text-lg text-foreground">{offer.title}</AppText>
          {offer.releaseNotes ? (
            <AppText selectable className="text-base text-foreground-muted">
              {offer.releaseNotes}
            </AppText>
          ) : null}
          {offer.mirror ? (
            <AppText className="text-sm text-foreground-muted">{offer.mirror}</AppText>
          ) : null}
          {offer.progress ? (
            <View className="gap-2">
              <AppText className="font-t3-medium text-primary-text">{offer.progress.label}</AppText>
              <View
                accessibilityRole="progressbar"
                accessibilityLabel={offer.progress.accessibilityLabel}
                accessibilityValue={offer.progress.value}
                className="h-1.5 overflow-hidden rounded-full bg-subtle-strong"
              >
                <View
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${offer.progress.value.now}%` }}
                />
              </View>
            </View>
          ) : null}
          {offer.permission ? (
            <AppText className="text-base text-foreground">{offer.permission}</AppText>
          ) : null}
          {alert}
          {offer.action ? <Button fullWidth tone="primary" {...offer.action} /> : null}
          {offer.cancel ? <Button fullWidth tone="text" {...offer.cancel} /> : null}
        </View>
      ) : alert ? (
        <View className="p-4">{alert}</View>
      ) : null}
    </SettingsSection>
  );
}
