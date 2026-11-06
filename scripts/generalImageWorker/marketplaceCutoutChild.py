"""Long-lived JSON-lines child for the MKT1 marketplace batch (lane B).

Run: python3 -I marketplaceCutoutChild.py <absolute helper directory>
The helper directory (holding marketplaceCutout.py, defringeSubjectEdges.py and contactShadow.py)
comes from argv, never from the cwd; helpers are exec'd by absolute path. One JSON object per
line on stdin, one response line per request on stdout (helpers' stray prints go to stderr).

Requests (images are straight-alpha sRGB RGBA8, row-major; float arrays are little-endian f32):
  {id, width, height, rgbaBase64, maskBase64 | null, options}            cutout (op "cutout" implied)
      maskBase64: HxW uint8 coverage (>= 128 is product); options: bgHint, bandPx, matting
  -> {id, ok, revision, alphaF32Base64, foregroundRgbBase64, measurements}
  {op: "shadow", id, width, height, rgbaBase64, maskBase64 | alphaF32Base64, args}
      args: add_contact_shadow keyword arguments (snake_case or camelCase)
  -> {id, ok, revision, rgbaBase64, darkeningF32Base64, measurements}
  {op: "hello", id} -> {id, ok, revision, helpers}
A failed request answers {id, ok: false, error} and the child keeps serving.
Responses are deterministic: no timings, no seeds.
"""
import base64
import json
import os
import re
import sys

import numpy as np

CHILD_REVISION = "marketplace-cutout-child-v1"
MAX_PIXELS = 40_000_000
SHADOW_LIMIT = 4_194_304  # add_contact_shadow size limit
SHADOW_ARGS = ("light_dir_deg", "contact_strength", "cast_strength", "cast_length_px", "softness_px", "components")
CUTOUT_OPTIONS = {"bgHint": "bg_hint", "bandPx": "band_px", "matting": "matting",
                  "bg_hint": "bg_hint", "band_px": "band_px"}


def load(helper_dir, name):
    path = os.path.join(helper_dir, name)
    ns = {"__name__": "_mkchild_" + name.split(".")[0], "__file__": path}
    with open(path, encoding="utf-8") as fh:
        exec(compile(fh.read(), path, "exec"), ns)
    return ns


def snake(key):
    return re.sub(r"([A-Z])", lambda m: "_" + m.group(1).lower(), key)


def decode(req, key, count, dtype=np.uint8):
    data = req.get(key)
    if not isinstance(data, str):
        raise ValueError(f"{key} must be a base64 string")
    raw = base64.b64decode(data, validate=True)
    arr = np.frombuffer(raw, dtype=dtype)
    if arr.size != count or len(raw) != count * np.dtype(dtype).itemsize:
        raise ValueError(f"{key} has {len(raw)} bytes, expected {count * np.dtype(dtype).itemsize}")
    return arr


def size_of(req):
    w, h = req.get("width"), req.get("height")
    if not (isinstance(w, int) and isinstance(h, int)) or isinstance(w, bool) or isinstance(h, bool):
        raise ValueError("width and height must be integers")
    if w < 1 or h < 1 or w * h > MAX_PIXELS:
        raise ValueError("width x height is out of bounds")
    return w, h


def plain(value):
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, np.ndarray):
        return value.tolist()
    raise TypeError(f"{type(value).__name__} is not JSON serialisable")


def b64(arr):
    return base64.b64encode(np.ascontiguousarray(arr).tobytes()).decode("ascii")


def cutout(state, req):
    w, h = size_of(req)
    rgba = decode(req, "rgbaBase64", w * h * 4).reshape(h, w, 4)
    mask = None
    if req.get("maskBase64") is not None:
        mask = decode(req, "maskBase64", w * h).reshape(h, w) >= 128
    options = req.get("options") or {}
    if not isinstance(options, dict):
        raise ValueError("options must be an object")
    kwargs = {}
    for key, value in options.items():
        if key not in CUTOUT_OPTIONS:
            raise ValueError(f"unknown cutout option {key!r}")
        kwargs[CUTOUT_OPTIONS[key]] = value
    result = state["cutout"](rgba, mask, helper_dir=state["dir"], **kwargs)
    return {"revision": result["revision"],
            "alphaF32Base64": b64(result["alpha"].astype("<f4")),
            "foregroundRgbBase64": b64(result["foreground"].astype(np.uint8)),
            "measurements": result["measurements"]}


def shadow(state, req):
    w, h = size_of(req)
    rgba = decode(req, "rgbaBase64", w * h * 4).reshape(h, w, 4)
    if req.get("alphaF32Base64") is not None:
        cover = decode(req, "alphaF32Base64", w * h, "<f4").reshape(h, w).astype(np.float32)
        if not np.isfinite(cover).all():
            raise ValueError("alphaF32Base64 must be finite")
        cover = np.clip(cover, 0.0, 1.0)
    else:
        cover = decode(req, "maskBase64", w * h).reshape(h, w).astype(np.float32) / 255.0
    args = req.get("args") or {}
    if not isinstance(args, dict):
        raise ValueError("args must be an object")
    kwargs = {}
    for key, value in args.items():
        name = snake(key)
        if name not in SHADOW_ARGS:
            raise ValueError(f"unknown shadow argument {key!r}")
        kwargs[name] = value
    ns = state["shadow"]
    if h * w <= SHADOW_LIMIT:
        result = ns["add_contact_shadow"](rgba, cover, **kwargs)
        darkening = result["shadow"].astype(np.float32)
        out = result["pixels"]
        measurements = dict(result["measurements"], shadowScale=1)
    else:
        out, darkening, measurements = scaled_shadow(ns, rgba, cover, kwargs)
    return {"revision": ns["CONTACT_SHADOW_REVISION"], "rgbaBase64": b64(out.astype(np.uint8)),
            "darkeningF32Base64": b64(darkening.astype("<f4")), "measurements": measurements}


def scaled_shadow(ns, rgba, cover, kwargs):
    """Canvases above the helper's 4.19 MP limit: solve the (smooth) darkening field on an s x s box-reduced
    grid with pixel-unit arguments divided by s, upsample it bilinearly, and apply it at full resolution
    exactly as add_contact_shadow does (linear-light multiply, never brighten, scene pixels only)."""
    from scipy import ndimage as ndi
    h, w = cover.shape
    s = 2
    while (-(-h // s)) * (-(-w // s)) > SHADOW_LIMIT:
        s += 1
    hp, wp = -(-h // s) * s, -(-w // s) * s
    pad_rgba = np.pad(rgba, ((0, hp - h), (0, wp - w), (0, 0)), mode="edge")
    pad_cover = np.pad(cover, ((0, hp - h), (0, wp - w)), mode="edge")
    small_rgba = np.rint(pad_rgba.reshape(hp // s, s, wp // s, s, 4).astype(np.float64).mean((1, 3)))
    small_rgba = small_rgba.astype(np.uint8)
    small_cover = pad_cover.reshape(hp // s, s, wp // s, s).astype(np.float64).mean((1, 3)).astype(np.float32)
    small_kwargs = dict(kwargs)
    for key in ("softness_px", "cast_length_px"):
        if small_kwargs.get(key) is not None:
            small_kwargs[key] = float(small_kwargs[key]) / s
    if small_kwargs.get("softness_px") is not None:
        small_kwargs["softness_px"] = max(1.0, small_kwargs["softness_px"])
    result = ns["add_contact_shadow"](small_rgba, small_cover, **small_kwargs)
    field = result["shadow"].astype(np.float64)
    ys = (np.arange(h) + 0.5) / s - 0.5
    xs = (np.arange(w) + 0.5) / s - 0.5
    gy, gx = np.meshgrid(ys, xs, indexing="ij")
    darkening = ndi.map_coordinates(field, [gy, gx], order=1, mode="nearest").astype(np.float32)
    # The reduced-grid field is already scene-weighted by add_contact_shadow; only gate it to scene pixels
    # here (multiplying by (1 - cover) again would attenuate the matte band twice).
    darkening *= (cover < 0.5) * (rgba[..., 3] > 0)
    np.clip(darkening, 0.0, 1.0, out=darkening)
    darkening[darkening < 1e-3] = 0.0
    out = rgba.copy()
    hit = darkening > 0
    if hit.any():
        before = rgba[..., :3][hit]
        lut = ns["_shd_linear"](np.arange(256, dtype=np.float64) / 255.0).astype(np.float32)
        lin = lut[before] * (1.0 - darkening[hit])[:, None]
        new = np.minimum(np.clip(np.rint(ns["_shd_srgb"](lin) * 255.0), 0, 255).astype(np.uint8), before)
        out[..., :3][hit] = new
    measurements = dict(result["measurements"])
    measurements.update(shadowScale=s, shadowPixels=int((out[..., :3] != rgba[..., :3]).any(-1).sum()),
                        maxDarkening=round(float(darkening.max()), 4))
    for key in ("contactRowY", "contactX0", "contactX1", "subjectHeightPx"):
        if key in measurements:
            measurements[key] = int(measurements[key]) * s
    for key in ("softnessPx", "castLengthPx"):
        if key in measurements:
            measurements[key] = round(float(measurements[key]) * s, 1)
    return out, darkening, measurements


def main(argv):
    if len(argv) != 2 or not os.path.isabs(argv[1]) or not os.path.isdir(argv[1]):
        sys.stderr.write("usage: python3 -I marketplaceCutoutChild.py <absolute helper directory>\n")
        return 2
    helper_dir = os.path.realpath(argv[1])
    cut_ns = load(helper_dir, "marketplaceCutout.py")
    shadow_ns = load(helper_dir, "contactShadow.py")
    state = {"dir": helper_dir, "cutout": cut_ns["marketplace_cutout"], "shadow": shadow_ns}
    out = sys.stdout
    sys.stdout = sys.stderr  # a helper print can never corrupt the protocol stream
    for line in sys.stdin:
        if not line.strip():
            continue
        rid = None
        try:
            req = json.loads(line)
            if not isinstance(req, dict):
                raise ValueError("request must be a JSON object")
            rid = req.get("id")
            op = req.get("op", "cutout")
            if op == "cutout":
                body = cutout(state, req)
            elif op == "shadow":
                body = shadow(state, req)
            elif op == "hello":
                body = {"revision": CHILD_REVISION,
                        "helpers": {"cutout": cut_ns["MARKETPLACE_CUTOUT_REVISION"],
                                    "shadow": shadow_ns["CONTACT_SHADOW_REVISION"]}}
            else:
                raise ValueError(f"unknown op {op!r}")
            response = dict({"id": rid, "ok": True}, **body)
        except Exception as err:  # noqa: BLE001 - every failure is answered, the child keeps serving
            response = {"id": rid, "ok": False, "error": f"{type(err).__name__}: {err}"}
        try:
            text = json.dumps(response, separators=(",", ":"), default=plain, allow_nan=False)
        except (TypeError, ValueError) as err:
            text = json.dumps({"id": rid if isinstance(rid, (str, int, float, type(None))) else None, "ok": False,
                               "error": f"{type(err).__name__}: response not serialisable: {err}"})
        out.write(text + "\n")
        out.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
