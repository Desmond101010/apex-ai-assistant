import argparse
import sys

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


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Kokoro speech audio for APEX.")
    parser.add_argument("--model", required=True)
    parser.add_argument("--voices", required=True)
    parser.add_argument("--voice", default="bm_george")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--lang", default="en-gb")
    parser.add_argument("--output", required=True)
    parser.add_argument("text")
    args = parser.parse_args()

    text = args.text.strip()
    if not text:
        raise ValueError("Speech text was empty.")

    kokoro = Kokoro(args.model, args.voices)
    samples, sample_rate = kokoro.create(
        text,
        voice=args.voice,
        speed=args.speed,
        lang=args.lang,
    )
    sf.write(args.output, samples, sample_rate)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
