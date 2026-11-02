"""Bounded foreground/background color composition on the caller's exact grid.

Internal matte coverage is not edit permission or document alpha. This helper
rejects mismatched roles and never expands support; callers still own asset
lineage, permission validation and visual acceptance. Color math follows
GIMP_ALGORITHMS.md's canonical transfer functions and clip-to-backdrop equation.
"""
from __future__ import annotations

import numpy as np

REVISION = "linear-foreground-background-v1"
MAX_EDGE = 1024
MAX_PIXELS = 262_144


def compose_foreground_background(
    *,
    source_rgba: np.ndarray,
    current_rgba: np.ndarray,
    allowed_mask: np.ndarray,
    composition_mask: np.ndarray,
    internal_matte_alpha: np.ndarray,
    foreground_rgb: np.ndarray,
    background_rgb: np.ndarray,
    rgb_space: str,
    document_alpha: str,
) -> dict:
    """Compose supplied color fields without estimating either field or its support.

    source_rgba is the immutable protection baseline; current_rgba is the latest
    candidate. Both are uint8 straight-alpha sRGB on the same bounded crop grid.
    allowed_mask is bool permission supplied by the caller, not authenticated
    authority. composition_mask is a bool subset selecting this operation; the
    current RGB survives elsewhere inside allowed_mask. Outside allowed_mask,
    all bytes are restored from source_rgba.

    internal_matte_alpha is float32/64 coverage of foreground_rgb over the opaque
    background_rgb color field, not a document transparency channel. All three
    fields are finite normalized arrays on the exact grid. rgb_space explicitly
    declares both color fields as 'srgb' or 'linear'; alpha is never encoded.
    document_alpha must be 'preserve-source': output alpha always equals source
    alpha, including zero-alpha RGB, which stays straight and is never divided.

    Returns uint8 pixels and descriptive numeric measurements, not a quality or
    permission verdict. Inputs are not mutated; no resize or morphology occurs.
    """
    if rgb_space not in ("srgb", "linear"):
        raise ValueError("composition color space must be srgb or linear")
    if document_alpha != "preserve-source":
        raise ValueError("composition requires explicit source document alpha preservation")
    if not isinstance(source_rgba, np.ndarray) or source_rgba.dtype != np.uint8:
        raise ValueError("composition source must be uint8 RGBA")
    if source_rgba.ndim != 3 or source_rgba.shape[2] != 4:
        raise ValueError("composition source dimensions are invalid")
    height, width = source_rgba.shape[:2]
    if not 1 <= height <= MAX_EDGE or not 1 <= width <= MAX_EDGE or height * width > MAX_PIXELS:
        raise ValueError("composition crop exceeds bounds")
    if not isinstance(current_rgba, np.ndarray) or current_rgba.dtype != np.uint8 or current_rgba.shape != source_rgba.shape:
        raise ValueError("composition current must match source uint8 RGBA grid")
    grid = (height, width)
    for name, mask in (("allowed_mask", allowed_mask), ("composition_mask", composition_mask)):
        if not isinstance(mask, np.ndarray) or mask.dtype != np.bool_ or mask.shape != grid:
            raise ValueError(name + " must be a bool array on the source grid, not matte alpha")
    if np.any(composition_mask & ~allowed_mask):
        raise ValueError("composition support exceeds supplied allowed mask")
    for name, values, shape in (
        ("internal_matte_alpha", internal_matte_alpha, grid),
        ("foreground_rgb", foreground_rgb, (height, width, 3)),
        ("background_rgb", background_rgb, (height, width, 3)),
    ):
        if not isinstance(values, np.ndarray) or values.dtype not in (np.dtype("float32"), np.dtype("float64")) or values.shape != shape:
            raise ValueError(name + " must be float32 or float64 on the source grid")
        if not np.isfinite(values).all() or np.any(values < 0) or np.any(values > 1):
            raise ValueError(name + " must contain finite normalized values")

    # Only selected samples enter float intermediates; permission never weights color.
    foreground = np.array(foreground_rgb[composition_mask], dtype=np.float64, copy=True)
    background = np.array(background_rgb[composition_mask], dtype=np.float64, copy=True)
    matte = np.array(internal_matte_alpha[composition_mask], dtype=np.float64, copy=True)
    if rgb_space == "srgb":
        foreground = np.where(foreground > 0.04045, ((foreground + 0.055) / 1.055) ** 2.4, foreground / 12.92)
        background = np.where(background > 0.04045, ((background + 0.055) / 1.055) ** 2.4, background / 12.92)
    linear = foreground * matte[:, None] + background * (1.0 - matte[:, None])
    encoded = np.where(linear > 0.003130804954, 1.055 * linear ** (1.0 / 2.4) - 0.055, 12.92 * linear)
    output = current_rgba.copy()
    output[~allowed_mask] = source_rgba[~allowed_mask]
    output[composition_mask, :3] = np.floor(np.clip(encoded, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
    output[:, :, 3] = source_rgba[:, :, 3]
    return {
        "revision": REVISION,
        "pixels": output,
        "measurements": {
            "allowedPixels": int(np.count_nonzero(allowed_mask)),
            "composedPixels": int(np.count_nonzero(composition_mask)),
            "mixedMattePixels": int(np.count_nonzero((matte > 0) & (matte < 1))),
            "foregroundMattePixels": int(np.count_nonzero(matte == 1)),
            "backgroundMattePixels": int(np.count_nonzero(matte == 0)),
            "changedPixelsFromCurrent": int(np.count_nonzero(np.any(output != current_rgba, axis=2))),
            "changedPixelsFromSource": int(np.count_nonzero(np.any(output != source_rgba, axis=2))),
            "restoredOutsideAllowedPixels": int(np.count_nonzero(np.any(current_rgba != source_rgba, axis=2) & ~allowed_mask)),
            "restoredDocumentAlphaPixels": int(np.count_nonzero(current_rgba[:, :, 3] != source_rgba[:, :, 3])),
        },
    }
