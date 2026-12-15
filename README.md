# Multilingual Voice Agent

A modular, production-ready **1-to-3 language (`EN` / `TR` / `AR`)** voice agent core featuring **6-provider LLM failover**, **0ms deterministic security guardrails**, **Groq Whisper STT**, a **CPU-friendly neural TTS sidecar**, and a **GPU-composited VoiceOrb UI** with hands-free VAD — without relying on browser `speechSynthesis`.

---

## Architecture

```mermaid
flowchart LR
  U["Browser UI (VoiceOrb + VAD)"] -->|"POST /api/v1/voice-agent/stt"| STT["Whisper Large v3 (Groq)"]
  U -->|"POST /api/v1/voice-agent/chat"| SEC["0ms Security Pre-Guard & FAQ"]
  SEC -->|"Cache / Refusal Hit"| TTS_STATIC["Static MP3s (/voice/faq)"]
  SEC -->|"Dynamic Turn"| LLM["6-Provider LLM Failover<br/>Groq -> Cerebras -> Gemini -> NVIDIA -> OpenRouter -> SambaNova"]
  LLM -->|"Allowlisted Tools + Sanitizer"| U
  U -->|"POST /api/v1/voice-agent/tts"| TTS["Python TTS Sidecar (1-3 Models + DSP)"]
```

## Key Features

- **Modular 1-to-3 Model Selectivity**: Run **a single language model** (`VOICE_TTS_ENABLED_LANGS=en`, `tr`, or `ar`) to minimize container size and RAM, or enable all three (`tr,en,ar`) with one environment variable.
- **6-Provider LLM Failover + Multi-Key Pooling**: Ordered failover (`Groq -> Cerebras -> Gemini -> NVIDIA NIM -> OpenRouter -> SambaNova`) with per-key cooldown tracking on `401`/`403`/`429`.
- **0ms Security & PII Guardrails**: Deterministic prompt-injection, `.env`/key exfiltration, and authority-spoofing pre-guard (`src/core/security.ts`) plus outbound payload scanning (`src/core/pii-guard.ts`).
- **Template-Driven Customization**: Swap persona, system prompt, knowledge slices, and FAQ responses in `src/templates/` without touching `src/core/`.
- **Neural TTS Sidecar + Audio DSP**: Lazy/selective model loading, LRU WAV cache, Bearer auth, pause compression, warm EQ, and `-52 dBFS` room-tone normalization.
- **Cloud & Self-Host Ready**: Multi-stage Dockerfiles + health-checked `docker-compose.yml`, plus serverless `services/tts/modal_app.py` with CPU Memory Snapshot.

---

## Quick Start

### Option A: Docker Compose (Single Command, 1 Model Default)

```bash
cp .env.example .env
# Add at least VOICE_GROQ_KEYS (for STT/LLM) and/or another LLM provider key in .env
docker compose up --build
```

- Single model (English only, smallest image): `VOICE_TTS_ENABLED_LANGS=en NEXT_PUBLIC_VOICE_LANGS=en`
- Two or three models: `VOICE_TTS_ENABLED_LANGS=tr,en,ar NEXT_PUBLIC_VOICE_LANGS=tr,en,ar docker compose up --build`

### Option B: Local Development (Next.js + Python TTS)

```bash
cp .env.example .env.local
npm install

# Install only the Python packages for the language(s) you want:
pip install -r services/tts/requirements-base.txt -r services/tts/requirements-en.txt
# Optional: add -r services/tts/requirements-tr.txt and/or -r services/tts/requirements-ar.txt

npm run voice:dev
```

Open `http://localhost:3000`.

### Option C: Serverless (Vercel + Modal.com CPU Snapshot)

1. Deploy `services/tts/modal_app.py` to Modal with `VOICE_TTS_ENABLED_LANGS=en` (or `tr,en,ar`). See [`services/tts/README.md`](services/tts/README.md).
2. Deploy the Next.js app to Vercel and set `VOICE_TTS_URL`, `VOICE_TTS_API_KEY`, `NEXT_PUBLIC_VOICE_LANGS`, and your LLM keys.

---

## Customization

All brand/domain data lives in `src/templates/`:

| File | Purpose |
| :--- | :--- |
| `src/templates/persona.ts` | Assistant name, organization, bio, greetings, security refusals, Whisper domain hints |
| `src/templates/prompts.ts` | Dynamic system prompt builder |
| `src/templates/knowledge/` | On-demand knowledge slices and verified link cards |
| `src/templates/faq.ts` | Instant zero-LLM FAQ matcher & optional static MP3 hash resolver |

---

## API Endpoints

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Health status, enabled languages, configured provider names (no secrets), TTS readiness |
| `/api/v1/voice-agent/stt` | `POST` | Multipart audio transcription via Groq Whisper (`whisper-large-v3`) with hallucination filtering |
| `/api/v1/voice-agent/chat` | `POST` | Security pre-guard, FAQ fast-path, 6-provider tool-calling agent, `X-Voice-Provider` & `X-Latency-Ms` headers |
| `/api/v1/voice-agent/tts` | `GET` / `POST` | `GET` silently pre-warms TTS sidecar; `POST` serves static FAQ MP3 (`303`) or proxies live WAV synthesis |

---

## Credits & Model Attribution

We **did not train** the underlying neural speech or language models. This repository is the **orchestration, failover, guardrail, DSP post-processing, and serving engine** built around open-source models and external inference APIs:

- **Turkish TTS (`tr`)**: [`antalia-mini`](https://pypi.org/project/antalia-mini/)
- **English TTS (`en`)**: [`supertonic`](https://pypi.org/project/supertonic/)
- **Arabic TTS (`ar`)**: [`oddadmix/tiny-voca-arabic-v2.1`](https://huggingface.co/oddadmix/tiny-voca-arabic-v2.1) + [`text2tashkeel`](https://pypi.org/project/text2tashkeel/)
- **STT**: OpenAI `whisper-large-v3` (via Groq API)
- **LLM Providers**: Groq, Cerebras, Google Gemini, NVIDIA NIM, OpenRouter, SambaNova

See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and [`LICENSE`](LICENSE) for full details.
