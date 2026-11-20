# composite_floor_shadow: transfer a floor contact/cast shadow from one candidate onto another.
# Host-shipped experiment prelude (NumPy/SciPy only). Extracts the floor shadow ratio in linear
# light from shadow_rgba relative to source_rgba (or base_rgba), restricts it strictly to
# floor_mask & ~subject_mask & edit_mask, preserves base_rgba outside that floor-only support
# and keeps source alpha bit-exact everywhere (ADR 0163).
import math as _cfs_math
import numpy as _cfs_np
from scipy import ndimage as _cfs_ndi

FLOOR_SHADOW_COMPOSITE_REVISION = "composite-floor-shadow-v1"
_cfs_LUMA = _cfs_np.array([0.2126, 0.7152, 0.0722], dtype=_cfs_np.float32)


def _cfs_linear_lut():
    x = _cfs_np.arange(256, dtype=_cfs_np.float64) / 255.0
    lin = _cfs_np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)
    return lin.astype(_cfs_np.float32)


def _cfs_srgb(linear):
    linear = _cfs_np.clip(linear, 0.0, 1.0)
    return _cfs_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * (linear ** (1.0 / 2.4)) - 0.055)


def _cfs_rgba(name, value):
    arr = _cfs_np.asarray(value)
    if arr.dtype != _cfs_np.uint8 or arr.ndim != 3 or arr.shape[2] != 4:
        raise ValueError(f"{name} must be uint8 HxWx4 RGBA")
    return arr


def _cfs_mask(name, value, h, w):
    arr = _cfs_np.asarray(value)
    if arr.shape != (h, w):
        raise ValueError(f"{name} must be HxW on the image grid")
    if arr.dtype == _cfs_np.bool_:
        return arr.astype(_cfs_np.float32)
    arr = arr.astype(_cfs_np.float32)
    if not _cfs_np.isfinite(arr).all():
        raise ValueError(f"{name} must be finite")
    return _cfs_np.clip(arr / 255.0 if arr.max() > 1.0 else arr, 0.0, 1.0)


def _cfs_union_mask(name, value, h, w):
    if isinstance(value, dict):
        items = list(value.values())
    elif isinstance(value, (list, tuple)):
        items = list(value)
    else:
        return _cfs_mask(name, value, h, w)
    if not items:
        return _cfs_np.zeros((h, w), dtype=_cfs_np.float32)
    out = _cfs_np.zeros((h, w), dtype=_cfs_np.float32)
    for item in items:
        _cfs_np.maximum(out, _cfs_mask(name, item, h, w), out=out)
    return out


def _cfs_outer_feather(outer_inside, feather_px):
    # Pad image-edge borders as inside so shadows reaching the bottom or side frame edges keep full weight.
    h, w = outer_inside.shape
    pad = max(2, int(_cfs_math.ceil(feather_px)) + 2)
    padded = _cfs_np.zeros((h + 2 * pad, w + 2 * pad), dtype=bool)
    padded[pad:pad + h, pad:pad + w] = outer_inside
    padded[:pad, pad:pad + w] = outer_inside[0:1, :]
    padded[pad + h:, pad:pad + w] = outer_inside[-1:, :]
    padded[pad:pad + h, :pad] = outer_inside[:, 0:1]
    padded[pad:pad + h, pad + w:] = outer_inside[:, -1:]
    dist = _cfs_ndi.distance_transform_edt(padded).astype(_cfs_np.float32)[pad:pad + h, pad:pad + w]
    t = _cfs_np.clip(dist / (feather_px + 0.5), 0.0, 1.0)
    return (t * t * (3.0 - 2.0 * t)).astype(_cfs_np.float32)


def composite_floor_shadow(
    base_rgba,
    shadow_rgba,
    floor_mask,
    *,
    source_rgba=None,
    subject_mask=None,
    edit_mask=None,
    strength=1.0,
    feather_px=2.0,
    darken_only=True,
    neutral=True,
):
    """Transfer a floor shadow from shadow_rgba onto base_rgba strictly inside the floor-only approved area.

    Measures the linear-light shadow darkening ratio of shadow_rgba against source_rgba (or base_rgba
    when source_rgba is omitted), excludes subject_mask so subject frames/colours never change, confines
    writes to floor_mask & ~subject_mask & edit_mask, and keeps every outside pixel and alpha byte
    bit-exact to base_rgba (ADR 0163).
    """
    base = _cfs_rgba("base_rgba", base_rgba)
    shd = _cfs_rgba("shadow_rgba", shadow_rgba)
    h, w = base.shape[:2]
    if h < 8 or w < 8 or h * w > 4_194_304:
        raise ValueError("composite_floor_shadow image size is out of bounds")
    if shd.shape != (h, w, 4):
        raise ValueError("shadow_rgba must match base_rgba dimensions")
    ref = base if source_rgba is None else _cfs_rgba("source_rgba", source_rgba)
    if ref.shape != (h, w, 4):
        raise ValueError("source_rgba must match base_rgba dimensions")

    strength_f = float(strength)
    if not (_cfs_math.isfinite(strength_f) and 0.0 <= strength_f <= 1.0):
        raise ValueError("strength must be in 0..1")
    feather_f = float(feather_px)
    if not (_cfs_math.isfinite(feather_f) and 0.0 <= feather_f <= 16.0):
        raise ValueError("feather_px must be in 0..16")

    floor_cov = _cfs_mask("floor_mask", floor_mask, h, w)
    if not (floor_cov > 0.0).any():
        raise ValueError("floor_mask must contain at least one floor pixel")

    if subject_mask is not None:
        subj_cov = _cfs_union_mask("subject_mask", subject_mask, h, w)
        subj_bool = subj_cov >= 0.5
        floor_only_cov = floor_cov * (1.0 - subj_cov) * (~subj_bool)
    else:
        subj_bool = _cfs_np.zeros((h, w), dtype=bool)
        floor_only_cov = floor_cov

    if edit_mask is not None:
        allow_cov = _cfs_mask("edit_mask", edit_mask, h, w)
        allow_bool = allow_cov > 0.0
        eff_cov = floor_only_cov * allow_cov
    else:
        allow_bool = _cfs_np.ones((h, w), dtype=bool)
        eff_cov = floor_only_cov

    active = (eff_cov > 0.0) & allow_bool & (~subj_bool) & (base[..., 3] > 0)
    out = base.copy()
    shadow_map = _cfs_np.zeros((h, w), dtype=_cfs_np.float32)

    changed_px = 0
    shadow_px = 0
    mean_darkening = 0.0
    max_darkening = 0.0
    mean_luma_delta = 0.0
    max_channel_delta = 0

    if active.any() and strength_f > 0.0:
        if feather_f > 0.0:
            # Union subject_mask into the outer boundary before EDT so the shadow hugs the
            # subject-to-floor contact seam at full strength while feathering outer floor edges.
            outer_inside = ((floor_cov > 0.0) | subj_bool) & allow_bool
            edge_w = _cfs_outer_feather(outer_inside, feather_f)
            weight = _cfs_np.clip(strength_f * eff_cov[active] * edge_w[active], 0.0, 1.0)
        else:
            weight = _cfs_np.clip(strength_f * eff_cov[active], 0.0, 1.0)

        lut = _cfs_linear_lut()
        base_rgb = base[active, :3]
        shd_rgb = shd[active, :3]
        ref_rgb = ref[active, :3]
        lin_base = lut[base_rgb]
        lin_shd = lut[shd_rgb]
        lin_ref = lut[ref_rgb]
        eps = _cfs_np.float32(1e-4)

        if neutral:
            l_ref = lin_ref @ _cfs_LUMA
            l_shd = lin_shd @ _cfs_LUMA
            ratio = (l_shd + eps) / (l_ref + eps)
            ratio = _cfs_np.clip(ratio, 0.0, 1.0 if darken_only else 2.0)
            dark = _cfs_np.clip(weight * (1.0 - ratio), 0.0, 1.0)
            gain = (1.0 - weight * (1.0 - ratio))[:, None]
            lin_out = lin_base * gain
        else:
            ratio_rgb = (lin_shd + eps) / (lin_ref + eps)
            ratio_rgb = _cfs_np.clip(ratio_rgb, 0.0, 1.0 if darken_only else 2.0)
            lin_out = lin_base * (1.0 - weight[:, None] * (1.0 - ratio_rgb))
            l_ratio = (ratio_rgb @ _cfs_LUMA)
            dark = _cfs_np.clip(weight * (1.0 - l_ratio), 0.0, 1.0)

        new_rgb = _cfs_np.clip(_cfs_np.rint(_cfs_srgb(lin_out) * 255.0), 0.0, 255.0).astype(_cfs_np.uint8)
        if darken_only:
            new_rgb = _cfs_np.minimum(new_rgb, base_rgb)

        out[active, :3] = new_rgb
        shadow_map[active] = dark.astype(_cfs_np.float32)

        diff = new_rgb.astype(_cfs_np.int16) - base_rgb.astype(_cfs_np.int16)
        abs_diff = _cfs_np.abs(diff)
        changed = abs_diff.max(axis=1) > 0
        changed_px = int(changed.sum())
        shadow_hit = dark > 0.01
        shadow_px = int(shadow_hit.sum())
        if shadow_px > 0:
            mean_darkening = float(dark[shadow_hit].mean())
            max_darkening = float(dark.max())
        if changed_px > 0:
            l_diff = diff @ _cfs_np.array([0.2126, 0.7152, 0.0722], dtype=_cfs_np.float64)
            mean_luma_delta = float(l_diff[changed].mean())
            max_channel_delta = int(abs_diff.max())

    measurements = {
        "floorPixels": int(active.sum()),
        "changedPixels": int(changed_px),
        "shadowPixels": int(shadow_px),
        "meanDarkening": round(float(mean_darkening), 4),
        "maxDarkening": round(float(max_darkening), 4),
        "meanLumaDelta": round(float(mean_luma_delta), 2),
        "maxChannelDelta": int(max_channel_delta),
        "strength": round(float(strength_f), 3),
        "featherPx": round(float(feather_f), 2),
        "darkenOnly": int(bool(darken_only)),
        "neutral": int(bool(neutral)),
    }
    return {
        "revision": FLOOR_SHADOW_COMPOSITE_REVISION,
        "pixels": out,
        "shadow": shadow_map,
        "measurements": measurements,
    }
