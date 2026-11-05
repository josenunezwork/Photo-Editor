"""Match a pasted subject's tone, contrast and color cast to its scene in one call.

Shipped by the host runner as an experiment prelude (no toolkit image rebuild):
it runs inside the qualified toolkit image and uses only NumPy/SciPy. Scene
statistics come from a ring just outside the subject, subject statistics from
its interior (the outer rim excluded), both in CIE Lab from linear light. The
correction is a clamped mean/std transfer applied only to subject pixels inside
edit_mask, ramped in at the rim; every other pixel and all alpha bytes are kept.
"""
import numpy as _hrm_np
from scipy import ndimage as _hrm_ndi

HARMONIZE_REVISION = "harmonize-subject-to-scene-v1"
_hrm_RIM = 2  # subject rim excluded from its statistics, px
_hrm_L_SHIFT = 12.0  # max L mean shift, Lab units
_hrm_L_GAIN = (0.8, 1.25)  # L std gain clamp
_hrm_AB_SHIFT = 6.0  # max a/b cast shift, Lab units
_hrm_C_GAIN = (0.9, 1.1)  # chroma std gain clamp
_hrm_NEUTRAL = 8.0  # Lab chroma below which a pixel shows the illuminant cast
_hrm_MIN_NEUTRAL = 200  # neutral pixels needed on each side for a white-balance cast
_hrm_M = _hrm_np.array([[0.4124564, 0.3575761, 0.1804375],
                        [0.2126729, 0.7151522, 0.0721750],
                        [0.0193339, 0.1191920, 0.9503041]])
_hrm_WHITE = _hrm_np.array([0.95047, 1.0, 1.08883])


def _hrm_lab(rgb8):
    s = rgb8.astype(_hrm_np.float64) / 255.0
    lin = _hrm_np.where(s <= 0.04045, s / 12.92, ((s + 0.055) / 1.055) ** 2.4)
    t = (lin @ _hrm_M.T) / _hrm_WHITE
    f = _hrm_np.where(t > 216 / 24389, _hrm_np.cbrt(t), (24389 / 27 * t + 16) / 116)
    return _hrm_np.stack([116 * f[:, 1] - 16, 500 * (f[:, 0] - f[:, 1]), 200 * (f[:, 1] - f[:, 2])], 1)


def _hrm_rgb8(lab):
    fy = (lab[:, 0] + 16) / 116
    f = _hrm_np.stack([fy + lab[:, 1] / 500, fy, fy - lab[:, 2] / 200], 1)
    t = _hrm_np.where(f ** 3 > 216 / 24389, f ** 3, (116 * f - 16) / (24389 / 27))
    lin = _hrm_np.clip((t * _hrm_WHITE) @ _hrm_np.linalg.inv(_hrm_M).T, 0.0, 1.0)
    s = _hrm_np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
    return _hrm_np.clip(_hrm_np.rint(s * 255.0), 0, 255).astype(_hrm_np.uint8)


def _hrm_stats(lab):
    chroma = _hrm_np.hypot(lab[:, 1], lab[:, 2])
    neutral = (chroma < _hrm_NEUTRAL) & (lab[:, 0] > 15) & (lab[:, 0] < 97)
    return lab.mean(0), lab[:, 0].std(), chroma.std(), neutral


def harmonize_subject_to_scene(image_rgba, subject_mask, *, strength=1.0, band_px=24, edit_mask=None,
                               match=("tone", "color", "contrast")):
    """Pull the subject's tone, contrast and color cast toward the surrounding scene.

    image_rgba: uint8 straight-alpha sRGB HxWx4 (the current composite).
    subject_mask: HxW bool, or float in [0,1] (SAM mask or layer alpha); >= 0.5
      is the subject. A float mask also ramps the correction in at its soft rim.
    strength: 0..1 fraction of the clamped correction applied.
    band_px: 4..96 width of the scene ring outside the subject that is measured
      (the 2 px next to the outline are skipped as mixed pixels).
    edit_mask: optional HxW bool; pixels outside subject & edit_mask never change.
    match: any of "tone" (L mean shift, at most 12 Lab units), "contrast" (L std
      gain clamped 0.8..1.25) and "color" (a/b cast shift, at most 6 Lab units
      each, plus chroma std gain clamped 0.9..1.1). The cast is measured on
      near-neutral pixels (Lab chroma < 8) when both sides have >= 200 of them
      (white balance), else it is half the mean a/b difference (content-biased).
    Statistics: scene from the ring, subject from its interior >= 2 px inside.
    Returns dict: revision, uint8 RGBA pixels (source-sized; ready to return),
    gains (lShift, lGain, aShift, bShift, chromaGain) and measurements (flat
    numbers, <= 20 keys, ready to return: deltaEBefore/deltaEAfter between the
    subject interior and ring mean Lab, castDeltaEBefore/After between their
    neutral casts (-1 without neutrals), the applied gains, clampedGains,
    colorFromNeutrals, ring/subject pixel counts and L means, changedPixels,
    maxChannelDelta). All alpha bytes are unchanged.
    """
    img = _hrm_np.asarray(image_rgba)
    if img.dtype != _hrm_np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError("harmonize image must be uint8 HxWx4 RGBA")
    h, w = img.shape[:2]
    if h < 8 or w < 8 or h * w > 4_194_304:
        raise ValueError("harmonize image size is out of bounds")
    mask = _hrm_np.asarray(subject_mask)
    if mask.shape != (h, w):
        raise ValueError("subject_mask must be HxW on the image grid")
    if mask.dtype == _hrm_np.bool_:
        cover = mask.astype(_hrm_np.float64)
    else:
        cover = mask.astype(_hrm_np.float64)
        if not _hrm_np.isfinite(cover).all():
            raise ValueError("subject_mask must be finite")
        if cover.max() > 1.0:
            cover = cover / 255.0
        cover = _hrm_np.clip(cover, 0.0, 1.0)
    inside = cover >= 0.5
    if not inside.any() or inside.all():
        raise ValueError("subject_mask needs both subject and scene pixels")
    strength = float(strength)
    if not 0.0 <= strength <= 1.0:
        raise ValueError("strength must be 0..1")
    band = int(band_px)
    if not 4 <= band <= 96:
        raise ValueError("band_px must be 4..96")
    match = (match,) if isinstance(match, str) else tuple(match)
    if not match or any(m not in ("tone", "color", "contrast") for m in match):
        raise ValueError("match must name 'tone', 'color' and/or 'contrast'")
    allowed = _hrm_np.ones((h, w), bool) if edit_mask is None else _hrm_np.asarray(edit_mask).astype(bool)
    if allowed.shape != (h, w):
        raise ValueError("edit_mask must be HxW on the image grid")
    visible = img[..., 3] > 0
    depth_in = _hrm_ndi.distance_transform_edt(inside)
    depth_out = _hrm_ndi.distance_transform_edt(~inside)
    core = inside & (depth_in > _hrm_RIM) & visible
    if core.sum() < 64:
        core = inside & visible
    ring = (~inside) & (depth_out > _hrm_RIM) & (depth_out <= band + _hrm_RIM) & visible
    if core.sum() < 16 or ring.sum() < 16:
        raise ValueError("subject interior or scene ring has too few visible pixels")
    rgb = img[..., :3]
    lab_s, lab_r = _hrm_lab(rgb[core]), _hrm_lab(rgb[ring])
    (mu_s, ls_s, cs_s, neu_s), (mu_r, ls_r, cs_r, neu_r) = _hrm_stats(lab_s), _hrm_stats(lab_r)
    clamped = 0

    def clamp(value, lo, hi):
        nonlocal clamped
        if value < lo or value > hi:
            clamped += 1
        return min(max(value, lo), hi)

    l_shift = clamp(mu_r[0] - mu_s[0], -_hrm_L_SHIFT, _hrm_L_SHIFT) if "tone" in match else 0.0
    l_gain = clamp(ls_r / max(ls_s, 1e-6), *_hrm_L_GAIN) if "contrast" in match else 1.0
    from_neutrals = neu_s.sum() >= _hrm_MIN_NEUTRAL and neu_r.sum() >= _hrm_MIN_NEUTRAL
    cast_s = lab_s[neu_s, 1:].mean(0) if neu_s.any() else None
    cast_r = lab_r[neu_r, 1:].mean(0) if neu_r.any() else None
    if "color" in match:
        diff = cast_r - cast_s if from_neutrals else 0.5 * (mu_r[1:] - mu_s[1:])
        a_shift = clamp(diff[0], -_hrm_AB_SHIFT, _hrm_AB_SHIFT)
        b_shift = clamp(diff[1], -_hrm_AB_SHIFT, _hrm_AB_SHIFT)
        c_gain = clamp(cs_r / max(cs_s, 1e-6), *_hrm_C_GAIN)
    else:
        a_shift = b_shift = 0.0
        c_gain = 1.0
    l_shift, a_shift, b_shift = strength * l_shift, strength * a_shift, strength * b_shift
    l_gain, c_gain = 1.0 + strength * (l_gain - 1.0), 1.0 + strength * (c_gain - 1.0)

    def apply(lab):
        out = lab.copy()
        out[:, 0] = (lab[:, 0] - mu_s[0]) * l_gain + mu_s[0] + l_shift
        out[:, 1] = (lab[:, 1] - mu_s[1]) * c_gain + mu_s[1] + a_shift
        out[:, 2] = (lab[:, 2] - mu_s[2]) * c_gain + mu_s[2] + b_shift
        return out

    # Ramp: soft-mask coverage, or a 1 px Gaussian feather of a hard outline; only subject pixels change.
    soft = mask.dtype != _hrm_np.bool_ and bool(((cover > 0.02) & (cover < 0.98)).any())
    ramp = cover if soft else _hrm_np.clip(_hrm_ndi.gaussian_filter(cover, 1.0), 0.0, 1.0)
    target = inside & allowed & visible & (ramp > 0)
    result = img.copy()
    if target.any():
        src = rgb[target]
        new = _hrm_rgb8(apply(_hrm_lab(src)))
        wgt = ramp[target][:, None]
        result[..., :3][target] = _hrm_np.clip(_hrm_np.rint(src * (1.0 - wgt) + new * wgt), 0, 255).astype(_hrm_np.uint8)
    result[..., 3] = img[..., 3]
    delta = _hrm_np.abs(result[..., :3].astype(int) - img[..., :3].astype(int)).max(-1)
    after_core = core & allowed
    lab_after = _hrm_lab(result[..., :3][core])  # the cast is re-measured on the same neutral pixels
    mu_after = lab_after.mean(0)
    cast_after = lab_after[neu_s, 1:].mean(0) if neu_s.any() else None

    def cast_de(a, b):
        return round(float(_hrm_np.linalg.norm(a - b)), 2) if a is not None and b is not None else -1.0

    gains = {"lShift": round(float(l_shift), 3), "lGain": round(float(l_gain), 4), "aShift": round(float(a_shift), 3),
             "bShift": round(float(b_shift), 3), "chromaGain": round(float(c_gain), 4)}
    flat = {"deltaEBefore": round(float(_hrm_np.linalg.norm(mu_s - mu_r)), 2),
            "deltaEAfter": round(float(_hrm_np.linalg.norm(mu_after - mu_r)), 2),
            "castDeltaEBefore": cast_de(cast_s, cast_r), "castDeltaEAfter": cast_de(cast_after, cast_r),
            **gains, "clampedGains": clamped, "colorFromNeutrals": int(from_neutrals and "color" in match),
            "ringPixels": int(ring.sum()), "subjectPixels": int(core.sum()), "editedSubjectPixels": int(after_core.sum()),
            "ringL": round(float(mu_r[0]), 2), "subjectLBefore": round(float(mu_s[0]), 2),
            "subjectLAfter": round(float(mu_after[0]), 2),
            "changedPixels": int((delta > 0).sum()), "maxChannelDelta": int(delta.max())}
    return {"revision": HARMONIZE_REVISION, "pixels": result, "gains": gains, "measurements": flat}
