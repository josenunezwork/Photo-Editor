"""Remove inherited matte halos along a pasted subject's edge in one call.

Shipped by the host runner as an experiment prelude (no toolkit image rebuild):
it runs inside the qualified toolkit image beside matte_foreground and uses
only NumPy/SciPy from that image. Only pixels in a band around the subject
boundary may change; interior, exterior and document alpha are kept. The band
width is measured per contour segment from color profiles across the edge, so
an uneven fringe gets an uneven band, and the halo left afterwards is reported.
A hard (binary) mask's pixel-stepped outline is smoothed into an anti-aliased
curve, and mask specks are dropped, so pasted cut-outs lose stair-stepped rims.
"""
import time as _dfr_time
import warnings as _dfr_warn
import numpy as _dfr_np
from scipy import ndimage as _dfr_ndi

DEFRINGE_REVISION = "defringe-subject-edges-v4"
_dfr_TENT = _dfr_np.array([0.25, 0.5, 0.25], dtype=_dfr_np.float32)
_dfr_SEG = 16  # contour segment cell, px
_dfr_IN, _dfr_OUT = 22, 16  # profile depth sampled inside / outside the boundary
_dfr_MAX_IN, _dfr_MAX_OUT = 16, 12  # auto band clamps
_dfr_RESIDUAL = 24.0  # segment halo energy still worth a second pass
_dfr_LUMA = _dfr_np.array([0.2126, 0.7152, 0.0722])
_dfr_SMOOTH = 2.0  # auto outline smoothing sigma for hard masks, px
_dfr_HARD = 0.15  # matted rim this close to the binary mask is a hard edge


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


def _dfr_profiles(rgb, key, n):
    cnt = _dfr_np.bincount(key, minlength=n).astype(float)
    sums = _dfr_np.stack([_dfr_np.bincount(key, weights=rgb[:, c], minlength=n) for c in range(3)], -1)
    return sums / _dfr_np.maximum(cnt, 1.0)[:, None], cnt


def _dfr_references(P, ok):
    """Clean subject (deep inside) and scene (far outside) colors per segment."""
    O = _dfr_OUT
    F = _dfr_np.full((P.shape[0], 3), _dfr_np.nan)
    B = F.copy()
    for s in range(P.shape[0]):
        for side, out, lo, hi, least in ((1, F, 12, _dfr_IN, 6), (-1, B, 8, _dfr_OUT, 5)):
            idx = lambda k: O - 1 + k if side > 0 else O - k
            depth = [k for k in range(1, hi + 1) if ok[s, idx(k)]]
            pick = [k for k in depth if k >= lo]
            if len(pick) < 3 and depth and depth[-1] >= least:
                pick = [k for k in depth if k >= max(3, depth[-1] - 3)]
            if len(pick) >= 3:
                out[s] = _dfr_np.median(P[s, [idx(k) for k in pick]], 0)
    return F, B


def _dfr_strength(P, ok, F, B, tau, sign):
    """Halo strength per profile bin, in 8-bit color units above the noise threshold.
    A bin counts only when its luma lies beyond both the clean subject and the scene
    luma in the segment's halo direction (sign +1 pale, -1 dark, 0 either) and its
    color is far from both, so antialiased mixtures and ordinary detail score 0."""
    L = P @ _dfr_LUMA
    lF, lB = F @ _dfr_LUMA, B @ _dfr_LUMA
    hi, lo = _dfr_np.maximum(lF, lB)[:, None], _dfr_np.minimum(lF, lB)[:, None]
    s = _dfr_np.asarray(sign)[:, None]
    beyond = _dfr_np.where(s > 0, L - hi, _dfr_np.where(s < 0, lo - L, _dfr_np.maximum(L - hi, lo - L)))
    far = _dfr_np.minimum(_dfr_np.linalg.norm(P - F[:, None], axis=-1), _dfr_np.linalg.norm(P - B[:, None], axis=-1))
    strength = _dfr_np.where(ok & (beyond > 4.0), _dfr_np.clip(far - tau, 0, None), 0.0)
    inner = _dfr_np.arange(P.shape[1]) >= _dfr_OUT
    return strength, L - _dfr_np.where(inner, lF[:, None], lB[:, None]), L - (hi + lo) / 2


def _dfr_energy(strength):
    O = _dfr_OUT
    return strength[:, O - _dfr_MAX_OUT:O + _dfr_MAX_IN].sum(1)


def _dfr_scan(strength):
    last = 0
    for k, d in enumerate(strength, 1):
        if d > 0:
            last = k
        elif k - last >= 2 and k > 2:
            break
    return last


def defringe_subject_edges(image_rgba, subject_mask, *, band_px="auto", outer_px=None, alpha_source="matting",
                           edit_mask=None, edge_softness=1.0, matting_seconds=14.0,
                           smooth_outline="auto", speckle_px=48):
    """Recompose the subject boundary from clean foreground and scene colors.

    image_rgba: uint8 straight-alpha sRGB HxWx4 (the current composite).
    subject_mask: HxW bool, or float in [0,1] (e.g. SAM mask or a layer alpha);
      values >= 0.5 are the subject. It only locates the boundary.
    band_px: "auto" (default) measures the halo per 16px contour segment from
      color profiles across the edge: bins paler or darker than both the clean
      subject and the scene color, contiguous from the rim. The band is that
      width + 1, smoothed along the contour, never narrower than the segment's
      own halo, at most half a thin part, 1..16 px inside. An int 1..16 forces
      one width everywhere.
    outer_px: scene pixels outside the boundary that may change; default "auto"
      with band_px="auto" (0..12, widened only where the inside rim halo
      straddles the boundary in the same pale/dark direction), else 1; an int
      0..16 forces it.
    alpha_source: "matting" (closed-form matte_foreground per <=256px tile on the
      rim within 1.5+1.5*edge_softness px of the boundary, for hair and soft
      edges; falls back to mask coverage per tile) or "mask"
      (anti-aliased mask coverage only; crisp product edges).
    edit_mask: optional HxW bool; pixels outside it never change.
    smooth_outline: "auto" (default) smooths a hard (binary) mask's pixel-stepped
      outline with a 2px Gaussian of its signed distance and recomposes the
      pixels the smooth curve moves or mixes (<= 3px from the outline) as an
      anti-aliased edge; off for an already soft float mask. A float 0..4 forces
      the sigma (0 = off). On matted tiles whose image edge is itself hard (the
      matte follows the binary mask) and on step corners the smooth curve
      moves, the smooth curve replaces the matte (matting re-traces steps).
    speckle_px: mask islands and enclosed holes smaller than this many pixels
      are dropped (islands repainted as scene, holes as subject); 0 keeps them.
    Returns dict: revision, uint8 RGBA pixels (source-sized), bandPixels,
    changedPixels, mattedTiles, fallbackTiles, hardTiles, steppedPixels,
    speckleFlipped, outlineShiftPxMax, residualBefore, residualAfter,
    maxChannelDelta, haloEnergyBefore/After (contour-weighted mean over segments
    of halo color distance above the local noise threshold summed over depth,
    8-bit units x px; same references both times), haloBiasBefore/
    After (signed luma of the halo; + pale, - dark), segments and
    residualSegments (dicts with source-pixel bbox [x0, y0, x1, y1], haloInPx,
    haloOutPx, bandInPx, bandOutPx, energyBefore, energyAfter, bias, biasAfter; residual =
    energyAfter >= 24, worst first) and measurements (flat numbers, <= 27 keys,
    ready to return). Interior/exterior bytes and all alpha bytes are unchanged.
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
    auto_in = isinstance(band_px, str)
    if auto_in and band_px != "auto":
        raise ValueError("band_px must be 'auto' or 1..16")
    if outer_px is None:
        outer_px = "auto" if auto_in else 1
    auto_out = isinstance(outer_px, str)
    if auto_out and outer_px != "auto":
        raise ValueError("outer_px must be 'auto' or 0..16")
    band_px = _dfr_MAX_IN if auto_in else int(band_px)
    outer_px = _dfr_MAX_OUT if auto_out else int(outer_px)
    if not 1 <= band_px <= 16:
        raise ValueError("band_px must be 'auto' or 1..16")
    if not 0 <= outer_px <= 16:
        raise ValueError("outer_px must be 'auto' or 0..16")
    if alpha_source not in ("matting", "mask"):
        raise ValueError("alpha_source must be 'matting' or 'mask'")
    allowed = _dfr_np.ones((h, w), bool) if edit_mask is None else _dfr_np.asarray(edit_mask).astype(bool)
    if allowed.shape != (h, w):
        raise ValueError("edit_mask must be HxW on the image grid")
    if isinstance(smooth_outline, str):
        if smooth_outline != "auto":
            raise ValueError("smooth_outline must be 'auto' or 0..4")
        sigma = 0.0 if soft is not None else _dfr_SMOOTH
    else:
        sigma = float(smooth_outline)
        if not 0.0 <= sigma <= 4.0:
            raise ValueError("smooth_outline must be 'auto' or 0..4")
    speckle = int(speckle_px)
    if not 0 <= speckle <= 4096:
        raise ValueError("speckle_px must be 0..4096")
    original = inside
    if speckle > 0:
        lab, _ = _dfr_ndi.label(inside)
        small = _dfr_np.bincount(lab.ravel()) < speckle
        small[0] = False
        cleaned = inside & ~small[lab]
        lab, _ = _dfr_ndi.label(~cleaned)
        small = _dfr_np.bincount(lab.ravel()) < speckle
        small[0] = False
        small[_dfr_np.unique(_dfr_np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))] = False
        cleaned = cleaned | small[lab]
        if cleaned.any() and not cleaned.all():
            inside = cleaned
    flipped = (inside != original) & allowed

    reach = _dfr_IN + 2
    edge = inside ^ _dfr_ndi.binary_erosion(inside, iterations=1, border_value=1)
    near = _dfr_ndi.binary_dilation(edge, iterations=reach) | flipped
    ys, xs = _dfr_np.nonzero(near)
    pad = 48
    y0, y1 = max(0, ys.min() - pad), min(h, ys.max() + pad + 1)
    x0, x1 = max(0, xs.min() - pad), min(w, xs.max() + pad + 1)
    crop = img[y0:y1, x0:x1]
    cin = inside[y0:y1, x0:x1]
    callow = allowed[y0:y1, x0:x1]
    d_in = _dfr_ndi.distance_transform_edt(cin)
    d_out = _dfr_ndi.distance_transform_edt(~cin)

    # Profiles across the edge: every pixel near the boundary joins the segment of
    # its nearest boundary pixel, binned by depth, averaged along the contour.
    cedge = edge[y0:y1, x0:x1]
    ey, ex = _dfr_np.nonzero(cedge)
    cells = (ey // _dfr_SEG) * ((x1 - x0) // _dfr_SEG + 1) + ex // _dfr_SEG
    cell_ids, eseg = _dfr_np.unique(cells, return_inverse=True)
    nseg, nb = len(cell_ids), _dfr_OUT + _dfr_IN
    segmap = _dfr_np.zeros(cin.shape, _dfr_np.int64)
    segmap[ey, ex] = eseg
    zone = (cin & (d_in <= _dfr_IN + 0.5)) | (~cin & (d_out <= _dfr_OUT + 0.5))
    nearest = _dfr_ndi.distance_transform_edt(~cedge, return_distances=False, return_indices=True)
    zy, zx = _dfr_np.nonzero(zone)
    ny, nx = nearest[0][zy, zx], nearest[1][zy, zx]
    del nearest
    k_in = _dfr_np.clip(_dfr_np.rint(d_in[zy, zx]), 1, _dfr_IN).astype(_dfr_np.int64)
    k_out = _dfr_np.clip(_dfr_np.rint(d_out[zy, zx]), 1, _dfr_OUT).astype(_dfr_np.int64)
    zin = cin[zy, zx]
    zseg = segmap[ny, nx]
    key = zseg * nb + _dfr_np.where(zin, _dfr_OUT - 1 + k_in, _dfr_OUT - k_out)
    P, cnt = _dfr_profiles(crop[zy, zx, :3].astype(_dfr_np.float64), key, nseg * nb)
    P, ok = P.reshape(nseg, nb, 3), cnt.reshape(nseg, nb) >= 3
    F, B = _dfr_references(P, ok)
    measured = _dfr_np.isfinite(F).all(1) & _dfr_np.isfinite(B).all(1)
    F[~measured], B[~measured] = 0.0, 0.0
    O = _dfr_OUT
    tau = _dfr_np.full((nseg, nb), 10.0)
    for ref, side, C in ((slice(O + 11, nb), slice(O, nb), F), (slice(0, O - 7), slice(0, O), B)):
        dist = _dfr_np.where(ok[:, ref], _dfr_np.linalg.norm(P[:, ref] - C[:, None], axis=-1), _dfr_np.nan)
        with _dfr_warn.catch_warnings():
            _dfr_warn.simplefilter("ignore")
            noise = _dfr_np.nan_to_num(_dfr_np.nanmedian(dist, 1), nan=0.0)
        tau[:, side] = _dfr_np.clip(2.0 * noise, 10.0, 30.0)[:, None]
    # Inside, a bin is halo when it is pale or dark beyond both clean colors. The scene
    # side counts only for a halo that straddles the boundary in the direction of the
    # first inside rim hit (a dark doorframe beside a pale rim is scene, not fringe).
    probe, _, mid = _dfr_strength(P, ok, F, B, tau, _dfr_np.zeros(nseg))
    sign = _dfr_np.zeros(nseg)
    for s in _dfr_np.nonzero(measured)[0]:
        for i in range(O, O + 3):
            if probe[s, i] > 0:
                sign[s] = 1.0 if mid[s, i] > 0 else -1.0
                break
    strength, luma, _ = _dfr_strength(P, ok, F, B, tau, sign)
    strength[:, O:] = probe[:, O:]
    strength[sign == 0, :O] = 0.0
    halo_in = _dfr_np.zeros(nseg, int)
    halo_out = _dfr_np.zeros(nseg, int)
    for s in _dfr_np.nonzero(measured)[0]:
        halo_in[s] = _dfr_scan(strength[s, O:O + _dfr_MAX_IN])
        halo_out[s] = _dfr_scan(strength[s, O - 1::-1][:_dfr_MAX_OUT])
    hits = strength > 0
    energy_before = _dfr_energy(strength)
    # A band never takes more than half of a thin part (fingers, straps, gaps).
    ncx = (x1 - x0) // _dfr_SEG + 1
    gy, gx = _dfr_np.divmod(cell_ids, ncx)

    def along(values):  # median over the 3x3 neighboring contour cells
        grid = _dfr_np.full((gy.max() + 3, ncx + 2), _dfr_np.nan)
        grid[gy + 1, gx + 1] = values
        with _dfr_warn.catch_warnings():
            _dfr_warn.simplefilter("ignore")
            return _dfr_np.nanmedian(_dfr_np.stack([grid[gy + 1 + dy, gx + 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)]), 0)

    depth = _dfr_np.arange(1, nb + 1)
    seen = cnt.reshape(nseg, nb) > 0
    deep_in = along((seen[:, O:] * depth[:_dfr_IN]).max(1).astype(float))
    deep_out = along((seen[:, O - 1::-1] * depth[:_dfr_OUT]).max(1).astype(float))

    def widths(auto, own, lo, hi, fixed, default, deep, full):
        if not auto:
            return _dfr_np.full(len(ey), float(fixed))
        med = along(_dfr_np.where(measured, own, _dfr_np.nan))
        known = _dfr_np.isfinite(med)
        num = _dfr_np.zeros(cin.shape, _dfr_np.float32)
        den = num.copy()
        num[ey, ex] = _dfr_np.where(known, med, 0)[eseg]
        den[ey, ex] = known[eseg]
        sig = _dfr_SEG * 0.75
        num, den = _dfr_ndi.gaussian_filter(num, sig)[ey, ex], _dfr_ndi.gaussian_filter(den, sig)[ey, ex]
        smooth = _dfr_np.where(den > 1e-4, num / _dfr_np.maximum(den, 1e-4), default)
        floor = _dfr_np.where(measured, own - 1.0, 0.0)[eseg]  # never narrower than this segment's own halo
        cap = _dfr_np.where(deep >= full, hi, _dfr_np.maximum(lo, deep // 2))[eseg]
        return _dfr_np.clip(_dfr_np.minimum(_dfr_np.ceil(_dfr_np.maximum(smooth, floor) - 0.05), cap), lo, hi)

    w_in = widths(auto_in, _dfr_np.where(halo_in > 0, halo_in + 1, 1).astype(float), 1, _dfr_MAX_IN, band_px, 2.0, deep_in, _dfr_IN)
    w_out = widths(auto_out, _dfr_np.where(halo_out > 0, halo_out + 1, 0).astype(float), 0, _dfr_MAX_OUT, outer_px, 0.0, deep_out, _dfr_OUT)
    win_map = _dfr_np.zeros(cin.shape, _dfr_np.float32)
    wout_map = win_map.copy()
    win_map[ey, ex], wout_map[ey, ex] = w_in, w_out
    geom = _dfr_np.zeros(cin.shape, bool)
    geom[zy, zx] = _dfr_np.where(zin, d_in[zy, zx] <= win_map[ny, nx], d_out[zy, zx] <= wout_map[ny, nx])
    cflip = flipped[y0:y1, x0:x1]
    geom |= cflip
    signed = _dfr_np.where(cin, d_in - 0.5, 0.5 - d_out)
    softness = max(float(edge_softness), 0.25)
    smooth = _dfr_ndi.gaussian_filter(signed, sigma) if sigma > 0 else signed
    # Pixels a smoothed outline moves or mixes outside the halo band: recomposed too,
    # against their own color as the clean side (a straight edge stays untouched).
    shift = _dfr_np.abs(_dfr_np.clip(0.5 + smooth / softness, 0, 1) - _dfr_np.clip(0.5 + signed / softness, 0, 1))
    corner = (_dfr_np.abs(signed) <= 3.0) & (shift > 0.04) if sigma > 0 else _dfr_np.zeros(cin.shape, bool)
    stepped = corner & ~geom & callow
    band = (geom & callow) | stepped
    known_fg = cin & ~geom
    known_bg = ~cin & ~geom
    if not known_fg.any() or not known_bg.any() or not band.any():
        raise ValueError("band leaves no clean subject or scene samples; lower band_px")

    srgb = crop[..., :3].astype(_dfr_np.float32) / _dfr_np.float32(255.0)
    lin = _dfr_linear(srgb).astype(_dfr_np.float32)
    fg = _dfr_push_pull(lin, known_fg)[band]
    bg = _dfr_push_pull(lin, known_bg)[band]
    band_lin = lin[band].astype(_dfr_np.float64)
    del lin, known_fg, known_bg

    edge_crop = cedge & callow
    outline_shift = float(_dfr_np.abs(smooth - signed)[edge_crop].max()) if edge_crop.any() else 0.0
    del d_in, d_out
    alpha = _dfr_np.clip(0.5 + smooth / softness, 0.0, 1.0)
    if soft is not None:
        alpha = soft[y0:y1, x0:x1].copy()
        alpha[cflip] = cin[cflip]
    matted = fallback = hard = 0
    if alpha_source == "matting":
        # Matting solves mixture alpha only on the rim; deeper band pixels are fringe
        # to replace with clean color, not transparency (a wide unknown band mattes a
        # halo into a semi-transparent rim).
        rim = band & ~cflip & ~corner & (_dfr_np.minimum(_dfr_np.abs(signed), _dfr_np.abs(smooth)) <= 1.5 + 1.5 * softness)
        trimap = _dfr_np.where(rim, 0.5, _dfr_np.where(cin, 1.0, 0.0))
        deadline = _dfr_time.monotonic() + float(matting_seconds)
        ch, cw = trimap.shape
        for ty0, ty1, my0, my1 in _dfr_tiles(ch, 224, 16):
            for tx0, tx1, mx0, mx1 in _dfr_tiles(cw, 224, 16):
                if not rim[ty0:ty1, tx0:tx1].any():
                    continue
                tri = trimap[my0:my1, mx0:mx1]
                unknown = int((tri == 0.5).sum())
                ok_tile = (my1 - my0 >= 3 and mx1 - mx0 >= 3 and 1 <= unknown <= 8192
                           and (tri == 0).any() and (tri == 1).any() and _dfr_time.monotonic() < deadline)
                if ok_tile:
                    try:
                        res = matte_foreground(srgb[my0:my1, mx0:mx1], tri)
                        a = res["alpha"][ty0 - my0:ty1 - my0, tx0 - mx0:tx1 - mx0]
                        sub = rim[ty0:ty1, tx0:tx1]
                        if sigma > 0 and _dfr_np.abs(a[sub] - cin[ty0:ty1, tx0:tx1][sub]).mean() < _dfr_HARD:
                            hard += 1  # the image edge is as hard as the mask: keep the smooth curve
                            continue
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

    # Same segments, references and thresholds on the result: what halo is left.
    P2, _ = _dfr_profiles(result[y0:y1, x0:x1][zy, zx, :3].astype(_dfr_np.float64), key, nseg * nb)
    P2 = P2.reshape(nseg, nb, 3)
    strength2, luma2, _ = _dfr_strength(P2, ok, F, B, tau, sign)
    strength2[:, O:] = _dfr_strength(P2, ok, F, B, tau, _dfr_np.zeros(nseg))[0][:, O:]
    strength2[sign == 0, :O] = 0.0
    energy_after = _dfr_energy(strength2)
    perm = _dfr_np.bincount(zseg[band[zy, zx]], minlength=nseg) > 0
    report = measured & perm
    count = _dfr_np.bincount(eseg, minlength=nseg).astype(float)
    lo_y = _dfr_np.full(nseg, h)
    lo_x = _dfr_np.full(nseg, w)
    hi_y = _dfr_np.zeros(nseg, int)
    hi_x = hi_y.copy()
    _dfr_np.minimum.at(lo_y, eseg, ey)
    _dfr_np.minimum.at(lo_x, eseg, ex)
    _dfr_np.maximum.at(hi_y, eseg, ey)
    _dfr_np.maximum.at(hi_x, eseg, ex)
    b_in = _dfr_np.zeros(nseg)
    b_out = b_in.copy()
    _dfr_np.maximum.at(b_in, eseg, w_in)
    _dfr_np.maximum.at(b_out, eseg, w_out)
    segments = []
    for s in _dfr_np.nonzero(report)[0]:
        grow = int(max(b_in[s], b_out[s], halo_in[s], halo_out[s])) + 1
        hit = hits[s]
        segments.append({
            "bbox": [int(max(0, x0 + lo_x[s] - grow)), int(max(0, y0 + lo_y[s] - grow)),
                     int(min(w, x0 + hi_x[s] + grow + 1)), int(min(h, y0 + hi_y[s] + grow + 1))],
            "haloInPx": int(halo_in[s]), "haloOutPx": int(halo_out[s]),
            "bandInPx": int(b_in[s]), "bandOutPx": int(b_out[s]),
            "energyBefore": round(float(energy_before[s]), 2), "energyAfter": round(float(energy_after[s]), 2),
            "bias": round(float(luma[s][hit].mean()), 2) if hit.any() else 0.0,
            "biasAfter": round(float(luma2[s][hit].mean()), 2) if hit.any() else 0.0,
            "_weight": float(count[s]), "_hit": bool(hit.any())})
    residual_segments = sorted((g for g in segments if g["energyAfter"] >= _dfr_RESIDUAL),
                               key=lambda g: -g["energyAfter"])

    def mean(field, rows):
        wsum = sum(g["_weight"] for g in rows)
        return round(sum(g[field] * g["_weight"] for g in rows) / wsum, 2) if wsum else 0.0

    biased = [g for g in segments if g["_hit"]]
    widths_in = sorted(g["haloInPx"] for g in segments)
    flat = {"changedPixels": int((delta > 0).sum()), "bandPixels": int(band.sum()),
            "haloEnergyBefore": mean("energyBefore", segments), "haloEnergyAfter": mean("energyAfter", segments),
            "haloBiasBefore": mean("bias", biased), "haloBiasAfter": mean("biasAfter", biased),
            "haloSegments": len(segments), "residualSegmentCount": len(residual_segments),
            "haloInPxMedian": widths_in[len(widths_in) // 2] if widths_in else 0,
            "haloInPxMax": widths_in[-1] if widths_in else 0,
            "haloOutPxMax": max((g["haloOutPx"] for g in segments), default=0),
            "bandInPxMax": int(band_px if not auto_in else max((g["bandInPx"] for g in segments), default=0)),
            "steppedPixels": int(stepped.sum()), "speckleFlipped": int(flipped.sum()), "hardTiles": hard}
    for i, g in enumerate(residual_segments[:2], 1):
        for name, value in zip(("X0", "Y0", "X1", "Y1"), g["bbox"]):
            flat[f"worst{i}{name}"] = value
        flat[f"worst{i}Energy"] = g["energyAfter"]
    for g in segments:
        del g["_weight"], g["_hit"]
    return {
        "revision": DEFRINGE_REVISION,
        "pixels": result,
        "bandMode": "auto" if auto_in or auto_out else "fixed",
        "bandPixels": int(band.sum()),
        "changedPixels": int((delta > 0).sum()),
        "mattedTiles": matted,
        "fallbackTiles": fallback,
        "hardTiles": hard,
        "steppedPixels": int(stepped.sum()),
        "speckleFlipped": int(flipped.sum()),
        "outlineSmoothPx": sigma,
        "outlineShiftPxMax": round(outline_shift, 2),
        "residualBefore": residual(band_lin),
        "residualAfter": residual(after_lin),
        "maxChannelDelta": int(delta.max()),
        "haloEnergyBefore": flat["haloEnergyBefore"],
        "haloEnergyAfter": flat["haloEnergyAfter"],
        "haloBiasBefore": flat["haloBiasBefore"],
        "haloBiasAfter": flat["haloBiasAfter"],
        "segments": segments,
        "residualSegments": residual_segments[:8],
        "measurements": flat,
    }
