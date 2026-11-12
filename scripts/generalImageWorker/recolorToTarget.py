"""recolor_to_target: move a masked region's colour to a stated sRGB swatch and report how close it landed.

Shading is treated as what it physically is, a multiplier on the surface colour: every pixel becomes the target colour
scaled by that pixel's luminance relative to the region's median luminance. A pixel at the median becomes the swatch
exactly, darker and brighter pixels stay darker and brighter by the same ratio, and nothing is pushed out of gamut unless
the surface is brighter than the swatch can be. Nothing outside the mask changes, the alpha channel is the source's, and
the result carries CIEDE2000 distances to the target before and after, so "matches the swatch" is a number. A pattern of
several hues collapses to one hue: that is a job for an image edit, not this helper.
"""
import numpy as _rct_np
from scipy import ndimage as _rct_ndi

RECOLOR_TO_TARGET_REVISION = "recolor-to-target-v2"
_rct_MAX_PIXELS = 4_194_304
_rct_MIN_PIXELS = 16
_rct_SAMPLE = 200_000
_rct_BLOCK = 262_144
_rct_WHITE = _rct_np.array([0.95047, 1.0, 1.08883], _rct_np.float64)
_rct_TO_XYZ = _rct_np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]], _rct_np.float64)


_rct_LUMA = _rct_np.array([0.2126729, 0.7151522, 0.0721750], _rct_np.float64)


def _rct_linear(rgb8):
    v = _rct_np.asarray(rgb8, _rct_np.float64) / 255.0
    return _rct_np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def _rct_encode(linear):
    return _rct_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * _rct_np.maximum(linear, 0.0) ** (1.0 / 2.4) - 0.055)


def _rct_lab(rgb8):
    linear = _rct_linear(rgb8)
    xyz = linear @ _rct_TO_XYZ.T / _rct_WHITE
    f = _rct_np.where(xyz > 216.0 / 24389.0, _rct_np.cbrt(xyz), (24389.0 / 27.0 * xyz + 16.0) / 116.0)
    return _rct_np.stack([116.0 * f[..., 1] - 16.0, 500.0 * (f[..., 0] - f[..., 1]), 200.0 * (f[..., 1] - f[..., 2])], axis=-1)


def _rct_de2000(lab1, lab2):
    l1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    l2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]
    c_bar = (_rct_np.hypot(a1, b1) + _rct_np.hypot(a2, b2)) / 2.0
    g = 0.5 * (1.0 - _rct_np.sqrt(c_bar ** 7 / (c_bar ** 7 + 25.0 ** 7)))
    a1p, a2p = (1.0 + g) * a1, (1.0 + g) * a2
    c1p, c2p = _rct_np.hypot(a1p, b1), _rct_np.hypot(a2p, b2)
    h1p = _rct_np.degrees(_rct_np.arctan2(b1, a1p)) % 360.0
    h2p = _rct_np.degrees(_rct_np.arctan2(b2, a2p)) % 360.0
    dl, dc = l2 - l1, c2p - c1p
    dh = h2p - h1p
    dh = _rct_np.where(dh > 180.0, dh - 360.0, _rct_np.where(dh < -180.0, dh + 360.0, dh))
    dh = _rct_np.where(c1p * c2p == 0.0, 0.0, dh)
    dH = 2.0 * _rct_np.sqrt(c1p * c2p) * _rct_np.sin(_rct_np.radians(dh) / 2.0)
    l_bar, cp_bar = (l1 + l2) / 2.0, (c1p + c2p) / 2.0
    h_sum = h1p + h2p
    h_bar = _rct_np.where(c1p * c2p == 0.0, h_sum, _rct_np.where(_rct_np.abs(h1p - h2p) <= 180.0, h_sum / 2.0, _rct_np.where(h_sum < 360.0, (h_sum + 360.0) / 2.0, (h_sum - 360.0) / 2.0)))
    t = 1.0 - 0.17 * _rct_np.cos(_rct_np.radians(h_bar - 30.0)) + 0.24 * _rct_np.cos(_rct_np.radians(2.0 * h_bar)) + 0.32 * _rct_np.cos(_rct_np.radians(3.0 * h_bar + 6.0)) - 0.20 * _rct_np.cos(_rct_np.radians(4.0 * h_bar - 63.0))
    sl = 1.0 + 0.015 * (l_bar - 50.0) ** 2 / _rct_np.sqrt(20.0 + (l_bar - 50.0) ** 2)
    sc, sh = 1.0 + 0.045 * cp_bar, 1.0 + 0.015 * cp_bar * t
    rt = -2.0 * _rct_np.sqrt(cp_bar ** 7 / (cp_bar ** 7 + 25.0 ** 7)) * _rct_np.sin(_rct_np.radians(60.0 * _rct_np.exp(-((h_bar - 275.0) / 25.0) ** 2)))
    return _rct_np.sqrt((dl / sl) ** 2 + (dc / sc) ** 2 + (dH / sh) ** 2 + rt * (dc / sc) * (dH / sh))


def recolor_to_target(image_rgba, edit_mask, target_srgb, *, match_lightness=True, strength=1.0, feather_px=1.0):
    """Recolours the masked region to target_srgb (three values 0-255), keeping its shading as a luminance ratio.

    match_lightness=False keeps each pixel's own luminance and takes only the swatch's hue and chroma. strength (0-1)
    scales the change.
    feather_px (0-4) softens the inner edge of the mask; the weight never exceeds the mask, so outside pixels are untouched.
    """
    image = _rct_np.asarray(image_rgba)
    if image.dtype != _rct_np.uint8 or image.ndim != 3 or image.shape[2] != 4:
        raise ValueError("image_rgba must be a uint8 HxWx4 array")
    height, width = image.shape[:2]
    if height * width > _rct_MAX_PIXELS:
        raise ValueError("image_rgba must hold at most 4,194,304 pixels")
    mask = _rct_np.asarray(edit_mask)
    if mask.shape != (height, width):
        raise ValueError("edit_mask must be HxW on the image grid")
    weight = mask.astype(_rct_np.float32)
    if mask.dtype == _rct_np.uint8:
        weight /= 255.0
    weight = _rct_np.clip(_rct_np.nan_to_num(weight), 0.0, 1.0)
    target = _rct_np.asarray(target_srgb, _rct_np.float64)
    if target.shape != (3,) or not _rct_np.all((target >= 0) & (target <= 255)):
        raise ValueError("target_srgb must be three sRGB values from 0 to 255")
    if isinstance(strength, bool) or not isinstance(strength, (int, float)) or not 0.0 <= strength <= 1.0:
        raise ValueError("strength must be between 0 and 1")
    if isinstance(feather_px, bool) or not isinstance(feather_px, (int, float)) or not 0.0 <= feather_px <= 4.0:
        raise ValueError("feather_px must be between 0 and 4")
    # Fully transparent source pixels carry no colour to measure or move.
    inside = (weight > 0.5) & (image[..., 3] > 0)
    count = int(inside.sum())
    if count < _rct_MIN_PIXELS:
        raise ValueError("edit_mask must cover at least 16 visible pixels")
    if feather_px > 0:
        weight = _rct_np.minimum(_rct_ndi.gaussian_filter(weight, feather_px), weight)
    weight = _rct_np.where(image[..., 3] > 0, weight, 0.0) * float(strength)
    # Statistics come from an even sample of the region and pixels are converted in blocks, so a 4-megapixel mask stays well
    # inside the sandbox's memory.
    inside_index = _rct_np.flatnonzero(inside.ravel())
    sample = inside_index[:: max(1, inside_index.size // _rct_SAMPLE)]
    flat_rgb = image[..., :3].reshape(-1, 3)
    median = _rct_np.median(_rct_lab(flat_rgb[sample]), axis=0)
    goal = _rct_lab(target)
    target_linear = _rct_linear(target)
    target_luminance = float(target_linear @ _rct_LUMA)
    median_luminance = float(_rct_np.median(_rct_linear(flat_rgb[sample]) @ _rct_LUMA))
    # With lightness matched, the region's median luminance lands on the swatch; otherwise each pixel keeps its own
    # luminance and takes only the swatch's hue and chroma.
    anchor = median_luminance if match_lightness else target_luminance
    if anchor <= 1e-6:
        raise ValueError("the region or the target is too dark to carry a colour")
    pixels = image.copy()
    out_rgb = pixels[..., :3].reshape(-1, 3)
    flat_weight = weight.ravel()
    active_index = _rct_np.flatnonzero(flat_weight > 0)
    clipped_count = 0
    for start in range(0, active_index.size, _rct_BLOCK):
        index = active_index[start:start + _rct_BLOCK]
        source_linear = _rct_linear(flat_rgb[index])
        moved = (source_linear @ _rct_LUMA / anchor)[..., None] * target_linear
        clipped_count += int((moved > 1.0 + 1e-6).any(axis=-1).sum())
        moved = _rct_np.clip(moved, 0.0, 1.0)
        w = flat_weight[index][..., None].astype(_rct_np.float64)
        # The blend is in linear light, so a feathered edge has no dark or bright seam.
        mixed = source_linear * (1.0 - w) + moved * w
        out_rgb[index] = _rct_np.clip(_rct_np.rint(_rct_encode(mixed) * 255.0), 0, 255).astype(_rct_np.uint8)
    result_lab = _rct_lab(out_rgb[sample])
    after = _rct_np.median(result_lab, axis=0)
    reference = goal if match_lightness else _rct_np.array([after[0], goal[1], goal[2]])
    before_reference = goal if match_lightness else _rct_np.array([median[0], goal[1], goal[2]])
    per_pixel = _rct_de2000(result_lab, reference)
    return {
        "revision": RECOLOR_TO_TARGET_REVISION,
        "pixels": pixels,
        "measurements": {
            "deltaE2000Before": round(float(_rct_de2000(median, before_reference)), 4),
            "deltaE2000After": round(float(_rct_de2000(after, reference)), 4),
            "deltaE2000P95": round(float(_rct_np.percentile(per_pixel, 95)), 4),
            "recoloredPixels": count,
            "gamutClippedFraction": round(clipped_count / active_index.size, 6) if active_index.size else 0.0,
            "lightnessMatched": int(bool(match_lightness)),
        },
    }
