"""Bounded planar warping for an existing isolated Python image experiment.

Prefer the editable native layer quad for ordinary placement. This helper only
returns pixels; its alpha grants no asset, mask, composition or publication
authority. Coordinate conventions follow src/lib/homography.ts. Invalid geometry
is refused rather than clipped or repaired. Curvature, lighting and occlusion
require separate treatment: a homography describes a plane only.
"""
from __future__ import annotations

import numpy as np

REVISION = "perspective-linear-rgba-v1"
MAX_EDGE = 2048
MAX_PIXELS = 1_048_576
MIN_W = 1e-6
STRIPE_ROWS = 32


def _size(value: object) -> tuple[int, int]:
    if not isinstance(value, (tuple, list)) or len(value) != 2:
        raise ValueError("output size must be (width, height)")
    if any(isinstance(v, (bool, np.bool_)) or not isinstance(v, (int, np.integer)) for v in value):
        raise ValueError("output size must contain integers")
    width, height = (int(v) for v in value)
    if not 1 <= width <= MAX_EDGE or not 1 <= height <= MAX_EDGE or width * height > MAX_PIXELS:
        raise ValueError("perspective dimensions exceed bounds")
    return width, height


def _inverse_quad(destination_quad: object, width: int, height: int) -> np.ndarray:
    raw = np.asarray(destination_quad)
    if raw.shape != (4, 2) or raw.dtype.kind not in "fiu":
        raise ValueError("quad must contain four numeric (x, y) corners")
    quad = np.array(raw, dtype=np.float64, copy=True)
    if not np.isfinite(quad).all() or np.any(quad < 0) or np.any(quad > (width, height)):
        raise ValueError("quad corners must be finite and inside output edge bounds")
    following = np.roll(quad, -1, axis=0)
    area = abs(float(np.sum(quad[:, 0] * following[:, 1] - following[:, 0] * quad[:, 1]))) * 0.5
    edges = following - quad
    next_edges = np.roll(edges, -1, axis=0)
    cross = edges[:, 0] * next_edges[:, 1] - edges[:, 1] * next_edges[:, 0]
    if area < 1 or np.any(np.abs(cross) < area * 1e-6) or not (np.all(cross > 0) or np.all(cross < 0)):
        raise ValueError("quad must be simple, strictly convex and have area at least one pixel")
    tl, tr, br, bl = quad
    delta = tl - tr + br - bl
    g = h = 0.0
    if np.any(np.abs(delta) > 1e-12):
        a, b = tr - br, bl - br
        denominator = a[0] * b[1] - b[0] * a[1]
        if denominator == 0:
            raise ValueError("quad homography is singular")
        g = (delta[0] * b[1] - delta[1] * b[0]) / denominator
        h = (a[0] * delta[1] - a[1] * delta[0]) / denominator
    forward = np.array([
        [tr[0] - tl[0] + g * tr[0], bl[0] - tl[0] + h * bl[0], tl[0]],
        [tr[1] - tl[1] + g * tr[1], bl[1] - tl[1] + h * bl[1], tl[1]],
        [g, h, 1.0],
    ], dtype=np.float64)
    corner_w = np.array([1.0, 1.0 + g, 1.0 + g + h, 1.0 + h])
    if not np.isfinite(forward).all() or np.any(corner_w <= MIN_W):
        raise ValueError("quad crosses or approaches the projective horizon")
    try:
        inverse = np.linalg.inv(forward)
    except np.linalg.LinAlgError as error:
        raise ValueError("quad homography is singular") from error
    if not np.isfinite(inverse).all() or np.linalg.cond(forward) > 1e12:
        raise ValueError("quad homography is unstable")
    return inverse


def _sample(premultiplied: np.ndarray, inverse: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    height, width = premultiplied.shape[:2]
    denominator = inverse[2, 0] * x + inverse[2, 1] * y + inverse[2, 2]
    usable = denominator > MIN_W
    divisor = np.where(usable, denominator, 1.0)
    u = (inverse[0, 0] * x + inverse[0, 1] * y + inverse[0, 2]) / divisor
    v = (inverse[1, 0] * x + inverse[1, 1] * y + inverse[1, 2]) / divisor
    inside = usable & (u >= 0) & (u <= 1) & (v >= 0) & (v <= 1)
    # Source edges are 0..width/height; texel centers are half-integers.
    sx = np.clip(u * width - 0.5, 0, width - 1)
    sy = np.clip(v * height - 0.5, 0, height - 1)
    x0, y0 = np.floor(sx).astype(np.intp), np.floor(sy).astype(np.intp)
    x1, y1 = np.minimum(x0 + 1, width - 1), np.minimum(y0 + 1, height - 1)
    fx, fy = (sx - x0).astype(np.float32)[..., None], (sy - y0).astype(np.float32)[..., None]
    top = premultiplied[y0, x0] * (1 - fx) + premultiplied[y0, x1] * fx
    bottom = premultiplied[y1, x0] * (1 - fx) + premultiplied[y1, x1] * fx
    return (top * (1 - fy) + bottom * fy) * inside[..., None]


def warp_perspective_rgba(image_rgba: np.ndarray, destination_quad: object, output_size: tuple[int, int]) -> dict:
    """Return a transparent uint8 straight-alpha sRGB image and helper revision.

    Input is uint8 HxWx4 straight-alpha sRGB. Each image is at most 2048 per
    edge and 1,048,576 pixels. output_size is (width, height). destination_quad
    gives TL, TR, BR, BL in y-down output edge coordinates: source rectangle
    (0,0), (w,0), (w,h), (0,h) maps forward to those corners. They must all lie
    within [0, output_width] x [0, output_height]. Sampling runs the inverse.

    Bilinear interpolation and fixed 2x2 subpixel averaging operate on linear
    premultiplied color plus linear alpha. The result is unpremultiplied once;
    zero output alpha has zero RGB. Samples outside the source rectangle are
    transparent; inside samples clamp to edge texels. Subpixel averaging can
    soften fine type and is not an adaptive minification filter. Inspect actual
    output at native size, especially small labels or strongly foreshortened art.
    Inputs remain unchanged. No background, permission mask or file is consumed.
    """
    if not isinstance(image_rgba, np.ndarray) or image_rgba.dtype != np.uint8 or image_rgba.ndim != 3 or image_rgba.shape[2] != 4:
        raise ValueError("perspective input must be a uint8 RGBA array")
    source_height, source_width = image_rgba.shape[:2]
    _size((source_width, source_height))
    width, height = _size(output_size)
    inverse = _inverse_quad(destination_quad, width, height)
    rgba = image_rgba.astype(np.float32) / 255.0
    rgb = rgba[..., :3]
    rgba[..., :3] = np.where(rgb > 0.04045, ((rgb + 0.055) / 1.055) ** 2.4, rgb / 12.92)
    rgba[..., :3] *= rgba[..., 3:4]
    output = np.zeros((height, width, 4), dtype=np.uint8)
    x = np.arange(width, dtype=np.float64)[None, :]
    for start in range(0, height, STRIPE_ROWS):
        end = min(start + STRIPE_ROWS, height)
        y = np.arange(start, end, dtype=np.float64)[:, None]
        filtered = np.zeros((end - start, width, 4), dtype=np.float32)
        for oy in (0.25, 0.75):
            for ox in (0.25, 0.75):
                filtered += _sample(rgba, inverse, x + ox, y + oy) * 0.25
        alpha = filtered[..., 3:4]
        straight = np.divide(filtered[..., :3], alpha, out=np.zeros_like(filtered[..., :3]), where=alpha > 0)
        straight = np.clip(straight, 0, 1)
        encoded = np.where(straight > 0.003130804954, 1.055 * straight ** (1 / 2.4) - 0.055, straight * 12.92)
        output[start:end, :, :3] = np.rint(np.clip(encoded, 0, 1) * 255).astype(np.uint8)
        output[start:end, :, 3] = np.rint(np.clip(alpha[..., 0], 0, 1) * 255).astype(np.uint8)
        output[start:end, :, :3][output[start:end, :, 3] == 0] = 0
    return {"revision": REVISION, "pixels": output}
