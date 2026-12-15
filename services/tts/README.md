# Modular Neural TTS Sidecar

Supports **1, 2, or all 3** neural speech models on CPU via `VOICE_TTS_ENABLED_LANGS`:

- `en`: `supertonic` (`M1` voice, ONNX Runtime)
- `tr`: `antalia-mini` (CPU PyTorch)
- `ar`: `oddadmix/tiny-voca-arabic-v2.1` (`am6` voice, ONNX Runtime) + `text2tashkeel`

## Local Run (Single Model Example: English Only)

```bash
pip install -r requirements-base.txt -r requirements-en.txt
VOICE_TTS_ENABLED_LANGS=en python voice_tts_server.py
```

## Modal.com Deployment (Serverless CPU + Memory Snapshot)

```bash
modal secret create multilingual-voice-tts VOICE_TTS_API_KEY=<your-strong-random-key>

# Deploy single model (en):
VOICE_TTS_ENABLED_LANGS=en modal deploy modal_app.py

# Or deploy all 3 models:
VOICE_TTS_ENABLED_LANGS=tr,en,ar modal deploy modal_app.py
```
