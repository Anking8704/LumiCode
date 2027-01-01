import { nativeLanguageName, SYSTEM_LANGUAGE } from "@t3tools/client-runtime/locales";
import { useGT } from "gt-react";
import { LanguagesIcon } from "lucide-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { SUPPORTED_LOCALES } from "../../i18n/locales";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function WelcomeLanguageSelect({
  preview,
  onPreview,
}: {
  readonly preview?: string | undefined;
  readonly onPreview?: ((language: string) => void) | undefined;
}) {
  const gt = useGT();
  const saved = useClientSettings((settings) => settings.language);
  const language = preview ?? saved;
  const value = SUPPORTED_LOCALES.includes(language) ? language : SYSTEM_LANGUAGE;
  const system = gt`Follow system`;
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (!next || next === value) return;
        if (onPreview) onPreview(next);
        else void updateClientSettings({ language: next });
      }}
    >
      <SelectTrigger className="w-full" size="lg" aria-label={gt`Language`}>
        <LanguagesIcon aria-hidden />
        <SelectValue>{value === SYSTEM_LANGUAGE ? system : nativeLanguageName(value)}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        <SelectItem value={SYSTEM_LANGUAGE}>{system}</SelectItem>
        {SUPPORTED_LOCALES.map((locale) => (
          <SelectItem key={locale} value={locale}>
            <span lang={locale}>{nativeLanguageName(locale)}</span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
