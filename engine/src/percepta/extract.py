from __future__ import annotations

import logging
import os
import subprocess
import tempfile
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

logger = logging.getLogger("percepta.extract")

ALLOWED_SUFFIXES = {".mp4", ".mov", ".webm", ".m4v"}
FRAME_INTERVAL_SECONDS = float(os.environ.get("OCR_FRAME_INTERVAL_SECONDS", "2"))
MAX_FRAMES = int(os.environ.get("OCR_MAX_FRAMES", "30"))
FRAME_WIDTH = int(os.environ.get("OCR_FRAME_WIDTH", "360"))


class ExtractionError(RuntimeError):
    pass


@dataclass(frozen=True)
class ExtractedText:
    transcript: str
    onscreen_text: str
    duration_seconds: float | None


@lru_cache(maxsize=1)
def _whisper_model():
    import whisper

    name = os.environ.get("WHISPER_MODEL", "small")
    logger.info("Loading Whisper model %s", name)
    return whisper.load_model(name)


@lru_cache(maxsize=1)
def _ocr_reader():
    import easyocr


    return easyocr.Reader(["en", "tl"], gpu=False, verbose=False)


def _run(cmd: list[str]) -> subprocess.CompletedProcess[bytes]:
    result = subprocess.run(cmd, capture_output=True, timeout=300, check=False)
    if result.returncode != 0:
        raise ExtractionError(result.stderr.decode(errors="ignore")[-500:] or "ffmpeg failed")
    return result


def probe_duration(video: Path) -> float | None:
    try:
        out = _run([
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", str(video),
        ]).stdout.decode().strip()
        return float(out)
    except (ExtractionError, ValueError):
        return None


def transcribe(video: Path, workdir: Path) -> str:
    audio = workdir / "audio.wav"
    try:
        _run(["ffmpeg", "-y", "-i", str(video), "-vn", "-ac", "1", "-ar", "16000", str(audio)])
    except ExtractionError:
        return ""

    result = _whisper_model().transcribe(str(audio), fp16=False)
    return str(result.get("text", "")).strip()


def read_onscreen_text(video: Path, workdir: Path) -> str:
    pattern = workdir / "frame_%03d.jpg"
    _run([
        "ffmpeg", "-y", "-i", str(video), "-vf",
        f"fps=1/{FRAME_INTERVAL_SECONDS},scale={FRAME_WIDTH}:-2",
        "-frames:v", str(MAX_FRAMES), str(pattern),
    ])
    reader = _ocr_reader()
    seen: list[str] = []
    for frame in sorted(workdir.glob("frame_*.jpg")):
        for line in reader.readtext(str(frame), detail=0, paragraph=True):
            text = str(line).strip()
            if text and text.lower() not in {s.lower() for s in seen}:
                seen.append(text)
    return "\n".join(seen)


def extract_text(video_bytes: bytes, filename: str) -> ExtractedText:
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_SUFFIXES:
        raise ExtractionError(f"Unsupported video type {suffix or '(none)'}")


    with tempfile.TemporaryDirectory(prefix="percepta-") as tmp:
        workdir = Path(tmp)
        video = workdir / f"upload{suffix}"
        video.write_bytes(video_bytes)
        duration = probe_duration(video)
        if duration is None:
            raise ExtractionError("The file could not be read as a video")
        return ExtractedText(
            transcript=transcribe(video, workdir),
            onscreen_text=read_onscreen_text(video, workdir),
            duration_seconds=duration,
        )
