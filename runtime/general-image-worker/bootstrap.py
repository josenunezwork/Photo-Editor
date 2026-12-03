"""Fixed entrypoint for one general-image experiment inside the OCI boundary."""
from __future__ import annotations

import base64
import contextlib
import io
import json
import math
from pathlib import Path
import re
import struct
import sys
from typing import Any

import numpy as np

MAX_PROGRAM_CHARS = 32_768
MAX_PIXELS = 4_194_304
MAX_FRAME_HEADER = 192 * 1024
KEY = re.compile(r"^[a-zA-Z0-9 _-]{1,80}$")
EXCEPTION_CLASSES = {"SyntaxError", "ImportError", "ModuleNotFoundError", "NameError", "TypeError", "ValueError", "IndexError", "KeyError", "MemoryError", "OverflowError", "AttributeError"}


def refuse(message: str) -> None:
    raise ValueError(message)


def exception_class(error: Exception) -> str:
    name = type(error).__name__
    return name if name in EXCEPTION_CLASSES else "other"


def program_line(error: Exception, program: str) -> int | None:
    maximum = program.count("\n") + 1
    if isinstance(error, SyntaxError) and isinstance(error.lineno, int) and 0 < error.lineno <= maximum:
        return error.lineno
    cursor = error.__traceback__
    while cursor is not None:
        if cursor.tb_frame.f_code.co_filename == "<general-image-program>" and 0 < cursor.tb_lineno <= maximum:
            return cursor.tb_lineno
        cursor = cursor.tb_next
    return None


def diagnostic(error: Exception, stage: str, program: str) -> dict[str, Any]:
    code = "program-error"
    if stage == "compile" and isinstance(error, SyntaxError):
        code = "syntax-error"
    elif isinstance(error, (ImportError, ModuleNotFoundError)):
        code = "import-unavailable"
    elif isinstance(error, MemoryError):
        code = "resource-limit"
    elif stage == "result":
        code = "invalid-result"
    elif isinstance(error, AttributeError):
        code = "attribute-unavailable"
    return {"kind": "refused", "diagnostic": {"stage": stage, "code": code, "exceptionClass": exception_class(error), "programLine": program_line(error, program)}}


def decode_pixels(value: Any) -> np.ndarray:
    if not isinstance(value, dict): refuse("asset must be an object")
    width, height, raw = value.get("width"), value.get("height"), value.get("rgbaBase64")
    if not isinstance(width, int) or not isinstance(height, int): refuse("asset dimensions are invalid")
    if width < 1 or height < 1 or width * height > MAX_PIXELS: refuse("asset dimensions exceed the worker limit")
    if isinstance(raw, bytearray):
        decoded = raw
    elif isinstance(raw, str):
        try: decoded = base64.b64decode(raw, validate=True)
        except Exception as error: raise ValueError("asset pixels are not base64") from error
    else:
        refuse("asset pixels are missing")
    if len(decoded) != width * height * 4: refuse("asset pixel length is invalid")
    pixels = np.frombuffer(decoded, dtype=np.uint8)
    if isinstance(raw, str):
        pixels = pixels.copy()
    pixels = pixels.reshape((height, width, 4))
    pixels.setflags(write=False)
    return pixels


def constant_mask(source: np.ndarray, alpha: int) -> np.ndarray:
    # A source-grid view needs no extra decoded raster or transport bytes.
    return np.broadcast_to(np.array([0, 0, 0, alpha], dtype=np.uint8), source.shape)


def report(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict): refuse("edit must return an object")
    summary, measurements = value.get("summary"), value.get("measurements")
    if not isinstance(summary, str) or not summary.strip() or len(summary) > 4_000: refuse("edit summary is invalid")
    if not isinstance(measurements, dict) or len(measurements) > 32: refuse("edit measurements are invalid")
    checked: dict[str, float] = {}
    for key, number in measurements.items():
        if not isinstance(key, str) or not KEY.fullmatch(key): refuse("edit measurement key is invalid")
        if not isinstance(number, (int, float)) or isinstance(number, bool) or not math.isfinite(number) or abs(number) > 1e12: refuse("edit measurement value is invalid")
        checked[key] = float(number)
    return {"summary": summary, "measurements": checked}


def outcome(value: Any, source: np.ndarray) -> dict[str, Any]:
    if not isinstance(value, dict): refuse("edit must return an object")
    kind = value.get("kind")
    if kind == "observation":
        if set(value) != {"kind", "summary", "measurements"}: refuse("observation result is invalid")
        return {"kind": "observation", "report": report(value)}
    if kind is None:
        if set(value) != {"pixels", "summary", "measurements"}: refuse("candidate result is invalid")
    elif kind == "candidate":
        if set(value) != {"kind", "pixels", "summary", "measurements"}: refuse("candidate result is invalid")
    else:
        refuse("result kind is invalid")
    checked_report = report(value)
    pixels = value.get("pixels")
    if not isinstance(pixels, np.ndarray) or pixels.dtype != np.uint8 or pixels.ndim != 3: refuse("edit pixels must be a uint8 image")
    if pixels.shape != source.shape: refuse("edit pixels must match source dimensions")
    encoded = {"width": int(pixels.shape[1]), "height": int(pixels.shape[0]), "rgbaBase64": base64.b64encode(np.ascontiguousarray(pixels).tobytes()).decode("ascii")}
    return {"kind": "candidate", "pixels": encoded, "report": checked_report}


def main(request: Any = None) -> dict[str, Any]:
    if request is None:
        request = json.load(sys.stdin)
    if not isinstance(request, dict): refuse("request must be an object")
    program, assets = request.get("program"), request.get("assets")
    if not isinstance(program, str) or not program or len(program) > MAX_PROGRAM_CHARS: refuse("program is invalid")
    if not isinstance(assets, list) or not assets: refuse("assets are invalid")
    images: dict[str, np.ndarray] = {}
    permission_mask = None
    for asset in assets:
        if not isinstance(asset, dict) or not isinstance(asset.get("id"), str): refuse("asset id is invalid")
        asset_id = asset["id"]
        if asset_id in images: refuse("asset ids must be unique")
        images[asset_id] = decode_pixels(asset)
        if asset.get("role") == "mask":
            if permission_mask is not None: refuse("permission mask must be unique")
            permission_mask = images[asset_id]
    source = images.get("source")
    if source is None: refuse("source asset is required")
    if permission_mask is not None and permission_mask.shape != source.shape:
        refuse("permission mask must match source dimensions")
    context: dict[str, Any] = {"sourceAssetId": "source", "openFindingBoxes": ()}
    raw_finding_boxes = request.get("openFindingBoxes")
    raw_clean_boxes = request.get("verifiedCleanBoxes")
    h, w = int(source.shape[0]), int(source.shape[1])
    if raw_clean_boxes is not None:
        if not isinstance(raw_clean_boxes, list) or len(raw_clean_boxes) > 12:
            refuse("verifiedCleanBoxes is invalid")
        clean_rects: list[tuple[int, int, int, int]] = []
        for entry in raw_clean_boxes:
            if not isinstance(entry, dict):
                refuse("verifiedCleanBoxes entry is invalid")
            bx, by, bw, bh = entry.get("x"), entry.get("y"), entry.get("width"), entry.get("height")
            if not all(isinstance(v, int) and not isinstance(v, bool) for v in (bx, by, bw, bh)):
                refuse("verifiedCleanBoxes coordinates are invalid")
            if bx < 0 or by < 0 or bw < 1 or bh < 1 or bx + bw > w or by + bh > h:
                refuse("verifiedCleanBoxes out of bounds")
            clean_rects.append((bx, by, bw, bh))
        if "verified_clean_mask" not in images and clean_rects:
            clean_arr = np.zeros((h, w, 4), dtype=np.uint8)
            for bx, by, bw, bh in clean_rects:
                ex0, ey0, ex1, ey1 = (bx + 2, by + 2, bx + bw - 2, by + bh - 2) if bw > 4 and bh > 4 else (bx, by, bx + bw, by + bh)
                clean_arr[ey0:ey1, ex0:ex1, 3] = 255
            clean_arr.setflags(write=False)
            images["verified_clean_mask"] = clean_arr
    else:
        clean_rects = []
    if raw_finding_boxes is not None:
        if not isinstance(raw_finding_boxes, list) or len(raw_finding_boxes) > 12:
            refuse("openFindingBoxes is invalid")
        validated_boxes: list[dict[str, Any]] = []
        for entry in raw_finding_boxes:
            if not isinstance(entry, dict):
                refuse("openFindingBoxes entry is invalid")
            bx, by, bw, bh = entry.get("x"), entry.get("y"), entry.get("width"), entry.get("height")
            sev, cat, org = entry.get("severity"), entry.get("category"), entry.get("origin")
            if not all(isinstance(v, int) and not isinstance(v, bool) for v in (bx, by, bw, bh)):
                refuse("openFindingBoxes coordinates are invalid")
            if bx < 0 or by < 0 or bw < 1 or bh < 1 or bx + bw > w or by + bh > h:
                refuse("openFindingBoxes out of bounds")
            if not all(isinstance(v, str) and len(v) <= 64 for v in (sev, cat, org)):
                refuse("openFindingBoxes metadata is invalid")
            validated_boxes.append({"x": bx, "y": by, "width": bw, "height": bh, "severity": sev, "category": cat, "origin": org})
        context["openFindingBoxes"] = tuple(validated_boxes)
        if "finding_mask" not in images and validated_boxes:
            fmask = np.zeros((h, w, 4), dtype=np.uint8)
            pad = 12
            for b in validated_boxes:
                x0, y0 = max(0, b["x"] - pad), max(0, b["y"] - pad)
                x1, y1 = min(w, b["x"] + b["width"] + pad), min(h, b["y"] + b["height"] + pad)
                fmask[y0:y1, x0:x1, 3] = 255
            if clean_rects:
                raw_open = np.zeros((h, w), dtype=bool)
                for b in validated_boxes:
                    raw_open[b["y"]:b["y"] + b["height"], b["x"]:b["x"] + b["width"]] = True
                for bx, by, bw, bh in clean_rects:
                    ex0, ey0, ex1, ey1 = (bx + 2, by + 2, bx + bw - 2, by + bh - 2) if bw > 4 and bh > 4 else (bx, by, bx + bw, by + bh)
                    fmask[ey0:ey1, ex0:ex1, 3] = np.where(raw_open[ey0:ey1, ex0:ex1], fmask[ey0:ey1, ex0:ex1, 3], 0)
            if permission_mask is not None:
                fmask[..., 3] = np.where(fmask[..., 3] > 0, permission_mask[..., 3], 0)
            fmask.setflags(write=False)
            images["finding_mask"] = fmask
    method_context = request.get("methodContext")
    if method_context is not None:
        if not isinstance(method_context, dict) or set(method_context) != {"parameters", "referenceBindings"}: refuse("method context is invalid")
        parameters, bindings = method_context["parameters"], method_context["referenceBindings"]
        if not isinstance(parameters, dict) or len(parameters) > 8 or not isinstance(bindings, dict) or len(bindings) > 4: refuse("method context exceeds limits")
        for name, value in parameters.items():
            if not isinstance(name, str) or not KEY.fullmatch(name): refuse("parameter name is invalid")
            if isinstance(value, bool): continue
            if isinstance(value, (int, float)) and math.isfinite(value): continue
            if isinstance(value, str) and len(value) <= 1200: continue
            refuse("parameter value is invalid")
        for name, asset_id in bindings.items():
            if not isinstance(name, str) or not KEY.fullmatch(name) or not isinstance(asset_id, str) or asset_id not in images: refuse("reference binding is invalid")
        context["parameters"] = parameters
        context["referenceBindings"] = bindings
    # The host sends the effective write mask as the mask-role asset for regional
    # and repair inputs. With no mask-role asset the host permits the full grid.
    images["mask"] = permission_mask if permission_mask is not None else constant_mask(source, 255)
    if "verified_clean_mask" not in images:
        images["verified_clean_mask"] = constant_mask(source, 0)
    namespace: dict[str, Any] = {"__builtins__": __builtins__, "np": np, "matte_foreground": __import__("matting").matte_foreground,
                                 "compose_foreground_background": __import__("compositing").compose_foreground_background,
                                 "warp_perspective_rgba": __import__("perspective").warp_perspective_rgba,
                                 "recolor_preserving_luminance": __import__("appearance").recolor_preserving_luminance}
    if Path(__file__).with_name("big-lama.safetensors").is_file():
        from lama_region import bind_inpaint_region

        namespace["inpaint_local_region"] = bind_inpaint_region(source, permission_mask)
    try:
        compiled = compile(program, "<general-image-program>", "exec")
    except Exception as error:
        return diagnostic(error, "compile", program)
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            exec(compiled, namespace, namespace)
            edit = namespace.get("edit")
            if not callable(edit): refuse("program must define edit(images, context)")
            result = edit(images, context)
    except Exception as error:
        return diagnostic(error, "execute", program)
    try:
        return outcome(result, source)
    except Exception as error:
        return diagnostic(error, "result", program)


def memory_peak() -> int | None:
    try:
        return int(Path("/sys/fs/cgroup/memory.peak").read_text(encoding="ascii"))
    except (OSError, ValueError):
        return None


def read_exact(stream: Any, size: int) -> bytearray:
    data = bytearray(size)
    target = memoryview(data)
    while target:
        count = stream.readinto(target)
        if not count:
            refuse("incomplete sandbox frame")
        target = target[count:]
    return data


def run_framed() -> None:
    stream = sys.stdin.buffer
    print("gimpshop-binary-v1", flush=True)
    while prefix := stream.read(4):
        try:
            if len(prefix) != 4:
                refuse("incomplete sandbox header")
            size, = struct.unpack(">I", prefix)
            if size < 1 or size > MAX_FRAME_HEADER:
                refuse("invalid sandbox header size")
            request = json.loads(read_exact(stream, size))
            assets = request["assets"]
            if not isinstance(assets, list) or not 1 <= len(assets) <= 8:
                refuse("invalid sandbox assets")
            total_pixels = 0
            for asset in assets:
                width, height = asset["width"], asset["height"]
                if type(width) is not int or type(height) is not int or min(width, height) < 1 or width * height > MAX_PIXELS:
                    refuse("invalid sandbox asset dimensions")
                total_pixels += width * height
                if total_pixels > 2 * MAX_PIXELS:
                    refuse("invalid sandbox pixel total")
                asset["rgbaBase64"] = read_exact(stream, width * height * 4)
            result = main(request)
            del request, assets, asset
            print(json.dumps({"outcome": result, "peakMemoryBytes": memory_peak()}, separators=(",", ":")), flush=True)
            del result
        except Exception as error:
            print(json.dumps({"outcome": diagnostic(error, "runtime", ""), "peakMemoryBytes": memory_peak()}, separators=(",", ":")), flush=True)
            return


if __name__ == "__main__":
    try:
        json.dump(main(), sys.stdout, separators=(",", ":"))
    except Exception as error:
        json.dump(diagnostic(error, "runtime", ""), sys.stdout, separators=(",", ":"))
        sys.exit(1)
    finally:
        peak = memory_peak()
        if peak is not None:
            print(f"gimpshop-memory-peak {peak}", file=sys.stderr)
