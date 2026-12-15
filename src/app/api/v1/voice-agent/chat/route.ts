import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, runVoiceAgentTurn, type ChatTurn } from "@/core/agent-engine";
import { isVoiceLocale } from "@/lib/voice-config";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const requestId = req.headers.get("x-request-id") || randomUUID();
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "local";

  if (!checkRateLimit(`chat:${ip}`)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let body: {
    message?: unknown;
    locale?: unknown;
    prevLang?: unknown;
    sttHint?: unknown;
    lockedLang?: unknown;
    history?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) {
    return NextResponse.json({ error: "Empty message" }, { status: 400 });
  }

  const history: ChatTurn[] = Array.isArray(body?.history)
    ? body.history
        .filter(
          (item): item is ChatTurn =>
            typeof item === "object" &&
            item !== null &&
            ((item as ChatTurn).role === "user" || (item as ChatTurn).role === "assistant") &&
            typeof (item as ChatTurn).content === "string"
        )
        .slice(-6)
    : [];

  const result = await runVoiceAgentTurn({
    message,
    locale: typeof body?.locale === "string" ? body.locale : undefined,
    prevLang: typeof body?.prevLang === "string" ? body.prevLang : undefined,
    sttHint: typeof body?.sttHint === "string" ? body.sttHint : undefined,
    lockedLang: isVoiceLocale(body?.lockedLang) ? body.lockedLang : undefined,
    history,
    signal: req.signal,
  });

  console.info(
    JSON.stringify({
      event: "voice_chat",
      requestId,
      lang: result.lang,
      provider: result.provider,
      latencyMs: result.latencyMs,
    })
  );

  return NextResponse.json(result, {
    headers: {
      "X-Request-ID": requestId,
      "X-Voice-Provider": result.provider,
      "X-Latency-Ms": String(result.latencyMs),
      "Cache-Control": "no-store",
    },
  });
}
