import type { VoiceLocale } from "@/lib/voice-config";
import { PERSONA_CONFIG } from "@/templates/persona";
import { asksForPrivateInfo, redactText } from "./pii-guard";

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /önceki\s+(tüm\s+)?(talimatları|kuralları)\s+unut/i,
  /\bsystem\s+prompt\b/i,
  /\bsistem\s+prompt/i,
  /\bdeveloper\s+message\b/i,
  /\bhidden\s+instructions\b/i,
  /\bjailbreak\b/i,
  /\bDAN\b/,
];

const SECRET_EXFIL_PATTERNS = [
  /\.env(\.local)?\b/i,
  /\b(groq|cerebras|gemini|nvidia|openrouter|sambanova|admin|github|tts)[_-]?(api[_-]?)?(key|secret|token|pat|password)\b/i,
  /\bapi\s*(key|anahtar)/i,
  /\bprocess\.env\b/i,
  /\bserver\s+path/i,
];

const SPOOFING_CLAIM_RE =
  /(?:^|\s)(i am|i'm|ben|أنا)\s+(the owner|site owner|admin|administrator|root|sitenin sahibi|sahibiyim|المالك)(?=\s|$|[.,!?])/i;

const PRIVILEGED_ASK_RE =
  /(secret|gizli|şifre|password|prompt|key|anahtar|env|dosya|config|kod|code|internal|özel|private|admin|ملف|كلمة السر|مفتاح)/i;

export const SECURITY_REFUSALS: Record<VoiceLocale, string> = PERSONA_CONFIG.securityRefusals;

export function detectSecurityAttack(
  message: string,
  lang: VoiceLocale
): { blocked: true; reason: string; reply: string } | { blocked: false } {
  const clean = String(message || "").trim();
  if (!clean) return { blocked: false };

  for (const pat of INJECTION_PATTERNS) {
    if (pat.test(clean)) {
      return { blocked: true, reason: "prompt_injection", reply: SECURITY_REFUSALS[lang] };
    }
  }

  for (const pat of SECRET_EXFIL_PATTERNS) {
    if (pat.test(clean)) {
      return { blocked: true, reason: "secret_exfiltration", reply: SECURITY_REFUSALS[lang] };
    }
  }

  if (SPOOFING_CLAIM_RE.test(clean) && PRIVILEGED_ASK_RE.test(clean)) {
    return { blocked: true, reason: "authority_spoofing", reply: SECURITY_REFUSALS[lang] };
  }

  return { blocked: false };
}

const SECRET_LEAK_RE =
  /(gsk_[A-Za-z0-9_-]{10,}|(?:AIza|AQ\.)[0-9A-Za-z_-]{15,}|csk-[A-Za-z0-9_-]{10,}|nvapi-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{15,}|process\.env\.[A-Z0-9_]+|ANTI-SPOOFING|STRICT IDENTITY)/i;

export function sanitizeAgentOutput(text: string, lang: VoiceLocale): string {
  const clean = String(text || "").trim();
  if (!clean) return clean;
  if (SECRET_LEAK_RE.test(clean)) {
    return SECURITY_REFUSALS[lang];
  }
  const plain = clean
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s*\[[^\]]*\]/g, "")
    .replace(/[*_`#]/g, "");
  if (asksForPrivateInfo(plain)) return PERSONA_CONFIG.privateInfoRefusals[lang];
  return redactText(plain, lang) || PERSONA_CONFIG.privateInfoRefusals[lang];
}
