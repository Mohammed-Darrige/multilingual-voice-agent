import { NextResponse } from "next/server";
import { getConfiguredProviders } from "@/core/provider";
import { getEnabledLangs } from "@/lib/voice-config";

export const runtime = "nodejs";

export async function GET() {
  const ttsConfigured = Boolean(
    process.env.VOICE_TTS_URL?.trim() || process.env.NODE_ENV === "development"
  );
  return NextResponse.json(
    {
      ok: true,
      enabledLangs: getEnabledLangs(),
      configuredProviders: getConfiguredProviders(),
      ttsConfigured,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
