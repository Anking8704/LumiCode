import { Image, type ImageRef } from "expo-image";
import type { ReactNode } from "react";
import { View } from "react-native";

import { LUMICODE_MARK_SOURCE } from "../brandAssets";

let decoded: ImageRef | undefined;

export async function preloadWelcomeArt(_scheme: "light" | "dark") {
  decoded ??= await Image.loadAsync(LUMICODE_MARK_SOURCE);
}

export function WelcomeIntro({ children }: { children: ReactNode }) {
  return (
    <>
      <Image
        source={decoded ?? LUMICODE_MARK_SOURCE}
        accessible={false}
        style={{ width: 96, height: 96 }}
      />
      <View className="mt-6 w-full max-w-[432px] items-center px-6">{children}</View>
    </>
  );
}
