"""Compare EasyOCR cost and output across frame-count and resolution settings.

EasyOCR dominates engine runtime (84% in the first Sydney measurement), so the
question is how far frames and resolution can be cut before extracted text
degrades. Run inside the engine container with the models already warm:

    docker cp deploy/measure-ocr-configs.py percepta-engine:/tmp/
    docker exec percepta-engine python /tmp/measure-ocr-configs.py /tmp/sample.mp4
"""

import pathlib
import subprocess
import sys
import tempfile
import time

from percepta import extract

# (label, seconds between frames, max frames, scale width)
CONFIGS = [
    ("baseline  30f @720", 2.0, 30, 720),
    ("same count @480   ", 2.0, 30, 480),
    ("same count @360   ", 2.0, 30, 360),
]


def run_config(video: pathlib.Path, interval: float, max_frames: int, width: int):
    with tempfile.TemporaryDirectory() as tmp:
        workdir = pathlib.Path(tmp)
        pattern = workdir / "frame_%03d.jpg"
        subprocess.run(
            [
                "ffmpeg", "-y", "-i", str(video),
                "-vf", f"fps=1/{interval},scale={width}:-2",
                "-frames:v", str(max_frames), str(pattern),
            ],
            capture_output=True,
            check=True,
        )
        frames = sorted(workdir.glob("frame_*.jpg"))
        reader = extract._ocr_reader()

        start = time.time()
        seen: list[str] = []
        for frame in frames:
            for line in reader.readtext(str(frame), detail=0, paragraph=True):
                text = str(line).strip()
                if text and text.lower() not in {s.lower() for s in seen}:
                    seen.append(text)
        elapsed = time.time() - start
        return elapsed, len(frames), "\n".join(seen)


def tokens(text: str) -> set[str]:
    return {w.lower() for w in text.split() if len(w) > 2}


def main(video_path: str) -> None:
    video = pathlib.Path(video_path)
    baseline_tokens: set[str] | None = None

    print(f"{'config':20} {'time':>8} {'frames':>7} {'s/frame':>8} "
          f"{'chars':>7} {'kept':>6}")
    print("-" * 62)

    for label, interval, max_frames, width in CONFIGS:
        elapsed, frame_count, text = run_config(video, interval, max_frames, width)
        found = tokens(text)
        if baseline_tokens is None:
            baseline_tokens = found
            kept = "—"
        else:
            overlap = len(found & baseline_tokens) / max(len(baseline_tokens), 1)
            kept = f"{overlap * 100:.0f}%"
        per_frame = elapsed / frame_count if frame_count else 0
        print(f"{label:20} {elapsed:7.1f}s {frame_count:7d} {per_frame:7.1f}s "
              f"{len(text):7d} {kept:>6}")
        print("    " + "-" * 56)
        for line in text.split("\n")[:12]:
            print(f"    | {line[:70]}")
        print("    " + "-" * 56)

    print()
    print("'kept' is the share of baseline words still recovered. Whisper adds")
    print("~48s on top of each of these, so total check time is OCR + ~49s.")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/sample.mp4")
