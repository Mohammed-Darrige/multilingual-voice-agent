import type { VoiceLocale } from "@/lib/voice-config";
import { PERSONA_CONFIG } from "@/templates/persona";
import { redactText } from "./pii-guard";

export type { VoiceLocale };

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;
const ARABIC_BASE_LETTER_RE = /[\u0621-\u064A]/g;
const ARABIC_DIACRITIC_RE = /[\u064B-\u065F\u0670]/g;
const LATIN_CHAR_RE = /[a-zA-ZçğıİöşüÇĞÖŞÜ]/g;
const TURKISH_DIACRITIC_RE = /[çğıİöşüÇĞÖŞÜ]/g;

const TR_STOPWORDS = new Set([
  "ve", "ile", "bir", "bu", "şu", "o", "ne", "nasıl", "neden", "nerede", "kim",
  "var", "yok", "evet", "hayır", "tamam", "selam", "merhaba", "lütfen", "için",
  "gibi", "kadar", "daha", "çok", "az", "ama", "fakat", "ancak", "çünkü", "ya",
  "da", "de", "mi", "mı", "mu", "mü", "ben", "sen", "biz", "siz", "beni", "bana",
  "senin", "hakkında", "proje", "projeler", "göster", "anlat", "nedir", "kaç",
  "hangisi", "hangi", "neler", "yaptın", "yaptı", "çalışıyor", "nasılsın", "kimdir",
]);

const EN_STOPWORDS = new Set([
  "the", "and", "is", "are", "was", "were", "a", "an", "in", "on", "at", "to",
  "for", "of", "with", "about", "what", "how", "why", "where", "who", "which",
  "can", "could", "would", "should", "do", "does", "did", "have", "has", "had",
  "i", "you", "we", "they", "me", "my", "your", "his", "this", "that", "these",
  "hello", "hi", "hey", "please", "thanks", "thank", "yes", "no", "okay", "ok",
  "show", "tell", "explain", "project", "projects", "work", "works",
]);

const TR_SUFFIX_RE =
  /(lar|ler|lık|lik|luk|lük|yor|iyor|ıyor|uyor|üyor|miş|mış|muş|müş|dir|dır|dur|dür|tir|tır|tur|tür|da|de|ta|te|dan|den|tan|ten|ım|im|um|üm|sin|sın|sun|sün)$/;

export type LangDetectionResult = {
  lang: VoiceLocale;
  confidence: number;
  script: "arabic" | "latin";
  reason: string;
  latencyMs: number;
};

export function detectLanguageFast(
  text: string,
  opts: { sttHint?: string | null; prevLang?: string | null } = {}
): LangDetectionResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const raw = String(text || "").trim();
  const prevLang: VoiceLocale =
    opts.prevLang === "tr" || opts.prevLang === "en" || opts.prevLang === "ar"
      ? opts.prevLang
      : "en";
  const sttHint =
    opts.sttHint === "tr" || opts.sttHint === "en" || opts.sttHint === "ar"
      ? opts.sttHint
      : null;

  const finish = (
    lang: VoiceLocale,
    confidence: number,
    script: "arabic" | "latin",
    reason: string
  ): LangDetectionResult => {
    const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
    return {
      lang,
      confidence,
      script,
      reason,
      latencyMs: Number((t1 - t0).toFixed(4)),
    };
  };

  if (!raw) {
    return finish(
      sttHint || prevLang,
      0.5,
      (sttHint || prevLang) === "ar" ? "arabic" : "latin",
      "empty_fallback"
    );
  }

  const arMatches = raw.match(ARABIC_CHAR_RE) || [];
  const latMatches = raw.match(LATIN_CHAR_RE) || [];
  const totalAlpha = arMatches.length + latMatches.length;

  if (arMatches.length > 0 && arMatches.length >= latMatches.length * 0.35) {
    const ratio = totalAlpha > 0 ? arMatches.length / totalAlpha : 1;
    return finish("ar", Number(Math.min(0.99, 0.75 + ratio * 0.24).toFixed(2)), "arabic", "arabic_script_gate");
  }

  const trDiacritics = (raw.match(TURKISH_DIACRITIC_RE) || []).length;
  const tokens = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

  let trScore = trDiacritics * 2.5;
  let enScore = 0;

  for (const tok of tokens) {
    if (TR_STOPWORDS.has(tok)) trScore += 2.0;
    else if (tok.length >= 4 && TR_SUFFIX_RE.test(tok)) trScore += 0.9;

    if (EN_STOPWORDS.has(tok)) enScore += 2.0;
    else if (tok.endsWith("ing") || tok.endsWith("tion") || tok.endsWith("'s") || tok.endsWith("n't"))
      enScore += 0.9;
  }

  if (Math.abs(trScore - enScore) < 1.0) {
    if (sttHint === "tr" || sttHint === "en") {
      return finish(sttHint, 0.7, "latin", "stt_hint_tiebreak");
    }
    const fallback = prevLang === "ar" ? "en" : prevLang;
    return finish(fallback, 0.65, "latin", "hysteresis_tiebreak");
  }

  if (trScore > enScore) {
    const margin = (trScore - enScore) / Math.max(1, trScore + enScore);
    return finish(
      "tr",
      Number(Math.min(0.99, 0.7 + margin * 0.29).toFixed(2)),
      "latin",
      trDiacritics > 0 ? "tr_diacritics_and_lexicon" : "tr_lexicon"
    );
  }

  const margin = (enScore - trScore) / Math.max(1, trScore + enScore);
  return finish("en", Number(Math.min(0.99, 0.7 + margin * 0.29).toFixed(2)), "latin", "en_lexicon");
}

const PRONUNCIATION_MAP: Record<VoiceLocale, Array<[RegExp, string]>> = {
  tr: [
    [/\bAI\b/g, "yapay zeka"],
    [/\bNLP\b/g, "doğal dil işleme"],
    [/\bML\/DL\b/gi, "makine öğrenmesi ve derin öğrenme"],
    [/\bML\b/g, "makine öğrenmesi"],
    [/\bDL\b/g, "derin öğrenme"],
    [/\bNext\.js\b/gi, "neks ci es"],
    [/\bTypeScript\b/gi, "taypskript"],
    [/\bRAG\b/g, "reg"],
    [/\bLLM\b/g, "el el em"],
    [/\bAPI\b/g, "ey pi ay"],
    [/\bTTS\b/g, "ti ti es"],
    [/\bSTT\b/g, "es ti ti"],
  ],
  en: [
    [/\bNext\.js\b/gi, "Next J-S"],
    [/\bRAG\b/g, "rag"],
    [/\bSQL\b/g, "S-Q-L"],
    [/\bCPU\b/g, "C-P-U"],
    [/\bGPU\b/g, "G-P-U"],
    [/\bLLM\b/g, "L-L-M"],
    [/\bAPI\b/g, "A-P-I"],
    [/\bTTS\b/g, "T-T-S"],
    [/\bSTT\b/g, "S-T-T"],
  ],
  ar: [
    [/\bNext\.js\b/gi, "نِيكْسْت جِي إِس"],
    [/\bRAG\b/g, "رَاغ"],
    [/\bLLM\b/g, "نَمُوذَج لُغَوِيّ"],
    [/\bAPI\b/g, "وَاجِهَة بَرْمَجِيَّة"],
  ],
};

export function normalizeForTts(text: string, lang: VoiceLocale): string {
  let out = String(text || "")
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s*\[[^\]]*\]/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_`#>]/g, " ");
  for (const [pattern, replacement] of PRONUNCIATION_MAP[lang] || []) {
    out = out.replace(pattern, replacement);
  }
  return redactText(out, lang).replace(/\s+/g, " ");
}

const ARABIC_HARAKAT_LOCKS: Array<[RegExp, string]> = [
  [/لِمُلْفِ/g, "لِمَلَفِّ"],
  [/مِلَفّ/g, "مَلَفّ"],
  [/المِلَف/g, "الْمَلَف"],
  [/(?<![\u0621-\u064A])ملف(?![\u0621-\u064A])/g, "مَلَفّ"],
];

export function lockArabicDomainHarakat(text: string): string {
  let out = String(text || "");
  for (const [pattern, replacement] of ARABIC_HARAKAT_LOCKS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function hasSufficientArabicDiacritics(text: string): boolean {
  const letters = (text.match(ARABIC_BASE_LETTER_RE) || []).length;
  if (letters < 4) return true;
  const marks = (text.match(ARABIC_DIACRITIC_RE) || []).length;
  return marks / letters >= 0.45;
}

export function stripArabicDiacritics(text: string): string {
  return String(text || "").replace(ARABIC_DIACRITIC_RE, "");
}

export const WHISPER_PROMPTS: Record<VoiceLocale, string> = PERSONA_CONFIG.whisperPrompts;

export type WhisperSegmentMetric = {
  no_speech_prob?: number;
  avg_logprob?: number;
  compression_ratio?: number;
};

const KNOWN_WHISPER_HALLUCINATIONS = new Set([
  "thanks for watching",
  "you",
  "subtitles by",
  "altyazı",
  "altyazı mk",
  "abone olmayı unutmayın",
  "izlediğiniz için teşekkürler",
  "izlediğiniz için teşekkür ederim",
  "اشتركوا في القناة",
  "شكرا للمشاهدة",
  "شكراً للمشاهدة",
  "شكرا على المشاهدة",
  "ترجمة",
]);

const AMBIGUOUS_POLITE_HALLUCINATIONS = new Set([
  "teşekkür ederim",
  "teşekkürler",
  "thank you",
  "thanks",
  "شكراً",
  "شكرا",
]);

export function isLikelyWhisperHallucination(
  text: string,
  segments?: WhisperSegmentMetric[]
): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed) return true;

  const strippedAlphaNum = trimmed.replace(/[^\p{L}\p{N}]/gu, "");
  if (!strippedAlphaNum) return true;

  const normalized = trimmed
    .toLowerCase()
    .replace(/[.!?،؛:,…"'`~()[\]{}]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (KNOWN_WHISPER_HALLUCINATIONS.has(normalized)) return true;

  if (
    AMBIGUOUS_POLITE_HALLUCINATIONS.has(normalized) &&
    Array.isArray(segments) &&
    segments.length > 0
  ) {
    const weakPolite = segments.every(
      (s) => (s.no_speech_prob ?? 0) > 0.35 || (s.avg_logprob ?? 0) < -0.65
    );
    if (weakPolite) return true;
  }

  if (Array.isArray(segments) && segments.length > 0) {
    const allBad = segments.every(
      (s) =>
        (s.no_speech_prob ?? 0) > 0.72 ||
        (s.avg_logprob ?? 0) < -1.15 ||
        (s.compression_ratio ?? 0) > 2.4
    );
    if (allBad) return true;
  }

  return false;
}
