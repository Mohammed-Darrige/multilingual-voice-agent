export const ALL_VOICE_LOCALES = ["tr", "en", "ar"] as const;
export type VoiceLocale = (typeof ALL_VOICE_LOCALES)[number];

export function isVoiceLocale(val: unknown): val is VoiceLocale {
  return val === "tr" || val === "en" || val === "ar";
}

export function normalizeLocale(val?: string | null): VoiceLocale {
  if (val === "tr" || val === "en" || val === "ar") return val;
  return "en";
}

export function parseEnabledLangs(raw?: string | null): VoiceLocale[] {
  const input = (raw ?? "").trim();
  if (!input) return [...ALL_VOICE_LOCALES];
  const parsed: VoiceLocale[] = [];
  for (const part of input.split(",")) {
    const lang = part.trim().toLowerCase();
    if (isVoiceLocale(lang) && !parsed.includes(lang)) {
      parsed.push(lang);
    }
  }
  return parsed.length > 0 ? parsed : ["en"];
}

export function getEnabledLangs(): VoiceLocale[] {
  return parseEnabledLangs(
    process.env.NEXT_PUBLIC_VOICE_LANGS || process.env.VOICE_ENABLED_LANGS
  );
}
