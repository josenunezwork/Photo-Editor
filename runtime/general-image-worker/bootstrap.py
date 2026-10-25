"""Fixed entrypoint for one general-image experiment inside the OCI boundary."""
from __future__ import annotations

import base64
import contextlib
import io
import json
import sys
from typing import Any

import numpy as np

MAX_PROGRAM_CHARS = 32_768
MAX_PIXELS = 4_194_304

def refuse(message: str) -> None:
    raise ValueError(message)

def decode_pixels(value: Any) -> np.ndarray:
    if not isinstance(value, dict): refuse("asset must be an object")
    width, height, raw = value.get("width"), value.get("height"), value.get("rgbaBase64")
    if not isinstance(width, int) or not isinstance(height, int): refuse("asset dimensions are invalid")
    if width < 1 or height < 1 or width * height > MAX_PIXELS: refuse("asset dimensions exceed the worker limit")
    if not isinstance(raw, str): refuse("asset pixels are missing")
    try: decoded = base64.b64decode(raw, validate=True)
    except Exception as error: raise ValueError("asset pixels are not base64") from error
    if len(decoded) != width * height * 4: refuse("asset pixel length is invalid")
    pixels = np.frombuffer(decoded, dtype=np.uint8).copy().reshape((height, width, 4))
    pixels.setflags(write=False)
    return pixels

def encode_result(value: Any, source: np.ndarray) -> dict[str, Any]:
    if not isinstance(value, dict): refuse("edit must return an object")
    pixels, summary, measurements = value.get("pixels"), value.get("summary"), value.get("measurements")
    if not isinstance(pixels, np.ndarray) or pixels.dtype != np.uint8 or pixels.ndim != 3: refuse("edit pixels must be a uint8 image")
    if pixels.shape != source.shape: refuse("edit pixels must match source dimensions")
    if not isinstance(summary, str) or len(summary) > 4_000: refuse("edit summary is invalid")
    if not isinstance(measurements, dict) or len(measurements) > 32: refuse("edit measurements are invalid")
    checked: dict[str, float] = {}
    for key, number in measurements.items():
        if not isinstance(key, str) or len(key) > 96: refuse("edit measurement key is invalid")
        if not isinstance(number, (int, float)) or isinstance(number, bool) or not np.isfinite(number): refuse("edit measurement value is invalid")
        checked[key] = float(number)
    return {"pixels": {"width": int(pixels.shape[1]), "height": int(pixels.shape[0]), "rgbaBase64": base64.b64encode(np.ascontiguousarray(pixels).tobytes()).decode("ascii")}, "summary": summary, "measurements": checked}

def main() -> None:
    request = json.load(sys.stdin)
    if not isinstance(request, dict): refuse("request must be an object")
    program, assets = request.get("program"), request.get("assets")
    if not isinstance(program, str) or not program or len(program) > MAX_PROGRAM_CHARS: refuse("program is invalid")
    if not isinstance(assets, list) or not assets: refuse("assets are invalid")
    images: dict[str, np.ndarray] = {}
    for asset in assets:
        if not isinstance(asset, dict) or not isinstance(asset.get("id"), str): refuse("asset id is invalid")
        asset_id = asset["id"]
        if asset_id in images: refuse("asset ids must be unique")
        images[asset_id] = decode_pixels(asset)
    source = images.get("source")
    if source is None: refuse("source asset is required")
    namespace: dict[str, Any] = {"__builtins__": __builtins__, "np": np}
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        exec(compile(program, "<general-image-program>", "exec"), namespace, namespace)
        edit = namespace.get("edit")
        if not callable(edit): refuse("program must define edit(images, context)")
        result = edit(images, {"sourceAssetId": "source"})
    json.dump(encode_result(result, source), sys.stdout, separators=(",", ":"))

if __name__ == "__main__":
    try: main()
    except Exception as error:
        json.dump({"error": "experiment-refused", "detail": str(error)[:512]}, sys.stdout, separators=(",", ":"))
        sys.exit(1)
