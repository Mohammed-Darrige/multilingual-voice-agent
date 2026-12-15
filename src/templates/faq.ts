import { createHash } from "node:crypto";
import type { VoiceLocale } from "@/lib/voice-config";
import { lockArabicDomainHarakat, normalizeForTts, stripArabicDiacritics } from "@/core/lang-router";
import { getInitialGreeting, PERSONA_CONFIG } from "./persona";

export const PROVIDER_FALLBACKS: Record<VoiceLocale, string> = PERSONA_CONFIG.providerFallbacks;

export type FaqEntry = {
  id: string;
  lang: VoiceLocale;
  patterns: RegExp[];
  reply: string;
};

export const FAQ_ENTRIES: FaqEntry[] = [
  {
    id: "greeting",
    lang: "tr",
    patterns: [/^(merhaba|selam|slm|hey|günaydın|iyi akşamlar|hi|hello)\b/i],
    reply: getInitialGreeting("tr"),
  },
  {
    id: "greeting",
    lang: "en",
    patterns: [/^(hello|hi|hey|good morning|good evening|greetings)\b/i],
    reply: getInitialGreeting("en"),
  },
  {
    id: "greeting",
    lang: "ar",
    patterns: [/^(مرحبا|أهلا|اهلا|السلام عليكم|صباح الخير|مساء الخير)/],
    reply: getInitialGreeting("ar"),
  },
  {
    id: "capabilities",
    lang: "tr",
    patterns: [/(ne yapabilirsin|neler yapabiliyorsun|kimsin|sen kimsin)/i],
    reply:
      "Ben çok dilli sesli asistan şablonuyum... Sorularını yanıtlayabilir, dokümantasyon bağlantıları paylaşabilir ve arayüz dilini veya temasını değiştirebilirim.",
  },
  {
    id: "capabilities",
    lang: "en",
    patterns: [/(who are you|what can you do|how can you help)/i],
    reply:
      "I am a modular multilingual voice assistant... I can answer questions, share verified documentation cards, and switch themes or languages.",
  },
  {
    id: "capabilities",
    lang: "ar",
    patterns: [/(من أنت|ماذا تستطيع|كيف تساعدني)/],
    reply:
      "أَنَا مُسَاعِدٌ صَوْتِيٌّ مُتَعَدِّدُ اللُّغَاتِ... يُمْكِنُنِي الإِجَابَةُ عَنْ أَسْئِلَتِكَ وَمُشَارَكَةُ الرَّوَابِطِ الْمَوْثُوقَةِ وَتَبْدِيلُ اللُّغَةِ أَوِ الْمَظْهَرِ.",
  },
];

export function matchFaq(message: string, lang: VoiceLocale): string | null {
  const clean = String(message || "").trim();
  if (!clean) return null;
  for (const entry of FAQ_ENTRIES) {
    if (entry.lang !== lang) continue;
    if (entry.patterns.some((re) => re.test(clean))) {
      return entry.reply;
    }
  }
  return null;
}

function faqTextKey(spokenText: string, lang: VoiceLocale): string {
  let clean = normalizeForTts(spokenText, lang);
  if (lang === "ar") clean = lockArabicDomainHarakat(clean);
  return clean.trim();
}

export function faqHash(spokenText: string, lang: VoiceLocale): string {
  const key = faqTextKey(spokenText, lang);
  return createHash("sha256").update(`${lang}:${key}`, "utf8").digest("hex").slice(0, 12);
}

export function getAllFaqClips(): Array<{
  id: string;
  lang: VoiceLocale;
  spokenText: string;
  displayText: string;
  hash: string;
  audioPath: string;
}> {
  const seen = new Set<string>();
  const clips: Array<{
    id: string;
    lang: VoiceLocale;
    spokenText: string;
    displayText: string;
    hash: string;
    audioPath: string;
  }> = [];

  const pushClip = (id: string, lang: VoiceLocale, reply: string) => {
    const spoken = faqTextKey(reply, lang);
    const hash = faqHash(spoken, lang);
    const dedupeKey = `${lang}:${hash}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    clips.push({
      id,
      lang,
      spokenText: spoken,
      displayText: lang === "ar" ? stripArabicDiacritics(reply) : reply,
      hash,
      audioPath: `/voice/faq/${lang}/${id}-${hash}.mp3`,
    });
  };

  for (const entry of FAQ_ENTRIES) {
    pushClip(entry.id, entry.lang, entry.reply);
  }
  for (const lang of ["tr", "en", "ar"] as const) {
    pushClip("greeting-init", lang, getInitialGreeting(lang));
    pushClip("security", lang, PERSONA_CONFIG.securityRefusals[lang]);
    pushClip("privacy", lang, PERSONA_CONFIG.privateInfoRefusals[lang]);
    pushClip("busy", lang, PROVIDER_FALLBACKS[lang]);
  }
  return clips;
}

const CLIP_AUDIO_MAP = new Map<string, string>(
  getAllFaqClips().map((c) => [`${c.lang}:${c.hash}`, c.audioPath])
);

export function faqAudioPath(spokenText: string, lang: VoiceLocale): string | undefined {
  const hash = faqHash(spokenText, lang);
  return CLIP_AUDIO_MAP.get(`${lang}:${hash}`);
}
