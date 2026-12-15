# Third-Party Notices & Model Attribution

This repository provides the **voice agent orchestration, multi-provider LLM failover, security guardrails, audio DSP post-processing, and web/sidecar serving infrastructure**.

We **did not train** the underlying neural speech or language models. All model weights, tokenizers, and inference libraries remain the intellectual property of their respective authors and are subject to their individual licenses:

| Component | Upstream Project / Model | Role |
| :--- | :--- | :--- |
| Turkish Neural TTS (optional `tr`) | [`antalia-mini`](https://pypi.org/project/antalia-mini/) | Fast CPU Turkish speech synthesis |
| English Neural TTS (optional `en`) | [`supertonic`](https://pypi.org/project/supertonic/) (voice style `M1`) | ONNX Runtime CPU English speech synthesis |
| Arabic Neural TTS (optional `ar`) | [`oddadmix/tiny-voca-arabic-v2.1`](https://huggingface.co/oddadmix/tiny-voca-arabic-v2.1) (voice `am6`) | ONNX Runtime CPU Arabic speech synthesis |
| Arabic Diacritization (optional `ar`) | [`text2tashkeel`](https://pypi.org/project/text2tashkeel/) | Automatic harakat restoration |
| Speech-to-Text (STT) | OpenAI `whisper-large-v3` (served via Groq API) | Multilingual speech transcription |
| LLM Inference | User-configured API keys (Groq, Cerebras, Google Gemini, NVIDIA NIM, OpenRouter, SambaNova) | Reasoning & tool calling |

Please review each upstream model's license terms before commercial deployment.
