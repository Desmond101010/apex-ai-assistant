import json
import os
import sys

from faster_whisper import WhisperModel


def main():
    if len(sys.argv) == 2 and sys.argv[1] == "--server":
        run_server()
        return
    if len(sys.argv) != 2:
        raise SystemExit("Audio file path is required")

    model_name = os.environ.get("PRIME_WHISPER_MODEL", "tiny.en")
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    segments, _info = model.transcribe(sys.argv[1], beam_size=5, vad_filter=True)
    text = " ".join(segment.text.strip() for segment in segments).strip()
    print(json.dumps({"text": text}))


def run_server():
    model_name = os.environ.get("PRIME_WHISPER_MODEL", "tiny.en")
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    for line in sys.stdin:
        audio_path = line.strip()
        if not audio_path:
            continue
        segments, _info = model.transcribe(audio_path, beam_size=1, vad_filter=True)
        text = " ".join(segment.text.strip() for segment in segments).strip()
        print(json.dumps({"text": text}), flush=True)


if __name__ == "__main__":
    main()
