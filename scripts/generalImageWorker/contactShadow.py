"""Ground a pasted subject with a soft contact shadow (and optional cast shadow) in one call.

Shipped by the host runner as an experiment prelude (no toolkit image rebuild):
it runs inside the qualified toolkit image and uses only NumPy/SciPy. Scene
pixels around the subject's lowest contour rows are darkened multiplicatively in
linear light; the optional cast shadow is the subject silhouette sheared along
the ground away from the light, softening with distance. Shadows only darken,
never touch subject pixels, stay inside edit_mask and ground_mask, and keep all
alpha bytes. Work stays in float32 inside padded windows around the contact
slab and the cast silhouette, and the wide cast blurs run on a grid reduced by
about softness/4, so a 4.19 MP call fits the 512 MiB / 1 CPU sandbox.
"""
import math as _shd_math
import numpy as _shd_np
from scipy import ndimage as _shd_ndi

CONTACT_SHADOW_REVISION = "add-contact-shadow-v1"
_shd_FLAT = 1.5  # contact shadow is this many times wider than tall (ground perspective)
_shd_SLAB = 0.03  # lowest fraction of the subject height that rests on the ground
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


def add_contact_shadow(image_rgba, subject_mask, *, light_dir_deg=None, contact_strength=0.45, cast_strength=0.0,
                       cast_length_px=None, softness_px=None, ground_mask=None, edit_mask=None):
    """Darken the scene where the subject meets the ground.

    image_rgba: uint8 straight-alpha sRGB HxWx4 (the current composite).
    subject_mask: HxW bool, or float in [0,1]; >= 0.5 is the subject (largest
      connected part). Subject pixels never change; soft rim pixels below 0.5
      darken by their scene share (1 - mask).
    contact_strength: 0..1 peak linear-light darkening of the contact shadow, an
      ellipse 1.5x wider than tall hugging the lowest 3% of the subject (its feet or
      base) that fades out above that slab. Skipped when the subject's lowest
      row is the image's bottom edge (contactOffFrame = 1).
    cast_strength: 0..1 peak darkening of the cast shadow (0 = none).
    light_dir_deg: image-plane direction the light comes from, counterclockwise
      from +x with y up: 0 right, 90 behind the subject (shadow comes toward the
      viewer), 180 left, 270 the camera side (shadow falls behind). None
      estimates front-left (225) or front-right (315) from the brighter half of
      the subject. The silhouette is sheared along the opposite direction.
    cast_length_px: image length of the cast shadow of the subject's top (default
      0.4x subject height, at most 2x).
    softness_px: contact blur (default max(4, 3% of subject height), 1..128); the
      cast shadow softens from 0.5x to 3x this with distance from the contact.
    ground_mask: optional HxW bool or float [0,1]: where shadow may fall (floor).
    edit_mask: optional HxW bool; pixels outside it never change.
    Returns dict: revision, uint8 RGBA pixels (source-sized; ready to return),
    shadow (float32 HxW darkening 0..1) and measurements (flat numbers, <= 16 keys,
    ready to return: shadowPixels, meanDarkening, maxDarkening, contactRowY,
    contactOffFrame, contactX0, contactX1, contactPixels, castPixels,
    lightDirDeg, castLengthPx, softnessPx, subjectHeightPx, maxChannelDelta,
    ringSharpness).
    """
    img = _shd_np.asarray(image_rgba)
    if img.dtype != _shd_np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError("shadow image must be uint8 HxWx4 RGBA")
    h, w = img.shape[:2]
    if h < 8 or w < 8 or h * w > 4_194_304:
        raise ValueError("shadow image size is out of bounds")
    cover = _shd_field("subject_mask", subject_mask, h, w)
    labels, count = _shd_ndi.label(cover >= 0.5)
    if count == 0 or (cover >= 0.5).all():
        raise ValueError("subject_mask needs both subject and scene pixels")
    body = labels == (_shd_np.argmax(_shd_np.bincount(labels.ravel())[1:]) + 1)
    contact_strength, cast_strength = float(contact_strength), float(cast_strength)
    if not (0.0 <= contact_strength <= 1.0 and 0.0 <= cast_strength <= 1.0):
        raise ValueError("contact_strength and cast_strength must be 0..1")
    rows = _shd_np.nonzero(body.any(1))[0]
    top, bottom = int(rows[0]), int(rows[-1])
    height = bottom - top + 1
    soft = max(4.0, 0.03 * height) if softness_px is None else float(softness_px)
    if not 1.0 <= soft <= 128.0:
        raise ValueError("softness_px must be 1..128")
    length = 0.4 * height if cast_length_px is None else float(cast_length_px)
    if not 0.0 <= length <= 2.0 * max(h, w):
        raise ValueError("cast_length_px is out of bounds")
    del labels
    yy = _shd_np.arange(h, dtype=_shd_np.float32)[:, None]
    shadow_dtype = _shd_np.float32

    # Each shadow lives in a padded window clipped to the frame (contact: the
    # base slab + 4.5 softness; cast: the sheared silhouette + 4 x its widest
    # blur sigma), so a large source never allocates full-frame float64 fields.
    slab_top = bottom - max(3, int(round(_shd_SLAB * height)))
    seed = body & (yy >= slab_top)
    cols = _shd_np.nonzero(seed.any(0))[0]
    off_frame = bottom >= h - 2
    contact = _shd_np.zeros((h, w), shadow_dtype)
    if contact_strength > 0 and not off_frame:
        reach_px = int(_shd_math.ceil(4.5 * soft)) + 2
        cy0, cy1 = max(0, int(_shd_math.floor(slab_top - soft)) - 1), min(h, bottom + reach_px + 1)
        cx0, cx1 = max(0, int(cols[0]) - reach_px), min(w, int(cols[-1]) + reach_px + 1)
        dist = _shd_ndi.distance_transform_edt(~seed[cy0:cy1, cx0:cx1], sampling=(_shd_FLAT, 1.0)).astype(shadow_dtype)
        climb = _shd_np.clip(1.0 - (slab_top - yy[cy0:cy1]) / soft, 0.0, 1.0)
        contact[cy0:cy1, cx0:cx1] = contact_strength * _shd_np.exp(-0.5 * (dist / soft) ** 2) * climb
        del dist, climb
    del seed

    if light_dir_deg is None:
        ys, xs = _shd_np.nonzero(body)
        luma = img[ys, xs, :3].astype(_shd_np.float32) @ _shd_np.array([0.2126, 0.7152, 0.0722], _shd_np.float32)
        mid = xs.mean()
        left, right = luma[xs < mid], luma[xs >= mid]
        light = 225.0 if left.size and right.size and left.mean() >= right.mean() else 315.0
        del ys, xs, luma, left, right
    else:
        light = float(light_dir_deg) % 360.0
    cast = _shd_np.zeros((h, w), shadow_dtype)
    if cast_strength > 0 and length > 0:
        vx, vy = -_shd_math.cos(_shd_math.radians(light)), _shd_math.sin(_shd_math.radians(light))
        ys, xs = _shd_np.nonzero(body)
        t = ((bottom - ys) / max(height - 1, 1)).astype(_shd_np.float32)
        tx = _shd_np.rint(xs + t * (length * vx)).astype(_shd_np.int32)
        ty = _shd_np.rint(bottom + t * (length * vy)).astype(_shd_np.int32)
        del ys, xs
        keep = (tx >= 0) & (tx < w) & (ty >= 0) & (ty < h)
        tx, ty, t = tx[keep], ty[keep], t[keep]
        del keep
        if tx.size:
            # Blurs at sigma 3 x softness run on a grid reduced by about softness/4
            # (block means in, grid-aligned linear zoom out); small softness stays 1:1.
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
            cast_r = (cast_strength * (1.0 - _shd_FADE * tt) * (near * (1.0 - tt) + far * tt)).astype(_shd_np.float32)
            del near, far, tt
            if f > 1:
                cast_r = _shd_ndi.zoom(cast_r, f, order=1, mode="nearest", grid_mode=True)
            cast[cy0:cy1, cx0:cx1] = cast_r[:cy1 - cy0, :cx1 - cx0]
            del cast_r
        else:
            del tx, ty, t
    del body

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
    flat = {"shadowPixels": int(changed.sum()),
            "meanDarkening": round(float(shadow[changed].mean()), 4) if changed.any() else 0.0,
            "maxDarkening": round(float(shadow.max()), 4),
            "contactRowY": bottom, "contactOffFrame": int(off_frame),
            "contactX0": int(cols[0]), "contactX1": int(cols[-1]) + 1,
            "contactPixels": int((changed & (contact * scene > 1e-3)).sum()),
            "castPixels": int((changed & (cast * scene > 1e-3)).sum()),
            "lightDirDeg": round(light, 1), "castLengthPx": round(length if cast_strength > 0 else 0.0, 1),
            "softnessPx": round(soft, 1), "subjectHeightPx": height, "maxChannelDelta": max_delta,
            "ringSharpness": _shd_ring_sharpness(img[..., :3], result[..., :3], shadow)}
    return {"revision": CONTACT_SHADOW_REVISION, "pixels": result, "shadow": shadow, "measurements": flat}
