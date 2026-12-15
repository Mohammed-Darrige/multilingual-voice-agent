import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { runVoiceAgentTurn } from "@/core/agent-engine";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as ttsWarmGet, POST as ttsPost } from "@/app/api/v1/voice-agent/tts/route";

const ENV_KEYS = [
  "VOICE_GROQ_KEYS",
  "GROQ_API_KEY",
  "VOICE_CEREBRAS_KEYS",
  "VOICE_GEMINI_KEYS",
  "VOICE_NVIDIA_KEYS",
  "VOICE_OPENROUTER_KEYS",
  "VOICE_SAMBANOVA_KEYS",
  "VOICE_TTS_URL",
  "VOICE_TTS_API_KEY",
  "NEXT_PUBLIC_VOICE_LANGS",
];

describe("6-provider failover & TTS proxy", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  it("fails over from Groq 429 to Cerebras", async () => {
    process.env.VOICE_GROQ_KEYS = "gsk_test_1";
    process.env.VOICE_CEREBRAS_KEYS = "csk_test_1";

    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("api.groq.com")) {
        return new Response("rate limited", { status: 429 });
      }
      if (u.includes("api.cerebras.ai")) {
        return Response.json({
          choices: [{ message: { content: "Answered via Cerebras failover." } }],
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await runVoiceAgentTurn({
      message: "Explain the failover chain",
      lockedLang: "en",
    });

    expect(result.provider).toBe("cerebras");
    expect(result.displayText).toContain("Cerebras");
  });

  it("returns fallback message when no LLM credentials exist", async () => {
    const result = await runVoiceAgentTurn({
      message: "Explain something complex",
      lockedLang: "en",
    });
    expect(result.provider).toBe("fallback");
    expect(result.displayText).toContain("brief spike");
  });

  it("normalizes VOICE_TTS_URL, attaches Bearer token, and supports GET pre-warm", async () => {
    process.env.VOICE_TTS_URL = "https://tts.example.com/synthesize/";
    process.env.VOICE_TTS_API_KEY = "secret-token";

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u === "https://tts.example.com/health") {
        return Response.json({ ok: true });
      }
      if (u === "https://tts.example.com/synthesize") {
        const headers = init?.headers as Record<string, string>;
        expect(headers.Authorization).toBe("Bearer secret-token");
        return new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: { "Content-Type": "audio/wav" },
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const warmRes = await ttsWarmGet(
      new NextRequest("http://localhost:3000/api/v1/voice-agent/tts", { method: "GET" })
    );
    expect(warmRes.status).toBe(204);

    const synthRes = await ttsPost(
      new NextRequest("http://localhost:3000/api/v1/voice-agent/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Dynamic response test", lang: "en" }),
      })
    );
    expect(synthRes.status).toBe(200);
    expect(synthRes.headers.get("Content-Type")).toBe("audio/wav");
  });

  it("reports configured providers and enabled languages in /api/health without leaking secrets", async () => {
    process.env.NEXT_PUBLIC_VOICE_LANGS = "en";
    process.env.VOICE_GROQ_KEYS = "gsk_super_secret";
    const res = await healthGet();
    const json = (await res.json()) as {
      ok: boolean;
      enabledLangs: string[];
      configuredProviders: string[];
    };
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.enabledLangs).toEqual(["en"]);
    expect(json.configuredProviders).toContain("groq");
    expect(JSON.stringify(json)).not.toContain("gsk_super_secret");
  });
});
