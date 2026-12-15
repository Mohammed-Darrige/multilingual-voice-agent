FROM python:3.12-slim

ARG VOICE_TTS_ENABLED_LANGS=en
ENV VOICE_TTS_ENABLED_LANGS=${VOICE_TTS_ENABLED_LANGS}
ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1
ENV HF_HOME=/opt/models/huggingface
ENV TINY_VOCA_AR_DIR=/opt/models/tiny_voca_ar
ENV VOICE_TTS_HOST=0.0.0.0
ENV PORT=8002

RUN apt-get update && apt-get install -y --no-install-recommends \
    libsndfile1 \
    gcc \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements-*.txt ./

RUN pip install --no-cache-dir -r requirements-base.txt \
    && case ",${VOICE_TTS_ENABLED_LANGS}," in *",tr,"*) pip install --no-cache-dir -r requirements-tr.txt ;; esac \
    && case ",${VOICE_TTS_ENABLED_LANGS}," in *",en,"*) pip install --no-cache-dir -r requirements-en.txt ;; esac \
    && case ",${VOICE_TTS_ENABLED_LANGS}," in *",ar,"*) pip install --no-cache-dir -r requirements-ar.txt ;; esac

COPY voice_tts_server.py ./

RUN useradd --create-home --shell /bin/bash appuser \
    && mkdir -p /opt/models \
    && chown -R appuser:appuser /app /opt/models

USER appuser
EXPOSE 8002

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8002/health || exit 1

CMD ["python", "voice_tts_server.py"]
