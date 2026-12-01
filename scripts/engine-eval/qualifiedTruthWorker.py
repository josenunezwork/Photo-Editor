"""Score an in-memory qualification pair. The caller owns private input and reporting."""

from base64 import b64decode
from io import BytesIO
import json
import sys

from PIL import Image

from independentTruthBank import Pair
from truthRevisionReport import measure, worker, worker_sources


def raster(encoded):
    with Image.open(BytesIO(b64decode(encoded, validate=True))) as image:
        if image.width * image.height > 24_000_000:
            raise ValueError("Qualification raster exceeds the limit.")
        return image.convert("RGB")


def main():
    case = json.load(sys.stdin)
    clean = raster(case["clean"])
    marked = raster(case["marked"])
    left, top, right, bottom = case["box"]
    width, height = marked.size
    if clean.size != marked.size or right > width or bottom > height:
        raise ValueError("Incompatible truth and marked rasters.")
    box = (left, top, right, bottom)
    context = (max(0, left - 64), max(0, top - 64), min(width, right + 64), min(height, bottom + 64))
    if (context[2] - context[0]) * (context[3] - context[1]) > 4_000_000:
        raise ValueError("Qualification region exceeds the worker limit.")
    size = (right - left, bottom - top)
    empty = Image.new("L", size)
    pair = Pair("", clean, marked, empty, empty, context, box, Image.new("L", size, 255), empty, {})
    baseline, candidate = (worker_sources(case[key]) for key in ("base", "revision"))
    before = measure(pair, worker(baseline))
    after = before if baseline == candidate else measure(pair, worker(candidate))
    keys = ("truthError", "exteriorWrites", "forbiddenWrites", "alphaWrites")
    json.dump({arm: {key: row[key] for key in keys}
               for arm, row in (("main", before), ("candidate", after))}, sys.stdout, allow_nan=False)


if __name__ == "__main__":
    main()
