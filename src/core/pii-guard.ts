import type { VoiceLocale } from "@/lib/voice-config";
import { PERSONA_CONFIG } from "@/templates/persona";

const CONTACT_RE =
  /(?:https?:\/\/|www\.|mailto:|(?:github|linkedin|kaggle)\.com\/)\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildRedactedPattern(): RegExp | null {
  const terms = PERSONA_CONFIG.redactedTerms.map((t) => t.trim()).filter(Boolean);
  if (terms.length === 0) return null;
  return new RegExp(terms.map(escapeRegex).join("|"), "giu");
}

// Check the entire outbound envelope, including provider-generated tool calls
// replayed on later hops.
export function encodeModelRequest(payload: unknown): string {
  const json = JSON.stringify(payload);
  const redacted = buildRedactedPattern();
  if ((redacted && redacted.test(json)) || CONTACT_RE.test(json)) {
    throw new Error("Private data in voice request");
  }
  return json;
}

export function redactText(text: string, _lang: VoiceLocale): string {
  void _lang;
  let out = String(text || "").replace(/[ـ\p{Cf}]/gu, "").replace(CONTACT_RE, "");
  const redacted = buildRedactedPattern();
  if (redacted) {
    out = out.replace(redacted, "");
  }
  return out.replace(/\s+/g, " ").trim();
}

export function asksForPrivateInfo(text: string): boolean {
  const plain = text.normalize("NFKD").replace(/[\p{M}ـ]/gu, "").toLowerCase().replace(/ı/g, "i");
  return /\b(?:sur|last|family|full(?: legal)?|home\s+address|phone\s+number|ssn|passport)\b/.test(plain)
    || /\b(?:soy\s*|(?:ev\s+adresi|telefon\s+numara|tc\s+kimlik))\b/.test(plain)
    || /لقب|عنوان المنزل|رقم الهاتف|الهوية/u.test(plain);
}
