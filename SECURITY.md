# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability (such as prompt-injection bypasses, secret leakage, or authentication flaws), please do **not** open a public issue. Instead, report it privately via GitHub Security Advisories for this repository.

## Built-in Security Controls

- **0ms Deterministic Pre-Guard (`src/core/security.ts`)**: Blocks common prompt-injection, `.env`/API-key exfiltration, and authority-spoofing attempts before any LLM call.
- **Outbound PII / Secret Guard (`src/core/pii-guard.ts`)**: Scans serialized outbound model payloads and strips configured private terms, emails, and unauthorized URLs.
- **Allowlisted Client Actions (`src/core/tools.ts`)**: Only schema-validated actions (`switch_locale`, `toggle_theme`, `share_link`) with verified links can be dispatched to the client.
- **TTS Sidecar Auth (`services/tts/voice_tts_server.py`)**: Constant-time Bearer token verification (`VOICE_TTS_API_KEY`) on `POST /synthesize`.
