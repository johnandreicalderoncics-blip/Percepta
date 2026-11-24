# Percepta engine: FastAPI scoring + Whisper/EasyOCR extraction.
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    WHISPER_MODEL=small XDG_CACHE_HOME=/models
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# CPU-only torch keeps the image around 2 GB instead of 6+ GB.
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch torchvision
COPY pyproject.toml ./
COPY src ./src
RUN pip install ".[media]"

# Download model weights at build time so the first request is not slow.
RUN python -c "import whisper, os; whisper.load_model(os.environ['WHISPER_MODEL'])" \
 && python -c "import easyocr; easyocr.Reader(['en','tl'], gpu=False, verbose=False)"

CMD ["sh", "-c", "uvicorn percepta.api:app --host 0.0.0.0 --port ${PORT:-8000}"]
