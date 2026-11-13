"""add_contact_shadow: soft contact (and optional cast) shadows under pasted subjects, one call.

Host-shipped experiment prelude (NumPy/SciPy only). Darkens scene pixels multiplicatively in linear light, never
subject pixels or alpha, inside edit_mask and ground_mask; float32 padded windows and a reduced cast-blur grid
keep a 4.19 MP call inside the 512 MiB / 1 CPU sandbox.
"""
import math as _shd_math
import numpy as _shd_np
from scipy import ndimage as _shd_ndi

CONTACT_SHADOW_REVISION = "add-contact-shadow-v3"
_shd_FLAT = 1.5  # contact shadow is this many times wider than tall (ground perspective)
_shd_SLAB = 0.03  # lowest fraction of each part's height that rests on the ground
_shd_SOFT = 0.03  # default softness / part height
_shd_MIN_PART = 0.02  # smaller parts (area / largest) are ignored specks
_shd_FADE = 0.6  # cast shadow opacity lost at its far tip


def _shd_linear(srgb):
    return _shd_np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def _shd_srgb(linear):
    linear = _shd_np.clip(linear, 0.0, 1.0)
    return _shd_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)


def _shd_ring_sharpness(before, after, shadow):
    # Detector k_dark_sharpness: mean added vertical Sobel |dL*| where L* fell > 10 (rings ~25, soft <9).
    ys, xs = _shd_np.nonzero(shadow)
    if ys.size < 31:
        return 0.0
    win = slice(max(0, ys.min() - 3), ys.max() + 4), slice(max(0, xs.min() - 3), xs.max() + 4)
    ls, lc = [_shd_np.cbrt(sum(k * _shd_linear(_shd_ndi.gaussian_filter(a[win][..., c] / _shd_np.float32(255), 1.0))
                               for c, k in enumerate((0.2126, 0.7152, 0.0722)))) * 116 for a in (before, after)]
    dark = (ls - lc > 10) & (shadow[win] > 0)
    gain = abs(_shd_ndi.sobel(lc, 0)) - abs(_shd_ndi.sobel(ls, 0))
    return round(float(gain[dark].mean()), 2) if dark.sum() > 30 else 0.0


def _shd_field(name, value, h, w):
    if value is None:
        return _shd_np.ones((h, w), _shd_np.float32)
    arr = _shd_np.asarray(value)
    if arr.shape != (h, w):
        raise ValueError(f"{name} must be HxW on the image grid")
    if arr.dtype == _shd_np.bool_:
        return arr.astype(_shd_np.float32)
    arr = arr.astype(_shd_np.float32)
    if not _shd_np.isfinite(arr).all():
        raise ValueError(f"{name} must be finite")
    return _shd_np.clip(arr / 255.0 if arr.max() > 1.0 else arr, 0.0, 1.0)


def _shd_contact_into(contact, body, height, soft, strength, h, w, yy):
    # One part's contact ellipse, max-combined into contact.
    rows = _shd_np.nonzero(body.any(1))[0]
    bottom = int(rows[-1])
    slab_top = bottom - max(3, int(round(_shd_SLAB * height)))
    seed = body & (yy >= slab_top)
    cols = _shd_np.nonzero(seed.any(0))[0]
    off_frame = bottom >= h - 2
    if strength > 0 and not off_frame:
        reach_px = int(_shd_math.ceil(4.5 * soft)) + 2
        cy0, cy1 = max(0, int(_shd_math.floor(slab_top - soft)) - 1), min(h, bottom + reach_px + 1)
        cx0, cx1 = max(0, int(cols[0]) - reach_px), min(w, int(cols[-1]) + reach_px + 1)
        dist = _shd_ndi.distance_transform_edt(~seed[cy0:cy1, cx0:cx1], sampling=(_shd_FLAT, 1.0)).astype(contact.dtype)
        climb = _shd_np.clip(1.0 - (slab_top - yy[cy0:cy1]) / soft, 0.0, 1.0)
        _shd_np.maximum(contact[cy0:cy1, cx0:cx1], strength * _shd_np.exp(-0.5 * (dist / soft) ** 2) * climb,
                        out=contact[cy0:cy1, cx0:cx1])
        del dist, climb
    return cols, off_frame


def _shd_cast_into(cast, body, bottom, height, length, soft, light, strength, h, w):
    # One part's sheared silhouette, max-combined into cast.
    vx, vy = -_shd_math.cos(_shd_math.radians(light)), _shd_math.sin(_shd_math.radians(light))
    ys, xs = _shd_np.nonzero(body)
    t = ((bottom - ys) / max(height - 1, 1)).astype(_shd_np.float32)
    tx = _shd_np.rint(xs + t * (length * vx)).astype(_shd_np.int32)
    ty = _shd_np.rint(bottom + t * (length * vy)).astype(_shd_np.int32)
    del ys, xs
    keep = (tx >= 0) & (tx < w) & (ty >= 0) & (ty < h)
    tx, ty, t = tx[keep], ty[keep], t[keep]
    del keep
    if not tx.size:
        return
    # Wide blurs run on a grid reduced by about softness/4 (block means in, linear zoom out).
    f = max(1, int(soft // 4))
    pad = int(_shd_math.ceil(12.0 * soft)) + 4
    cy0, cy1 = max(0, int(ty.min()) - pad), min(h, int(ty.max()) + pad + 1)
    cx0, cx1 = max(0, int(tx.min()) - pad), min(w, int(tx.max()) + pad + 1)
    hr, wr = -(-(cy1 - cy0) // f), -(-(cx1 - cx0) // f)
    ry, rx = ty - cy0, tx - cx0
    del tx, ty
    hits = _shd_np.zeros((cy1 - cy0, cx1 - cx0), bool)
    hits[ry, rx] = True
    occ = _shd_ndi.binary_fill_holes(_shd_ndi.binary_closing(hits, iterations=2))

    def _shd_reduce(field):
        grid = _shd_np.zeros((hr * f, wr * f), _shd_np.float32)
        grid[:field.shape[0], :field.shape[1]] = field
        return grid.reshape(hr, f, wr, f).mean(axis=(1, 3), dtype=_shd_np.float32)

    occ_r, hit_r = _shd_reduce(occ), _shd_reduce(hits)
    del occ, hits
    ridx = (ry // f) * wr + rx // f
    del ry, rx
    count = _shd_np.bincount(ridx, minlength=hr * wr).reshape(hr, wr).astype(_shd_np.float32)
    tsum = _shd_np.bincount(ridx, weights=t, minlength=hr * wr).reshape(hr, wr).astype(_shd_np.float32)
    del ridx, t
    tmean = _shd_np.where(count > 0, tsum / _shd_np.maximum(count, 1.0), 0.0).astype(_shd_np.float32)
    del count, tsum
    sigma_far = 3.0 * soft / f
    tt = _shd_np.clip(_shd_ndi.gaussian_filter(tmean * hit_r, sigma_far)
                      / _shd_np.maximum(_shd_ndi.gaussian_filter(hit_r, sigma_far), 1e-6), 0.0, 1.0)
    del tmean, hit_r
    near = _shd_ndi.gaussian_filter(occ_r, 0.5 * soft / f)
    far = _shd_ndi.gaussian_filter(occ_r, sigma_far)
    del occ_r
    cast_r = (strength * (1.0 - _shd_FADE * tt) * (near * (1.0 - tt) + far * tt)).astype(_shd_np.float32)
    del near, far, tt
    if f > 1:
        cast_r = _shd_ndi.zoom(cast_r, f, order=1, mode="nearest", grid_mode=True)
    _shd_np.maximum(cast[cy0:cy1, cx0:cx1], cast_r[:cy1 - cy0, :cx1 - cx0], out=cast[cy0:cy1, cx0:cx1])


def add_contact_shadow(image_rgba, subject_mask, *, light_dir_deg=None, contact_strength=0.5, cast_strength=0.0,
                       cast_length_px=None, softness_px=None, ground_mask=None, edit_mask=None, components="all"):
    """Darken the scene where each subject part meets the ground (model-facing docs: pythonToolCatalog.ts).

    subject_mask: HxW bool or float [0,1]; >= 0.5 is subject, never changed. components "all" grounds every
      connected part with >= _shd_MIN_PART of the largest part's area on its own base row, slab, softness and
      cast, max-combined (never summed); "largest" is v1, byte-identical given v1's contact_strength=0.45.
      A part whose base is the bottom edge gets no contact shadow (off frame). softness_px default max(4, _shd_SOFT x part height); cast_length_px
      default 0.4 x part height. light_dir_deg None picks 225 or 315 from the brighter half of the parts.
    Returns revision, pixels, shadow (float32 HxW) and measurements (<= 18 keys; the contact geometry keys
    describe the largest part): see the catalog's returns text.
    """
    img = _shd_np.asarray(image_rgba)
    if img.dtype != _shd_np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError("shadow image must be uint8 HxWx4 RGBA")
    if components not in ("all", "largest"):
        raise ValueError('components must be "all" or "largest"')
    h, w = img.shape[:2]
    if h < 8 or w < 8 or h * w > 4_194_304:
        raise ValueError("shadow image size is out of bounds")
    cover = _shd_field("subject_mask", subject_mask, h, w)
    labels, count = _shd_ndi.label(cover >= 0.5)
    if count == 0 or (cover >= 0.5).all():
        raise ValueError("subject_mask needs both subject and scene pixels")
    areas = _shd_np.bincount(labels.ravel())[1:]
    largest_id = int(_shd_np.argmax(areas)) + 1
    eligible = [largest_id] + [int(i) + 1 for i in _shd_np.argsort(-areas, kind="stable")
                               if int(i) + 1 != largest_id and areas[i] >= _shd_MIN_PART * areas[largest_id - 1]]
    parts = eligible if components == "all" else [largest_id]
    contact_strength, cast_strength = float(contact_strength), float(cast_strength)
    if not (0.0 <= contact_strength <= 1.0 and 0.0 <= cast_strength <= 1.0):
        raise ValueError("contact_strength and cast_strength must be 0..1")
    if softness_px is not None and not 1.0 <= float(softness_px) <= 128.0:
        raise ValueError("softness_px must be 1..128")
    if cast_length_px is not None and not 0.0 <= float(cast_length_px) <= 2.0 * max(h, w):
        raise ValueError("cast_length_px is out of bounds")
    yy = _shd_np.arange(h, dtype=_shd_np.float32)[:, None]
    shadow_dtype = _shd_np.float32

    # Per-part fields live in padded windows and are max-combined: overlapping parts never stack darker.
    contact = _shd_np.zeros((h, w), shadow_dtype)
    geometry = []
    grounded = off_frames = 0
    for k, part in enumerate(parts):
        body = labels == part
        rows = _shd_np.nonzero(body.any(1))[0]
        top, bottom = int(rows[0]), int(rows[-1])
        height = bottom - top + 1
        soft = max(4.0, _shd_SOFT * height) if softness_px is None else float(softness_px)
        length = 0.4 * height if cast_length_px is None else float(cast_length_px)
        cols, off_frame = _shd_contact_into(contact, body, height, soft, contact_strength, h, w, yy)
        off_frames += int(off_frame)
        grounded += int(contact_strength > 0 and not off_frame)
        geometry.append((part, bottom, height, soft, length))
        if k == 0:
            main = dict(bottom=bottom, height=height, soft=soft, length=length, cols=cols, off_frame=off_frame)
        del body

    if light_dir_deg is None:
        body = labels == largest_id if len(parts) == 1 else _shd_np.isin(labels, parts)
        ys, xs = _shd_np.nonzero(body)
        luma = img[ys, xs, :3].astype(_shd_np.float32) @ _shd_np.array([0.2126, 0.7152, 0.0722], _shd_np.float32)
        mid = xs.mean()
        left, right = luma[xs < mid], luma[xs >= mid]
        light = 225.0 if left.size and right.size and left.mean() >= right.mean() else 315.0
        del body, ys, xs, luma, left, right
    else:
        light = float(light_dir_deg) % 360.0
    cast = _shd_np.zeros((h, w), shadow_dtype)
    if cast_strength > 0:
        for part, bottom, height, soft, length in geometry:
            if length > 0:
                _shd_cast_into(cast, labels == part, bottom, height, length, soft, light, cast_strength, h, w)
    del labels

    scene = (1.0 - cover) * (cover < 0.5)
    del cover
    scene *= _shd_field("ground_mask", ground_mask, h, w)
    scene *= img[..., 3] > 0
    if edit_mask is not None:
        scene *= _shd_field("edit_mask", _shd_np.asarray(edit_mask).astype(bool), h, w)
    shadow = 1.0 - (1.0 - contact) * (1.0 - cast)
    shadow *= scene
    _shd_np.clip(shadow, 0.0, 1.0, out=shadow)
    shadow[shadow < 1e-3] = 0.0
    result = img.copy()
    hit = shadow > 0
    changed = _shd_np.zeros((h, w), bool)
    max_delta = 0
    if hit.any():
        before = img[..., :3][hit]
        lut = _shd_linear(_shd_np.arange(256, dtype=_shd_np.float64) / 255.0).astype(_shd_np.float32)
        lin = lut[before]
        lin *= (1.0 - shadow[hit])[:, None]
        lin = _shd_srgb(lin)
        lin *= 255.0
        new = _shd_np.minimum(_shd_np.clip(_shd_np.rint(lin), 0, 255).astype(_shd_np.uint8), before)  # never brighten
        del lin
        result[..., :3][hit] = new
        step = (before.astype(_shd_np.int16) - new.astype(_shd_np.int16)).max(-1)
        changed[hit] = step > 0
        max_delta = int(step.max())
        del before, new, step
    result[..., 3] = img[..., 3]
    cols = main["cols"]
    flat = {"shadowPixels": int(changed.sum()),
            "meanDarkening": round(float(shadow[changed].mean()), 4) if changed.any() else 0.0,
            "maxDarkening": round(float(shadow.max()), 4),
            "contactRowY": main["bottom"], "contactOffFrame": int(main["off_frame"]),
            "contactX0": int(cols[0]), "contactX1": int(cols[-1]) + 1,
            "contactPixels": int((changed & (contact * scene > 1e-3)).sum()),
            "castPixels": int((changed & (cast * scene > 1e-3)).sum()),
            "lightDirDeg": round(light, 1), "castLengthPx": round(main["length"] if cast_strength > 0 else 0.0, 1),
            "softnessPx": round(main["soft"], 1), "subjectHeightPx": main["height"], "maxChannelDelta": max_delta,
            "ringSharpness": _shd_ring_sharpness(img[..., :3], result[..., :3], shadow),
            "components": len(eligible), "componentsGrounded": grounded, "componentsOffFrame": off_frames}
    return {"revision": CONTACT_SHADOW_REVISION, "pixels": result, "shadow": shadow, "measurements": flat}
