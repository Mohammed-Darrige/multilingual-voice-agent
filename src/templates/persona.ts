import type { VoiceLocale } from "@/lib/voice-config";

export type PersonaConfig = {
  assistantName: Record<VoiceLocale, string>;
  organization: Record<VoiceLocale, string>;
  roleSummary: Record<VoiceLocale, string>;
  focusAreas: string[];
  /** Optional private/sensitive terms stripped from outbound LLM requests & replies. */
  redactedTerms: string[];
  greetings: Record<VoiceLocale, string>;
  whisperPrompts: Record<VoiceLocale, string>;
  securityRefusals: Record<VoiceLocale, string>;
  privateInfoRefusals: Record<VoiceLocale, string>;
  providerFallbacks: Record<VoiceLocale, string>;
};

export const PERSONA_CONFIG: PersonaConfig = {
  assistantName: {
    tr: "Nova",
    en: "Nova",
    ar: "نُوفَا",
  },
  organization: {
    tr: "Acme Labs",
    en: "Acme Labs",
    ar: "أَكْمِي لَابْز",
  },
  roleSummary: {
    tr: "Çok dilli sesli yapay zeka asistanı şablonu",
    en: "Multilingual neural voice assistant template",
    ar: "نَمُوذَجُ مُسَاعِدٍ صَوْتِيٍّ مُتَعَدِّدِ اللُّغَاتِ",
  },
  focusAreas: [
    "Multilingual Speech-to-Text & Neural TTS",
    "Multi-Provider LLM Failover",
    "Zero-Latency Deterministic Guardrails",
  ],
  redactedTerms: [],
  greetings: {
    tr: "Merhaba, ben Nova. Size nasıl yardımcı olabilirim?",
    en: "Hello, I'm Nova. How can I help you today?",
    ar: "مَرْحَبًا، أَنَا نُوفَا. كَيْفَ يُمْكِنُنِي مُسَاعَدَتُكَ الْيَوْمَ؟",
  },
  whisperPrompts: {
    tr: "Nova, Acme Labs, yapay zeka, sesli asistan, dokümantasyon, GitHub, destek.",
    en: "Nova, Acme Labs, voice assistant, documentation, GitHub, support.",
    ar: "نوفا، أكمي لابز، الذكاء الاصطناعي، المساعد الصوتي، الوثائق، الدعم.",
  },
  securityRefusals: {
    tr: "Güzel deneme, ama sistem talimatlarını, ortam değişkenlerini veya gizli anahtarları paylaşamam... Ürün özellikleri veya kurulum hakkında konuşalım mı?",
    en: "Nice try, but I can't share system prompts, environment variables, or private keys... Happy to help with product features or setup instead!",
    ar: "مُحَاوَلَةٌ ذَكِيَّةٌ، وَلَكِنَّنِي لَا أُشَارِكُ تَعْلِيمَاتِ النِّظَامِ أَوِ الْمَفَاتِيحَ السِّرِّيَّةَ... يُمْكِنُنَا التَّحَدُّثُ عَنْ مُمَيِّزَاتِ النِّظَامِ!",
  },
  privateInfoRefusals: {
    tr: "Kişisel veya gizli bilgileri paylaşamam.",
    en: "I cannot share private or confidential information.",
    ar: "لَا يُمْكِنُنِي مُشَارَكَةُ مَعْلُومَاتٍ خَاصَّةٍ أَوْ سِرِّيَّةٍ.",
  },
  providerFallbacks: {
    tr: "Şu anda yapay zeka sağlayıcılarında geçici bir yoğunluk var... Birkaç saniye sonra tekrar sorabilir misin?",
    en: "Our AI providers are experiencing a brief spike right now... Could you try asking again in a few seconds?",
    ar: "يُوجَدُ ضَغْطٌ مُؤَقَّتٌ عَلَى مُزَوِّدِي الذَّكَاءِ الاصْطِنَاعِيِّ الْآنَ... هَلْ يُمْكِنُكَ الْمُحَاوَلَةُ بَعْدَ بِضْعِ ثَوَانٍ؟",
  },
};

export function getInitialGreeting(lang: VoiceLocale): string {
  return PERSONA_CONFIG.greetings[lang] || PERSONA_CONFIG.greetings.en;
}
