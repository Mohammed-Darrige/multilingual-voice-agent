import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/core/agent-engine";
import {
  detectLanguageFast,
  isLikelyWhisperHallucination,
  WHISPER_PROMPTS,
  type WhisperSegmentMetric,
} from "@/core/lang-router";
import { redactText } from "@/core/pii-guard";
import { voiceRequest } from "@/core/provider";
import { isVoiceLocale, type VoiceLocale } from "@/lib/voice-config";

export const runtime = "nodejs";

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

function mapWhisperLang(rawLang?: string): VoiceLocale | null {
  if (!rawLang) return null;
  const low = rawLang.toLowerCase();
  if (low.startsWith("tr") || low.includes("turk")) return "tr";
  if (low.startsWith("ar") || low.includes("arab")) return "ar";
  if (low.startsWith("en") || low.includes("eng")) return "en";
  return null;
}

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "local";

  if (!checkRateLimit(`stt:${ip}`)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart form data" }, { status: 400 });
  }

  const audioFile = form.get("audio");
  if (!(audioFile instanceof Blob)) {
    return NextResponse.json({ error: "Missing audio field" }, { status: 400 });
  }
  if (audioFile.size === 0 || audioFile.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: "Invalid audio size" }, { status: 400 });
  }

  const rawLanguage = form.get("language");
  const lockedLang: VoiceLocale | null = isVoiceLocale(rawLanguage) ? rawLanguage : null;

  const mime = audioFile.type.split(";")[0].trim().toLowerCase();
  const format = /^(?:audio|video)\/(webm|ogg|mp4|wav|mpeg)$/.exec(mime)?.[1];
  if (!format) {
    return NextResponse.json({ error: "Unsupported audio format" }, { status: 415 });
  }

  const groqForm = new FormData();
  groqForm.append("file", audioFile, `speech.${format === "mpeg" ? "mp3" : format}`);
  groqForm.append("model", "whisper-large-v3");
  groqForm.append("response_format", "verbose_json");
  groqForm.append("temperature", "0");
  if (lockedLang) {
    groqForm.append("language", lockedLang);
    groqForm.append("prompt", WHISPER_PROMPTS[lockedLang]);
  } else {
    groqForm.append("prompt", WHISPER_PROMPTS.en);
  }

  try {
    const res = await voiceRequest(
      "stt",
      groqForm,
      AbortSignal.any([req.signal, AbortSignal.timeout(15_000)])
    );

    const data = (await res.json()) as {
      text?: string;
      language?: string;
      segments?: WhisperSegmentMetric[];
    };
    const transcript = data.text || "";
    const hint = mapWhisperLang(data.language);
    const lang = lockedLang ?? detectLanguageFast(transcript, { sttHint: hint }).lang;
    const text = redactText(transcript, lang);

    if (isLikelyWhisperHallucination(text, data.segments)) {
      return NextResponse.json({
        text: "",
        detectedLang: lockedLang || "en",
        whisperLang: data.language || null,
        filtered: true,
      });
    }

    return NextResponse.json({
      text,
      detectedLang: lang,
      whisperLang: data.language || null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/^stt HTTP (400|415|422)$/.test(message)) {
      return NextResponse.json({ error: "Invalid audio payload" }, { status: 400 });
    }
    return NextResponse.json({ error: "STT unavailable" }, { status: 503 });
  }
}
