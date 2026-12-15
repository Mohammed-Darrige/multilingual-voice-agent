import type { KnowledgeSlice } from "./links";

export const SAMPLE_PROJECT_SLICE: KnowledgeSlice = {
  id: "voice-core",
  title: "Multilingual Voice Agent Core",
  summary:
    "Modular 1-to-3 language (TR/EN/AR) voice assistant architecture with 6-provider LLM failover, 0ms security guardrails, Groq Whisper STT, and neural CPU TTS.",
  highlights: [
    "Supports single-language (e.g. EN only) or full TR/EN/AR deployment via VOICE_TTS_ENABLED_LANGS.",
    "Ordered 6-provider LLM failover with per-key cooldown tracking.",
    "Audio DSP post-processing with pause compression and room-tone normalization.",
  ],
  links: {
    docs: "https://example.com/docs",
    github: "https://example.com/github",
  },
};
