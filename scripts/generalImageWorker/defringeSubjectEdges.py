"""Remove inherited matte halos along a pasted subject's edge in one call.

Shipped by the host runner as an experiment prelude (no toolkit image rebuild):
it runs inside the qualified toolkit image beside matte_foreground and uses
only NumPy/SciPy from that image. Only pixels in an automatic band around the
subject boundary may change; interior, exterior and document alpha are kept.
"""
import time as _dfr_time
import numpy as _dfr_np
from scipy import ndimage as _dfr_ndi

DEFRINGE_REVISION = "defringe-subject-edges-v1"
_dfr_TENT = _dfr_np.array([0.25, 0.5, 0.25], dtype=_dfr_np.float32)


def _dfr_linear(srgb):
    return _dfr_np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def _dfr_srgb(linear):
    linear = _dfr_np.clip(linear, 0.0, 1.0)
    return _dfr_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)


def _dfr_push_pull(values, known):
    """Fill unknown pixels from the nearest known colors, coarse-to-fine."""
    w = known.astype(_dfr_np.float32)
    levels = [(values * w[..., None], w)]
    while min(levels[-1][1].shape) > 1 and not (levels[-1][1] > 0).all():
        vw, ww = levels[-1]
        h, k = ww.shape
        ph, pk = h % 2, k % 2
        vw = _dfr_np.pad(vw, ((0, ph), (0, pk), (0, 0)))
        ww = _dfr_np.pad(ww, ((0, ph), (0, pk)))
        vw = vw[0::2, 0::2] + vw[1::2, 0::2] + vw[0::2, 1::2] + vw[1::2, 1::2]
        ww = ww[0::2, 0::2] + ww[1::2, 0::2] + ww[0::2, 1::2] + ww[1::2, 1::2]
        levels.append((vw, ww))
    vw, ww = levels[-1]
    filled = vw / _dfr_np.maximum(ww, 1e-12)[..., None]
    for vw, ww in reversed(levels[:-1]):
        h, k = ww.shape
        up = _dfr_np.repeat(_dfr_np.repeat(filled, 2, axis=0), 2, axis=1)
        for axis in (0, 1):  # tent filter: bilinear-like, avoids blocky fills
            up = _dfr_ndi.convolve1d(up, _dfr_TENT, axis=axis, mode="nearest")
        up = up[:h, :k]
        own = vw / _dfr_np.maximum(ww, 1e-12)[..., None]
        trust = _dfr_np.minimum(ww, 1.0)[..., None]
        filled = own * trust + up * (1.0 - trust)
    return filled


def _dfr_tiles(length, core, margin):
    start = 0
    while start < length:
        stop = min(length, start + core)
        yield start, stop, max(0, start - margin), min(length, stop + margin)
        start = stop


def defringe_subject_edges(image_rgba, subject_mask, *, band_px=4, outer_px=None, alpha_source="matting",
                           edit_mask=None, edge_softness=1.0, matting_seconds=14.0):
    """Recompose the subject boundary from clean foreground and scene colors.

    image_rgba: uint8 straight-alpha sRGB HxWx4 (the current composite).
    subject_mask: HxW bool, or float in [0,1] (e.g. SAM mask or a layer alpha);
      values >= 0.5 are the subject. It only locates the boundary.
    band_px (1..16): band width inside the subject boundary where inherited
      fringe is replaced; outer_px (0..16, default 1) scene pixels outside it
      (raise only when the halo visibly spills past the mask).
    alpha_source: "matting" (closed-form matte_foreground per <=256px tile, for
      hair and soft edges; falls back to mask coverage per tile) or "mask"
      (anti-aliased mask coverage only; crisp product edges).
    edit_mask: optional HxW bool; pixels outside it never change.
    Returns dict: revision, uint8 RGBA pixels (source-sized), bandPixels,
    changedPixels, mattedTiles, fallbackTiles, residualBefore, residualAfter,
    maxChannelDelta. residual* is the mean linear-RGB distance of band pixels
    from the F-B mixture line (halo energy); interior/exterior bytes and all
    alpha bytes are returned unchanged.
    """
    img = _dfr_np.asarray(image_rgba)
    if img.dtype != _dfr_np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError("defringe image must be uint8 HxWx4 RGBA")
    h, w = img.shape[:2]
    if h < 8 or w < 8 or h * w > 4_194_304:
        raise ValueError("defringe image size is out of bounds")
    mask = _dfr_np.asarray(subject_mask)
    if mask.shape != (h, w):
        raise ValueError("subject_mask must be HxW on the image grid")
    soft = None
    if mask.dtype == _dfr_np.bool_:
        inside = mask.copy()
    else:
        mask = mask.astype(_dfr_np.float64)
        if mask.max() > 1.0:
            mask = mask / 255.0
        if not _dfr_np.isfinite(mask).all():
            raise ValueError("subject_mask must be finite")
        inside = mask >= 0.5
        if ((mask > 0.02) & (mask < 0.98)).mean() > 0.0005:
            soft = _dfr_np.clip(mask, 0.0, 1.0)
    if not inside.any() or inside.all():
        raise ValueError("subject_mask needs both subject and scene pixels")
    band_px = int(band_px)
    if not 1 <= band_px <= 16:
        raise ValueError("band_px must be 1..16")
    outer_px = 1 if outer_px is None else int(outer_px)
    if not 0 <= outer_px <= 16:
        raise ValueError("outer_px must be 0..16")
    if alpha_source not in ("matting", "mask"):
        raise ValueError("alpha_source must be 'matting' or 'mask'")
    allowed = _dfr_np.ones((h, w), bool) if edit_mask is None else _dfr_np.asarray(edit_mask).astype(bool)
    if allowed.shape != (h, w):
        raise ValueError("edit_mask must be HxW on the image grid")

    reach = band_px + outer_px + 2
    edge = inside ^ _dfr_ndi.binary_erosion(inside, iterations=1, border_value=1)
    near = _dfr_ndi.binary_dilation(edge, iterations=reach)
    ys, xs = _dfr_np.nonzero(near)
    pad = 48
    y0, y1 = max(0, ys.min() - pad), min(h, ys.max() + pad + 1)
    x0, x1 = max(0, xs.min() - pad), min(w, xs.max() + pad + 1)
    crop = img[y0:y1, x0:x1]
    cin = inside[y0:y1, x0:x1]
    d_in = _dfr_ndi.distance_transform_edt(cin)
    d_out = _dfr_ndi.distance_transform_edt(~cin)
    band = (cin & (d_in <= band_px)) | (~cin & (d_out <= outer_px))
    band &= allowed[y0:y1, x0:x1]
    known_fg = cin & (d_in > band_px)
    known_bg = ~cin & (d_out > outer_px)
    if not known_fg.any() or not known_bg.any() or not band.any():
        raise ValueError("band leaves no clean subject or scene samples; lower band_px")

    srgb = crop[..., :3].astype(_dfr_np.float32) / _dfr_np.float32(255.0)
    lin = _dfr_linear(srgb).astype(_dfr_np.float32)
    fg = _dfr_push_pull(lin, known_fg)[band]
    bg = _dfr_push_pull(lin, known_bg)[band]
    band_lin = lin[band].astype(_dfr_np.float64)
    del lin, known_fg, known_bg

    signed = _dfr_np.where(cin, d_in - 0.5, 0.5 - d_out)
    del d_in, d_out
    alpha = _dfr_np.clip(0.5 + signed / max(float(edge_softness), 0.25), 0.0, 1.0)
    del signed
    if soft is not None:
        alpha = soft[y0:y1, x0:x1].copy()
    matted = fallback = 0
    if alpha_source == "matting":
        trimap = _dfr_np.where(band, 0.5, _dfr_np.where(cin, 1.0, 0.0))
        deadline = _dfr_time.monotonic() + float(matting_seconds)
        ch, cw = trimap.shape
        for ty0, ty1, my0, my1 in _dfr_tiles(ch, 224, 16):
            for tx0, tx1, mx0, mx1 in _dfr_tiles(cw, 224, 16):
                if not band[ty0:ty1, tx0:tx1].any():
                    continue
                tri = trimap[my0:my1, mx0:mx1]
                unknown = int((tri == 0.5).sum())
                ok = (my1 - my0 >= 3 and mx1 - mx0 >= 3 and 1 <= unknown <= 8192
                      and (tri == 0).any() and (tri == 1).any() and _dfr_time.monotonic() < deadline)
                if ok:
                    try:
                        res = matte_foreground(srgb[my0:my1, mx0:mx1], tri)
                        a = res["alpha"][ty0 - my0:ty1 - my0, tx0 - mx0:tx1 - mx0]
                        sub = band[ty0:ty1, tx0:tx1]
                        alpha[ty0:ty1, tx0:tx1][sub] = a[sub]
                        matted += 1
                        continue
                    except Exception:
                        pass
                fallback += 1

    a1 = alpha[band][:, None]
    recomposed = a1 * fg + (1.0 - a1) * bg
    axis = fg - bg
    axis_norm = _dfr_np.maximum((axis * axis).sum(-1), 1e-9)

    def residual(colors):
        t = _dfr_np.clip(((colors - bg) * axis).sum(-1) / axis_norm, 0, 1)
        return float(_dfr_np.linalg.norm(colors - (bg + t[:, None] * axis), axis=-1).mean())

    out_rgb = _dfr_np.rint(_dfr_srgb(recomposed) * 255.0).astype(_dfr_np.uint8)
    before_rgb = crop[..., :3][band]
    result = img.copy()
    result[y0:y1, x0:x1][..., :3][band] = out_rgb
    after_lin = _dfr_linear(out_rgb.astype(_dfr_np.float64) / 255.0)
    delta = _dfr_np.abs(out_rgb.astype(_dfr_np.int16) - before_rgb.astype(_dfr_np.int16)).max(-1)
    return {
        "revision": DEFRINGE_REVISION,
        "pixels": result,
        "bandPixels": int(band.sum()),
        "changedPixels": int((delta > 0).sum()),
        "mattedTiles": matted,
        "fallbackTiles": fallback,
        "residualBefore": residual(band_lin),
        "residualAfter": residual(after_lin),
        "maxChannelDelta": int(delta.max()),
    }
