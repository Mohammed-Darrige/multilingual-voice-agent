# Contributing

Contributions are welcome! Please keep PRs focused and verify all checks before submitting:

1. **Web / Core (TypeScript)**
   ```bash
   npm ci
   npm run lint
   npm run typecheck
   npm test
   npm run build
   ```

2. **TTS Microservice (Python)**
   ```bash
   python -m py_compile services/tts/voice_tts_server.py services/tts/modal_app.py services/tts/test_server.py
   VOICE_TTS_PREWARM=0 VOICE_TTS_ENABLED_LANGS=en python -m unittest services/tts/test_server.py
   ```

3. **Customizing Persona / Domain**
   - Edit `src/templates/persona.ts`, `src/templates/knowledge/`, and `src/templates/faq.ts` rather than hardcoding brand/personal data inside `src/core/`.
   - Never commit `.env*` files, API keys, or personal credentials.
