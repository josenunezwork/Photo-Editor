"""Ground a pasted subject with a soft contact shadow (and optional cast shadow) in one call.

Shipped by the host runner as an experiment prelude (no toolkit image rebuild):
it runs inside the qualified toolkit image and uses only NumPy/SciPy. Scene
pixels around the subject's lowest contour rows are darkened multiplicatively in
linear light; the optional cast shadow is the subject silhouette sheared along
the ground away from the light, softening with distance. Shadows only darken,
never touch subject pixels, stay inside edit_mask and ground_mask, and keep all
alpha bytes.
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
    shadow (float HxW darkening 0..1) and measurements (flat numbers, <= 16 keys,
    ready to return: shadowPixels, meanDarkening, maxDarkening, contactRowY,
    contactOffFrame, contactX0, contactX1, contactPixels, castPixels,
    lightDirDeg, castLengthPx, softnessPx, subjectHeightPx, maxChannelDelta).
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
    scene = (1.0 - cover) * (cover < 0.5) * _shd_field("ground_mask", ground_mask, h, w)
    scene *= img[..., 3] > 0
    scene *= _shd_field("edit_mask", None if edit_mask is None else _shd_np.asarray(edit_mask).astype(bool), h, w)
    yy = _shd_np.arange(h, dtype=_shd_np.float64)[:, None]

    slab_top = bottom - max(3, int(round(_shd_SLAB * height)))
    seed = body & (yy >= slab_top)
    cols = _shd_np.nonzero(seed.any(0))[0]
    off_frame = bottom >= h - 2
    contact = _shd_np.zeros((h, w))
    if contact_strength > 0 and not off_frame:
        dist = _shd_ndi.distance_transform_edt(~seed, sampling=(_shd_FLAT, 1.0))
        climb = _shd_np.clip(1.0 - (slab_top - yy) / soft, 0.0, 1.0)
        contact = contact_strength * _shd_np.exp(-0.5 * (dist / soft) ** 2) * climb

    if light_dir_deg is None:
        ys, xs = _shd_np.nonzero(body)
        luma = img[ys, xs, :3].astype(_shd_np.float64) @ _shd_np.array([0.2126, 0.7152, 0.0722])
        mid = xs.mean()
        left, right = luma[xs < mid], luma[xs >= mid]
        light = 225.0 if left.size and right.size and left.mean() >= right.mean() else 315.0
    else:
        light = float(light_dir_deg) % 360.0
    cast = _shd_np.zeros((h, w))
    if cast_strength > 0 and length > 0:
        vx, vy = -_shd_math.cos(_shd_math.radians(light)), _shd_math.sin(_shd_math.radians(light))
        ys, xs = _shd_np.nonzero(body)
        t = (bottom - ys) / max(height - 1, 1)
        tx = _shd_np.rint(xs + t * length * vx).astype(int)
        ty = _shd_np.rint(bottom + t * length * vy).astype(int)
        keep = (tx >= 0) & (tx < w) & (ty >= 0) & (ty < h)
        idx = ty[keep] * w + tx[keep]
        hits = _shd_np.bincount(idx, minlength=h * w).reshape(h, w)
        reach = _shd_np.bincount(idx, weights=t[keep], minlength=h * w).reshape(h, w)
        occ = _shd_ndi.binary_fill_holes(_shd_ndi.binary_closing(hits > 0, iterations=2)).astype(_shd_np.float32)
        near = _shd_ndi.gaussian_filter(occ, 0.5 * soft)
        far = _shd_ndi.gaussian_filter(occ, 3.0 * soft)
        tt = _shd_np.clip(_shd_ndi.gaussian_filter(_shd_np.where(hits > 0, reach / _shd_np.maximum(hits, 1), 0.0), 3.0 * soft)
                          / _shd_np.maximum(_shd_ndi.gaussian_filter((hits > 0).astype(_shd_np.float64), 3.0 * soft), 1e-6), 0.0, 1.0)
        cast = cast_strength * (1.0 - _shd_FADE * tt) * (near * (1.0 - tt) + far * tt)

    shadow = 1.0 - (1.0 - contact) * (1.0 - cast)
    shadow = _shd_np.clip(shadow * scene, 0.0, 1.0)
    shadow[shadow < 1e-3] = 0.0
    result = img.copy()
    hit = shadow > 0
    if hit.any():
        lin = _shd_linear(img[..., :3][hit].astype(_shd_np.float64) / 255.0) * (1.0 - shadow[hit])[:, None]
        new = _shd_np.clip(_shd_np.rint(_shd_srgb(lin) * 255.0), 0, 255).astype(_shd_np.uint8)
        result[..., :3][hit] = _shd_np.minimum(new, img[..., :3][hit])  # never brighten
    result[..., 3] = img[..., 3]
    delta = _shd_np.abs(result[..., :3].astype(int) - img[..., :3].astype(int)).max(-1)
    changed = delta > 0
    flat = {"shadowPixels": int(changed.sum()),
            "meanDarkening": round(float(shadow[changed].mean()), 4) if changed.any() else 0.0,
            "maxDarkening": round(float(shadow.max()), 4),
            "contactRowY": bottom, "contactOffFrame": int(off_frame),
            "contactX0": int(cols[0]), "contactX1": int(cols[-1]) + 1,
            "contactPixels": int((changed & (contact * scene > 1e-3)).sum()),
            "castPixels": int((changed & (cast * scene > 1e-3)).sum()),
            "lightDirDeg": round(light, 1), "castLengthPx": round(length if cast_strength > 0 else 0.0, 1),
            "softnessPx": round(soft, 1), "subjectHeightPx": height, "maxChannelDelta": int(delta.max())}
    return {"revision": CONTACT_SHADOW_REVISION, "pixels": result, "shadow": shadow, "measurements": flat}
