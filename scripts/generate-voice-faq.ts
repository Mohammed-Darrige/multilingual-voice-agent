// Start `npm run voice:tts`, then run `npm run voice:faq`.
// Requires FFmpeg with libmp3lame. Pass --force to re-record existing clips.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseEnabledLangs } from "../src/lib/voice-config";
import { getAllFaqClips } from "../src/templates/faq";

async function generate() {
  const endpoint = `http://127.0.0.1:${process.env.VOICE_TTS_PORT ?? "8002"}/synthesize`;
  const enabledLangs = new Set(parseEnabledLangs(process.env.VOICE_TTS_ENABLED_LANGS));
  const force = process.argv.includes("--force");
  const apiKey = process.env.VOICE_TTS_API_KEY?.trim();

  for (const { lang, spokenText, audioPath } of getAllFaqClips()) {
    if (!enabledLangs.has(lang)) continue;
    const file = join("public", audioPath);
    if (!force && existsSync(file)) continue;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ lang, text: spokenText }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      throw new Error(`Speech synthesis failed for ${audioPath}: HTTP ${response.status}`);
    }

    const mp3 = execFileSync(
      "ffmpeg",
      [
        "-v", "error", "-xerror", "-i", "pipe:0",
        "-af", "loudnorm=I=-17:TP=-2:LRA=7",
        "-ac", "1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", "64k", "-f", "mp3", "pipe:1",
      ],
      { input: Buffer.from(await response.arrayBuffer()) }
    );
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, mp3);
    console.log(`${audioPath}: ${mp3.length} bytes`);
  }
}

generate().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
