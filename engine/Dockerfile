# Percepta engine: FastAPI scoring + Whisper/EasyOCR extraction.
# Works on Hugging Face Spaces (port 7860, user 1000) and on Railway (PORT, HOST).
FROM python:3.11-slim

ARG WHISPER_MODEL=small
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 \
 && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    WHISPER_MODEL=${WHISPER_MODEL} \
    XDG_CACHE_HOME=/home/user/.cache \
    EASYOCR_MODULE_PATH=/home/user/.EasyOCR
WORKDIR /home/user/app

# Heavy, rarely changing layers first so code edits rebuild in about a minute.
RUN pip install --user --index-url https://download.pytorch.org/whl/cpu torch torchvision
COPY --chown=user pyproject.toml ./
RUN mkdir -p src/percepta && touch src/percepta/__init__.py \
 && pip install --user ".[media]" \
 && pip uninstall -y percepta-trend-engine
RUN python -c "import whisper, os; whisper.load_model(os.environ['WHISPER_MODEL'])" \
 && python -c "import easyocr; easyocr.Reader(['en','tl'], gpu=False, verbose=False)"

COPY --chown=user src ./src
RUN pip install --user --no-deps .

EXPOSE 7860
CMD ["sh", "-c", "uvicorn percepta.api:app --host ${HOST:-0.0.0.0} --port ${PORT:-7860}"]
