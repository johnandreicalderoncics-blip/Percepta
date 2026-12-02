"""Measure where engine time goes: ffmpeg probe vs Whisper vs EasyOCR.

Run inside the engine container, with the models already warm, so this
reports steady-state inference cost rather than first-request model loading:

    docker cp deploy/measure-extract.py percepta-engine:/tmp/
    docker exec percepta-engine python /tmp/measure-extract.py /tmp/sample.mp4
"""

import pathlib
import sys
import tempfile
import time

from percepta import extract


def main(video_path: str) -> None:
    data = pathlib.Path(video_path).read_bytes()
    print(f"input    : {len(data) / 1_000_000:.1f} MB")
    print(f"settings : OCR_MAX_FRAMES={extract.MAX_FRAMES} "
          f"FRAME_INTERVAL={extract.FRAME_INTERVAL_SECONDS}s")
    print()

    with tempfile.TemporaryDirectory() as tmp:
        workdir = pathlib.Path(tmp)
        video = workdir / "clip.mp4"
        video.write_bytes(data)

        start = time.time()
        duration = extract.probe_duration(video)
        probe_s = time.time() - start
        print(f"probe    : {probe_s:6.1f}s   (video is {duration:.1f}s long)")

        start = time.time()
        transcript = extract.transcribe(video, workdir)
        whisper_s = time.time() - start
        print(f"whisper  : {whisper_s:6.1f}s   ({len(transcript)} chars)")

        start = time.time()
        onscreen = extract.read_onscreen_text(video, workdir)
        ocr_s = time.time() - start
        frames = len(list(workdir.glob("frame_*.jpg")))
        print(f"easyocr  : {ocr_s:6.1f}s   ({len(onscreen)} chars, {frames} frames)")

        total = probe_s + whisper_s + ocr_s
        print()
        print(f"total    : {total:6.1f}s")
        if total > 0:
            print(f"  whisper {whisper_s / total * 100:4.1f}%  "
                  f"easyocr {ocr_s / total * 100:4.1f}%")
        if frames:
            print(f"  per frame: {ocr_s / frames:.1f}s")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/sample.mp4")
