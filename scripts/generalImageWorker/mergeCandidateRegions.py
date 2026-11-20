# merge_candidate_regions: compose named regions from two candidates in linear light.
# Host-shipped experiment prelude (NumPy/SciPy only). Transfers donor_rgba onto base_rgba strictly
# inside donor_mask & ~protect_mask & ~people_mask & edit_mask using copy/replace, darken_ratio,
# ratio, luma_match, luma, or chroma modes. Outside the approved editable area every pixel stays
# byte-identical to base_rgba, people masks are never written, and source alpha stays bit-exact.
import math as _mcr_math
import numpy as _mcr_np
from scipy import ndimage as _mcr_ndi

MERGE_CANDIDATE_REGIONS_REVISION = "merge-candidate-regions-v1"
_mcr_LUMA = _mcr_np.array([0.2126, 0.7152, 0.0722], dtype=_mcr_np.float32)
_mcr_MODES = frozenset({"replace", "copy", "darken_ratio", "ratio", "luma_match", "luminance_matched", "luma", "chroma"})


def _mcr_linear_lut():
    x = _mcr_np.arange(256, dtype=_mcr_np.float64) / 255.0
    lin = _mcr_np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)
    return lin.astype(_mcr_np.float32)


def _mcr_srgb(linear):
    linear = _mcr_np.clip(linear, 0.0, 1.0)
    return _mcr_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * (linear ** (1.0 / 2.4)) - 0.055)


def _mcr_rgba(name, value):
    arr = _mcr_np.asarray(value)
    if arr.dtype != _mcr_np.uint8 or arr.ndim != 3 or arr.shape[2] != 4:
        raise ValueError(f"{name} must be uint8 HxWx4 RGBA")
    return arr


def _mcr_mask(name, value, h, w):
    arr = _mcr_np.asarray(value)
    if arr.shape != (h, w):
        raise ValueError(f"{name} must be HxW on the image grid")
    if arr.dtype == _mcr_np.bool_:
        return arr.astype(_mcr_np.float32)
    arr = arr.astype(_mcr_np.float32)
    if not _mcr_np.isfinite(arr).all():
        raise ValueError(f"{name} must be finite")
    return _mcr_np.clip(arr / 255.0 if arr.max() > 1.0 else arr, 0.0, 1.0)


def _mcr_union_mask(name, value, h, w):
    if isinstance(value, dict):
        items = list(value.values())
    elif isinstance(value, (list, tuple)):
        items = list(value)
    else:
        return _mcr_mask(name, value, h, w)
    if not items:
        return _mcr_np.zeros((h, w), dtype=_mcr_np.float32)
    out = _mcr_np.zeros((h, w), dtype=_mcr_np.float32)
    for item in items:
        _mcr_np.maximum(out, _mcr_mask(name, item, h, w), out=out)
    return out


def _mcr_outer_feather(outer_inside, feather_px):
    # Pad image borders as inside so regions touching the canvas edges keep full weight.
    h, w = outer_inside.shape
    pad = max(2, int(_mcr_math.ceil(feather_px)) + 2)
    padded = _mcr_np.zeros((h + 2 * pad, w + 2 * pad), dtype=bool)
    padded[pad:pad + h, pad:pad + w] = outer_inside
    padded[:pad, pad:pad + w] = outer_inside[0:1, :]
    padded[pad + h:, pad:pad + w] = outer_inside[-1:, :]
    padded[pad:pad + h, :pad] = outer_inside[:, 0:1]
    padded[pad:pad + h, pad + w:] = outer_inside[:, -1:]
    dist = _mcr_ndi.distance_transform_edt(padded).astype(_mcr_np.float32)[pad:pad + h, pad:pad + w]
    t = _mcr_np.clip(dist / (feather_px + 0.5), 0.0, 1.0)
    return (t * t * (3.0 - 2.0 * t)).astype(_mcr_np.float32)


def merge_candidate_regions(
    base_rgba,
    donor_rgba,
    donor_mask,
    *,
    source_rgba=None,
    mode="replace",
    strength=1.0,
    feather_px=2.5,
    protect_mask=None,
    people_mask=None,
    edit_mask=None,
    neutral=True,
):
    """Merge named regions from donor_rgba onto base_rgba in linear-light RGB.

    Modes:
      - "replace" / "copy": linear-light RGB copy/blend of donor_rgba inside donor_mask.
      - "darken_ratio": multiplicative linear-light shadow darkening ratio of donor_rgba vs
        source_rgba (or base_rgba); never brightens base_rgba.
      - "ratio": multiplicative linear-light ratio of donor_rgba vs source_rgba (clamped 0..2).
      - "luma_match" / "luminance_matched": matches donor linear luminance to base inside the
        merged region before linear blending, avoiding brightness seams.
      - "luma": transfers donor linear luminance onto base chromaticity.
      - "chroma": transfers donor chromaticity onto base linear luminance.

    Pixels outside edit_mask & donor_mask, pixels inside protect_mask (>= 0.5), any pixel inside
    people_mask (> 0), and all alpha bytes remain bit-exact to base_rgba.
    """
    if not isinstance(mode, str) or mode not in _mcr_MODES:
        raise ValueError(f"mode must be one of {sorted(_mcr_MODES)}")
    base = _mcr_rgba("base_rgba", base_rgba)
    donor = _mcr_rgba("donor_rgba", donor_rgba)
    h, w = base.shape[:2]
    if h < 8 or w < 8 or h * w > 4_194_304:
        raise ValueError("merge_candidate_regions image size is out of bounds")
    if donor.shape != (h, w, 4):
        raise ValueError("donor_rgba must match base_rgba dimensions")
    ref = base if source_rgba is None else _mcr_rgba("source_rgba", source_rgba)
    if ref.shape != (h, w, 4):
        raise ValueError("source_rgba must match base_rgba dimensions")

    strength_f = float(strength)
    if not (_mcr_math.isfinite(strength_f) and 0.0 <= strength_f <= 1.0):
        raise ValueError("strength must be in 0..1")
    feather_f = float(feather_px)
    if not (_mcr_math.isfinite(feather_f) and 0.0 <= feather_f <= 16.0):
        raise ValueError("feather_px must be in 0..16")

    donor_cov = _mcr_union_mask("donor_mask", donor_mask, h, w)
    if not (donor_cov > 0.0).any():
        raise ValueError("donor_mask must contain at least one pixel")

    if protect_mask is not None:
        prot_cov = _mcr_union_mask("protect_mask", protect_mask, h, w)
        prot_bool = prot_cov >= 0.5
        region_cov = donor_cov * (1.0 - prot_cov) * (~prot_bool)
    else:
        prot_bool = _mcr_np.zeros((h, w), dtype=bool)
        region_cov = donor_cov

    if people_mask is not None:
        # People masks are strictly excluded at any nonzero coverage so person pixels are never written.
        people_cov = _mcr_union_mask("people_mask", people_mask, h, w)
        people_bool = people_cov > 0.0
        region_cov = region_cov * (~people_bool)
    else:
        people_bool = _mcr_np.zeros((h, w), dtype=bool)

    if edit_mask is not None:
        allow_cov = _mcr_mask("edit_mask", edit_mask, h, w)
        allow_bool = allow_cov > 0.0
        eff_cov = region_cov * allow_cov
    else:
        allow_bool = _mcr_np.ones((h, w), dtype=bool)
        eff_cov = region_cov

    active = (eff_cov > 0.0) & allow_bool & (~prot_bool) & (~people_bool) & (base[..., 3] > 0)
    out = base.copy()
    weight_map = _mcr_np.zeros((h, w), dtype=_mcr_np.float32)
    shadow_map = _mcr_np.zeros((h, w), dtype=_mcr_np.float32)

    changed_px = 0
    shadow_px = 0
    mean_darkening = 0.0
    max_darkening = 0.0
    mean_luma_delta = 0.0
    mean_abs_rgb_delta = 0.0
    max_channel_delta = 0
    luma_match_gain = 1.0

    if active.any() and strength_f > 0.0:
        if feather_f > 0.0:
            # Union protected masks into outer_inside before EDT so donor regions hug a protected
            # subject contact seam at full weight while outer boundaries feather smoothly inward.
            outer_inside = ((donor_cov > 0.0) | prot_bool | people_bool) & allow_bool
            edge_w = _mcr_outer_feather(outer_inside, feather_f)
            weight = _mcr_np.clip(strength_f * eff_cov[active] * edge_w[active], 0.0, 1.0)
        else:
            weight = _mcr_np.clip(strength_f * eff_cov[active], 0.0, 1.0)
        weight_map[active] = weight

        lut = _mcr_linear_lut()
        base_rgb = base[active, :3]
        donor_rgb = donor[active, :3]
        lin_base = lut[base_rgb]
        lin_donor = lut[donor_rgb]
        eps = _mcr_np.float32(1e-4)
        w3 = weight[:, None]
        dark = _mcr_np.zeros_like(weight)

        if mode in ("replace", "copy"):
            lin_out = lin_base * (1.0 - w3) + lin_donor * w3
        elif mode in ("darken_ratio", "ratio"):
            lin_ref = lut[ref[active, :3]]
            darken_only = mode == "darken_ratio"
            upper = 1.0 if darken_only else 2.0
            if neutral:
                l_ref = lin_ref @ _mcr_LUMA
                l_donor = lin_donor @ _mcr_LUMA
                ratio = _mcr_np.clip((l_donor + eps) / (l_ref + eps), 0.0, upper)
                dark = _mcr_np.clip(weight * (1.0 - ratio), 0.0, 1.0)
                lin_out = lin_base * (1.0 - weight * (1.0 - ratio))[:, None]
            else:
                ratio_rgb = _mcr_np.clip((lin_donor + eps) / (lin_ref + eps), 0.0, upper)
                lin_out = lin_base * (1.0 - w3 * (1.0 - ratio_rgb))
                l_ratio = ratio_rgb @ _mcr_LUMA
                dark = _mcr_np.clip(weight * (1.0 - l_ratio), 0.0, 1.0)
        elif mode in ("luma_match", "luminance_matched"):
            l_base = lin_base @ _mcr_LUMA
            l_donor = lin_donor @ _mcr_LUMA
            base_med = float(_mcr_np.median(l_base))
            donor_med = float(_mcr_np.median(l_donor))
            gain_f = float(_mcr_np.clip((base_med + 1e-4) / (donor_med + 1e-4), 0.5, 2.0))
            luma_match_gain = gain_f
            lin_matched = _mcr_np.clip(lin_donor * _mcr_np.float32(gain_f), 0.0, 1.0)
            lin_out = lin_base * (1.0 - w3) + lin_matched * w3
        elif mode == "luma":
            l_base = lin_base @ _mcr_LUMA
            l_donor = lin_donor @ _mcr_LUMA
            l_ratio = _mcr_np.clip((l_donor + eps) / (l_base + eps), 0.25, 4.0)
            lin_out = lin_base * (1.0 - weight + weight * l_ratio)[:, None]
        else:  # chroma
            l_base = lin_base @ _mcr_LUMA
            l_donor = lin_donor @ _mcr_LUMA
            c_scale = _mcr_np.clip((l_base + eps) / (l_donor + eps), 0.25, 4.0)[:, None]
            lin_chroma = _mcr_np.clip(lin_donor * c_scale, 0.0, 1.0)
            lin_out = lin_base * (1.0 - w3) + lin_chroma * w3

        new_rgb = _mcr_np.clip(_mcr_np.rint(_mcr_srgb(lin_out) * 255.0), 0.0, 255.0).astype(_mcr_np.uint8)
        if mode == "darken_ratio":
            new_rgb = _mcr_np.minimum(new_rgb, base_rgb)

        out[active, :3] = new_rgb
        if mode in ("darken_ratio", "ratio"):
            shadow_map[active] = dark.astype(_mcr_np.float32)

        diff = new_rgb.astype(_mcr_np.int16) - base_rgb.astype(_mcr_np.int16)
        abs_diff = _mcr_np.abs(diff)
        changed = abs_diff.max(axis=1) > 0
        changed_px = int(changed.sum())
        if mode in ("darken_ratio", "ratio"):
            shadow_hit = dark > 0.01
            shadow_px = int(shadow_hit.sum())
            if shadow_px > 0:
                mean_darkening = float(dark[shadow_hit].mean())
                max_darkening = float(dark.max())
        if changed_px > 0:
            l_diff = diff @ _mcr_np.array([0.2126, 0.7152, 0.0722], dtype=_mcr_np.float64)
            mean_luma_delta = float(l_diff[changed].mean())
            mean_abs_rgb_delta = float(abs_diff[changed].mean())
            max_channel_delta = int(abs_diff.max())

    measurements = {
        "activePixels": int(active.sum()),
        "changedPixels": int(changed_px),
        "protectedPixels": int((prot_bool & (donor_cov > 0.0)).sum()),
        "peopleProtectedPixels": int((people_bool & (donor_cov > 0.0)).sum()),
        "shadowPixels": int(shadow_px),
        "meanDarkening": round(float(mean_darkening), 4),
        "maxDarkening": round(float(max_darkening), 4),
        "meanLumaDelta": round(float(mean_luma_delta), 2),
        "meanAbsRgbDelta": round(float(mean_abs_rgb_delta), 2),
        "maxChannelDelta": int(max_channel_delta),
        "lumaMatchGain": round(float(luma_match_gain), 4),
        "strength": round(float(strength_f), 3),
        "featherPx": round(float(feather_f), 2),
        "neutral": int(bool(neutral)),
    }
    return {
        "revision": MERGE_CANDIDATE_REGIONS_REVISION,
        "pixels": out,
        "weight": weight_map,
        "shadow": shadow_map,
        "measurements": measurements,
    }
