"""Patch-guided recoloring with source linear luminance retained.

Sample masks assert diffuse-material correspondence; they do not establish it.
The edit mask is a numerical support bound, not permission. Callers still enforce
admitted task regions and native publication checks (ADRs 0090 and 0096).
"""
from __future__ import annotations

import numpy as np

REVISION = "patch-gain-luminance-v1"
MAX_EDGE = 1024
MAX_SAMPLES = 65536
MAX_EDIT_PIXELS = 262144
_LUMA = np.array([0.2126, 0.7152, 0.0722], dtype=np.float64)


def _rgb(value: np.ndarray, name: str) -> None:
    if not isinstance(value, np.ndarray) or value.dtype not in (np.dtype('float32'), np.dtype('float64')):
        raise ValueError(f"{name} must be a float32 or float64 array")
    if value.ndim != 3 or value.shape[2] != 3 or not all(1 <= n <= MAX_EDGE for n in value.shape[:2]):
        raise ValueError(f"{name} must be an RGB crop with edges at most {MAX_EDGE}")
    if not np.isfinite(value).all() or np.any(value < 0) or np.any(value > 1):
        raise ValueError(f"{name} must contain finite normalized sRGB")


def _mask(value: np.ndarray, shape: tuple, name: str) -> None:
    if not isinstance(value, np.ndarray) or value.dtype != np.dtype('bool') or value.shape != shape:
        raise ValueError(f"{name} must be a matching boolean mask")


def _linear(value: np.ndarray) -> np.ndarray:
    value = np.asarray(value, dtype=np.float64)
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


def _sample(image: np.ndarray, mask: np.ndarray) -> np.ndarray:
    count = int(np.count_nonzero(mask))
    if not 16 <= count <= MAX_SAMPLES:
        raise ValueError(f"each diffuse sample must contain 16..{MAX_SAMPLES} pixels")
    pixels = _linear(image[mask])
    luminance = pixels @ _LUMA
    if np.any(luminance < 0.01) or np.any(luminance > 0.9):
        raise ValueError("sample patches must exclude deep shadows and bright highlights")
    median = np.median(pixels, axis=0)
    if np.any(median < 0.005):
        raise ValueError("sample channel signal is too low for stable recoloring")
    return median / float(median @ _LUMA)


def recolor_preserving_luminance(
    source_rgb: np.ndarray,
    reference_rgb: np.ndarray,
    edit_mask: np.ndarray,
    source_sample_mask: np.ndarray,
    reference_sample_mask: np.ndarray,
    *,
    strength: float = 1.0,
) -> dict:
    """Apply robust patch channel gains while retaining source luminance detail.

    Inputs are normalized sRGB RGB, without document alpha. Masks are boolean;
    source samples must be inside edit support. Samples must depict corresponding
    diffuse material under comparable illumination and exclude boundaries,
    highlights, occluders and mixed materials. The function cannot verify those
    semantic conditions. Return RGB is float64 sRGB with exact numeric copies
    outside edit support. Inputs are never modified.

    This transfers color only: source luminance texture remains, reference weave
    and reflectance do not transfer. Use native adjustments for ordinary color
    edits; use reviewed image generation for new texture or material response.
    Gamut compression reduces saturation in bright pixels instead of clipping
    their luminance. Quantization and later composition can change that invariant.
    """
    _rgb(source_rgb, 'source_rgb')
    _rgb(reference_rgb, 'reference_rgb')
    _mask(edit_mask, source_rgb.shape[:2], 'edit_mask')
    _mask(source_sample_mask, source_rgb.shape[:2], 'source_sample_mask')
    _mask(reference_sample_mask, reference_rgb.shape[:2], 'reference_sample_mask')
    edited_pixels = int(np.count_nonzero(edit_mask))
    if not 1 <= edited_pixels <= MAX_EDIT_PIXELS or np.any(source_sample_mask & ~edit_mask):
        raise ValueError("source samples must lie inside edit support of 1..262144 pixels")
    if isinstance(strength, (bool, np.bool_)) or not isinstance(strength, (int, float, np.floating)) or not np.isfinite(strength) or not 0 <= strength <= 1:
        raise ValueError("strength must be finite and between zero and one")
    source_chroma = _sample(source_rgb, source_sample_mask)
    reference_chroma = _sample(reference_rgb, reference_sample_mask)
    gains = reference_chroma / source_chroma
    if np.any(gains < 0.125) or np.any(gains > 8):
        raise ValueError("sample color ratio exceeds stable channel gain bounds")

    original = _linear(source_rgb[edit_mask])
    luminance = original @ _LUMA
    changed = original * gains
    changed_luminance = changed @ _LUMA
    changed *= np.divide(luminance, changed_luminance, out=np.zeros_like(luminance), where=changed_luminance > 0)[:, None]
    changed = original + float(strength) * (changed - original)

    # Move toward the equal-luminance neutral axis until every channel is in gamut.
    delta = changed - luminance[:, None]
    limits = np.ones_like(delta)
    np.divide(1 - luminance[:, None], delta, out=limits, where=delta > 0)
    lower = np.ones_like(delta)
    np.divide(-luminance[:, None], delta, out=lower, where=delta < 0)
    compression = np.clip(np.minimum(limits, lower).min(axis=1), 0, 1)
    changed = np.clip(luminance[:, None] + compression[:, None] * delta, 0, 1)
    srgb = np.where(changed <= 0.0031308, changed * 12.92, 1.055 * changed ** (1 / 2.4) - 0.055)
    output = np.array(source_rgb, dtype=np.float64, copy=True)
    if strength != 0:
        output[edit_mask] = np.clip(srgb, 0, 1)
    return {
        'revision': REVISION,
        'rgb': output,
        'editedPixels': edited_pixels,
        'sourceSamplePixels': int(np.count_nonzero(source_sample_mask)),
        'referenceSamplePixels': int(np.count_nonzero(reference_sample_mask)),
        'channelGains': gains.tolist(),
        'gamutCompressedPixels': int(np.count_nonzero(compression < 1 - 1e-12)),
        'maxLinearLuminanceError': float(np.max(np.abs(_linear(output[edit_mask]) @ _LUMA - luminance))),
    }
