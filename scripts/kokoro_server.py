import argparse
import io
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numba
import numba.core.decorators
import soundfile as sf

_original_jit = numba.jit
_original_njit = numba.njit
_original_vectorize = numba.vectorize
_original_guvectorize = numba.guvectorize


def _disable_numba_cache(decorator):
    def wrapped(*args, **kwargs):
        kwargs["cache"] = False
        return decorator(*args, **kwargs)

    return wrapped


numba.jit = _disable_numba_cache(_original_jit)
numba.njit = _disable_numba_cache(_original_njit)
numba.vectorize = _disable_numba_cache(_original_vectorize)
numba.guvectorize = _disable_numba_cache(_original_guvectorize)
numba.core.decorators.jit = numba.jit
numba.core.decorators.njit = numba.njit
numba.core.decorators.vectorize = numba.vectorize
numba.core.decorators.guvectorize = numba.guvectorize

from kokoro_onnx import Kokoro


VOICES = [
    "af_alloy", "af_aoede", "af_bella", "af_heart", "af_jessica", "af_kore",
    "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky", "am_adam",
    "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx",
    "am_puck", "am_santa", "bf_alice", "bf_emma", "bf_isabella", "bf_lily",
    "bm_daniel", "bm_fable", "bm_george", "bm_lewis", "ef_dora", "em_alex",
    "em_santa", "ff_siwis", "hf_alpha", "hf_beta", "hm_omega", "hm_psi",
    "if_sara", "im_nicola", "jf_alpha", "jf_gongitsune", "jf_nezumi",
    "jf_tebukuro", "jm_kumo", "pf_dora", "pm_alex", "pm_santa", "zf_xiaobei",
    "zf_xiaoni", "zf_xiaoxiao", "zf_xiaoyi",
]


def language_for_voice(voice, fallback):
    voice = str(voice or "").lower()
    if voice.startswith("b"):
        return "en-gb"
    if voice.startswith("a"):
        return "en-us"
    return fallback or "en-gb"


def make_handler(kokoro):
    class KokoroHandler(BaseHTTPRequestHandler):
        server_version = "APEXKokoro/1.0"

        def do_GET(self):
            if self.path == "/health":
                return self.send_json({"status": "ok"})
            if self.path == "/voices":
                return self.send_json({"data": VOICES})
            self.send_error(404)

        def do_POST(self):
            if self.path not in ["/tts", "/v1/audio/speech"]:
                return self.send_error(404)

            try:
                length = min(int(self.headers.get("content-length", "0")), 50000)
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                text = str(body.get("text") or body.get("input") or "").strip()
                voice = str(body.get("voice") or "bm_george").strip()
                speed = float(body.get("speed") or 1)
                lang = language_for_voice(voice, str(body.get("lang") or "en-gb").lower())
                if not text:
                    raise ValueError("Speech text was empty.")
                if voice not in VOICES:
                    raise ValueError(f"Unknown Kokoro voice: {voice}")

                samples, sample_rate = kokoro.create(text[:4000], voice=voice, speed=speed, lang=lang)
                output = io.BytesIO()
                sf.write(output, samples, sample_rate, format="WAV")
                audio = output.getvalue()
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(audio)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(audio)
            except Exception as error:
                self.send_json({"error": {"message": str(error)}}, status=503)

        def send_json(self, data, status=200):
            payload = json.dumps(data).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *_args):
            return

    return KokoroHandler


def main():
    parser = argparse.ArgumentParser(description="APEX local Kokoro TTS server.")
    parser.add_argument("--model", required=True)
    parser.add_argument("--voices", required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8880)
    args = parser.parse_args()

    kokoro = Kokoro(args.model, args.voices)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(kokoro))
    print(f"APEX Kokoro TTS listening on http://{args.host}:{args.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
