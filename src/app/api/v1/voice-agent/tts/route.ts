import { existsSync } from "node:fs";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/core/agent-engine";
import { sanitizeAgentOutput } from "@/core/security";
import { normalizeLocale } from "@/lib/voice-config";
import { faqAudioPath } from "@/templates/faq";

export const runtime = "nodejs";

function resolveTtsBaseUrl(): string | null {
  const raw = (
    process.env.VOICE_TTS_URL ||
    (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8002" : "")
  )
    .trim()
    .replace(/\/+$/, "");
  if (!raw) return null;
  return raw.replace(/\/(synthesize|health)$/, "");
}

export async function GET(req: NextRequest) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "local";

  if (!checkRateLimit(`tts-warm:${ip}`, 10, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const baseUrl = resolveTtsBaseUrl();
  if (!baseUrl) return new NextResponse(null, { status: 204 });

  try {
    await fetch(`${baseUrl}/health`, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(10_000)]),
    });
  } catch {
    // Silent pre-warm: ignore cold-start timeout or unreachable host
  }

  return new NextResponse(null, { status: 204 });
}

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "local";

  if (!checkRateLimit(`tts:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let body: { text?: unknown; lang?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const lang = normalizeLocale(typeof body?.lang === "string" ? body.lang : "en");
  const text =
    typeof body?.text === "string" ? sanitizeAgentOutput(body.text.slice(0, 800), lang) : "";
  if (!text) {
    return NextResponse.json({ error: "Empty text" }, { status: 400 });
  }

  const audioPath = faqAudioPath(text, lang);
  if (audioPath && existsSync(join(process.cwd(), "public", audioPath))) {
    return new NextResponse(null, { status: 303, headers: { Location: audioPath } });
  }

  const baseUrl = resolveTtsBaseUrl();
  if (!baseUrl) return new NextResponse(null, { status: 204 });

  const ttsUrl = `${baseUrl}/synthesize`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const ttsApiKey = process.env.VOICE_TTS_API_KEY?.trim();
  if (ttsApiKey) {
    headers.Authorization = `Bearer ${ttsApiKey}`;
  }

  try {
    const res = await fetch(ttsUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ text, lang }),
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(25_000)]),
    });

    if (!res.ok) {
      return NextResponse.json({ error: "TTS sidecar error" }, { status: 503 });
    }

    return new NextResponse(res.body, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "TTS sidecar unreachable" }, { status: 503 });
  }
}
