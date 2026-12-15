"""Modal.com serverless deployment for the modular 1-to-3 language neural TTS sidecar.

Set VOICE_TTS_ENABLED_LANGS before running `modal deploy` to bake and snapshot
only the language models you need (e.g. "en" for single-model, or "tr,en,ar").
"""
from __future__ import annotations

import os
import sys
from pathlib import Path
import modal

SUPPORTED_LANGS = ("tr", "en", "ar")


def _parse_langs() -> list[str]:
    raw = os.environ.get("VOICE_TTS_ENABLED_LANGS", "en")
    out: list[str] = []
    for part in raw.split(","):
        lang = part.strip().lower()
        if lang in SUPPORTED_LANGS and lang not in out:
            out.append(lang)
    return out or ["en"]


ENABLED_LANGS = _parse_langs()
LOCAL_SERVER_PATH = Path(__file__).resolve().parent / "voice_tts_server.py"

app = modal.App("multilingual-voice-tts")


def download_weights() -> None:
    langs = _parse_langs()
    if "tr" in langs:
        from antalia_mini import Antalia
        Antalia(eq=False, warmup=False)
    if "en" in langs:
        from supertonic import TTS
        TTS(auto_download=True)
    if "ar" in langs:
        from huggingface_hub import snapshot_download
        from text2tashkeel import Diacritizer
        snapshot_download(
            repo_id="oddadmix/tiny-voca-arabic-v2.1",
            local_dir="/opt/models/tiny_voca_ar",
        )
        Diacritizer()


pip_packages = [
    "fastapi>=0.115.0",
    "pydantic>=2.0.0",
    "numpy>=1.26.0",
    "scipy>=1.13.0",
    "soundfile>=0.12.1",
]
if "en" in ENABLED_LANGS or "ar" in ENABLED_LANGS:
    pip_packages.append("onnxruntime>=1.19.0")
if "en" in ENABLED_LANGS:
    pip_packages.append("supertonic")
if "tr" in ENABLED_LANGS:
    pip_packages.append("antalia-mini")
if "ar" in ENABLED_LANGS:
    pip_packages.extend(["huggingface-hub>=0.25.0", "text2tashkeel"])

image = modal.Image.debian_slim(python_version="3.12").apt_install("libsndfile1", "gcc")
if "tr" in ENABLED_LANGS:
    image = image.pip_install("torch", index_url="https://download.pytorch.org/whl/cpu")
image = (
    image.pip_install(*pip_packages)
    .env(
        {
            "HF_HOME": "/opt/models/huggingface",
            "TINY_VOCA_AR_DIR": "/opt/models/tiny_voca_ar",
            "VOICE_TTS_ENABLED_LANGS": ",".join(ENABLED_LANGS),
        }
    )
    .run_function(download_weights)
    .add_local_file(str(LOCAL_SERVER_PATH), remote_path="/app/voice_tts_server.py")
)


@app.cls(
    image=image,
    cpu=2.0,
    memory=4096,
    scaledown_window=120,
    enable_memory_snapshot=True,
    secrets=[modal.Secret.from_name("multilingual-voice-tts")],
)
class VoiceTtsService:
    @modal.enter(snap=True)
    def load_engines(self) -> None:
        if "/app" not in sys.path:
            sys.path.insert(0, "/app")
        import voice_tts_server

        if "tr" in ENABLED_LANGS:
            voice_tts_server._get_tr_engine()
        if "en" in ENABLED_LANGS:
            voice_tts_server._get_en_engine()
        if "ar" in ENABLED_LANGS:
            voice_tts_server._get_ar_engine()

    @modal.asgi_app()
    def web(self):
        if "/app" not in sys.path:
            sys.path.insert(0, "/app")
        import voice_tts_server

        return voice_tts_server.app
