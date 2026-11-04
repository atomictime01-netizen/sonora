# SONORA analysis engine for a Hugging Face Docker Space (free CPU tier: 2 vCPU, 16 GB RAM).
# The build installs the CPU-only PyTorch wheel, the Python stack and downloads the models
# (Essentia ONNX ~30 MB + LAION CLAP ~780 MB) into the image, so the running server never
# needs the network except for the optional AI-text provider (Pollinations).

FROM python:3.12-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

# Spaces run containers as uid 1000.
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1
WORKDIR /home/user/app

COPY --chown=user backend/requirements.txt backend/requirements.txt
RUN pip install --user torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu \
    && pip install --user -r backend/requirements.txt

COPY --chown=user backend backend
RUN cd backend && HF_HUB_OFFLINE=0 python scripts/download_models.py

# Public multi-visitor mode: per-browser privacy, no shared library, audio deleted ~15 min
# after analysis, results expire after 6 h (each visitor's browser keeps its own library).
ENV SONORA_HOST=0.0.0.0 \
    SONORA_PORT=7860 \
    SONORA_PUBLIC=true \
    SONORA_TRUST_PROXY=true \
    SONORA_DATA_DIR=/tmp/sonora-data \
    SONORA_EPHEMERAL_TTL_MINUTES=360 \
    SONORA_AUDIO_RETENTION_MINUTES=15 \
    SONORA_UPLOADS_PER_HOUR=20 \
    SONORA_ASKS_PER_HOUR=120 \
    SONORA_MAX_ACTIVE_PER_CLIENT=2 \
    SONORA_MAX_DURATION_S=600 \
    SONORA_MAX_UPLOAD_MB=100 \
    SONORA_THREADS=2 \
    SONORA_LLM_PROVIDER=pollinations \
    SONORA_CORS_ORIGINS=http://localhost:3000 \
    SONORA_CORS_ORIGIN_REGEX=https://sonora[a-z0-9-]*[.]vercel[.]app

EXPOSE 7860
CMD ["python", "-m", "uvicorn", "sonora.main:app", "--app-dir", "backend", "--host", "0.0.0.0", "--port", "7860", "--proxy-headers", "--forwarded-allow-ips", "*"]
