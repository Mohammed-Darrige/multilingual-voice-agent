"""
Modular 1-to-3 Language Neural TTS Sidecar (port 8002)

Selectively loads only the languages configured in VOICE_TTS_ENABLED_LANGS
(e.g., "en" for a single-model container, or "tr,en,ar" for all three):
- tr: Antalia-2 Mini (eq=False, steps=8, cfg=1.7, dynamic speed)
- en: Supertonic 3 (M1, speed=1.05)
- ar: Tiny-Voca Arabic v2.1 (am6, ONNX Runtime + text2tashkeel)

All outputs pass through Kombinasyon B DSP (pause compression, warm EQ/comp,
and -52 dBFS room-tone floor).
"""
from __future__ import annotations

import importlib
import io
import json
import math
import os
import re
import secrets
import sys
import threading
import types
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel
from scipy import signal

SUPPORTED_LANGS = ("tr", "en", "ar")


def parse_enabled_langs(raw: str | None = None) -> tuple[str, ...]:
    source = os.environ.get("VOICE_TTS_ENABLED_LANGS", "en") if raw is None else raw
    selected: list[str] = []
    for part in source.split(","):
        lang = part.strip().lower()
        if lang in SUPPORTED_LANGS and lang not in selected:
            selected.append(lang)
    return tuple(selected) if selected else ("en",)


ENABLED_LANGS: tuple[str, ...] = parse_enabled_langs()

DEFAULT_TINY_VOCA_DIR = str(Path(__file__).resolve().parent / "models" / "tiny_voca_ar")
TINY_VOCA_DIR = Path(os.environ.get("TINY_VOCA_AR_DIR", DEFAULT_TINY_VOCA_DIR))

_LANG_LOCKS: dict[str, threading.Lock] = {lang: threading.Lock() for lang in SUPPORTED_LANGS}
_ENGINES: dict[str, object] = {}
_WAV_CACHE: OrderedDict[tuple[str, str], bytes] = OrderedDict()
MAX_WAV_CACHE = 64

_PREWARM_PHRASES: dict[str, str] = {
    "tr": "Merhaba, nasıl yardımcı olabilirim?",
    "en": "Hello, how can I help you today?",
    "ar": "مَرْحَبًا، كَيْفَ يُمْكِنُنِي مُسَاعَدَتُكَ؟",
}


def _prewarm_greetings() -> None:
    if os.environ.get("VOICE_TTS_PREWARM", "1").strip() == "0":
        return
    first_lang = ENABLED_LANGS[0]
    try:
        _synthesize_cached(_PREWARM_PHRASES[first_lang], first_lang)
    except Exception:
        pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if os.environ.get("VOICE_TTS_PREWARM", "1").strip() != "0":
        threading.Thread(target=_prewarm_greetings, daemon=True).start()
    yield


_CORS_ORIGINS = [
    o.strip()
    for o in os.environ.get("VOICE_TTS_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    if o.strip()
]
_TTS_API_KEY = os.environ.get("VOICE_TTS_API_KEY", "").strip()

app = FastAPI(title="Multilingual Voice TTS Sidecar", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Kombinasyon B DSP
# ---------------------------------------------------------------------------

def trim_and_compress_pauses(
    audio: np.ndarray,
    sample_rate: int,
    thresh_db: float = -38.0,
    edge_pad_ms: int = 20,
    max_pause_ms: int = 220,
    target_pause_ms: int = 140,
    fade_ms: int = 12,
) -> np.ndarray:
    audio = np.asarray(audio, dtype=np.float32).flatten()
    if audio.size == 0:
        return audio

    hop = max(1, int(sample_rate * 0.01))
    win = max(1, int(sample_rate * 0.02))
    n_frames = max(1, 1 + max(0, audio.size - win) // hop)
    rms = np.empty(n_frames, dtype=np.float32)
    for i in range(n_frames):
        s = i * hop
        e = min(audio.size, s + win)
        rms[i] = math.sqrt(float(np.mean(audio[s:e] ** 2)) + 1e-12)

    ref_rms = float(np.percentile(rms, 95))
    thresh = ref_rms * (10.0 ** (thresh_db / 20.0))
    active_idx = np.where(rms > thresh)[0]
    if active_idx.size == 0:
        return audio

    pad = int(sample_rate * edge_pad_ms / 1000)
    start_sample = max(0, int(active_idx[0]) * hop - pad)
    end_sample = min(audio.size, int(active_idx[-1]) * hop + win + pad)

    sample_active = np.zeros(audio.size, dtype=bool)
    for i in active_idx:
        sample_active[i * hop : min(audio.size, i * hop + win)] = True

    max_pause = int(sample_rate * max_pause_ms / 1000)
    target_pause = int(sample_rate * target_pause_ms / 1000)
    xfade = int(sample_rate * fade_ms / 1000)

    chunks = []
    idx = start_sample
    while idx < end_sample:
        is_act = bool(sample_active[idx])
        j = idx
        while j < end_sample and bool(sample_active[j]) == is_act:
            j += 1
        if is_act or (j - idx <= max_pause):
            chunks.append(audio[idx:j])
        else:
            half = target_pause // 2
            left = audio[idx : idx + half]
            right = audio[j - (target_pause - half) : j]
            if xfade > 2 and left.size >= xfade and right.size >= xfade:
                t = np.linspace(0.0, math.pi / 2.0, xfade, dtype=np.float32)
                w_out = np.cos(t) ** 2
                w_in = np.sin(t) ** 2
                mid = left[-xfade:] * w_out + right[:xfade] * w_in
                chunks.append(np.concatenate([left[:-xfade], mid, right[xfade:]]))
            else:
                chunks.extend([left, right])
        idx = j

    out = np.concatenate(chunks).astype(np.float32)
    edge_fade = min(int(sample_rate * 0.01), out.size // 4)
    if edge_fade > 1:
        ramp = np.linspace(0.0, 1.0, edge_fade, dtype=np.float32)
        out[:edge_fade] *= ramp
        out[-edge_fade:] *= ramp[::-1]
    return out


def _biquad_highpass(fc: float, fs: int, q: float = 0.707):
    w0 = 2.0 * math.pi * fc / fs
    alpha = math.sin(w0) / (2.0 * q)
    cosw = math.cos(w0)
    a0 = 1.0 + alpha
    return np.array([(1.0 + cosw) / 2.0 / a0, -(1.0 + cosw) / a0, (1.0 + cosw) / 2.0 / a0]), np.array([1.0, -2.0 * cosw / a0, (1.0 - alpha) / a0])


def _biquad_shelf(fc: float, gain_db: float, fs: int, high: bool = False):
    A = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * fc / fs
    cosw, sinw = math.cos(w0), math.sin(w0)
    alpha = sinw / 2.0 * math.sqrt(2.0)
    sqA = 2.0 * math.sqrt(A) * alpha
    if not high:
        b = [A * ((A + 1) - (A - 1) * cosw + sqA), 2 * A * ((A - 1) - (A + 1) * cosw), A * ((A + 1) - (A - 1) * cosw - sqA)]
        a = [(A + 1) + (A - 1) * cosw + sqA, -2 * ((A - 1) + (A + 1) * cosw), (A + 1) + (A - 1) * cosw - sqA]
    else:
        b = [A * ((A + 1) + (A - 1) * cosw + sqA), -2 * A * ((A - 1) + (A + 1) * cosw), A * ((A + 1) + (A - 1) * cosw - sqA)]
        a = [(A + 1) - (A - 1) * cosw + sqA, 2 * ((A - 1) - (A + 1) * cosw), (A + 1) - (A - 1) * cosw - sqA]
    return np.array(b) / a[0], np.array(a) / a[0]


def _biquad_peaking(fc: float, gain_db: float, fs: int, q: float = 1.0):
    A = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * fc / fs
    alpha = math.sin(w0) / (2.0 * q)
    cosw = math.cos(w0)
    a0 = 1.0 + alpha / A
    return np.array([1.0 + alpha * A, -2.0 * cosw, 1.0 - alpha * A]) / a0, np.array([1.0 + alpha / A, -2.0 * cosw, 1.0 - alpha / A]) / a0


def apply_kombinasyon_b(audio: np.ndarray, sample_rate: int) -> np.ndarray:
    trimmed = trim_and_compress_pauses(audio, sample_rate)
    x = np.asarray(trimmed, dtype=np.float64)
    for b, a in (
        _biquad_highpass(80.0, sample_rate),
        _biquad_shelf(200.0, 1.5, sample_rate, high=False),
        _biquad_peaking(3000.0, 1.5, sample_rate, 1.0),
        _biquad_shelf(min(8500.0, sample_rate * 0.42), 1.0, sample_rate, high=True),
    ):
        x = signal.lfilter(b, a, x)

    thresh = 10.0 ** (-18.0 / 20.0)
    env = signal.lfilter([0.01], [1.0, -0.99], np.abs(x))
    gain = np.ones_like(env)
    over = env > thresh
    if np.any(over):
        db_over = 20.0 * np.log10(env[over] / thresh + 1e-12)
        gain[over] = 10.0 ** (-(db_over * (1.0 - 1.0 / 2.5)) / 20.0)
    x = np.clip(x * gain * 1.05, -1.0, 1.0)

    rng = np.random.default_rng(42)
    white = rng.uniform(-1.0, 1.0, size=x.size)
    rc = 1.0 / (2.0 * math.pi * 1200.0)
    dt = 1.0 / sample_rate
    alpha = dt / (rc + dt)
    lp = signal.lfilter([alpha], [1.0, -(1.0 - alpha)], white)
    scale = (10.0 ** (-52.0 / 20.0)) / math.sqrt(float(np.mean(lp**2)) + 1e-12)
    return np.clip(x + lp * scale, -1.0, 1.0).astype(np.float32)


# ---------------------------------------------------------------------------
# Engine Loaders (Lazy + Selective)
# ---------------------------------------------------------------------------

def _get_tr_engine():
    if "tr" not in _ENGINES:
        from antalia_mini import Antalia
        _ENGINES["tr"] = Antalia(eq=False, warmup=True)
    return _ENGINES["tr"]


def _get_en_engine():
    if "en" not in _ENGINES:
        from supertonic import TTS
        tts = TTS(auto_download=True)
        _ENGINES["en"] = (tts, tts.get_voice_style("M1"))
    return _ENGINES["en"]


def _get_ar_engine():
    if "ar" not in _ENGINES:
        if not TINY_VOCA_DIR.exists() or (
            not (TINY_VOCA_DIR / "infer.py").exists()
            and not (TINY_VOCA_DIR / "onnx" / "model.onnx").exists()
        ):
            from huggingface_hub import snapshot_download
            repo_id = os.environ.get("TINY_VOCA_AR_REPO", "oddadmix/tiny-voca-arabic-v2.1")
            TINY_VOCA_DIR.mkdir(parents=True, exist_ok=True)
            snapshot_download(repo_id=repo_id, local_dir=str(TINY_VOCA_DIR))
        if not TINY_VOCA_DIR.exists():
            raise RuntimeError(f"Tiny-Voca AR directory missing: {TINY_VOCA_DIR}")

        from text2tashkeel import Diacritizer

        if (TINY_VOCA_DIR / "infer.py").exists():
            if str(TINY_VOCA_DIR) not in sys.path:
                sys.path.insert(0, str(TINY_VOCA_DIR))
            import infer as tv_infer
            from tiny_voca_ar import arabic_frontend as af
            from tiny_voca_ar import text as tv_text

            session = tv_infer.get_session("fp32")
        else:
            pkg_name = "tiny_voca_ar_hf"
            if pkg_name not in sys.modules:
                pkg = types.ModuleType(pkg_name)
                pkg.__path__ = [str(TINY_VOCA_DIR / "code")]
                sys.modules[pkg_name] = pkg
            af = importlib.import_module(f"{pkg_name}.arabic_frontend")
            tv_text = importlib.import_module(f"{pkg_name}.text")
            meta = json.loads((TINY_VOCA_DIR / "onnx" / "model.json").read_text(encoding="utf-8"))
            tv_infer = types.SimpleNamespace(
                VOICE_MAP={v: i for i, v in enumerate(meta["voices"])}
            )
            import onnxruntime as ort

            session = ort.InferenceSession(
                str(TINY_VOCA_DIR / "onnx" / "model.onnx"),
                providers=["CPUExecutionProvider"],
            )

        diacritizer = Diacritizer()
        _ENGINES["ar"] = (tv_infer, af, tv_text, session, diacritizer)
    return _ENGINES["ar"]


def _has_sufficient_harakat(text: str) -> bool:
    letters = len(re.findall(r"[\u0621-\u064A]", text))
    if letters < 4:
        return True
    marks = len(re.findall(r"[\u064B-\u065F\u0670]", text))
    return (marks / letters) >= 0.45


def _load_ar_harakat_overrides() -> list[tuple[str, str]]:
    pairs: list[tuple[str, str]] = [
        (r"لِمُلْفِ", "لِمَلَفِّ"),
        (r"مِلَفّ", "مَلَفّ"),
        (r"(?<![\u0621-\u064A])ملف(?![\u0621-\u064A])", "مَلَفّ"),
    ]
    raw = os.environ.get("VOICE_AR_HARAKAT_OVERRIDES", "").strip()
    if raw:
        try:
            custom = json.loads(raw)
            if isinstance(custom, dict):
                for pat, rep in custom.items():
                    pairs.append((str(pat), str(rep)))
        except Exception:
            pass
    return pairs


def _lock_arabic_harakat(text: str) -> str:
    for pat, rep in _load_ar_harakat_overrides():
        text = re.sub(pat, rep, text)
    return text


def synth_tr(text: str) -> tuple[np.ndarray, int]:
    tts = _get_tr_engine()
    speed = 1.03 if re.search(r"\d", text) else (1.15 if text.rstrip().endswith(("?", "!")) else 1.11)
    speech = tts.say(text, eq=False, steps=8, cfg=1.7, speed=speed)
    return np.asarray(speech.audio, dtype=np.float32).flatten(), int(speech.sample_rate)


def synth_en(text: str) -> tuple[np.ndarray, int]:
    tts, style = _get_en_engine()
    wav, _ = tts.synthesize(text, voice_style=style, lang="en", speed=1.05)
    return np.asarray(wav, dtype=np.float32).flatten(), int(tts.sample_rate)


def synth_ar(text: str) -> tuple[np.ndarray, int]:
    tv_infer, af, tv_text, session, diacritizer = _get_ar_engine()
    if not _has_sufficient_harakat(text):
        text = diacritizer.diacritize(text)
    text = _lock_arabic_harakat(text)

    voice_idx = tv_infer.VOICE_MAP["am6"]
    parts = af.split_phrases(text)
    chunks = []
    one = lambda v: np.array([v], dtype=np.float32)

    for phrase, punct in parts:
        chunk_text = f"{phrase}{punct}" if punct else phrase
        res = af.phonemize(chunk_text, diacritized=[phrase])
        symbols, stress = [], []
        for x in res.phones:
            if x.p == "^":
                s = tv_text.BOS
            elif x.p == "$":
                s = tv_text.EOS
            elif x.p == " ":
                s = tv_text.SP
            elif x.word < 0:
                s = tv_text._PUNCT_MAP.get(x.p, ",")
            else:
                s = x.p
            if s in tv_text.PUNCTUATION and symbols and symbols[-1] in tv_text.PUNCTUATION:
                continue
            if s in tv_text.PUNCTUATION and symbols and symbols[-1] == tv_text.SP:
                symbols.pop()
                stress.pop()
            symbols.append(s)
            stress.append(x.stress)

        ids = [tv_text.SYMBOL_TO_ID[s] for s in symbols]
        audio, _ = session.run(
            None,
            {
                "tokens": np.array([ids], dtype=np.int64),
                "stress": np.array([stress], dtype=np.int64),
                "voice": np.array([voice_idx], dtype=np.int64),
                "speed": one(1.08),
                "pitch_shift": one(0.0),
                "pitch_range": one(1.0),
            },
        )
        chunks.append(audio.squeeze())

    combined = np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.float32)
    return combined.astype(np.float32), 24000


class SynthesizeRequest(BaseModel):
    text: str
    lang: str = "en"


def _synthesize_cached(text: str, lang: str) -> bytes:
    key = (lang, text)
    if key in _WAV_CACHE:
        _WAV_CACHE.move_to_end(key)
        return _WAV_CACHE[key]

    with _LANG_LOCKS[lang]:
        if key in _WAV_CACHE:
            _WAV_CACHE.move_to_end(key)
            return _WAV_CACHE[key]
        if lang == "tr":
            raw, sr = synth_tr(text)
        elif lang == "ar":
            raw, sr = synth_ar(text)
        else:
            raw, sr = synth_en(text)

    polished = apply_kombinasyon_b(raw, sr)
    buf = io.BytesIO()
    sf.write(buf, polished, sr, format="WAV")
    wav_bytes = buf.getvalue()

    _WAV_CACHE[key] = wav_bytes
    if len(_WAV_CACHE) > MAX_WAV_CACHE:
        _WAV_CACHE.popitem(last=False)
    return wav_bytes


@app.get("/health")
def health():
    return {
        "ok": True,
        "version": app.version,
        "enabled_langs": list(ENABLED_LANGS),
        "loaded_engines": list(_ENGINES.keys()),
        "cached_clips": len(_WAV_CACHE),
    }


@app.post("/synthesize")
def synthesize(req: SynthesizeRequest, authorization: str | None = Header(default=None)):
    if _TTS_API_KEY:
        expected = f"Bearer {_TTS_API_KEY}"
        if not authorization or not secrets.compare_digest(authorization.strip(), expected):
            raise HTTPException(status_code=401, detail="Unauthorized")
    text = (req.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Empty text")
    lang = (req.lang or "en").strip().lower()
    if lang not in ENABLED_LANGS:
        raise HTTPException(
            status_code=400,
            detail=f"Language '{lang}' is not enabled. Enabled: {', '.join(ENABLED_LANGS)}",
        )
    wav_bytes = _synthesize_cached(text, lang)
    return Response(content=wav_bytes, media_type="audio/wav")


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT") or os.environ.get("VOICE_TTS_PORT") or "8002")
    host = os.environ.get("VOICE_TTS_HOST") or ("0.0.0.0" if os.environ.get("PORT") else "127.0.0.1")
    uvicorn.run(app, host=host, port=port)
