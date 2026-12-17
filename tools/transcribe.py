"""Speech to words, on this PC, with faster-whisper. Nothing is sent anywhere.

    python transcribe.py <sound file> <out.json> [--model small] [--language en]

Writes {"schema": "freethecam.words/1", "model": ..., "words": [{"text", "start", "end"}]}, seconds in the recording.
Prints `progress <0..1>` lines while it works. The model is downloaded once, the first time, to the Hugging Face cache.
"""

import argparse
import json
import os
import sys


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("out")
    ap.add_argument("--model", default="small")
    ap.add_argument("--language", default=None)
    ap.add_argument("--ffmpeg", default="ffmpeg")
    a = ap.parse_args()

    # The sound is read with ffmpeg, 16 kHz mono, so no other decoder has to match faster-whisper's version.
    import subprocess
    import numpy as np

    pcm = subprocess.run([a.ffmpeg, "-nostdin", "-v", "error", "-i", a.audio, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
                         capture_output=True, check=False)
    if pcm.returncode != 0:
        print(f"error could not read the sound: {pcm.stderr.decode(errors='replace')[-300:]}", flush=True)
        return 1
    audio = np.frombuffer(pcm.stdout, dtype=np.int16).astype(np.float32) / 32768.0

    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print("error faster-whisper is not installed. Run: pip install faster-whisper", flush=True)
        return 2

    model = None
    for device, compute in (("cuda", "float16"), ("cpu", "int8")):
        try:
            model = WhisperModel(a.model, device=device, compute_type=compute)
            segments, info = model.transcribe(audio, language=a.language, word_timestamps=True, vad_filter=False)
            print(f"device {device}", flush=True)
            words = []
            for seg in segments:
                for w in seg.words or []:
                    text = w.word.strip()
                    if text:
                        words.append({"text": text, "start": round(w.start, 3), "end": round(w.end, 3)})
                if info.duration:
                    print(f"progress {min(1.0, seg.end / info.duration):.3f}", flush=True)
            break
        except Exception as e:  # no GPU, or its libraries are missing: the CPU does it
            if device == "cpu":
                print(f"error {e}", flush=True)
                return 1
            model = None

    temp = a.out + ".part"
    with open(temp, "w", encoding="utf-8") as f:
        json.dump({"schema": "freethecam.words/1", "model": a.model, "language": info.language, "words": words}, f)
    os.replace(temp, a.out)
    print("progress 1", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
