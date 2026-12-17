"""Choose a removal method using the permitted native region and its immediate surround."""

from zlib import crc32

import numpy as np
from scipy import fft, ndimage, signal, sparse, spatial
from scipy.sparse.linalg import spsolve

_MEASURED_REMOVAL_INPAINT_QUALIFIED = False
_MEASURED_REMOVAL_VENT_GUARD = False


def _removal_grain_correlation(field, dy, dx):
    h, w = field.shape
    a = field[max(0, -dy):min(h, h - dy), max(0, -dx):min(w, w - dx)]
    b = field[max(0, dy):min(h, h + dy), max(0, dx):min(w, w + dx)]
    norm = np.sqrt(np.vdot(a, a) * np.vdot(b, b))
    return float(np.vdot(a, b) / norm) if norm else 0.0


def _removal_grain_spectrum(fields, size, period):
    # Measure on the same physical lags in each strip. Downweight large offsets with few paired samples.
    h, w = fields[0].shape
    dy, dx = np.mgrid[1 - h:h, 1 - w:w]
    overlap = (h - np.abs(dy)) * (w - np.abs(dx))
    supported = (np.abs(dy) < size[0] // 2) & (np.abs(dx) < size[1] // 2) & (overlap >= 64)
    indices = (dy[supported], dx[supported])
    covariance = np.zeros(size, dtype=np.float32)
    for field in fields:
        correlation = signal.fftconvolve(field, field[::-1, ::-1])
        covariance[indices] += correlation[supported] / overlap[supported]
    covariance /= covariance[0, 0]
    tapered = np.zeros_like(covariance)
    tapered[indices] = covariance[indices] * np.minimum(overlap[supported] / (0.4 * h * w), 1)
    power = np.maximum(0, fft.rfft2(tapered).real)
    power /= power.max()

    # Finite strips broaden a narrow spectral peak. Sharpen it only when that reproduces
    # the measured short lags and long-range continuity more faithfully in the combined sample.
    neighborhood = supported & (dy ** 2 + dx ** 2 <= 7 ** 2)
    local = (dy[neighborhood], dx[neighborhood])
    across = np.arange(2, min(h, w) - 3)
    transverse = (np.zeros_like(across), across) if period[0] else (across, np.zeros_like(across))

    def fit_error(candidate):
        reconstructed = fft.irfft2(candidate, s=size)
        reconstructed /= reconstructed[0, 0]
        difference = reconstructed - covariance
        return np.mean(difference[local] ** 2) + np.mean(difference[transverse] ** 2) + difference[period] ** 2

    return np.sqrt(min((power, power ** 2, power ** 4), key=fit_error))


def _removal_directional_grain(rgb, residual, far, med, box, strip_shape):
    y0, y1, x0, x1 = box
    h, w = rgb.shape[:2]
    shape = (y1 - y0, x1 - x0)
    if max(shape) > 1024 or shape[0] * shape[1] > 512 ** 2:
        return None

    # Compare the imposed mirror period with two independent strips running along that axis.
    # The 12–24 px ring keeps the high-pass filter footprint clear of marked pixels.
    if shape[0] >= 2 * strip_shape[0] + 16 and x0 >= 24 and w - x1 >= 24:
        period = (2 * strip_shape[0], 0)
        strips = (np.s_[y0:y1, x0 - 24:x0 - 12], np.s_[y0:y1, x1 + 12:x1 + 24])
        corridors = (np.s_[y0:y1, x0 - 24:x0], np.s_[y0:y1, x1:x1 + 24])
    elif shape[1] >= 2 * strip_shape[1] + 16 and y0 >= 24 and h - y1 >= 24:
        period = (0, 2 * strip_shape[1])
        strips = (np.s_[y0 - 24:y0 - 12, x0:x1], np.s_[y1 + 12:y1 + 24, x0:x1])
        corridors = (np.s_[y0 - 24:y0, x0:x1], np.s_[y1:y1 + 24, x0:x1])
    else:
        return None
    if not all(np.all(far[strip]) for strip in strips):
        return None
    if any(np.max(np.abs(rgb[corridor] - med)) > 12 for corridor in corridors):
        return None

    fields, profiles, scales, gains = [], [], [], []
    offsets = ((0, 1), (1, 0), (1, 1), (1, -1), (0, 2), (2, 0), (2, 2), (2, -2), period)
    for strip, corridor in zip(strips, corridors):
        samples = rgb[corridor]
        # A small coherent brightness step can pass the span check but belongs to the substrate geometry.
        corridor_profile = samples.mean(axis=0 if period[0] else 1)
        if np.max(np.abs(np.diff(corridor_profile, axis=0))) > 2:
            return None
        # Detrend each strip on its own. The legacy high-pass removes some of the grain's
        # longer wavelengths, which biases the measured spectrum across the brush direction.
        clean = rgb[strip]
        yy, xx = np.indices(clean.shape[:2], dtype=np.float32)
        design = np.column_stack([np.ones(yy.size), yy.ravel(), xx.ravel()])
        fit, *_ = np.linalg.lstsq(design, clean.reshape(-1, 3), rcond=None)
        texture = clean - (design @ fit).reshape(clean.shape).astype(np.float32)
        field = texture.mean(axis=2)
        scale = float(field.std())
        high_pass_scale = residual[strip].mean(axis=2).std()
        if not 0.45 <= scale <= 2 * high_pass_scale or abs(_removal_grain_correlation(field, *period)) > 0.85:
            return None
        gain = (texture * field[..., None]).mean(axis=(0, 1)) / scale ** 2
        if np.std(texture - field[..., None] * gain) > 0.5 * scale:
            return None
        fields.append(field)
        scales.append(scale)
        gains.append(gain)
        profiles.append(np.array([_removal_grain_correlation(field, dy, dx) for dy, dx in offsets]))

    # Require the same direction, correlation decay and contrast in both witnesses.
    a, b = profiles
    directions = [p[[0, 2]] - p[[1, 3]] for p in profiles]
    magnitudes = np.linalg.norm(directions, axis=1)
    if (min(magnitudes) < 0.30 or np.dot(*directions) < 0.90 * np.prod(magnitudes)
            or np.max(np.abs(a - b)) > 0.22 or max(scales) > 1.45 * min(scales)
            or np.max(np.abs(gains[0] - gains[1])) > 0.20):
        return None

    # Padding separates opposing edges and keeps measured lags away from circular wraparound.
    padding = max(period)
    size = tuple(fft.next_fast_len(side + 2 * padding) for side in shape)
    spectrum = _removal_grain_spectrum(fields, size, period)
    seed = crc32(rgb[strips[1]].tobytes(), crc32(rgb[strips[0]].tobytes()))
    white = np.random.default_rng(seed).standard_normal(size, dtype=np.float32)
    filtered = fft.irfft2(fft.rfft2(white) * spectrum, s=size)
    grain = filtered[padding:padding + shape[0], padding:padding + shape[1]]
    sigma = float(grain.std())
    if sigma == 0:
        return None
    contrast = (scales[0] + scales[1]) / 2
    grain = np.clip((grain - grain.mean()) * (contrast / sigma), -3 * contrast, 3 * contrast)
    return grain[..., None] * (gains[0] + gains[1]) / 2


def _removal_clean_backdrop_colors(bg):
    # Drop <1% per-channel quantiles and <1% 3D colour bins so rare surround highlights or rim bleed
    # cannot mask an occluder's colour inside the backdrop KD-tree.
    if len(bg) < 32:
        return np.unique(bg, axis=0)
    lo = np.percentile(bg, 1, axis=0)
    hi = np.percentile(bg, 99, axis=0)
    in_q = np.all((bg >= lo) & (bg <= hi), axis=1)
    trimmed = bg[in_q] if int(in_q.sum()) >= max(16, int(len(bg) * 0.5)) else bg
    min_bin = max(2, int(np.ceil(len(trimmed) * 0.01)))
    for shift in (4, 5):
        q = trimmed >> shift
        keys = (q[:, 0].astype(np.int32) << 8) | (q[:, 1].astype(np.int32) << 4) | q[:, 2].astype(np.int32)
        counts = np.bincount(keys, minlength=4096)
        keep = counts[keys] >= min_bin
        if int(keep.sum()) >= max(16, int(len(trimmed) * 0.5)):
            return np.unique(trimmed[keep], axis=0)
    return np.unique(trimmed, axis=0)


def _removal_band_transmission(rgb_f, inner, outer):
    # Pair each inner-band pixel with its nearest outer-band pixel across the mark edge and fit one shared
    # slope g over the mean-centred RGB: translucent ink gives I = g * B + (1 - g) * ink with g = 1 - alpha.
    if int(inner.sum()) < 48 or int(outer.sum()) < 48:
        return None
    _, (iy, ix) = ndimage.distance_transform_edt(~outer, return_indices=True)
    ys, xs = np.nonzero(inner)
    inside = rgb_f[ys, xs]
    beside = rgb_f[iy[ys, xs], ix[ys, xs]]
    luma = beside @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    if float(luma.std()) < 6.0:
        return None
    # Ink shifts the mean colour; the substrate itself seen through a loose mask does not.
    if float(np.max(np.abs(inside.mean(axis=0) - beside.mean(axis=0)))) < 12.0:
        return 1.0, 1.0
    b = (beside - beside.mean(axis=0)).ravel()
    i = (inside - inside.mean(axis=0)).ravel()
    bb = float(b @ b)
    ii = float(i @ i)
    if bb <= 0 or ii <= 0:
        return 0.0, 0.0
    return float(b @ i) / bb, float(b @ i) / np.sqrt(bb * ii)


def _removal_substrate_transmits(rgb, mask, distance):
    """True when substrate structure crossing the mark edge continues inside it at one attenuated contrast.

    An opaque sticker hides the substrate (slope near 0, no correlation); a mask drawn loose around a sticker
    shows the substrate itself (slope near 1) at one depth and the sticker at another. Only ink through which
    the same edges are seen at the same 0.12..0.88 transmission at two depths counts as translucent.
    """
    rgb_f = rgb.astype(np.float32)
    depth = ndimage.distance_transform_edt(mask)
    outer = (distance >= 1.5) & (distance <= 3.5)
    slopes = []
    for lo, hi in ((1.5, 2.5), (3.5, 4.5)):
        fit = _removal_band_transmission(rgb_f, (depth >= lo) & (depth <= hi), outer)
        if fit is None:
            return False
        slope, correlation = fit
        if not (0.12 <= slope <= 0.88 and correlation >= 0.85):
            return False
        slopes.append(slope)
    return abs(slopes[0] - slopes[1]) <= 0.15


def _removal_has_occluder(rgb, mask, backdrop, *, allow_multicolor=False, distance=None):
    # Flat colour that occupies a connected interior and has no close analogue in the surround
    # is evidence of a covering mark. An isolated outlier or a textured glyph is insufficient.
    core = ndimage.binary_erosion(mask, iterations=2)
    if not np.any(core):
        return False
    dist = distance if distance is not None else ndimage.distance_transform_edt(~mask)
    outer = (dist > 4) & (dist <= 24)
    ring = (dist > 0) & (dist <= 24)
    # Exclude 1..4 px rim bleed when backdrop is the full 1..24 px surround and enough outer context exists.
    if (distance is not None or len(backdrop) == int(ring.sum())) and int(outer.sum()) >= 32:
        bg = rgb[outer]
    else:
        bg = backdrop
    tree_colors = _removal_clean_backdrop_colors(bg)
    if len(tree_colors) == 0:
        return False
    cand_dist, _ = spatial.cKDTree(tree_colors).query(rgb[core], p=np.inf)
    candidates = np.zeros_like(mask)
    candidates[core] = cand_dist >= 24
    if not candidates.any():
        return False
    min_size = max(16, core.sum() * 0.20)
    # Printing on a sticker can have more contrast than the sticker itself. Test the base colour separately.
    dominant = np.median(rgb[candidates], axis=0)
    base_color = np.max(np.abs(rgb.astype(np.int16) - dominant), axis=2) <= 12
    labels, count = ndimage.label(candidates & base_color)
    if count > 0 and np.bincount(labels.ravel(), minlength=count + 1)[1:].max() >= min_size:
        return True
    if not allow_multicolor:
        return False
    # After unmix fails on a textured backdrop, a connected multi-colour occluder (printed sticker or shaded cable) qualifies.
    labels, count = ndimage.label(candidates)
    if count == 0:
        return False
    return np.bincount(labels.ravel(), minlength=count + 1)[1:].max() >= min_size


_CLEAN_TILE_NOVEL_LEVELS = 10
_CLEAN_TILE_NOVEL_PIXELS = 256
_CLEAN_TILE_HULL_GAP = 24


def _removal_has_novel_colour(rgb, mask):
    # Mark evidence on a non-uniform surround: ink, a sticker or a shadow puts colours inside the mask that the
    # 24 px ring around it never shows. A mask over a clean patch of the same texture holds only ring colours.
    # The ring surrounds the mask with gaps under 48 px closed, so a per-glyph matte is not compared with its own ink.
    ys, xs = np.nonzero(mask)
    pad = 2 * _CLEAN_TILE_HULL_GAP
    crop = np.s_[max(0, ys.min() - pad):ys.max() + pad + 1, max(0, xs.min() - pad):xs.max() + pad + 1]
    sub = mask[crop]
    gap = _CLEAN_TILE_HULL_GAP
    hull = ndimage.binary_closing(np.pad(sub, gap), iterations=gap)[gap:-gap, gap:-gap] | sub
    distance = ndimage.distance_transform_edt(~ndimage.binary_fill_holes(hull))
    ring = (distance > 0) & (distance <= 24)
    novelty, _ = spatial.cKDTree(np.unique(rgb[crop][ring], axis=0)).query(rgb[crop][sub], p=np.inf)
    return int(np.count_nonzero(novelty >= _CLEAN_TILE_NOVEL_LEVELS)) >= _CLEAN_TILE_NOVEL_PIXELS


_BOUNDARY_CONTINUE_FRACTION = 0.08


def _removal_continues_past_mask(rgb, mask, distance):
    # Native structure under a mask drawn on a clean area keeps its surround-rare colours well past the mask edge;
    # a mark's own pixels end within a few px of it. Rare colours connected to the mask's largest rare component
    # and lying >12 px outside, at 8% of that component or more, mean the mask covers photo structure.
    ys, xs = np.nonzero(mask)
    box = np.s_[max(0, ys.min() - 25):ys.max() + 26, max(0, xs.min() - 25):xs.max() + 26]
    rgb, mask, distance = rgb[box], mask[box], distance[box]
    region = distance <= 24
    core = ndimage.binary_erosion(mask, iterations=2)
    colors = _removal_clean_backdrop_colors(rgb[(distance > 4) & region])
    if not np.any(core) or len(colors) == 0:
        return False
    rare = np.zeros_like(mask)
    rare[region] = spatial.cKDTree(colors).query(rgb[region], p=np.inf)[0] >= 24
    labels, count = ndimage.label(rare & core)
    if count == 0:
        return False
    sizes = np.bincount(labels.ravel())[1:]
    if sizes.max() < 16:
        return False
    component = labels == 1 + int(np.argmax(sizes))
    labels, _ = ndimage.label(rare)
    grown = np.isin(labels, labels[component])
    return np.count_nonzero(grown & (distance > 12)) >= _BOUNDARY_CONTINUE_FRACTION * sizes.max()


def _removal_has_periodic_vent_pattern(rgb, mask):
    # Skip local LaMa inpainting when the mark sits on a repeating perforated grille/vent lattice
    # or a stamped horizontal louver bank: within a bounded local crop, LaMa smears or invents
    # holes/louvers, whereas whole-image donor alignment can copy intact geometry cleanly.
    ext = ~ndimage.binary_dilation(mask, iterations=2)
    dist = ndimage.distance_transform_edt(~mask)
    luma_raw = (0.299 * rgb[..., 0].astype(np.float32)
                + 0.587 * rgb[..., 1].astype(np.float32)
                + 0.114 * rgb[..., 2].astype(np.float32))
    luma = ndimage.median_filter(luma_raw, size=3)

    # 1. Perforated vent / diamond grille / square cutout lattice punched into one uniform panel.
    panel = ndimage.grey_closing(luma, size=(25, 25))
    dip = panel - luma
    cav = ndimage.binary_opening((dip >= 26.0) & ext, structure=ndimage.generate_binary_structure(2, 1))
    lbl, n = ndimage.label(cav)
    sizes = np.bincount(lbl.ravel())[1:] if n else np.array([], dtype=np.int64)
    holes = []
    for cid in range(1, n + 1):
        s = int(sizes[cid - 1])
        if 18 <= s <= 550:
            comp = lbl == cid
            hy, hx = np.nonzero(comp)
            bh, bw = int(hy.max() - hy.min() + 1), int(hx.max() - hx.min() + 1)
            if s / (bw * bh) < 0.35 or max(bw, bh) > 44 or min(bw, bh) < 3:
                continue
            comp_dip = dip[comp]
            p75_dip = float(np.percentile(comp_dip, 75))
            if p75_dip < 32.0:
                continue
            p90_dip = float(np.percentile(comp_dip, 90))
            rim = ndimage.binary_dilation(comp, iterations=3) & (~cav) & ext
            if rim.sum() < 12:
                continue
            rim_samples = rgb[rim]
            rim_spread = float(np.max(np.percentile(rim_samples, 85, axis=0) - np.percentile(rim_samples, 15, axis=0)))
            if rim_spread <= 45.0:
                holes.append((s, bw, bh, float(hy.mean()), float(hx.mean()),
                              float(dist[comp].min()), np.median(rim_samples, axis=0).astype(np.float32), p90_dip))

    if len(holes) >= 4:
        pts = np.array([(h[3], h[4]) for h in holes], dtype=np.float32)
        rims = np.array([h[6] for h in holes], dtype=np.float32)
        for i in range(len(holes)):
            for j in range(i + 1, len(holes)):
                dy, dx = float(pts[j, 0] - pts[i, 0]), float(pts[j, 1] - pts[i, 1])
                d = float(np.hypot(dx, dy))
                if d < 6.0 or d > 38.0 or float(np.max(np.abs(rims[i] - rims[j]))) > 26.0:
                    continue
                if (max(holes[i][0], holes[j][0]) / max(1, min(holes[i][0], holes[j][0])) > 2.2
                        or max(holes[i][1], holes[j][1]) / max(1, min(holes[i][1], holes[j][1])) > 1.8
                        or max(holes[i][2], holes[j][2]) / max(1, min(holes[i][2], holes[j][2])) > 1.8):
                    continue
                matched = set()
                for a in range(len(holes)):
                    for b in range(a + 1, len(holes)):
                        ddy, ddx = float(pts[b, 0] - pts[a, 0]), float(pts[b, 1] - pts[a, 1])
                        if ((abs(ddy - dy) <= 2.8 and abs(ddx - dx) <= 2.8)
                                or (abs(ddy + dy) <= 2.8 and abs(ddx + dx) <= 2.8)):
                            if (float(np.max(np.abs(rims[a] - rims[b]))) <= 26.0
                                    and max(holes[a][0], holes[b][0]) / max(1, min(holes[a][0], holes[b][0])) <= 2.2
                                    and max(holes[a][1], holes[b][1]) / max(1, min(holes[a][1], holes[b][1])) <= 1.8
                                    and max(holes[a][2], holes[b][2]) / max(1, min(holes[a][2], holes[b][2])) <= 1.8):
                                matched.add(a)
                                matched.add(b)
                if len(matched) >= 4:
                    m_rims = rims[list(matched)]
                    if float(np.max(m_rims.max(axis=0) - m_rims.min(axis=0))) > 35.0:
                        continue
                    adj = sum(1 for k in matched if holes[k][5] <= 22.0)
                    deep = sum(1 for k in matched if holes[k][7] >= 80.0)
                    if adj >= 2 and deep >= 2:
                        return True

    # 2. Horizontal stamped louver bank (parallel horizontal ridges stacked at a regular pitch).
    ys_m, _ = np.nonzero(mask)
    my0, my1 = int(ys_m.min()), int(ys_m.max()) + 1
    by0, by1 = max(0, my0 - 20), min(luma_raw.shape[0], my1 + 20)
    if by1 - by0 >= 24:
        gy = ndimage.sobel(luma_raw, axis=0) / 8.0
        gx = ndimage.sobel(luma_raw, axis=1) / 8.0
        gy_h = ndimage.uniform_filter1d(gy, size=9, axis=1)[by0:by1, :]
        gx_h = ndimage.uniform_filter1d(np.abs(gx), size=9, axis=1)[by0:by1, :]
        band_ext = ext[by0:by1, :]
        for lag in range(5, 17):
            if lag >= (by1 - by0) - 8:
                break
            valid = band_ext[:-lag, :] & band_ext[lag:, :]
            nval = valid.sum(axis=0)
            g1 = np.where(valid, gy_h[:-lag, :], 0.0)
            g2 = np.where(valid, gy_h[lag:, :], 0.0)
            d1 = np.sum(g1 * g1, axis=0)
            d2 = np.sum(g2 * g2, axis=0)
            corr = np.where((nval >= 16) & (d1 > 200.0) & (d2 > 200.0),
                            np.sum(g1 * g2, axis=0) / np.sqrt(np.maximum(1e-6, d1 * d2)), 0.0)
            hlag = max(2, lag // 2)
            hvalid = band_ext[:-hlag, :] & band_ext[hlag:, :]
            hg1 = np.where(hvalid, gy_h[:-hlag, :], 0.0)
            hg2 = np.where(hvalid, gy_h[hlag:, :], 0.0)
            hd = np.sqrt(np.maximum(1e-6, np.sum(hg1 * hg1, axis=0) * np.sum(hg2 * hg2, axis=0)))
            hcorr = np.where(hvalid.sum(axis=0) >= 16, np.sum(hg1 * hg2, axis=0) / hd, 0.0)
            m_gy = np.sum(np.abs(g1), axis=0) / np.maximum(1, nval)
            m_gx = np.sum(np.where(valid, gx_h[:-lag, :], 0.0), axis=0) / np.maximum(1, nval)
            ok = ((corr >= 0.45) & (hcorr <= 0.25) & (corr - hcorr >= 0.45) & (m_gy >= 1.6 * m_gx)
                  & (np.max(np.abs(g1), axis=0) >= 7.0)
                  & (np.max(g1, axis=0) >= 5.0) & (np.min(g1, axis=0) <= -5.0))
            run = 0
            for flag in ok:
                run = run + 1 if flag else 0
                if run >= 14:
                    return True
    return False


def _removal_rgb_to_lab_u8(rgb_u8):
    helper = globals().get("_uot_rgb_to_lab_u8")
    if callable(helper):
        return helper(rgb_u8)
    s = rgb_u8.astype(np.float32) / 255.0
    lin = np.where(s <= 0.04045, s / 12.92, ((s + 0.055) / 1.055) ** 2.4)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    t0, k = np.float32(216.0 / 24389.0), np.float32(24389.0 / 27.0)
    f = lambda v: np.where(v > t0, np.cbrt(v), (k * v + 16.0) / 116.0)
    fx = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047)
    fy = f(0.2126729 * r + 0.7151522 * g + 0.0721750 * b)
    fz = f((0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883)
    return 116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)


def _removal_preclean_ink_chroma_cone(source, mask):
    """Strip 18-degree ink-cone chroma bleed in the 1..5 px exterior collar on a read-only copy."""
    opaque = source[..., 3] >= 240
    dist = ndimage.distance_transform_edt(~mask)
    outer = (dist > 6.0) & (dist <= 24.0) & opaque
    if int(outer.sum()) < 24:
        return source, 0
    core = ndimage.binary_erosion(mask, iterations=1) & opaque
    if int(core.sum()) < 8:
        core = mask & opaque
    if int(core.sum()) < 8:
        return source, 0

    _, a_ch, b_ch = _removal_rgb_to_lab_u8(source[..., :3])
    a_bg = float(np.median(a_ch[outer]))
    b_bg = float(np.median(b_ch[outer]))
    da_core = a_ch[core] - a_bg
    db_core = b_ch[core] - b_bg
    c_core = np.hypot(da_core, db_core)
    sel = c_core >= max(12.0, float(np.percentile(c_core, 55)))
    if int(sel.sum()) < 8:
        return source, 0
    da_ink = float(np.median(da_core[sel]))
    db_ink = float(np.median(db_core[sel]))
    mag_ink = float(np.hypot(da_ink, db_ink))
    if mag_ink < 14.0:
        return source, 0
    ua, ub = da_ink / mag_ink, db_ink / mag_ink

    proj_outer = (a_ch[outer] - a_bg) * ua + (b_ch[outer] - b_bg) * ub
    ring_p99 = float(np.percentile(proj_outer, 99))
    collar = (dist > 0.0) & (dist <= 5.0) & opaque
    if not np.any(collar):
        return source, 0
    cy, cx = np.nonzero(collar)
    da_c = a_ch[cy, cx] - a_bg
    db_c = b_ch[cy, cx] - b_bg
    proj_c = da_c * ua + db_c * ub
    perp_c = np.abs(-da_c * ub + db_c * ua)
    # 18-degree half-angle cone: tan(18 deg) = 0.3249.
    in_cone = (proj_c > max(10.0, ring_p99 + 8.0)) & (perp_c <= 0.325 * proj_c)
    if not np.any(in_cone):
        return source, 0

    rgb_f = source[..., :3].astype(np.float32)
    c_bg = np.median(rgb_f[outer], axis=0)
    c_ink = np.median(rgb_f[core][sel], axis=0)
    # Project strictly in the zero-mean chroma subspace so luminance edges stay invariant.
    d_chr = (c_ink - c_bg) - float((c_ink - c_bg).mean())
    n_chr = float(np.linalg.norm(d_chr))
    if n_chr < 10.0:
        return source, 0
    u_chr = d_chr / n_chr
    clean_cap = float(np.percentile((rgb_f[outer] - c_bg[None, :]) @ u_chr, 95))
    fy, fx = cy[in_cone], cx[in_cone]
    col_rgb = rgb_f[fy, fx]
    excess = np.maximum(0.0, ((col_rgb - c_bg[None, :]) @ u_chr) - clean_cap)
    active = excess > 0.5
    if not np.any(active):
        return source, 0
    work = source.copy()
    cleaned = np.clip(np.rint(col_rgb[active] - excess[active, None] * u_chr[None, :]), 0, 255).astype(np.uint8)
    work[fy[active], fx[active], :3] = cleaned
    return work, int(active.sum())


def _removal_verified_periodic_donor(source, mask):
    """Exterior-ring verified translational/periodic donor solver when donor_inpaint is not in globals."""
    rgba = np.asarray(source, dtype=np.uint8)
    h, w = mask.shape
    opaque = rgba[..., 3] >= 240
    mask_bool = mask & opaque
    invalid = mask_bool | ~opaque
    output = rgba.copy()
    empty = {
        "pixels": output,
        "measurements": {
            "donorApplied": 0, "donorVerified": 0, "donorPeriodic": 0,
            "donorShiftX": 0.0, "donorShiftY": 0.0, "donorRingMae": 255.0, "donorRingGradMae": 255.0,
        },
    }
    if not np.any(mask_bool):
        return empty
    ys_m, xs_m = np.nonzero(mask_bool)
    my0, my1 = int(ys_m.min()), int(ys_m.max()) + 1
    mx0, mx1 = int(xs_m.min()), int(xs_m.max()) + 1
    mh, mw = my1 - my0, mx1 - mx0
    rw = max(8, min(max(16, min(48, int(round(max(mh, mw) * 0.75)))), max(8, min(h - mh, w - mw) // 2 + 12)))
    ty0, ty1 = max(0, my0 - rw), min(h, my1 + rw)
    tx0, tx1 = max(0, mx0 - rw), min(w, mx1 + rw)

    dist_out = ndimage.distance_transform_edt(~mask_bool)
    ring = (dist_out > 1.0) & (dist_out <= float(rw)) & opaque
    if int(ring.sum()) < 24:
        ring = (dist_out > 0.0) & (dist_out <= float(max(rw, 16))) & opaque
    ring_ys, ring_xs = np.nonzero(ring)
    if ring_ys.size < 12:
        return empty
    inner_rw = min(rw, 16)
    inner_ring = (dist_out > 1.0) & (dist_out <= float(inner_rw)) & opaque
    if int(inner_ring.sum()) < 24:
        inner_ring = ring

    rgb_f = rgba[..., :3].astype(np.float32)
    sigma_hp = float(max(3.5, min(8.0, min(mh, mw) * 0.18)))
    low_f = np.stack([ndimage.gaussian_filter(rgb_f[..., c], sigma=sigma_hp) for c in range(3)], axis=-1)
    high_f = rgb_f - low_f
    luma = 0.2126 * rgb_f[..., 0] + 0.7152 * rgb_f[..., 1] + 0.0722 * rgb_f[..., 2]
    gx_f = (ndimage.sobel(luma, axis=1) / 8.0).astype(np.float32)
    gy_f = (ndimage.sobel(luma, axis=0) / 8.0).astype(np.float32)

    w_ring = np.where(ring[ty0:ty1, tx0:tx1], 1.0 / (1.0 + 0.12 * dist_out[ty0:ty1, tx0:tx1]), 0.0).astype(np.float64)
    w_sum = float(w_ring.sum())
    if w_sum <= 1e-6:
        return empty
    pad_s = max(12, min(28, min(h, w) // 3))
    valid_img = np.pad((~invalid).astype(np.float64), ((pad_s, pad_s), (pad_s, pad_s)), mode="constant")
    corr = lambda im, ker: signal.fftconvolve(im, ker[::-1, ::-1], mode="valid")
    valid_w = corr(valid_img, w_ring)
    ssd = np.zeros_like(valid_w)
    for feat, wt in ((high_f, 1.0), (low_f, 0.18)):
        for c in range(3):
            raw_c = feat[..., c].astype(np.float64)
            tpl_c = raw_c[ty0:ty1, tx0:tx1]
            img_c = np.pad(raw_c, ((pad_s, pad_s), (pad_s, pad_s)), mode="constant") * valid_img
            ssd += wt * np.maximum(0.0, corr(img_c * img_c, w_ring) - 2.0 * corr(img_c, w_ring * tpl_c) + corr(valid_img, w_ring * tpl_c * tpl_c))
    for g_raw in (gx_f, gy_f):
        g64 = g_raw.astype(np.float64)
        tpl_g = g64[ty0:ty1, tx0:tx1]
        img_g = np.pad(g64, ((pad_s, pad_s), (pad_s, pad_s)), mode="constant") * valid_img
        ssd += 0.45 * np.maximum(0.0, corr(img_g * img_g, w_ring) - 2.0 * corr(img_g, w_ring * tpl_g) + corr(valid_img, w_ring * tpl_g * tpl_g))
    score_map = np.sqrt(np.maximum(0.0, ssd / np.maximum(1e-6, 3.0 * valid_w)))

    invalid_pad = np.pad(invalid.astype(np.float32), ((pad_s, pad_s), (pad_s, pad_s)), mode="constant", constant_values=1.0)
    overlap = corr(invalid_pad, mask_bool[ty0:ty1, tx0:tx1].astype(np.float32))
    oy, ox = ty0 + pad_s, tx0 + pad_s
    ring_rgb = rgb_f[ring_ys, ring_xs].astype(np.float64)
    ring_gx = gx_f[ring_ys, ring_xs].astype(np.float64)
    ring_gy = gy_f[ring_ys, ring_xs].astype(np.float64)

    def sample_rgb(ys, xs, dy, dx):
        sy = np.clip(ys.astype(np.float64) + dy, 0.0, h - 1.0001)
        sx = np.clip(xs.astype(np.float64) + dx, 0.0, w - 1.0001)
        y0, x0 = np.floor(sy).astype(np.int32), np.floor(sx).astype(np.int32)
        y1, x1 = np.minimum(h - 1, y0 + 1), np.minimum(w - 1, x0 + 1)
        ty, tx = (sy - y0)[:, None], (sx - x0)[:, None]
        return ((rgb_f[y0, x0] * (1.0 - tx) + rgb_f[y0, x1] * tx) * (1.0 - ty)
                + (rgb_f[y1, x0] * (1.0 - tx) + rgb_f[y1, x1] * tx) * ty)

    def eval_shift(dy, dx):
        sy, sx = np.rint(ring_ys + dy).astype(np.int32), np.rint(ring_xs + dx).astype(np.int32)
        ok = (sy >= 0) & (sy < h) & (sx >= 0) & (sx < w)
        idx = np.flatnonzero(ok)
        use = idx[~invalid[sy[idx], sx[idx]]]
        if use.size < max(12, ring_ys.size // 4):
            return 1e9, 1e9, 1e9
        diffs = ring_rgb[use] - sample_rgb(ring_ys[use], ring_xs[use], dy, dx)
        med = np.clip(np.median(diffs, axis=0), -42.0, 42.0)
        rmae = float(np.mean(np.abs(diffs - med[None, :])))
        gmae = float(np.mean(np.abs(ring_gx[use] - gx_f[sy[use], sx[use]]) + np.abs(ring_gy[use] - gy_f[sy[use], sx[use]]))) * 0.5
        return rmae + 0.70 * gmae + 0.08 * float(np.mean(np.abs(med))), rmae, gmae

    def top_minima(valid_map, min_sep):
        work = np.where(valid_map, score_map, np.inf)
        out = []
        sh, sw = work.shape
        for _ in range(16):
            fi = int(np.argmin(work))
            v = float(work.ravel()[fi])
            if not np.isfinite(v):
                break
            iy, ix = divmod(fi, sw)
            out.append((iy - oy, ix - ox))
            work[max(0, iy - min_sep):min(sh, iy + min_sep + 1), max(0, ix - min_sep):min(sw, ix + min_sep + 1)] = np.inf
        return out

    def harmonic_fill(donor_crop, target_crop, mask_crop, ring_crop):
        ch, cw = mask_crop.shape
        my, mx = np.nonzero(mask_crop)
        nm = my.size
        ry, rx = np.nonzero(ring_crop & ~mask_crop)
        med = np.median(target_crop[ry, rx] - donor_crop[ry, rx], axis=0) if ry.size >= 8 else np.zeros(3)
        if nm > 90_000:
            out_c = target_crop.copy()
            out_c[my, mx] = np.clip(donor_crop[my, mx] + med[None, :], 0.0, 255.0)
            return out_c
        idx_map = np.full((ch, cw), -1, dtype=np.int32)
        idx_map[my, mx] = np.arange(nm, dtype=np.int32)
        lam = 0.02
        rows, cols, vals = [], [], []
        rhs = np.broadcast_to(med * lam, (nm, 3)).copy()
        diag = np.full(nm, lam, dtype=np.float64)
        lo, hi = med - 22.0, med + 22.0
        for d_y, d_x in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = my + d_y, mx + d_x
            inb = (ny >= 0) & (ny < ch) & (nx >= 0) & (nx < cw)
            si = np.flatnonzero(inb)
            nbr = idx_map[ny[si], nx[si]]
            is_i = nbr >= 0
            diag[si[is_i]] += 1.0
            rows.append(si[is_i]); cols.append(nbr[is_i]); vals.append(np.full(int(is_i.sum()), -1.0))
            if np.any(~is_i):
                bs = si[~is_i]
                diff = np.clip(target_crop[ny[bs], nx[bs]] - donor_crop[ny[bs], nx[bs]], lo[None, :], hi[None, :])
                diag[bs] += 1.0
                rhs[bs] += diff
        mat = sparse.csc_matrix((np.concatenate([diag, *vals]), (np.concatenate([np.arange(nm), *rows]), np.concatenate([np.arange(nm), *cols]))), shape=(nm, nm))
        out_c = target_crop.copy()
        for c in range(3):
            out_c[my, mx, c] = np.clip(donor_crop[my, mx, c] + spsolve(mat, rhs[:, c]), 0.0, 255.0)
        return out_c

    pad_c = max(4, min(14, inner_rw))
    cy0, cy1 = max(0, my0 - pad_c), min(h, my1 + pad_c)
    cx0, cx1 = max(0, mx0 - pad_c), min(w, mx1 + pad_c)
    mask_crop = mask_bool[cy0:cy1, cx0:cx1]
    ring_crop = inner_ring[cy0:cy1, cx0:cx1]
    target_crop = rgb_f[cy0:cy1, cx0:cx1].astype(np.float64)

    # 1. Try disjoint single-shift verified donor with 0.25 px phase refinement.
    valid_single = (overlap < 0.25) & (valid_w >= 0.25 * w_sum)
    if 0 <= oy < valid_single.shape[0] and 0 <= ox < valid_single.shape[1]:
        valid_single[oy, ox] = False
    best_s = (1e9, 1e9, 1e9, 0.0, 0.0)
    for dy0, dx0 in top_minima(valid_single, max(10, min(mh, mw) // 4)):
        m0 = eval_shift(float(dy0), float(dx0))
        if m0[0] < best_s[0]:
            best_s = (m0[0], m0[1], m0[2], float(dy0), float(dx0))
    if best_s[0] < 1e8:
        b_sc, b_rm, b_gm, b_dy, b_dx = best_s
        for sdy in (-0.5, -0.25, 0.0, 0.25, 0.5):
            for sdx in (-0.5, -0.25, 0.0, 0.25, 0.5):
                if sdy == 0.0 and sdx == 0.0:
                    continue
                cy_t, cx_t = ys_m + b_dy + sdy, xs_m + b_dx + sdx
                if np.any((cy_t < 0) | (cx_t < 0) | (cy_t > h - 1) | (cx_t > w - 1)):
                    continue
                y0t, y1t = np.floor(cy_t).astype(int), np.ceil(cy_t).astype(int)
                x0t, x1t = np.floor(cx_t).astype(int), np.ceil(cx_t).astype(int)
                if np.any(invalid[y0t, x0t] | invalid[y0t, x1t] | invalid[y1t, x0t] | invalid[y1t, x1t]):
                    continue
                ms = eval_shift(b_dy + sdy, b_dx + sdx)
                if ms[0] < b_sc:
                    b_sc, b_rm, b_gm, b_dy, b_dx = ms[0], ms[1], ms[2], b_dy + sdy, b_dx + sdx
        if b_rm <= 18.0 and b_gm <= 12.0:
            cys, cxs = np.mgrid[cy0:cy1, cx0:cx1]
            donor_crop = sample_rgb(cys.ravel(), cxs.ravel(), b_dy, b_dx).reshape(target_crop.shape)
            blended = harmonic_fill(donor_crop, target_crop, mask_crop, ring_crop)
            output[cy0:cy1, cx0:cx1, :3][mask_crop] = np.clip(np.rint(blended), 0, 255).astype(np.uint8)[mask_crop]
            return {
                "pixels": output,
                "measurements": {
                    "donorApplied": 1, "donorVerified": 1, "donorPeriodic": 0,
                    "donorShiftX": round(b_dx, 3), "donorShiftY": round(b_dy, 3),
                    "donorRingMae": round(b_rm, 3), "donorRingGradMae": round(b_gm, 3),
                },
            }

    # 2. Bidirectional phase-verified causal periodic propagation fallback.
    py_g, px_g = np.mgrid[0:score_map.shape[0], 0:score_map.shape[1]]
    valid_per = (np.hypot(py_g - oy, px_g - ox) >= 4.0) & (valid_w >= 0.25 * w_sum)
    best_p = (1e9, 1e9, 1e9, 0, 0)
    for dy_p, dx_p in top_minima(valid_per, 10):
        mp = eval_shift(float(dy_p), float(dx_p))
        if mp[0] < best_p[0]:
            best_p = (mp[0], mp[1], mp[2], dy_p, dx_p)
    _, p_rm, p_gm, dy_p, dx_p = best_p
    if p_rm <= 18.0 and p_gm <= 12.0:
        mask_idx = ys_m * w + xs_m
        def trace(sdy, sdx):
            ny, nx = ys_m + sdy, xs_m + sdx
            inb = (ny >= 0) & (ny < h) & (nx >= 0) & (nx < w)
            links = np.arange(h * w + 1, dtype=np.int32)
            links[:-1][invalid.ravel()] = -1
            links[-1] = -1
            links[mask_idx] = np.where(inb, ny * w + nx, -1)
            while True:
                prev = links[mask_idx]
                nxt = links[prev]
                if np.array_equal(nxt, prev):
                    return nxt
                links[mask_idx] = nxt
        fwd, bwd = trace(dy_p, dx_p), trace(-dy_p, -dx_p)
        if not (np.any(fwd < 0) or np.any(bwd < 0)):
            flat = rgb_f.reshape(-1, 3)
            blocked = invalid.ravel()
            def agrees(a_i, b_i):
                d = flat[a_i] - flat[b_i]
                d -= np.clip(np.median(d, axis=0), -42.0, 42.0)
                return bool(np.all(np.abs(d).mean(axis=1) <= 18.0))
            ok = agrees(fwd, bwd)
            for origins, step in ((fwd, 1), (bwd, -1)):
                if not ok:
                    break
                anchors = np.unique(origins)
                minimum = max(24, (anchors.size + 3) // 4)
                ay, ax = np.divmod(anchors, w)
                ay, ax = ay + step * dy_p, ax + step * dx_p
                inb = (ay >= 0) & (ay < h) & (ax >= 0) & (ax < w)
                use = np.flatnonzero(inb)
                sh_i = ay[use] * w + ax[use]
                orig = ~blocked[sh_i]
                if np.count_nonzero(orig) < minimum or not agrees(anchors[use[orig]], sh_i[orig]):
                    ok = False
            if ok:
                use_f = np.abs(fwd - mask_idx) <= np.abs(bwd - mask_idx)
                origins = np.where(use_f, fwd, bwd)
                donor_crop = target_crop.copy()
                donor_crop[mask_crop] = flat[origins]
                blended = harmonic_fill(donor_crop, target_crop, mask_crop, ring_crop)
                output[cy0:cy1, cx0:cx1, :3][mask_crop] = np.clip(np.rint(blended), 0, 255).astype(np.uint8)[mask_crop]
                return {
                    "pixels": output,
                    "measurements": {
                        "donorApplied": 1, "donorVerified": 1, "donorPeriodic": 1,
                        "donorShiftX": float(dx_p), "donorShiftY": float(dy_p),
                        "donorRingMae": round(p_rm, 3), "donorRingGradMae": round(p_gm, 3),
                    },
                }
    return empty


def _removal_delegate_periodic_vent(source, mask, output, measurements):
    """Pre-clean collar ink chroma cone and delegate periodic vent/louver fills to verified donor_inpaint."""
    measurements["ventGuardTriggered"] = 1
    work_source, precleaned = _removal_preclean_ink_chroma_cone(source, mask)
    measurements["chromaPrecleanPixels"] = precleaned
    donor_fn = globals().get("donor_inpaint")
    res = donor_fn(work_source, mask, require_verified=True) if callable(donor_fn) else _removal_verified_periodic_donor(work_source, mask)
    dm = res["measurements"]
    if dm.get("donorApplied") == 1 and dm.get("donorVerified", 0) == 1:
        output[mask, :3] = res["pixels"][mask, :3]
        measurements.update(dm, removalMethod=3, ventDonorDelegated=1)
        return True
    measurements["ventDonorDelegated"] = 0
    return False


_TEXTURE_PATCH = 4
_TEXTURE_MAX_MASK_PIXELS = 60000
_TEXTURE_MAX_CANDIDATES = 6000


def _removal_is_long_thin(mask):
    """True for a long thin structure (a cable or strand): mean stroke width under 20 px and length over 4 widths."""
    area = int(mask.sum())
    edge = int((mask & ~ndimage.binary_erosion(mask, border_value=0)).sum())
    if area == 0 or edge == 0:
        return False
    width = max(1.0, 2.0 * area / edge)
    return width < 20.0 and area / (width * width) >= 4.0


def _removal_synthesise_texture(rgb, mask):
    """Texture-fill a small blob in one pass. Returns the filled rgb, or None.

    Large or long thin marks (a cable) get no result: patches pasted without blending read as blocks there,
    and a refusal lets a real inpainter or another method take the region.
    """
    if int(mask.sum()) > _TEXTURE_MAX_MASK_PIXELS or _removal_is_long_thin(mask):
        return None
    return _removal_synthesise_texture_pass(rgb, mask)


def _removal_synthesise_texture_pass(rgb, mask, blocked=None):
    """Fill `mask` by copying best-matching patches from nearby intact pixels (exemplar synthesis).

    Used when LaMa is not available. Copies real source texture, so the fill keeps the surround's
    grain and variance instead of a flat colour. Returns None when it cannot run safely.
    """
    h, w = mask.shape
    if int(mask.sum()) > _TEXTURE_MAX_MASK_PIXELS:
        return None
    r = _TEXTURE_PATCH
    p = 2 * r + 1
    pad = ((r, r), (r, r))
    work = np.pad(rgb.astype(np.float32), pad + ((0, 0),), mode="edge")
    hole = mask if blocked is None else (mask | blocked)
    unknown = np.pad(hole, pad, mode="constant", constant_values=False)
    known = ~unknown
    blk = np.pad(np.zeros_like(mask) if blocked is None else blocked, pad, mode="constant", constant_values=False)
    # Candidate centres: patches fully made of intact pixels, within reach of the mask.
    full = ndimage.minimum_filter(known.astype(np.uint8), size=p, mode="constant", cval=0) > 0
    full[:r], full[-r:], full[:, :r], full[:, -r:] = False, False, False, False
    reach = ndimage.distance_transform_edt(~unknown) <= 56
    cy, cx = np.nonzero(full & reach)
    if len(cy) < 16:
        return None
    cap = _TEXTURE_MAX_CANDIDATES if int(mask.sum()) <= 20000 else _TEXTURE_MAX_CANDIDATES // 2
    if len(cy) > cap:
        pick = np.random.default_rng(0).choice(len(cy), cap, replace=False)
        cy, cx = cy[pick], cx[pick]
    offs = np.arange(-r, r + 1)
    py = cy[:, None, None] + offs[None, :, None]
    px = cx[:, None, None] + offs[None, None, :]
    cand = work[py, px]
    pending = np.pad(mask, pad, constant_values=False)
    confidence = known.astype(np.float32)
    guard = int(mask.sum()) + 8
    while pending.any() and guard > 0:
        guard -= 1
        edge = pending & ndimage.binary_dilation(~pending & ~blk, structure=np.ones((3, 3), bool))
        ys, xs = np.nonzero(edge)
        if len(ys) == 0:
            return None
        score = np.array([confidence[y - r:y + r + 1, x - r:x + r + 1].sum() for y, x in zip(ys, xs)])
        y, x = ys[int(np.argmax(score))], xs[int(np.argmax(score))]
        win = work[y - r:y + r + 1, x - r:x + r + 1]
        ok = (~pending & ~blk)[y - r:y + r + 1, x - r:x + r + 1]
        ssd = (((cand - win[None]) ** 2).sum(axis=3) * ok[None]).sum(axis=(1, 2))
        best = cand[int(np.argmin(ssd))]
        fill = pending[y - r:y + r + 1, x - r:x + r + 1]
        win_view = work[y - r:y + r + 1, x - r:x + r + 1]
        win_view[fill] = best[fill]
        confidence[y - r:y + r + 1, x - r:x + r + 1][fill] = max(0.1, float(score.max()) / (p * p))
        pending[y - r:y + r + 1, x - r:x + r + 1] = False
    return np.clip(np.rint(work[r:-r, r:-r]), 0, 255).astype(np.uint8)


def edit(images, context):
    source = images[context["sourceAssetId"]]
    mask = images["mask"][..., 3] != 0
    rgb = source[..., :3]
    output = source.copy()
    measurements = {"removalMethod": 0}

    def finish(summary):
        return {"pixels": output, "summary": summary, "measurements": measurements}

    if not np.any(mask) or np.any(source[..., 3][mask] != 255):
        return finish("The mark needs an opaque source region.")
    distance = ndimage.distance_transform_edt(~mask)
    near = (distance > 0) & (distance <= 12)
    far = (distance > 12) & (distance <= 24)
    if near.sum() < 32 or far.sum() < 32 or np.any(source[..., 3][near | far] != 255):
        return finish("There is too little opaque context around the mark.")
    samples = rgb[near | far]
    span = _uot_robust_rgb_span(samples)
    measurements["backdropSpan"] = span
    uniform_ring = far if span <= 12 else None
    if uniform_ring is None:
        # A mark or corner speck sitting 8..20 px from a product has uniform immediate context
        # even when the outer 12..24 px ring reaches the product. Keep the strict 1-px edge guard.
        for radius in (12, 8):
            ring = (distance > 0) & (distance <= radius)
            if ring.sum() >= 32 and _uot_robust_rgb_span(rgb[ring]) <= 12:
                uniform_ring = ring
                break
    if uniform_ring is not None:
        uniform_samples = rgb[uniform_ring]
        fill_med = np.median(uniform_samples, axis=0)
        fill = np.rint(fill_med).astype(np.uint8)
        # A rectangle that includes a seam or product edge is unsafe even when the larger ring looks plain.
        exterior_edge = rgb[distance == 1].astype(np.int16)
        if np.max(np.abs(exterior_edge - fill)) <= 18:
            if not _removal_has_mark(rgb, mask, uniform_samples):
                return finish("No mark found to remove.")
            # Never flat-fill an opaque sticker sitting beside/over a repeating louver or grille bank when the guard is enabled.
            if _MEASURED_REMOVAL_VENT_GUARD and _removal_has_occluder(rgb, mask, samples, distance=distance) and _removal_has_periodic_vent_pattern(rgb, mask):
                if _removal_delegate_periodic_vent(source, mask, output, measurements):
                    return finish("Reconstructed repeating vent or louver pattern via verified periodic donor.")
                return finish("The mark overlaps a repeating vent or louver pattern that local inpainting would smear.")
            patched, shaded = _removal_surface_faithful_fill(
                rgb, mask, uniform_ring, fill_med, directional_grain=_removal_directional_grain
            )
            output[mask, :3] = patched
            measurements["removalMethod"] = 1
            return finish("Matched the surrounding shading and grain." if shaded else "Filled the mark from a uniform surrounding sample.")
        if span <= 12:
            return finish("The mark boundary crosses a different surface.")

    opaque = _removal_has_occluder(rgb, mask, samples, distance=distance)
    if opaque and _removal_substrate_transmits(rgb, mask, distance):
        # Dense translucent ink is flat enough to pass the occluder test, but the substrate's edges show
        # through it. Unmix first; if no fit is established, the multicolour re-check below restores the
        # occluder route unchanged.
        opaque = False
        measurements["translucentInkEvidence"] = 1
    # A native shade or print change on a clean surface obeys the same blend law the unmix routes fit, so
    # they run only when the mask holds colours its surround does not show (clean-tile guard).
    unmix = not opaque and _removal_has_novel_colour(rgb, mask)
    clean_tile = not opaque and not unmix
    if unmix:
        def apply_unmixed(thin_strokes):
            evidence = {}
            unmixed = unmix_overlay_text(source, mask, mode="auto", edit_mask=mask, clean_white_backdrop=True,
                                         report_opacity_evidence=True, _measured_evidence=evidence,
                                         _require_measured_fit=True, _thin_stroke_fit=thin_strokes)
            fit = unmixed["measurements"]
            if not (fit["isTranslucent"] and fit["samplePairs"] >= 12 and fit.get("pairedSurfaceSpan", 0) >= 25
                    and fit["fitMae"] <= 3 and fit["changedPixels"] > 0):
                return evidence
            # Always run residue refinement after unmixing so residual edge ghosts, drop shadows,
            # and panel mottling are cleaned even when source detail recovery succeeded.
            recovered = refine_overlay_residue(unmixed["pixels"], source, mask, edit_mask=mask,
                                               clean_white_backdrop=True, _measured_evidence=evidence)["pixels"]
            opaque_ink = _removal_opaque_ink(rgb, mask, fit)
            visible_ink = int(opaque_ink.sum())
            if visible_ink:
                measurements["protectedOpaqueInkPixels"] = visible_ink
            writable = mask & ~opaque_ink
            output[writable, :3] = recovered[writable, :3]
            measurements.update(removalMethod=2, overlayAlpha=fit["overlayAlpha"], overlayFitMae=fit["fitMae"])
            if fit.get("thinStrokeFit"):
                measurements["measuredThinStrokeFit"] = 1
            return None

        evidence = apply_unmixed(False)
        if evidence is None:
            return finish("Recovered detail from the fitted translucent overlay.")

        fallback = recover_refused_overlay(source, mask, _measured_evidence=evidence)
        if fallback is not None:
            recovered, fit = fallback
            output[mask, :3] = recovered[mask, :3]
            measurements.update(removalMethod=2, overlayAlpha=fit["overlayAlpha"], overlayFitMae=fit["fitMae"])
            return finish("Recovered detail from the fitted translucent overlay.")

        # Last unmix attempt, only after every established fit refused: thin strokes paired with flat nearby surface.
        # Fresh evidence, so the refinement reads the thin fit that was admitted.
        if apply_unmixed(True) is None:
            return finish("Recovered detail from the fitted translucent overlay.")

    if not opaque and span > 12:
        opaque = _removal_has_occluder(rgb, mask, samples, allow_multicolor=True, distance=distance)

    if opaque and _MEASURED_REMOVAL_VENT_GUARD and _removal_has_periodic_vent_pattern(rgb, mask):
        if _removal_delegate_periodic_vent(source, mask, output, measurements):
            return finish("Reconstructed repeating vent or louver pattern via verified periodic donor.")
        return finish("The mark overlaps a repeating vent or louver pattern that local inpainting would smear.")
    inpaint = globals().get("inpaint_local_region")
    if opaque and _MEASURED_REMOVAL_INPAINT_QUALIFIED and callable(inpaint):
        result = inpaint(source, mask)
        output[mask, :3] = result["pixels"][mask, :3]
        measurements.update(result["measurements"], removalMethod=3)
        return finish("Reconstructed texture covered by an opaque mark.")
    if opaque and _removal_continues_past_mask(rgb, mask, distance):
        measurements["boundaryContinues"] = 1
        return finish("No mark found to remove.")
    if opaque:
        # No qualified LaMa: never leave a flat colour where texture existed. Synthesise from intact context.
        texture = _removal_synthesise_texture(rgb, mask)
        if texture is not None:
            output[mask, :3] = texture[mask]
            measurements.update(removalMethod=4, textureSynthesis=1, textureTiles=1)
            return finish("Synthesised texture for the area covered by an opaque mark from nearby intact texture.")
    if clean_tile:
        measurements["cleanTileGuard"] = 1
        return finish("No mark found to remove.")
    return finish("The available methods could not establish a supported removal.")
