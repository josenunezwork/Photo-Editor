import math
import numpy as np
from scipy import fft, ndimage, optimize, spatial

UNMIX_OVERLAY_TEXT_REVISION = "unmix-overlay-text-v7"
_UOT_MAX_PIXELS = 4194304
_UOT_SRGB_LUT = np.where(
    np.arange(256, dtype=np.float32) / 255.0 <= 0.04045,
    (np.arange(256, dtype=np.float32) / 255.0) / 12.92,
    (((np.arange(256, dtype=np.float32) / 255.0) + 0.055) / 1.055) ** 2.4,
).astype(np.float32)


def _uot_as_mask(mask, shape, name):
    arr = np.asarray(mask)
    if arr.ndim == 3 and arr.shape[2] == 4:
        arr = arr[..., 3]
    if arr.shape != shape:
        raise ValueError(f"{name} must match image spatial shape {shape}")
    if arr.dtype == np.bool_:
        return arr.copy()
    if np.issubdtype(arr.dtype, np.integer):
        return arr >= 128
    return np.asarray(arr, dtype=np.float32) >= 0.5


def _uot_rgb_to_lab_u8(rgb_u8):
    # Lookup-table sRGB->linear in float32 keeps peak RAM low inside the 512 MiB container sandbox.
    r = _UOT_SRGB_LUT[rgb_u8[..., 0]]
    g = _UOT_SRGB_LUT[rgb_u8[..., 1]]
    b = _UOT_SRGB_LUT[rgb_u8[..., 2]]
    t0 = np.float32(216.0 / 24389.0)
    k = np.float32(24389.0 / 27.0)
    c16 = np.float32(16.0)
    c116 = np.float32(116.0)

    def _f(v):
        return np.where(v > t0, np.cbrt(v), (k * v + c16) / c116).astype(np.float32, copy=False)

    fx = _f((np.float32(0.4124564) * r + np.float32(0.3575761) * g + np.float32(0.1804375) * b) / np.float32(0.95047))
    fy = _f(np.float32(0.2126729) * r + np.float32(0.7151522) * g + np.float32(0.0721750) * b)
    fz = _f((np.float32(0.0193339) * r + np.float32(0.1191920) * g + np.float32(0.9503041) * b) / np.float32(1.08883))
    L = c116 * fy - c16
    a = np.float32(500.0) * (fx - fy)
    b_ch = np.float32(200.0) * (fy - fz)
    return L, a, b_ch


def _uot_luma(rgb):
    return np.float32(0.2126) * rgb[..., 0] + np.float32(0.7152) * rgb[..., 1] + np.float32(0.0722) * rgb[..., 2]


def _uot_mask_crop(mask, pad):
    y = np.flatnonzero(mask.any(axis=1))
    x = np.flatnonzero(mask.any(axis=0))
    if not len(y):
        return None
    h, w = mask.shape
    return (slice(max(0, y[0] - pad), min(h, y[-1] + pad + 1)),
            slice(max(0, x[0] - pad), min(w, x[-1] + pad + 1)))


def _uot_detect_strokes(L, a, b, overlay_mask, overlay_color):
    # Match the deterministic CIE Lab chroma thresholds used by the worker mask path when colour is named or auto-detected.
    if isinstance(overlay_color, str):
        name = overlay_color.strip().lower()
    else:
        name = "custom"
    if name == "auto":
        in_m = overlay_mask & (L > 12.0) & (L < 95.0)
        if not np.any(in_m):
            return np.zeros_like(overlay_mask), np.zeros_like(overlay_mask)
        c_mag2 = a * a + b * b
        strong = in_m & (c_mag2 > 484.0)
        if int(strong.sum()) < 16:
            return np.zeros_like(overlay_mask), np.zeros_like(overlay_mask)
        med_a = float(np.median(a[strong]))
        med_b = float(np.median(b[strong]))
        if med_a > 20.0 and med_b > -10.0:
            name = "red"
        elif med_a < -16.0:
            name = "green"
        elif med_b < -18.0:
            name = "blue"
        elif med_b > 22.0 and med_a <= 16.0:
            name = "yellow"
        else:
            norm = np.float32(max(math.hypot(med_a, med_b), 1.0))
            proj = (a * np.float32(med_a) + b * np.float32(med_b)) / norm
            seed = overlay_mask & (proj > 22.0) & (L > 14.0) & (L < 93.0)
            fringe = overlay_mask & (proj > 12.0) & (L > 10.0) & (L < 96.0)
            return seed, fringe

    if name == "red":
        seed = overlay_mask & (a > 24.0) & (b > -8.0) & (L > 15.0) & (L < 92.0)
        fringe = overlay_mask & (a > 14.0) & (b > -10.0) & (L > 12.0) & (L < 95.0)
    elif name == "orange":
        seed = overlay_mask & (a > 16.0) & (b > 24.0) & (L > 25.0) & (L < 92.0)
        fringe = overlay_mask & (a > 10.0) & (b > 16.0) & (L > 20.0) & (L < 95.0)
    elif name == "green":
        seed = overlay_mask & (a < -20.0) & (L > 15.0) & (L < 92.0)
        fringe = overlay_mask & (a < -12.0) & (L > 12.0) & (L < 95.0)
    elif name == "blue":
        seed = overlay_mask & (b < -22.0) & (L > 12.0) & (L < 92.0)
        fringe = overlay_mask & (b < -14.0) & (L > 10.0) & (L < 95.0)
    elif name == "yellow":
        seed = overlay_mask & (b > 28.0) & (a > -16.0) & (a < 28.0) & (L > 35.0) & (L < 96.0)
        fringe = overlay_mask & (b > 18.0) & (a > -18.0) & (a < 30.0) & (L > 30.0) & (L < 97.0)
    elif name == "purple":
        seed = overlay_mask & (a > 20.0) & (b < -10.0) & (L > 15.0) & (L < 92.0)
        fringe = overlay_mask & (a > 12.0) & (b < -6.0) & (L > 12.0) & (L < 95.0)
    elif name == "custom":
        col = np.clip(np.round(np.asarray(overlay_color, dtype=np.float32).reshape(1, 1, 3)), 0, 255).astype(np.uint8)
        _, ta, tb = _uot_rgb_to_lab_u8(col)
        fa, fb = float(ta[0, 0]), float(tb[0, 0])
        tn = np.float32(max(math.hypot(fa, fb), 1.0))
        proj = (a * np.float32(fa) + b * np.float32(fb)) / tn
        seed = overlay_mask & (proj > 22.0) & (L > 14.0) & (L < 93.0)
        fringe = overlay_mask & (proj > 12.0) & (L > 10.0) & (L < 96.0)
    else:
        raise ValueError(f"unsupported overlay_color: {overlay_color}")
    return seed, fringe


def _uot_flat_clear_collar(rgb, fringe, write):
    # A flat run of observed colour continuing away from the stroke can cross
    # a surface boundary that the nearest clean sample approaches sideways.
    y, x = np.nonzero(write & ~fringe)
    clear = np.zeros(fringe.shape, dtype=bool)
    h, w = fringe.shape
    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        yy, xx = y + 2 * dy, x + 2 * dx
        inside = (yy >= 0) & (yy < h) & (xx >= 0) & (xx < w)
        start = y[inside], x[inside]
        middle = y[inside] + dy, x[inside] + dx
        end = yy[inside], xx[inside]
        colours = rgb[start]
        clear[start] |= (~fringe[middle] & ~fringe[end]
                         & np.all(rgb[middle] == colours, axis=-1)
                         & np.all(rgb[end] == colours, axis=-1))
    return clear


def _uot_fit_overlay_across_strokes(rgb, seed, fringe):
    # Clean samples on both sides of a stroke can agree even where the adjacent window includes a seam.
    clean = ~ndimage.binary_dilation(fringe, iterations=2)
    ys, xs = np.nonzero(ndimage.binary_erosion(seed))
    substrate, observed = [], []
    for axis_y, axis_x in ((1, 0), (0, 1)):
        donor = np.zeros((2, len(xs), 3), dtype=rgb.dtype)
        found = np.zeros((2, len(xs)), dtype=bool)
        for side, direction in enumerate((-1, 1)):
            for step in range(2, 22):
                yy, xx = ys + step * direction * axis_y, xs + step * direction * axis_x
                within = (yy >= 0) & (yy < clean.shape[0]) & (xx >= 0) & (xx < clean.shape[1])
                valid = np.flatnonzero(within & ~found[side])
                take = valid[clean[yy[valid], xx[valid]]]
                donor[side, take] = rgb[yy[take], xx[take]]
                found[side, take] = True
        agree = found.all(axis=0) & (np.abs(donor[0] - donor[1]).max(axis=1) <= 12)
        substrate.append(donor[:, agree].mean(axis=0))
        observed.append(rgb[ys[agree], xs[agree]])

    u, c = np.concatenate(substrate), np.concatenate(observed)
    if len(u) < 32:
        return None
    keep = np.ones(len(u), dtype=bool)
    for _ in range(3):
        clean, mixed = u[keep], c[keep]
        lo, hi = np.percentile(clean, (2, 98), axis=0)
        span = float((hi - lo).max())
        if span < 25:
            return None
        clean_mean, mixed_mean = clean.mean(axis=0), mixed.mean(axis=0)
        du, dc = clean - clean_mean, mixed - mixed_mean
        slope = float((du * dc).sum() / max((du * du).sum(), 1))
        alpha = float(np.clip(1 - slope, 0.05, 0.95))
        ink = np.clip((mixed_mean - (1 - alpha) * clean_mean) / alpha, 0, 255)
        error = np.abs(c - ((1 - alpha) * u + alpha * ink)).mean(axis=1)
        inliers = error <= 4
        if inliers.sum() < max(32, len(u) * 0.70):
            return None
        if np.array_equal(keep, inliers):
            break
        keep = inliers
    mae = float(error[keep].mean())
    if not (0.15 <= alpha <= 0.85 and mae <= 3):
        return None
    return {"alpha": alpha, "overlay": ink, "fitMae": mae, "pairs": int(keep.sum()),
            "hasOpacityAnchor": True, "pairedSurfaceSpan": span, "isTranslucent": 1}


def _uot_fit_overlay_at_boundary(rgb, seed, fringe, shadow):
    # Fit against nearby samples on the same material. A wide uniform window
    # can reject every sample when a narrow glyph crosses several surfaces.
    flat = np.ones(seed.shape, dtype=bool)
    for channel in range(3):
        values = rgb[..., channel]
        flat &= ndimage.maximum_filter(values, size=3) - ndimage.minimum_filter(values, size=3) < 14
    exterior = flat & ~ndimage.binary_dilation(fringe, iterations=2)
    if shadow is not None:
        exterior &= shadow < np.float32(0.01)
    if not exterior.any():
        return None
    distance, nearest = ndimage.distance_transform_edt(~exterior, return_indices=True)
    y, x = np.nonzero(flat & ndimage.binary_erosion(seed) & (distance <= 14))
    if len(y) < 32:
        return None
    stride = (len(y) + 7999) // 8000
    y, x = y[::stride], x[::stride]
    clean = rgb[tuple(nearest[:, y, x])].astype(np.float64)
    mixed = rgb[y, x].astype(np.float64)
    # A coloured product surface continuing across the mask edge pairs with itself (mixed ~ clean),
    # making C = (1 - a) * U + a * O degenerate. Keep only pairs shifted by an actual overlay.
    shifted = np.max(np.abs(mixed - clean), axis=1) >= 8.0
    if int(shifted.sum()) < max(32, int(0.45 * len(clean))):
        return None
    clean, mixed = clean[shifted], mixed[shifted]
    weight = np.ones(len(clean))
    for iteration in range(5):
        if np.count_nonzero(weight) < 32:
            return None
        u_mean = np.average(clean, axis=0, weights=weight)
        c_mean = np.average(mixed, axis=0, weights=weight)
        du = clean - u_mean
        weighted = weight[:, None] * du
        slope = float(np.sum(weighted * (mixed - c_mean)) / max(1, np.sum(weighted * du)))
        alpha = 1 - slope
        intercept = c_mean - slope * u_mean
        error = np.abs(mixed - (slope * clean + intercept)).mean(axis=1)
        if shadow is None:
            # Reject distant material mismatches instead of letting their high
            # leverage flatten the slope across the remaining surfaces.
            weight = np.maximum(0, 1 - (error / (10 - 1.5 * iteration)) ** 2) ** 2
        else:
            weight = 1 / np.maximum(1, error / 3)
    if not 0.12 <= alpha <= 0.85:
        return None
    ink = intercept / alpha
    if np.any((ink < -3) | (ink > 258)):
        return None
    ink = np.clip(ink, 0, 255)
    error = np.abs(mixed - (slope * clean + alpha * ink)).mean(axis=1)
    inliers = error <= 5
    pairs = int(inliers.sum())
    if pairs < max(32, 0.45 * len(clean)):
        return None
    lo, hi = np.percentile(clean[inliers], (2, 98), axis=0)
    span = float((hi - lo).max())
    mae = float(error[inliers].mean())
    if span < 25 or mae > 3.5 or float(np.median(np.max(np.abs(mixed[inliers] - clean[inliers]), axis=1))) < 12.0:
        return None
    return {"alpha": alpha, "overlay": ink.astype(np.float32), "fitMae": mae,
            "pairs": pairs, "pairedSurfaceSpan": span, "hasOpacityAnchor": True,
            "isTranslucent": 1, "boundaryFit": True}


def _uot_robust_rgb_span(samples):
    lo, hi = np.percentile(samples, (5, 95), axis=0)
    return float(np.max(hi - lo))


def _removal_flanking_colours(rgb, mask, rows, cols):
    width = mask.shape[1]
    columns = np.arange(width)
    left = np.maximum.accumulate(np.where(mask, -1, columns), axis=1)[rows, cols]
    right = np.minimum.accumulate(np.where(mask, width, columns)[:, ::-1], axis=1)[:, ::-1][rows, cols]
    return rgb[rows, np.maximum(left, 0)], rgb[rows, np.minimum(right, width - 1)], (left >= 0) & (right < width)


def _removal_has_mark(rgb, mask, backdrop):
    # Compare actual ring colours so variation in shading cannot hide coloured ink.
    tree = spatial.cKDTree(np.unique(backdrop, axis=0))
    distance, _ = tree.query(rgb[mask], p=np.inf, distance_upper_bound=4)
    if np.count_nonzero(distance >= 4) >= 4:
        return True

    # A matching colour elsewhere in the ring can belong to nearby hardware or print.
    # Require a local excursion beyond both axes so a continuing seam is still backdrop evidence.
    y, x = np.nonzero(mask)
    region = np.s_[max(0, y.min() - 1):y.max() + 2, max(0, x.min() - 1):x.max() + 2]
    rgb, mask = rgb[region], mask[region]
    y, x = np.nonzero(mask)
    left, right, horizontal = _removal_flanking_colours(rgb, mask, y, x)
    above, below, vertical = _removal_flanking_colours(rgb.transpose(1, 0, 2), mask.T, x, y)
    low = np.minimum(np.minimum(left, right), np.minimum(above, below)).astype(np.int16)
    high = np.maximum(np.maximum(left, right), np.maximum(above, below)).astype(np.int16)
    target = rgb[y, x].astype(np.int16)
    excursion = np.any((target <= low - 4) | (target >= high + 4), axis=1)
    return np.count_nonzero(excursion & horizontal & vertical) >= 4


def _removal_surface_faithful_fill(rgb, mask, far, med, *, directional_grain):
    # Preserve pure flat studio backdrops exactly while matching spatial shading and natural
    # paint or brushed-metal grain on uniform-looking product panels.
    rgb_f = rgb.astype(np.float32)
    h, w, _ = rgb_f.shape
    far_samples = rgb_f[far]
    far_span = _uot_robust_rgb_span(far_samples)
    if far_span <= 2.0 and float(np.std(far_samples)) < 0.5:
        return np.rint(med).astype(np.uint8), False
    smooth_full = np.stack([ndimage.gaussian_filter(rgb_f[..., c], sigma=2.5) for c in range(3)], axis=-1)
    resid_full = rgb_f - smooth_full
    grain_std = float(np.std(resid_full[far]))
    if far_span <= 2.0 and grain_std < 0.25:
        return np.rint(med).astype(np.uint8), False

    yy, xx = np.mgrid[0:h, 0:w]
    fy, fx = np.nonzero(far)
    design = np.column_stack([np.ones_like(fx), fx.astype(np.float64), fy.astype(np.float64)])
    work = rgb_f.copy()
    for c in range(3):
        coef, *_ = np.linalg.lstsq(design, rgb_f[fy, fx, c].astype(np.float64), rcond=None)
        plane = coef[0] + coef[1] * xx + coef[2] * yy
        work[mask, c] = plane[mask].astype(np.float32)

    buf = np.empty((h, w), dtype=np.float32)
    for _ in range(45):
        for c in range(3):
            ndimage.uniform_filter(work[..., c], size=3, output=buf)
            work[mask, c] = buf[mask]

    if grain_std >= 0.30:
        ys_m, xs_m = np.nonzero(mask)
        y0, y1 = int(ys_m.min()), int(ys_m.max()) + 1
        x0, x1 = int(xs_m.min()), int(xs_m.max()) + 1
        strip = None
        for sy, sx in (
            (slice(y0 - 20, y0 - 6), slice(max(0, x0 - 4), min(w, x1 + 4))) if y0 >= 22 else (None, None),
            (slice(y1 + 6, y1 + 20), slice(max(0, x0 - 4), min(w, x1 + 4))) if h - y1 >= 22 else (None, None),
            (slice(max(0, y0 - 4), min(h, y1 + 4)), slice(x0 - 20, x0 - 6)) if x0 >= 22 else (None, None),
            (slice(max(0, y0 - 4), min(h, y1 + 4)), slice(x1 + 6, x1 + 20)) if w - x1 >= 22 else (None, None),
        ):
            if sy is None:
                continue
            cand_rgb = rgb_f[sy, sx]
            if cand_rgb.shape[0] >= 6 and cand_rgb.shape[1] >= 6 and _uot_robust_rgb_span(cand_rgb.reshape(-1, 3)) <= 12:
                strip = resid_full[sy, sx]
                break
        if strip is not None:
            mh, mw = y1 - y0, x1 - x0
            grain_patch = directional_grain(rgb_f, resid_full, far, med, (y0, y1, x0, x1), strip.shape[:2])
            if grain_patch is None:
                tile_y = np.concatenate([strip, strip[::-1]], axis=0)
                tile = np.concatenate([tile_y, tile_y[:, ::-1]], axis=1)
                ry = (np.arange(mh) % tile.shape[0])[:, None]
                rx = (np.arange(mw) % tile.shape[1])[None, :]
                grain_patch = tile[ry, rx]
            in_dist = ndimage.distance_transform_edt(mask)[y0:y1, x0:x1]
            feather = np.clip(in_dist / 3.0, 0.0, 1.0)[..., None]
            sub_mask = mask[y0:y1, x0:x1]
            work[y0:y1, x0:x1][sub_mask] += (grain_patch * feather)[sub_mask]

    return np.clip(np.rint(work[mask]), 0, 255).astype(np.uint8), True


def _removal_opaque_ink(rgb, mask, fit):
    """A constant pigment across two substrates cannot share the measured translucent fit."""
    protected = np.zeros_like(mask)
    if not all(channel in fit for channel in ("overlayR", "overlayG", "overlayB")):
        return protected
    y, x = np.nonzero(mask)
    crop = np.s_[max(0, y.min() - 24):y.max() + 25, max(0, x.min() - 24):x.max() + 25]
    rgb = rgb[crop]
    allowed = mask[crop]
    colours, counts = np.unique(rgb[allowed], axis=0, return_counts=True)
    candidates = colours[(counts >= 12) & (np.ptp(colours, axis=1) >= 24)]
    if not len(candidates) or allowed.all():
        return protected
    # The nearest visible backdrop gives an independent estimate on each side of a stroke.
    nearest = ndimage.distance_transform_edt(allowed, return_distances=False, return_indices=True)
    backdrop = rgb[tuple(nearest)]
    pigment = np.array([fit["overlayR"], fit["overlayG"], fit["overlayB"]])
    opacity = fit["overlayAlpha"]
    tolerance = max(8, 4 * fit["fitMae"])
    region = protected[crop]
    chromatic = np.ptp(pigment) >= 60
    h, w = allowed.shape
    for colour in candidates:
        plate = (colour - opacity * pigment) / max(1 - opacity, .05)
        neutral_plate = chromatic and plate.min() >= -8 and plate.max() <= 263 and np.ptp(plate) <= 22
        labels, _ = ndimage.label(allowed & np.all(rgb == colour, axis=2))
        for index, box in enumerate(ndimage.find_objects(labels), 1):
            footprint = labels[box] == index
            if footprint.sum() < 12:
                continue
            surface = backdrop[box][footprint]
            if _uot_robust_rgb_span(surface) < 25:
                continue
            expected = (1 - opacity) * surface + opacity * pigment
            if np.min(np.max(np.abs(expected - colour), axis=1)) > tolerance:
                if neutral_plate:
                    # The nearest exterior can miss a neutral plate enclosed by the mark.
                    rows, cols = box
                    padded = (slice(max(0, rows.start - 4), min(h, rows.stop + 4)),
                              slice(max(0, cols.start - 4), min(w, cols.stop + 4)))
                    near = ndimage.binary_dilation(labels[padded] == index, iterations=4)
                    if np.count_nonzero(near & ~allowed[padded]) < 6:
                        continue
                region[box] |= footprint
    return protected


def _uot_stroke_scale(mask):
    # Native high-resolution crops scale stroke width and drop-shadow blur proportionally.
    # Leave ordinary working-grid strokes (p98 < 7 px) and solid coloured regions (p98 > 28 px) at scale 1.
    if int(mask.sum()) < 1000:
        return 1
    dist = ndimage.distance_transform_edt(mask)
    p98 = float(np.percentile(dist[mask], 98))
    if p98 < 7.0 or p98 > 28.0:
        return 1
    return min(4, max(2, int(round(p98 / 4.0))))


def _uot_downsample_2d(arr, k):
    h, w = arr.shape
    dh, dw = h // k, w // k
    if dh < 24 or dw < 24:
        return None
    return arr[:dh * k, :dw * k].reshape(dh, k, dw, k).mean(axis=(1, 3)).astype(np.float32)


def _uot_upsample_2d(arr, shape, k):
    h, w = shape
    dh, dw = arr.shape
    yc = np.clip((np.arange(h, dtype=np.float32) + np.float32(0.5)) / np.float32(k) - np.float32(0.5), 0.0, float(dh - 1))
    xc = np.clip((np.arange(w, dtype=np.float32) + np.float32(0.5)) / np.float32(k) - np.float32(0.5), 0.0, float(dw - 1))
    gy, gx = np.meshgrid(yc, xc, indexing="ij")
    return ndimage.map_coordinates(arr.astype(np.float32), [gy, gx], order=1, mode="nearest").astype(np.float32)


def _uot_estimate_overlay_at_scale(rgb, stroke_seed, stroke_fringe, full_min_dim, shadow, scale):
    # Pair uniform eroded stroke interiors with nearby uniform clean backgrounds to fit C = (1 - a) * U + a * O.
    h, w, _ = rgb.shape
    erode_it = (4 if full_min_dim >= 400 else 2) * scale
    core = ndimage.binary_erosion(stroke_seed, iterations=erode_it)
    if int(core.sum()) < 24:
        core = ndimage.binary_erosion(stroke_seed, iterations=1)
    if int(core.sum()) < 16:
        core = stroke_seed
    clean_mask = ~ndimage.binary_dilation(stroke_fringe, iterations=5 * scale)
    if shadow is not None:
        clean_mask &= shadow < np.float32(0.01)
    ys, xs = np.where(core)
    if len(ys) < 16:
        return None
    step = max(1, len(ys) // 2400)
    win = min(140, (40 if full_min_dim >= 400 else 28) * scale)
    pu, pc = [], []
    for y, x in zip(ys[::step], xs[::step]):
        # Require a locally uniform 7x7 stroke patch so small plates or printed text never pair with an adjacent plain panel.
        sy0, sy1 = max(0, y - 3), min(h, y + 4)
        sx0, sx1 = max(0, x - 3), min(w, x + 4)
        if not np.all(core[sy0:sy1, sx0:sx1]) or float(rgb[sy0:sy1, sx0:sx1].std(axis=(0, 1)).max()) >= 6.0:
            continue
        y0, y1 = max(0, y - win), min(h, y + win + 1)
        x0, x1 = max(0, x - win), min(w, x + win + 1)
        cm = clean_mask[y0:y1, x0:x1]
        if int(cm.sum()) < 48:
            continue
        patch = rgb[y0:y1, x0:x1][cm]
        if float(patch.std(axis=0).max()) < 6.0:
            pu.append(np.median(patch, axis=0))
            pc.append(rgb[y, x])
    if len(pu) < 8:
        for y, x in zip(ys[::step], xs[::step]):
            y0, y1 = max(0, y - win), min(h, y + win + 1)
            x0, x1 = max(0, x - win), min(w, x + win + 1)
            cm = clean_mask[y0:y1, x0:x1]
            if int(cm.sum()) < 24:
                continue
            patch = rgb[y0:y1, x0:x1][cm]
            if float(patch.std(axis=0).max()) < 12.0:
                pu.append(np.median(patch, axis=0))
                pc.append(rgb[y, x])
    if len(pu) < 6:
        return None
    return _uot_fit_overlay_pairs(np.asarray(pu, dtype=np.float64), np.asarray(pc, dtype=np.float64), rgb, core)


def _uot_fit_overlay_pairs(pu_arr, pc_arr, rgb, core):
    # Fit overlay colour O and opacity alpha to (surface, observed) pairs; core supplies the dark anchor on one tone.
    u_span = float((pu_arr.max(axis=0) - pu_arr.min(axis=0)).max())
    has_opacity_anchor = u_span >= 25.0
    if u_span >= 25.0:
        # Two-pass outlier-trimmed joint linear fit so mismatched surface pairs across boundaries do not bias alpha or O.
        inliers = np.ones(len(pu_arr), dtype=bool)
        for _ in range(2):
            u_in = pu_arr[inliers]
            c_in = pc_arr[inliers]
            u_mean = u_in.mean(axis=0)
            c_mean = c_in.mean(axis=0)
            du = u_in - u_mean
            dc = c_in - c_mean
            denom = float((du * du).sum())
            slope = float(np.clip((du * dc).sum() / max(denom, 1e-6), 0.05, 0.95))
            alpha_core = 1.0 - slope
            overlay_o = np.clip((c_mean - slope * u_mean) / max(alpha_core, 1e-4), 0.0, 255.0)
            err = np.abs(pc_arr - ((1.0 - alpha_core) * pu_arr + alpha_core * overlay_o[None, :])).mean(axis=-1)
            keep = err <= max(float(np.median(err)) * 2.5 + 2.0, 4.0)
            if int(keep.sum()) >= max(6, len(pu_arr) // 3):
                inliers = keep
        pu_arr = pu_arr[inliers]
        pc_arr = pc_arr[inliers]
    else:
        # Single plain background tone (e.g. only pure white around strokes): use darkest core pixels (black ink/shadows) for the lower anchor.
        c_plain = np.median(pc_arr, axis=0)
        u_plain = np.median(pu_arr, axis=0)
        core_vals = rgb[core]
        c_dark = np.percentile(core_vals, 0.5, axis=0)
        valid_u = u_plain > 60.0
        if np.any(valid_u) and float(np.max(c_plain - c_dark)) > 20.0:
            slope = float(np.clip(np.median((c_plain[valid_u] - c_dark[valid_u]) / np.maximum(u_plain[valid_u] - 12.0, 1.0)), 0.12, 0.88))
            # A few dark glyphs can suggest a slope but cannot corroborate a second surface.
            dark_midpoint = (_uot_luma(c_plain) + _uot_luma(c_dark)) * 0.5
            has_opacity_anchor = float((_uot_luma(core_vals) < dark_midpoint).mean()) >= 0.10
        else:
            slope = 0.4
        alpha_core = 1.0 - slope
        overlay_o = np.clip((c_plain - slope * u_plain) / max(alpha_core, 1e-4), 0.0, 255.0)

    pred = (1.0 - alpha_core) * pu_arr + alpha_core * overlay_o[None, :]
    fit_mae = float(np.abs(pc_arr - pred).mean())
    is_translucent = 1 if (0.15 <= alpha_core <= 0.85 and fit_mae <= 8.5) else 0
    return {
        "alpha": float(alpha_core),
        "overlay": overlay_o.astype(np.float32),
        "fitMae": fit_mae,
        "pairs": len(pu_arr),
        "pairedSurfaceSpan": float(np.ptp(pu_arr, axis=0).max()),
        "hasOpacityAnchor": has_opacity_anchor,
        "isTranslucent": is_translucent,
    }


def _uot_estimate_overlay(rgb, stroke_seed, stroke_fringe, full_min_dim, shadow=None):
    est = _uot_estimate_overlay_at_scale(rgb, stroke_seed, stroke_fringe, full_min_dim, shadow, 1)
    if est is not None and est["isTranslucent"] and est["fitMae"] <= 3.0 and est["pairedSurfaceSpan"] >= 25.0:
        return est
    if est is not None and shadow is None and est["pairs"] >= 12:
        return est
    scale = _uot_stroke_scale(stroke_seed)
    if scale < 2:
        return est
    scaled = _uot_estimate_overlay_at_scale(rgb, stroke_seed, stroke_fringe, full_min_dim, shadow, scale)
    if scaled is None:
        return est
    if est is None or (scaled["isTranslucent"] and (not est["isTranslucent"] or scaled["fitMae"] < est["fitMae"])):
        return scaled
    return est


def _uot_estimate_overlay_thin(rgb, stroke_seed, stroke_fringe, shadow):
    # Thin strokes yield no uniform 7x7 core. Pair each ridge peak (the fullest-coverage pixel next to a ridge sample)
    # with the median of clean pixels in an 11x11 window. Only flat windows (1.4826*MAD < 6) give a pair.
    h, w, _ = rgb.shape
    inside = ndimage.distance_transform_edt(stroke_fringe)
    ridge = stroke_seed & (inside >= 1.0) & (inside >= ndimage.maximum_filter(inside, size=3) - 1e-6)
    clean_mask = ~ndimage.binary_dilation(stroke_fringe, iterations=2)
    if shadow is not None:
        clean_mask &= shadow < np.float32(0.01)
    ys, xs = np.nonzero(ridge)
    if len(ys) < 12:
        return None
    step = max(1, len(ys) // 3000)
    pu, pc = [], []
    for y, x in zip(ys[::step], xs[::step]):
        y0, y1 = max(0, y - 5), min(h, y + 6)
        x0, x1 = max(0, x - 5), min(w, x + 6)
        cm = clean_mask[y0:y1, x0:x1]
        if int(cm.sum()) < 12:
            continue
        patch = rgb[y0:y1, x0:x1][cm]
        med = np.median(patch, axis=0)
        if float((1.4826 * np.median(np.abs(patch - med), axis=0)).max()) >= 6.0:
            continue
        sy0, sy1 = max(0, y - 1), min(h, y + 2)
        sx0, sx1 = max(0, x - 1), min(w, x + 2)
        dev = np.abs(rgb[sy0:sy1, sx0:sx1] - med).sum(axis=-1)
        dev[~stroke_seed[sy0:sy1, sx0:sx1]] = -1.0
        k = int(np.argmax(dev))
        pu.append(med)
        pc.append(rgb[sy0 + k // (sx1 - sx0), sx0 + k % (sx1 - sx0)])
    if len(pu) < 12:
        return None
    est = _uot_fit_overlay_pairs(np.asarray(pu, dtype=np.float64), np.asarray(pc, dtype=np.float64), rgb, stroke_seed)
    est["thinFit"] = True
    return est


def _uot_corroborated_fit(est, fit_limit=3.0):
    return (est is not None and est["isTranslucent"] and est["pairs"] >= 12
            and round(est["pairedSurfaceSpan"], 3) >= 25 and round(float(est["fitMae"]), 3) <= fit_limit)


def _uot_detect_plates(luma_u, stroke_seed, stroke_fringe, off_x, off_y):
    # Locate small white/light nameplates and embossed/printed labels overlapped by the translucent strokes.
    h, w = luma_u.shape
    border_white = luma_u > np.float32(232.0)
    bw_lbl, _ = ndimage.label(border_white)
    border_ids = set(np.unique(np.concatenate([bw_lbl[0, :], bw_lbl[-1, :], bw_lbl[:, 0], bw_lbl[:, -1]]))) - {0}
    ext_bg = np.isin(bw_lbl, list(border_ids)) if border_ids else np.zeros((h, w), dtype=bool)
    del bw_lbl, border_white
    near_ext_bg = ndimage.binary_dilation(ext_bg, iterations=4)
    # Exclude the narrow 2 px stroke edge ring from bright-plate closing so JPEG ringing on metal cannot bridge into a white plate.
    stroke_edge = ndimage.binary_dilation(stroke_fringe, iterations=2) & ~ndimage.binary_erosion(stroke_seed, iterations=2)
    # Light-surface envelope encloses interior dark ink while excluding dark exterior cabinet pixels around white tags.
    light_surface = ndimage.binary_closing(luma_u > np.float32(145.0), iterations=3)

    plate_mask = np.zeros((h, w), dtype=bool)
    raw_boxes = []

    # Compact white or light nameplates/stickers (e.g. U.S. MAIL, 1P) containing interior dark printed ink.
    bright_px = (luma_u > np.float32(205.0)) & ~near_ext_bg & ~stroke_edge
    bright_closed = ndimage.binary_closing(bright_px, iterations=3) & ~near_ext_bg
    del bright_px
    bp_lbl, _ = ndimage.label(bright_closed)
    del bright_closed
    for cid, sl in enumerate(ndimage.find_objects(bp_lbl), 1):
        if sl is None:
            continue
        comp = bp_lbl[sl] == cid
        if not np.any(comp & stroke_fringe[sl]):
            continue
        ph = sl[0].stop - sl[0].start
        pw = sl[1].stop - sl[1].start
        area = int(comp.sum())
        if not (150 <= area <= 12000 and pw <= 180 and ph <= 120):
            continue
        dark_in = int((luma_u[sl][comp] < np.float32(120.0)).sum())
        interior = ndimage.binary_erosion(comp, iterations=1)
        dark_interior = int((luma_u[sl][interior] < np.float32(135.0)).sum()) if np.any(interior) else 0
        if dark_in >= 15 and dark_interior >= 10:
            # Thin dark seams enclosed by specular highlights can look like a white plate.
            # Require a compact glyph-sized ink cluster before restoring the bright component.
            ink_labels, _ = ndimage.label(comp & (luma_u[sl] < np.float32(135.0)))
            has_ink = any(
                3 <= glyph[0].stop - glyph[0].start <= 18
                and 2 <= glyph[1].stop - glyph[1].start <= 18
                and int(((ink_labels[glyph] == i) & interior[glyph]).sum()) >= 8
                for i, glyph in enumerate(ndimage.find_objects(ink_labels), 1)
            )
            if not has_ink:
                continue
            y0, y1 = max(0, sl[0].start - 2), min(h, sl[0].stop + 2)
            x0, x1 = max(0, sl[1].start - 2), min(w, sl[1].stop + 2)
            sub = np.zeros((y1 - y0, x1 - x0), dtype=bool)
            sub[sl[0].start - y0:sl[0].stop - y0, sl[1].start - x0:sl[1].stop - x0] = comp
            tight = sub | (ndimage.binary_dilation(sub, iterations=2) & light_surface[y0:y1, x0:x1])
            plate_mask[y0:y1, x0:x1] |= tight
            ty, tx = np.where(tight)
            if len(ty) > 0:
                raw_boxes.append((int(tx.min() + x0 + off_x), int(ty.min() + y0 + off_y), int(tx.max() + 1 + x0 + off_x), int(ty.max() + 1 + y0 + off_y), int(tight.sum())))
    del bp_lbl

    # Fine dark printed/embossed lettering on light metal (e.g. OUTGOING MAIL), kept inside light_surface to reject dark cabinet rims.
    local_bg = ndimage.percentile_filter(luma_u, percentile=85, size=11)
    dark_local = (local_bg > np.float32(170.0)) & (luma_u < np.float32(128.0)) & ((local_bg - luma_u) > np.float32(48.0)) & ~near_ext_bg & light_surface
    del local_bg, near_ext_bg
    g_lbl, _ = ndimage.label(dark_local)
    del dark_local
    glyphs = np.zeros((h, w), dtype=bool)
    off_edge_glyphs = np.zeros((h, w), dtype=bool)
    for cid, sl in enumerate(ndimage.find_objects(g_lbl), 1):
        if sl is None:
            continue
        gh = sl[0].stop - sl[0].start
        gw = sl[1].stop - sl[1].start
        if 2 <= gh <= 18 and 1 <= gw <= 18:
            sub = g_lbl[sl] == cid
            px = int(sub.sum())
            if 3 <= px <= 140:
                glyphs[sl] |= sub
                if int((sub & ~stroke_edge[sl]).sum()) >= max(2, px // 2):
                    off_edge_glyphs[sl] |= sub
    del stroke_edge

    word_dil = ndimage.binary_dilation(glyphs, structure=np.ones((3, 10), dtype=bool))
    w_lbl, _ = ndimage.label(word_dil)
    del word_dil
    for cid, sl in enumerate(ndimage.find_objects(w_lbl), 1):
        if sl is None:
            continue
        comp = w_lbl[sl] == cid
        if not np.any(comp & stroke_fringe[sl]):
            continue
        wh = sl[0].stop - sl[0].start
        ww = sl[1].stop - sl[1].start
        g_ids = np.unique(g_lbl[sl][comp & glyphs[sl]])
        g_ids = g_ids[g_ids > 0]
        oe_ids = np.unique(g_lbl[sl][comp & off_edge_glyphs[sl]])
        oe_ids = oe_ids[oe_ids > 0]
        if len(g_ids) >= 4 and len(oe_ids) >= 3 and 5 <= wh <= 32 and 18 <= ww <= 160:
            y0, y1 = max(0, sl[0].start - 2), min(h, sl[0].stop + 2)
            x0, x1 = max(0, sl[1].start - 2), min(w, sl[1].stop + 2)
            word_glyphs = np.zeros((y1 - y0, x1 - x0), dtype=bool)
            word_glyphs[sl[0].start - y0:sl[0].stop - y0, sl[1].start - x0:sl[1].stop - x0] = comp & glyphs[sl]
            g_pad = ndimage.binary_dilation(word_glyphs, structure=np.ones((5, 7), dtype=bool))
            tight = word_glyphs | (g_pad & light_surface[y0:y1, x0:x1])
            plate_mask[y0:y1, x0:x1] |= tight
            ty, tx = np.where(tight)
            if len(ty) > 0:
                raw_boxes.append((int(tx.min() + x0 + off_x), int(ty.min() + y0 + off_y), int(tx.max() + 1 + x0 + off_x), int(ty.max() + 1 + y0 + off_y), int(tight.sum())))
    del g_lbl, glyphs, off_edge_glyphs, w_lbl

    # Merge overlapping or nearly touching detections of the same plate into one deduplicated rectangle.
    boxes = []
    for box in sorted(raw_boxes, key=lambda item: -item[4]):
        bx0, by0, bx1, by1, area = box
        merged = False
        for i, (mx0, my0, mx1, my1, marea) in enumerate(boxes):
            if bx0 <= mx1 + 4 and bx1 + 4 >= mx0 and by0 <= my1 + 4 and by1 + 4 >= my0:
                boxes[i] = (min(mx0, bx0), min(my0, by0), max(mx1, bx1), max(my1, by1), marea + area)
                merged = True
                break
        if not merged:
            boxes.append(box)
    boxes.sort(key=lambda item: -item[4])
    return plate_mask, ext_bg, light_surface, boxes


def _uot_measure_shadow_companion(luma_src, luma_u, stroke_seed, stroke_fringe, full_min_dim):
    # Check 8 directions within 16 px of stroke boundaries for a dark drop shadow or light halo companion
    # relative to a matching underlying surface (deep-interior luma_u ~ bg_l) so object edges do not false-trigger.
    h, w = luma_src.shape
    search_max = min(16, max(4, full_min_dim // 4))
    bg_probe = 5
    boundary = stroke_seed & ~ndimage.binary_erosion(stroke_seed, iterations=1)
    ys, xs = np.where(boundary)
    if len(ys) < 12:
        return 0
    step = max(1, len(ys) // 2400)
    ys_s = ys[::step]
    xs_s = xs[::step]
    dirs = ((1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1))
    luma_01 = luma_src * np.float32(1.0 / 255.0)
    u_01 = luma_u * np.float32(1.0 / 255.0)
    in_off = 3 if full_min_dim >= 400 else 2
    for dx, dy in dirs:
        valid = 0
        dark_count = 0
        light_count = 0
        for y, x in zip(ys_s, xs_s):
            yi = int(y)
            xi = int(x)
            nx = xi + dx
            ny = yi + dy
            if nx < 0 or nx >= w or ny < 0 or ny >= h or stroke_fringe[ny, nx]:
                continue
            end_x = xi + dx * (search_max + bg_probe)
            end_y = yi + dy * (search_max + bg_probe)
            if end_x < 0 or end_x >= w or end_y < 0 or end_y >= h:
                continue
            blocked = False
            for d in range(1, search_max + bg_probe + 1):
                if stroke_fringe[yi + dy * d, xi + dx * d]:
                    blocked = True
                    break
            if blocked:
                continue
            bg_vals = [float(luma_01[yi + dy * d, xi + dx * d]) for d in range(search_max + 1, search_max + bg_probe + 1)]
            if max(bg_vals) - min(bg_vals) > 0.15:
                continue
            bg_vals.sort()
            bg_l = bg_vals[len(bg_vals) // 2]
            ix = max(0, min(w - 1, xi - dx * in_off))
            iy = max(0, min(h - 1, yi - dy * in_off))
            u_l = float(u_01[iy, ix]) if stroke_seed[iy, ix] else float(u_01[yi, xi])
            if abs(u_l - bg_l) > 0.18:
                continue
            valid += 1
            de = 0
            gap = 0
            for d in range(1, search_max + 1):
                v = float(luma_01[yi + dy * d, xi + dx * d])
                if bg_l - v >= 0.08 and u_l - v >= 0.05:
                    if de > 0 or d <= 3:
                        de = d
                        gap = 0
                    else:
                        break
                else:
                    gap += 1
                    if gap >= 2 and de > 0:
                        break
                    if d > 3 and de == 0:
                        break
            if de >= 3:
                dark_count += 1
            le = 0
            gap = 0
            for d in range(1, search_max + 1):
                v = float(luma_01[yi + dy * d, xi + dx * d])
                if v - bg_l >= 0.08 and v - u_l >= 0.05:
                    if le > 0 or d <= 3:
                        le = d
                        gap = 0
                    else:
                        break
                else:
                    gap += 1
                    if gap >= 2 and le > 0:
                        break
                    if d > 3 and le == 0:
                        break
            if le >= 3:
                light_count += 1
        if valid >= 10:
            min_support = max(8, int(valid * 0.35))
            if dark_count >= min_support or light_count >= min_support:
                return 1
    return 0


def _uot_has_studio_white_border(src_c, ov_c):
    # Confirm clean pixels along the crop perimeter sit on pure studio white so non-white backdrops are never whitened.
    borders_rgb = np.concatenate([src_c[0, :, :], src_c[-1, :, :], src_c[:, 0, :], src_c[:, -1, :]], axis=0)
    borders_clean = ~np.concatenate([ov_c[0, :], ov_c[-1, :], ov_c[:, 0], ov_c[:, -1]], axis=0)
    clean_rgb = borders_rgb[borders_clean]
    if len(clean_rgb) < 16:
        return False
    white_px = clean_rgb.min(axis=-1) >= 242
    return int(white_px.sum()) >= 16 and float(white_px.mean()) >= 0.2


def _uot_shadow_reference(luma, median, clear, near_strokes):
    nearest = ndimage.distance_transform_edt(~clear, return_distances=False, return_indices=True)
    reference = median[tuple(nearest)]
    y, x = np.nonzero(near_strokes)
    dy, dx = nearest[:, y, x]
    closest = (dy - y) ** 2 + (dx - x) ** 2 < 39 ** 2
    del nearest, dy, dx
    best_gap = np.full(len(y), 81, dtype=np.int32)

    # A door seam may be closer than the clean part of the same panel. Prefer
    # aligned samples when the path to them has no abrupt structural step.
    for axis, coordinate, limit in ((0, y, luma.shape[0]), (1, x, luma.shape[1])):
        along_line = ndimage.median_filter(luma, size=(1, 11) if axis == 0 else (11, 1))
        steps = np.abs(np.diff(along_line, axis=axis, prepend=np.take(along_line, [0], axis=axis))) > 35
        region = np.cumsum(steps, axis=axis, dtype=np.int32)
        del steps, along_line
        grid = np.arange(limit, dtype=np.int32).reshape((-1, 1) if axis == 0 else (1, -1))
        for direction in (-1, 1):
            signed = np.where(clear, -direction * grid, -2 * limit)
            if direction < 0:
                along = np.maximum.accumulate(signed, axis=axis)
            else:
                along = np.flip(np.maximum.accumulate(np.flip(signed, axis=axis), axis=axis), axis=axis)
            index = -direction * along[y, x]
            gap = np.abs(coordinate - index)
            near = (index >= 0) & (index < limit) & (gap < best_gap)
            index = index.clip(0, limit - 1)
            pair = (index, x) if axis == 0 else (y, index)
            use = near & (region[pair] == region[y, x])
            best_gap[use] = gap[use]
            reference[y[use], x[use]] = median[pair][use]
            del signed, along
    sample_near = np.zeros(luma.shape, dtype=bool)
    sample_near[y, x] = closest | (best_gap <= 80)
    return reference, sample_near


def _uot_fft_shadow_locate(luma, strokes, *, max_shift=18, psr_threshold=5.0):
    """Locate directional drop-shadow and opposite-sign bevel offsets via 2D FFT cross-correlation.

    Correlates stroke contour gradients against outer-collar luminance deficit gradients so both
    thin fonts and thick block strokes peak at the exact (dy, dx) displacement regardless of
    knockout clipping. Returns None when no valid collar exists; otherwise returns gated dark
    and light peaks (None whenever PSR < psr_threshold), PSR scores, and bevelPair flag.
    """
    h, w = luma.shape
    ink_bool = strokes if strokes.dtype == np.bool_ else (strokes > np.float32(0.2))
    ink_count = int(ink_bool.sum())
    if ink_count < 16:
        return None
    ink = ink_bool.astype(np.float32)
    dist = ndimage.distance_transform_edt(~ink_bool).astype(np.float32)
    valid = (dist >= np.float32(1.5)) & (dist <= np.float32(max_shift + 8))
    if int(valid.sum()) < 48:
        return None

    # Normalized-convolution local background excluding strokes tracks each panel's own tone
    # without crossing onto adjacent doors or studio white backdrops.
    non_ink = (~ndimage.binary_dilation(ink_bool, iterations=1)).astype(np.float32)
    bg_den = ndimage.gaussian_filter(non_ink, sigma=np.float32(18.0))
    bg_num = ndimage.gaussian_filter(luma * non_ink, sigma=np.float32(18.0))
    local_bg = np.where(bg_den > np.float32(0.05), bg_num / np.maximum(bg_den, np.float32(0.05)), luma)
    deficit = (local_bg - luma) / np.maximum(local_bg, np.float32(30.0))
    d_dark = np.where(valid, np.clip(deficit, np.float32(0.0), np.float32(0.75)), np.float32(0.0))
    d_light = np.where(valid, np.clip(-deficit, np.float32(0.0), np.float32(0.75)), np.float32(0.0))
    del non_ink, bg_den, bg_num, local_bg, deficit

    side_rad = max_shift + 14
    fh = fft.next_fast_len(h + 2 * side_rad)
    fw = fft.next_fast_len(w + 2 * side_rad)
    ink_s = ndimage.gaussian_filter(ink, sigma=np.float32(1.0))
    f_ink = np.conj(fft.rfft2(ink, s=(fh, fw)))
    f_imy = np.conj(fft.rfft2(ndimage.sobel(ink_s, axis=0), s=(fh, fw)))
    f_imx = np.conj(fft.rfft2(ndimage.sobel(ink_s, axis=1), s=(fh, fw)))
    ov = fft.irfft2(f_ink * fft.rfft2(valid.astype(np.float32), s=(fh, fw)), s=(fh, fw))
    del ink_s

    idx = np.arange(-side_rad, side_rad + 1)
    yy, xx = np.mgrid[-side_rad:side_rad + 1, -side_rad:side_rad + 1]
    r2 = yy * yy + xx * xx
    in_search = (np.abs(yy) <= max_shift) & (np.abs(xx) <= max_shift) & (r2 >= 2.25)
    patch_ov = ov[np.ix_(idx % fh, idx % fw)]
    search_mask = in_search & (patch_ov >= max(16.0, ink_count * 0.06))
    if not np.any(search_mask):
        return None

    fy = fft.fftfreq(fh)[:, None]
    fx = fft.rfftfreq(fw)[None, :]
    lp = np.exp(-2.0 * (math.pi ** 2) * (1.2 ** 2) * (fy * fy + fx * fx)).astype(np.float32)
    grad_valid = (dist >= np.float32(2.0)) & (dist <= np.float32(max_shift + 8))
    _, nearest_valid = ndimage.distance_transform_edt(~valid, return_indices=True)

    def _peak(field):
        f_vals = field[valid]
        if float(f_vals.max()) < 0.03:
            return None, 0.0
        # Continue deficit smoothly across the knockout interior so Sobel captures only
        # the true outer shadow/bevel decay edge instead of the inner knockout step.
        filled = np.where(valid, field, field[nearest_valid[0], nearest_valid[1]])
        fs = ndimage.gaussian_filter(filled, sigma=np.float32(1.0))
        fy_d = np.where(grad_valid, ndimage.sobel(fs, axis=0), np.float32(0.0))
        fx_d = np.where(grad_valid, ndimage.sobel(fs, axis=1), np.float32(0.0))
        cps = f_imy * fft.rfft2(fy_d, s=(fh, fw)) + f_imx * fft.rfft2(fx_d, s=(fh, fw))
        mag = np.abs(cps)
        reg = np.float32(0.08 * float(mag.max()) + 1e-6)
        corr = fft.irfft2(cps * lp / (mag + reg), s=(fh, fw))
        patch = corr[np.ix_(idx % fh, idx % fw)]
        flat = int(np.argmax(np.where(search_mask, patch, -1e18)))
        py, px = divmod(flat, 2 * side_rad + 1)
        dy, dx = py - side_rad, px - side_rad
        peak = float(patch[py, px])
        side = ((yy - dy) ** 2 + (xx - dx) ** 2 > 25) & (r2 > 9)
        sv = patch[side]
        psr = (peak - float(sv.mean())) / max(float(sv.std()), 1e-6)
        corr_raw = fft.irfft2(f_ink * fft.rfft2(field, s=(fh, fw)), s=(fh, fw))
        raw_mean = float(corr_raw[dy % fh, dx % fw] / max(float(patch_ov[py, px]), 1.0))
        if psr < psr_threshold or raw_mean < 0.035:
            return None, psr
        return (dy, dx, raw_mean, psr), psr

    dark, dark_psr = _peak(d_dark)
    light, light_psr = _peak(d_light)
    bevel_pair = bool(dark is not None and light is not None and (dark[0] * light[0] + dark[1] * light[1] < 0))
    return {"dark": dark, "light": light, "darkPsr": dark_psr, "lightPsr": light_psr, "bevelPair": bevel_pair}


def _uot_shadow_samples(luma, strokes):
    # Gate shadow fitting by 2D FFT cross-correlation (PSR >= 5.0) so unshadowed marks never expand.
    loc = _uot_fft_shadow_locate(luma, strokes, max_shift=18, psr_threshold=5.0)
    if loc is None or loc["dark"] is None:
        return None
    dy0, dx0 = loc["dark"][:2]
    distance = ndimage.distance_transform_edt(~strokes).astype(np.float32)
    median = ndimage.median_filter(luma, size=3)
    local_range = ndimage.maximum_filter(median, size=7) - ndimage.minimum_filter(median, size=7)
    clear = None
    for min_d, max_r in ((25, 8), (20, 12), (16, 18)):
        cand = (distance >= min_d) & (local_range <= max_r) & (median >= 36)
        if int(cand.sum()) >= 48:
            clear = cand
            break
    if clear is None:
        return None
    reference, sample_near = _uot_shadow_reference(luma, median, clear, (distance > 0) & (distance <= 30))
    del median, local_range, clear
    deficit = (reference - luma) / np.maximum(reference, np.float32(1.0))
    sample = sample_near & (distance >= 2.3) & (distance <= 24) & (deficit >= -0.09) & (deficit < 0.85)
    sample_y, sample_x = np.nonzero(sample)
    del distance, deficit, sample, sample_near
    if len(sample_y) < 80:
        return None
    stride = (len(sample_y) + 6999) // 7000
    sample_y, sample_x = sample_y[::stride], sample_x[::stride]
    target = 1 - luma[sample_y, sample_x] / reference[sample_y, sample_x]
    tolerance = np.float32(0.055)
    null_error = float(np.minimum(target ** 2, tolerance ** 2).mean())
    return sample_y, sample_x, target, tolerance, null_error, reference, (dy0, dx0)


def _uot_fit_drop_shadow(luma, strokes, *, directional=False, evidence=None):
    samples = _uot_cached_fit(evidence, "samples", lambda: _uot_shadow_samples(luma, strokes))
    if samples is not None and samples[4] >= (0.00005 if directional else 0.0002):
        fit = _uot_cached_fit(evidence, "geometry", lambda: _uot_fit_shadow_geometry(strokes, samples))
        if fit is not None:
            return None if (directional and fit[0] < 1.5) else fit[1]
    k = _uot_stroke_scale(strokes)
    if k < 2 or min(luma.shape) < 64 * k:
        return None
    def _fit_scaled():
        luma_ds = _uot_downsample_2d(luma, k)
        strokes_ds = _uot_downsample_2d(strokes.astype(np.float32), k)
        if luma_ds is None or strokes_ds is None:
            return None
        res = _uot_fit_drop_shadow(luma_ds, strokes_ds >= np.float32(0.5), directional=directional)
        if res is None:
            return None
        return _uot_upsample_2d(res[0], luma.shape, k), _uot_upsample_2d(res[1], luma.shape, k)
    return _uot_cached_fit(evidence, f"scaled_drop_{k}_{int(directional)}", _fit_scaled)


def _uot_fit_shadow_geometry(strokes, samples):
    sample_y, sample_x, target, tolerance, null_error, reference = samples[:6]
    seed_offset = samples[6] if len(samples) > 6 else None
    glyphs = strokes.astype(np.float32)
    h, w = strokes.shape
    best_gain, best_fit = 0.0, None
    tol_f = float(tolerance)

    def _fit_gain(pred, resid):
        err = float(np.minimum(resid ** 2, tol_f ** 2).mean())
        g_all = 1.0 - err / null_error
        if seed_offset is None:
            return g_all
        # When 2D FFT already certified PSR >= 5.0, textured/ribbed collars outside the shadow
        # dilute global gain; score variance explained on the predicted shadow footprint too.
        act = pred >= np.float32(0.12)
        if int(act.sum()) >= 32:
            null_act = float(np.minimum(target[act] ** 2, tol_f ** 2).mean())
            if null_act > 1e-4:
                err_act = float(np.minimum(resid[act] ** 2, tol_f ** 2).mean())
                g_act = 1.0 - err_act / null_act
                return max(g_all, 0.55 * g_act)
        return g_all

    def score(sigma, offsets, gammas):
        nonlocal best_gain, best_fit
        blurred = ndimage.gaussian_filter(glyphs, sigma, mode="constant")
        for dy, dx in offsets:
            iy, ix = sample_y - dy, sample_x - dx
            inside = (iy >= 0) & (iy < h) & (ix >= 0) & (ix < w)
            base = np.where(inside, blurred[iy.clip(0, h - 1), ix.clip(0, w - 1)], np.float32(0.0))
            for gamma in gammas:
                prediction = base if gamma == 1.0 else np.power(np.clip(base, 0.0, 1.0), np.float32(gamma))
                energy = float(np.dot(prediction, prediction))
                if energy < 1:
                    continue
                strength = float(np.clip(np.dot(prediction, target) / energy, 0, 0.85))
                for _ in range(2):
                    error = target - strength * prediction
                    weight = 1 / np.maximum(np.abs(error) / tolerance, 1)
                    weighted = weight * prediction
                    denom = float(np.dot(weighted, prediction))
                    if denom <= 1e-6:
                        break
                    strength = float(np.clip(np.dot(weighted, target) / denom, 0, 0.85))
                if strength < 0.075:
                    continue
                gain = _fit_gain(prediction, target - strength * prediction)
                if gain > best_gain:
                    best_gain, best_fit = gain, (float(dy), float(dx), float(sigma), strength, float(gamma))

    if seed_offset is not None:
        dy0, dx0 = seed_offset
        local = [(y, x) for y in range(max(-20, dy0 - 2), min(21, dy0 + 3))
                 for x in range(max(-20, dx0 - 2), min(21, dx0 + 3))]
        for sigma in (1.0, 2.0, 3.2, 4.5, 6.0):
            score(sigma, local, (0.65, 1.0))
    else:
        coarse = [(dy, dx) for dy in range(-12, 13, 2) for dx in range(-12, 13, 2)]
        for sigma in (0.5, 2, 4, 6, 8):
            score(sigma, coarse, (1.0,))
        if best_fit is not None and best_gain >= 0.13:
            dy_c, dx_c, sig_c, _, _ = best_fit
            fine = [(y, x) for y in range(int(dy_c) - 1, int(dy_c) + 2) for x in range(int(dx_c) - 1, int(dx_c) + 2)]
            for width in (max(0.5, sig_c - 1), max(0.5, sig_c - 0.5), sig_c, sig_c + 0.5, sig_c + 1):
                score(width, fine, (0.65, 1.0))
    if best_fit is None or best_gain < 0.13:
        return None

    # Continuous sub-pixel refinement seeded directly at the FFT/grid peak.
    dy, dx, sigma, strength, gamma = best_fit
    blur_sig, blur_arr = None, None

    def _blur(sig):
        nonlocal blur_sig, blur_arr
        if sig != blur_sig:
            blur_arr = ndimage.gaussian_filter(glyphs, sig, mode="constant")
            blur_sig = sig
        return blur_arr

    def _resid(params):
        pdy, pdx, psig, pstr, pgam = params
        cov = np.clip(ndimage.map_coordinates(_blur(psig), [sample_y - pdy, sample_x - pdx], order=1), 0.0, 1.0)
        return target - pstr * np.power(cov, pgam)

    lo = (max(-20.0, dy - 3.0), max(-20.0, dx - 3.0), 0.5, 0.05, 0.50)
    hi = (min(20.0, dy + 3.0), min(20.0, dx + 3.0), 9.0, 0.85, 1.40)
    x0 = tuple(float(np.clip(v, a + 1e-3, b - 1e-3)) for v, a, b in zip((dy, dx, sigma, strength, gamma), lo, hi))
    opt = optimize.least_squares(_resid, x0, loss="cauchy", f_scale=tol_f, diff_step=0.02, bounds=(lo, hi), max_nfev=25)
    ody, odx, osig, ostr, ogam = (float(v) for v in opt.x)
    opt_cov = np.clip(ndimage.map_coordinates(_blur(osig), [sample_y - ody, sample_x - odx], order=1), 0.0, 1.0)
    opt_gain = _fit_gain(np.power(opt_cov, np.float32(ogam)), opt.fun)
    if opt_gain > best_gain:
        dy, dx, sigma, strength, gamma = ody, odx, osig, ostr, ogam
        best_gain = opt_gain
    if best_gain < 0.17 or strength < 0.075:
        return None
    shifted = np.clip(ndimage.shift(_blur(sigma), (dy, dx), order=1, prefilter=False), 0.0, 1.0)
    alpha = np.clip(np.power(shifted, np.float32(gamma)) * np.float32(strength), np.float32(0.0), np.float32(0.85))
    return math.hypot(dx, dy), (alpha.astype(np.float32), reference)


def _uot_shadow_recovery(luma, strokes, fit):
    alpha, reference = fit
    predicted = alpha * reference
    observed = reference - luma
    # An actual shadow follows the glyph and darkens the same surface by a compatible amount.
    # Reject different materials even when a shifted stroke happens to overlap them.
    tolerance = np.maximum(np.float32(7), predicted * np.float32(0.45))
    support = ~strokes & (luma > 8) & (predicted >= 1.5) & (observed >= 1.5)
    support &= np.abs(predicted - observed) <= tolerance
    inv_sh = np.maximum(np.float32(1.0) - alpha, np.float32(0.15))
    gain = np.where(support, np.minimum(luma * alpha / inv_sh, observed), np.float32(0.0))
    # A soft shadow can span more than 26 levels over five pixels. Guard only steep
    # transitions that are present both before and after correction.
    support &= ~(_uot_persistent_edges(luma, 3) & _uot_persistent_edges(luma + gain, 3))
    return support, gain


def _uot_persistent_edges(luma, across=5, along=11, contrast=26):
    edges = np.zeros(luma.shape, dtype=bool)
    for axis, size in ((0, (1, along)), (1, (along, 1))):
        line = ndimage.median_filter(luma, size=size)
        line_range = ndimage.maximum_filter1d(line, size=across, axis=axis) - ndimage.minimum_filter1d(line, size=across, axis=axis)
        edges |= line_range > np.float32(contrast)
    return edges


def _uot_unmix_shadowed_strokes(rgb, active, stroke_seed, stroke_fringe, est, fit):
    shadow, reference = fit
    color = est["overlay"]
    color_axis = color - color.mean()
    axis_energy = max(float(np.dot(color_axis, color_axis)), 1.0)
    alpha_core = np.float32(est["alpha"])
    fringe = ndimage.binary_dilation(stroke_fringe, iterations=3)
    edge = active & fringe
    solid = ndimage.binary_erosion(stroke_seed, iterations=2)
    # The projection is independent of neutral shadow. Estimate the remaining offset from nearby ink-free pixels.
    nearby = ndimage.binary_dilation(fringe, iterations=33) & ~fringe & (shadow < 0.008)
    offsets = (rgb[nearby] @ color_axis) / axis_energy
    bias = np.float32(np.clip(np.median(offsets), -0.08, 0.08)) if offsets.size else np.float32(0)
    coverage = np.clip(((rgb[edge] @ color_axis) / axis_energy - bias) / max(alpha_core - bias, 0.08), 0, 1)
    coverage[solid[edge]] = 1
    alpha = alpha_core * coverage
    rgb_without_ink = (rgb[edge] - alpha[:, None] * color) / np.maximum(1 - alpha[:, None], np.float32(0.12))
    # Porter-Duff knockout shadow fades beneath translucent ink; floor at 0.15 prevents blowup.
    shade = np.minimum(shadow[edge], np.float32(0.85)) * (1 - coverage)
    recovered = rgb_without_ink / np.maximum(np.float32(1.0) - shade[:, None], np.float32(0.15))
    # Allow original highlights but stop an inaccurate shadow inversion from making new white letter rims.
    cap = np.maximum(reference[edge] + 7, _uot_luma(rgb_without_ink))
    recovered -= np.maximum(_uot_luma(recovered) - cap, 0)[:, None]
    return edge, np.clip(recovered, 0, 255)


def _uot_lift_shadow(rgb, luma, gain):
    return np.minimum(rgb * (1 + gain / np.maximum(luma, 1))[:, None], 255)


_UOT_JPEG_LUMA = np.array([0.299, 0.587, 0.114], dtype=np.float32)
_UOT_RIM_RAYS = ((0, 1), (1, 0), (1, 1), (1, -1), (1, 3), (1, -3), (3, 1), (3, -1))
# Major-axis unit-stepped rays include shallow perspective angles so tilted mailbox
# door seams and vertical frame rails stay aligned across a wide antialiased stroke rim.
_UOT_SEAM_RAYS = (
    (0.0, 1.0),
    (1.0, 0.0),
    (1.0, 1.0),
    (1.0, -1.0),
    (1.0 / 12.0, 1.0),
    (-1.0 / 12.0, 1.0),
    (1.0 / 6.0, 1.0),
    (-1.0 / 6.0, 1.0),
    (1.0 / 3.0, 1.0),
    (-1.0 / 3.0, 1.0),
    (1.0, 1.0 / 16.0),
    (1.0, -1.0 / 16.0),
    (1.0, 1.0 / 8.0),
    (1.0, -1.0 / 8.0),
    (1.0, 1.0 / 3.0),
    (1.0, -1.0 / 3.0),
)


def _uot_rim_endpoint(y, x, dy, dx, rim, recovered):
    """Find the first reliable pixel along a ray without wrapping at the crop edge."""
    h, w = rim.shape
    distance = np.zeros(y.size, dtype=np.intp)
    color = np.zeros((y.size, 3), dtype=np.float32)
    pending = np.arange(y.size)
    max_steps = min(15, int(24 / math.hypot(dy, dx)))
    for step in range(1, max_steps + 1):
        yy, xx = y[pending] + dy * step, x[pending] + dx * step
        inside = (yy >= 0) & (yy < h) & (xx >= 0) & (xx < w)
        pending, yy, xx = pending[inside], yy[inside], xx[inside]
        if not pending.size:
            break
        hit = ~rim[yy, xx]
        distance[pending[hit]] = step
        color[pending[hit]] = recovered[yy[hit], xx[hit]]
        pending = pending[~hit]
    return distance, color


def _uot_ray_endpoint_profile(y, x, dy, dx, rim, recovered, luma, max_dist=28.0):
    """Locate the first non-rim endpoint along a subpixel ray and sample its 5-px cross-section."""
    h, w = rim.shape
    step_len = math.hypot(dy, dx)
    max_steps = max(4, min(28, int(max_dist / step_len)))
    distance = np.zeros(y.size, dtype=np.float32)
    hit_y = np.zeros(y.size, dtype=np.float32)
    hit_x = np.zeros(y.size, dtype=np.float32)
    pending = np.arange(y.size)
    yf = y.astype(np.float32)
    xf = x.astype(np.float32)
    for step in range(1, max_steps + 1):
        yy = yf[pending] + np.float32(dy * step)
        xx = xf[pending] + np.float32(dx * step)
        iy = np.rint(yy).astype(np.intp)
        ix = np.rint(xx).astype(np.intp)
        inside = (iy >= 0) & (iy < h) & (ix >= 0) & (ix < w)
        pending, yy, xx, iy, ix = pending[inside], yy[inside], xx[inside], iy[inside], ix[inside]
        if not pending.size:
            break
        hit = ~rim[iy, ix]
        if np.any(hit):
            idx = pending[hit]
            distance[idx] = np.float32(step * step_len)
            hit_y[idx] = yy[hit]
            hit_x[idx] = xx[hit]
        pending = pending[~hit]

    color = np.zeros((y.size, 3), dtype=np.float32)
    profile = np.zeros((y.size, 5), dtype=np.float32)
    prof_ok = np.zeros((y.size, 5), dtype=bool)
    found = np.flatnonzero(distance > 0)
    if not found.size:
        return distance, color, profile, prof_ok

    hy = hit_y[found]
    hx = hit_x[found]
    # Advance 1..3 steps past the rim boundary when non-rim pixels continue along the ray so
    # curved/diagonal rim boundaries never contaminate endpoints or perpendicular cross-sections.
    s1y = np.clip(hy + np.float32(dy), 0.0, float(h - 1))
    s1x = np.clip(hx + np.float32(dx), 0.0, float(w - 1))
    ok1 = ~rim[np.rint(s1y).astype(np.intp), np.rint(s1x).astype(np.intp)]
    ay = np.where(ok1, s1y, hy)
    ax = np.where(ok1, s1x, hx)

    s2y = np.clip(hy + np.float32(2.0 * dy), 0.0, float(h - 1))
    s2x = np.clip(hx + np.float32(2.0 * dx), 0.0, float(w - 1))
    ok2 = ok1 & ~rim[np.rint(s2y).astype(np.intp), np.rint(s2x).astype(np.intp)]
    by = np.where(ok2, s2y, ay)
    bx = np.where(ok2, s2x, ax)

    s3y = np.clip(hy + np.float32(3.0 * dy), 0.0, float(h - 1))
    s3x = np.clip(hx + np.float32(3.0 * dx), 0.0, float(w - 1))
    ok3 = ok2 & ~rim[np.rint(s3y).astype(np.intp), np.rint(s3x).astype(np.intp)]
    cy = np.where(ok3, s3y, by)
    cx = np.where(ok3, s3x, bx)

    samples_c = np.empty((3, found.size, 3), dtype=np.float32)
    for k, (sy, sx) in enumerate(((ay, ax), (by, bx), (cy, cx))):
        for ch in range(3):
            samples_c[k, :, ch] = ndimage.map_coordinates(recovered[..., ch], (sy, sx), order=1, mode="nearest")
    color[found] = np.median(samples_c, axis=0)

    ny, nx = -dx / step_len, dy / step_len
    for pi, off in enumerate((-2.0, -1.0, 0.0, 1.0, 2.0)):
        oy = np.float32(off * ny)
        ox = np.float32(off * nx)
        py1 = np.clip(by + oy, 0.0, float(h - 1))
        px1 = np.clip(bx + ox, 0.0, float(w - 1))
        py2 = np.clip(cy + oy, 0.0, float(h - 1))
        px2 = np.clip(cx + ox, 0.0, float(w - 1))
        v1 = ~rim[np.rint(py1).astype(np.intp), np.rint(px1).astype(np.intp)]
        v2 = ~rim[np.rint(py2).astype(np.intp), np.rint(px2).astype(np.intp)]
        p1 = ndimage.map_coordinates(luma, (py1, px1), order=1, mode="nearest")
        p2 = ndimage.map_coordinates(luma, (py2, px2), order=1, mode="nearest")
        both = v1 & v2
        profile[found, pi] = np.where(both, (p1 + p2) * np.float32(0.5), np.where(v2, p2, p1))
        prof_ok[found, pi] = v1 | v2
    return distance, color, profile, prof_ok


def _uot_source_hardware_mask(rgb, matte, plate_mask=None):
    """Detect rivets, locks, and small embossed hardware inside a stroke rim from source luminance structure.

    Along the stroke contour tangent, overlay opacity is locally constant, so any strong luminance
    gradient along that tangent—or any strong achromatic gradient in the source—comes from real
    underlying hardware rather than stroke-edge chroma mismatch.
    """
    src_luma = np.einsum("...c,c->...", rgb, _UOT_JPEG_LUMA)
    smooth_m = ndimage.gaussian_filter(matte.astype(np.float32), sigma=1.5)
    gm_y = ndimage.sobel(smooth_m, axis=0)
    gm_x = ndimage.sobel(smooth_m, axis=1)
    gm_mag = np.hypot(gm_y, gm_x)
    has_edge = gm_mag > np.float32(0.04)
    ty = np.where(has_edge, -gm_x / np.maximum(gm_mag, np.float32(1e-4)), np.float32(0.0))
    tx = np.where(has_edge, gm_y / np.maximum(gm_mag, np.float32(1e-4)), np.float32(0.0))
    del smooth_m, gm_y, gm_x, gm_mag

    gx_l = np.zeros_like(src_luma)
    gy_l = np.zeros_like(src_luma)
    gx_l[:, 1:-1] = (src_luma[:, 2:] - src_luma[:, :-2]) * np.float32(0.5)
    gy_l[1:-1, :] = (src_luma[2:, :] - src_luma[:-2, :]) * np.float32(0.5)
    d_tan = np.abs(gx_l * tx + gy_l * ty)
    del ty, tx, gx_l, gy_l, src_luma

    achrom = np.zeros(matte.shape, dtype=np.float32)
    dx_rgb = rgb[:, 2:] - rgb[:, :-2]
    dx_l = np.abs(np.einsum("...c,c->...", dx_rgb, _UOT_JPEG_LUMA))
    achrom[:, 1:-1] = np.maximum(achrom[:, 1:-1], np.where(np.ptp(dx_rgb, axis=-1) <= np.float32(12.0), dx_l, np.float32(0.0)))
    del dx_rgb, dx_l
    dy_rgb = rgb[2:, :] - rgb[:-2, :]
    dy_l = np.abs(np.einsum("...c,c->...", dy_rgb, _UOT_JPEG_LUMA))
    achrom[1:-1, :] = np.maximum(achrom[1:-1, :], np.where(np.ptp(dy_rgb, axis=-1) <= np.float32(12.0), dy_l, np.float32(0.0)))
    del dy_rgb, dy_l

    # Require spatially coherent contrast (>= 2 connected pixels) so isolated JPEG specks do not trigger hardware protection.
    raw = (has_edge & (d_tan >= np.float32(9.5))) | (achrom >= np.float32(16.0))
    del has_edge, d_tan, achrom
    coherent = raw & (ndimage.uniform_filter(raw.astype(np.float32), size=3) >= np.float32(2.0 / 9.0))
    hardware = ndimage.binary_dilation(coherent, iterations=1)
    if plate_mask is not None:
        hardware |= plate_mask
    return hardware


def _uot_seam_following_rim_fill(
    recovered,
    rgb,
    rim,
    direct_luma,
    matte,
    seed,
    fringe,
    ink_luma,
    opacity,
    *,
    plate_mask=None,
    cover=None,
    shade=None,
):
    """Fill antialiased stroke-rim pixels via physically-bounded seam-following rays while preserving rivets."""
    y, x = np.nonzero(rim)
    if not y.size:
        return np.zeros(0, dtype=np.float32)
    src_luma_map = np.einsum("...c,c->...", rgb, _UOT_JPEG_LUMA)
    src_luma = src_luma_map[y, x]
    luma_rec = np.einsum("...c,c->...", recovered, _UOT_JPEG_LUMA)
    hardware = _uot_source_hardware_mask(rgb, matte, plate_mask=plate_mask)
    hw_px = hardware[y, x]
    # Guard visible achromatic source edges inside the inner stroke core against flat-panel rays
    # (when no achromatic drop shadow is present) so structure-gate edges are never softened.
    if cover is None:
        inner_core = rim & ndimage.binary_erosion(seed, iterations=1)
        src_edge_px = _uot_source_edge_guard(rgb, inner_core)[y, x]
        del inner_core
    else:
        src_edge_px = np.zeros(y.size, dtype=bool)
    plate_px = plate_mask[y, x] if plate_mask is not None else np.zeros(y.size, dtype=bool)
    del hardware, src_luma_map

    # Any valid underlying luma U must be able to produce the full-resolution source luminance
    # src_luma for some tint in [0, hi_a] (and fitted shadow if present). This physical bound
    # rejects rays that try to bridge across a black mail slot, dark seam, or rivet highlight/shadow,
    # without letting noisy 4:2:0 chroma-derived direct_luma veto true seam-following rays.
    near_stroke = ndimage.binary_dilation(fringe, iterations=2)[y, x]
    hi_a = np.where(near_stroke, np.float32(opacity), np.float32(opacity * 0.15))
    cov_px = cover[y, x] if cover is not None else None
    shade_f = np.float32(shade) if shade is not None else np.float32(0.0)
    ink_l = np.float32(ink_luma)

    def _phys_error(cand_luma):
        l0 = cand_luma
        l1 = (np.float32(1.0) - hi_a) * cand_luma + hi_a * ink_l
        exp_min = np.minimum(l0, l1)
        exp_max = np.maximum(l0, l1)
        if cov_px is not None:
            l2 = (np.float32(1.0) - cov_px) * cand_luma + cov_px * shade_f
            l3 = (np.float32(1.0) - hi_a) * l2 + hi_a * ink_l
            exp_min = np.minimum(exp_min, np.minimum(l2, l3))
            exp_max = np.maximum(exp_max, np.maximum(l2, l3))
        return np.maximum(np.float32(0.0), np.maximum(exp_min - src_luma, src_luma - exp_max))

    values = recovered[y, x].copy()
    best = np.full(y.size, 20.0, dtype=np.float32)

    for dy, dx in _UOT_SEAM_RAYS:
        b_dist, b_col, b_prof, b_ok = _uot_ray_endpoint_profile(y, x, -dy, -dx, rim, recovered, luma_rec)
        # Reversing (-dy, -dx) flips the ray's normal (-(-dx), -dy); reverse the cross-section
        # taps so both endpoints align in the same world-space normal direction on step edges.
        b_prof = b_prof[:, ::-1]
        b_ok = b_ok[:, ::-1]
        a_dist, a_col, a_prof, a_ok = _uot_ray_endpoint_profile(y, x, dy, dx, rim, recovered, luma_rec)
        valid = (b_dist > 0) & (a_dist > 0)
        if not np.any(valid):
            continue
        span = b_dist + a_dist
        w_all = (b_dist / np.maximum(span, np.float32(1e-4))).astype(np.float32)
        interp_all = b_col + (a_col - b_col) * w_all[:, None]
        cand_luma = interp_all @ _UOT_JPEG_LUMA
        phys_err = _phys_error(cand_luma)
        # Never accept a ray that contradicts the full-resolution source luminance.
        valid &= phys_err <= np.float32(12.0)
        if not np.any(valid):
            continue

        col_diff = np.max(np.abs(b_col - a_col), axis=1)
        # Compare only cross-section taps where both endpoints sit outside the rim.
        shared = b_ok & a_ok
        shared_cnt = np.sum(shared, axis=1)
        prof_abs = np.where(shared, np.abs(b_prof - a_prof), np.float32(0.0))
        prof_max = np.max(prof_abs, axis=1)
        prof_mean = np.sum(prof_abs, axis=1) / np.maximum(shared_cnt.astype(np.float32), np.float32(1.0))
        mid_prof = (b_prof + a_prof) * np.float32(0.5)
        prof_hi = np.max(np.where(shared, mid_prof, np.float32(-1e3)), axis=1)
        prof_lo = np.min(np.where(shared, mid_prof, np.float32(1e3)), axis=1)
        prof_contrast = np.where(shared_cnt >= 3, prof_hi - prof_lo, np.float32(0.0))

        # Verified seam/rail/moulding: at least 3 shared cross-section taps agree on both sides
        # and the interpolated tone is physically compatible with the source pixel.
        seam_tol = np.maximum(np.float32(22.0), prof_contrast * np.float32(0.28))
        is_seam = valid & (shared_cnt >= 3) & (prof_contrast >= np.float32(12.0)) & (prof_max < seam_tol) & (col_diff < seam_tol) & ~plate_px
        phys_pen = np.maximum(np.float32(0.0), phys_err - np.float32(4.0)) * np.float32(1.5)
        seam_score = col_diff * np.float32(0.50) + prof_mean * np.float32(0.45) + np.float32(0.10) * span + phys_pen - np.float32(7.0)
        # Flat-panel ray: on rivets/hardware/plates where no seam profile matches, stay close to
        # observed luminance so flat rays never flatten small round rivets or embossed lettering.
        flat_score = col_diff + np.float32(0.14) * span + phys_pen
        flat_score = np.where(
            hw_px,
            flat_score + np.float32(0.35) * np.maximum(np.float32(0.0), np.abs(cand_luma - direct_luma) - np.float32(5.0)),
            flat_score,
        )

        score = np.where(is_seam, seam_score, flat_score)
        # Never allow a flat-panel ray to overwrite a visible achromatic source edge.
        take = valid & (score < best) & (is_seam | ~src_edge_px)
        if np.any(take):
            best[take] = score[take]
            values[take] = interp_all[take]

    # Fallback for unmatched non-hardware rim pixels (where direct_luma overshot due to 4:2:0 chroma smear):
    # clamp only toward physically-compatible corroborated flat surround pixels.
    unmatched = (best >= np.float32(20.0)) & ~hw_px & ~plate_px & ~src_edge_px
    if np.any(unmatched):
        for size in (5, 9, 15):
            if not np.any(unmatched):
                break
            tone, variance, weight = _uot_flat_luma_reference(luma_rec, ~rim, size)
            tgt = tone[y, x]
            ok = unmatched & (weight[y, x] > np.float32(0.18)) & (variance[y, x] < np.float32(75.0)) & (_phys_error(tgt) <= np.float32(12.0))
            if np.any(ok):
                cur_l = values[ok] @ _UOT_JPEG_LUMA
                diff = cur_l - tgt[ok]
                clamped = np.clip(diff, np.float32(-5.0), np.float32(5.0))
                values[ok] = np.clip(values[ok] + (clamped - diff)[:, None], np.float32(0.0), np.float32(255.0))
                unmatched[ok] = False

    # On unmatched pixels with a fitted shadow, still cap extreme bright inversion overshoot
    # against corroborated nearby flat pixels (preserving dark details).
    if cov_px is not None:
        still = (best >= np.float32(20.0)) & ~plate_px
        if np.any(still):
            for size in (5, 9, 15, 25):
                if not np.any(still):
                    break
                tone, variance, weight = _uot_flat_luma_reference(luma_rec, ~rim, size)
                tgt = tone[y, x]
                cap = still & (weight[y, x] > np.float32(0.20)) & (variance[y, x] < np.float32(55.0)) & (_phys_error(tgt) <= np.float32(12.0))
                if np.any(cap):
                    cur_l = values[cap] @ _UOT_JPEG_LUMA
                    values[cap] -= np.maximum(np.float32(0.0), cur_l - tgt[cap] - np.float32(5.0))[:, None]
                    still[cap] = False

    recovered[y, x] = np.clip(values, np.float32(0.0), np.float32(255.0))
    return best


def _uot_flat_luma_reference(luma, known, size):
    weight = ndimage.uniform_filter(known.astype(np.float32), size=size)
    samples = np.where(known, luma, 0)
    denom = np.maximum(weight, 1e-4)
    tone = ndimage.uniform_filter(samples, size=size) / denom
    variance = ndimage.uniform_filter(samples * samples, size=size) / denom - tone * tone
    return tone, variance, weight


def _uot_fit_shadow_from_seed(luma, glyph, distance, dy0, dx0):
    strokes_bin = (distance == 0) if np.any(distance == 0) else (glyph > np.float32(0.35))
    sh_hit = ndimage.shift(strokes_bin.astype(np.float32), (dy0, dx0), order=0, mode="constant") > np.float32(0.5)
    # Mildly smooth luma only while fitting the low-frequency shadow parameters so fine
    # brushed grain or 2 px ribbing does not drown inlier agreement; inversion still reads raw RGB.
    luma_fit = ndimage.gaussian_filter(luma, sigma=np.float32(1.0))

    blur_sigma, blurred = None, None

    def blur(sigma):
        nonlocal blur_sigma, blurred
        if sigma != blur_sigma:
            blurred = ndimage.gaussian_filter(glyph, sigma, mode="constant")
            blur_sigma = sigma
        return blurred

    def _solve(y, x, background):
        step = max(1, math.ceil(y.size / 4000))
        y, x, background = y[::step], x[::step], background[::step]
        deficit = background - luma_fit[y, x]
        if np.count_nonzero(deficit > 6) < 48:
            return None
        # On a single uniform background tone, shade C_sh and opacity are collinear; fix C_sh = 0
        # (exact black Multiply lift B = I / max(1 - alpha_sh, 0.15)). Fit C_sh only when surface span >= 25.
        bg_span = float(np.percentile(background, 95) - np.percentile(background, 5))
        fit_shade = bg_span >= 25.0

        def residual(parameters):
            if fit_shade:
                dy, dx, sigma, opacity, shade, gamma = parameters
            else:
                dy, dx, sigma, opacity, gamma = parameters
                shade = 0.0
            coverage = np.clip(ndimage.map_coordinates(blur(sigma), [y - dy, x - dx], order=1), 0.0, 1.0)
            return deficit - np.power(coverage, gamma) * opacity * (background - shade)

        lo_dy, hi_dy = max(-20.0, dy0 - 4.0), min(20.0, dy0 + 4.0)
        lo_dx, hi_dx = max(-20.0, dx0 - 4.0), min(20.0, dx0 + 4.0)
        if fit_shade:
            x0 = (float(dy0), float(dx0), 2.5, 0.45, 0.0, 0.85)
            bounds = ((lo_dy, lo_dx, 0.6, 0.05, 0.0, 0.50), (hi_dy, hi_dx, 9.0, 0.88, 48.0, 1.50))
        else:
            x0 = (float(dy0), float(dx0), 2.5, 0.45, 0.85)
            bounds = ((lo_dy, lo_dx, 0.6, 0.05, 0.50), (hi_dy, hi_dx, 9.0, 0.88, 1.50))
        x0 = tuple(float(np.clip(v, a + 1e-3, b - 1e-3)) for v, a, b in zip(x0, bounds[0], bounds[1]))
        fit = optimize.least_squares(
            residual, x0, loss="cauchy", f_scale=3, diff_step=0.02, bounds=bounds, max_nfev=50,
        )
        if fit_shade:
            dy, dx, sigma, opacity, shade, gamma = fit.x
        else:
            dy, dx, sigma, opacity, gamma = fit.x
            shade = 0.0
        error = np.abs(fit.fun)
        expected = deficit - fit.fun
        supported = expected > 5
        sup_cnt = int(np.count_nonzero(supported))
        agrees = supported & (error <= np.maximum(4, expected * 0.25))
        agr_cnt = int(np.count_nonzero(agrees))
        tiles = np.unique(np.stack((y[agrees] // 24, x[agrees] // 24), axis=1), axis=0).shape[0] if agr_cnt else 0
        if math.hypot(dx, dy) < 1.5 or sup_cnt < 48 or tiles < 3 or agr_cnt < 0.50 * sup_cnt:
            return None
        if agr_cnt < 0.65 * sup_cnt:
            null_sup = float(np.minimum(deficit[supported] ** 2, 16.0 ** 2).mean())
            err_sup = float(np.minimum(error[supported] ** 2, 16.0 ** 2).mean())
            sh_gain = 1.0 - err_sup / max(null_sup, 1e-4)
            if agr_cnt < 64 or tiles < 4 or sh_gain < 0.25:
                return None
        shifted = np.clip(ndimage.shift(blur(sigma), (dy, dx), order=1, prefilter=False), 0.0, 1.0)
        cover = np.clip(np.power(shifted, np.float32(gamma)) * np.float32(opacity), np.float32(0.0), np.float32(0.85))
        return cover.astype(np.float32), np.float32(shade)

    for min_d, max_v, min_w in ((23, 36, 0.13), (18, 48, 0.10)):
        tone, variance, weight = _uot_flat_luma_reference(luma, distance >= min_d, 65)
        samples = (distance > 2.0) & (distance <= 24) & (glyph == 0) & (weight > min_w) & (variance < max_v) & (tone > 60)
        ys, xs = np.nonzero(samples)
        if (ys.size >= 128 and int(np.count_nonzero(samples & sh_hit)) >= 96
                and int(np.count_nonzero((tone[ys, xs] - luma[ys, xs]) > 6)) >= 48):
            res = _solve(ys, xs, tone[ys, xs])
            if res is not None:
                return res

    median = ndimage.median_filter(luma, size=3)
    local_range = ndimage.maximum_filter(median, size=7) - ndimage.minimum_filter(median, size=7)
    clear = None
    for min_d, max_r in ((22, 10), (16, 16), (14, 24)):
        cand_clear = (distance >= min_d) & (local_range <= max_r) & (median >= 36)
        if int(cand_clear.sum()) >= 48:
            clear = cand_clear
            break
    if clear is None:
        return None
    ref, near_ref = _uot_shadow_reference(luma, median, clear, (distance > 0) & (distance <= 28))
    rel_def = (ref - luma) / np.maximum(ref, np.float32(1.0))
    base_samples = (near_ref & (distance > 2.0) & (distance <= 24)
                    & (glyph == 0) & (ref > 48) & (rel_def > -0.15) & (rel_def < 0.85))
    struct_edge = _uot_persistent_edges(luma, across=3, along=15, contrast=24)
    samples = base_samples & ~struct_edge
    if int(samples.sum()) < 256:
        samples = base_samples
    ys, xs = np.nonzero(samples)
    if ys.size < 96:
        return None
    return _solve(ys, xs, ref[ys, xs])


def _uot_fit_dark_shadow(luma, glyph, distance):
    # Gate by 2D FFT cross-correlation (PSR >= 5.0) on crisp stroke support (not dilated chroma bleed)
    # and seed directly at the detected peak so 5-18 px directional shadows are captured cleanly.
    strokes_bin = (distance == 0) if np.any(distance == 0) else (glyph > np.float32(0.35))
    loc = _uot_fft_shadow_locate(luma, strokes_bin, max_shift=18, psr_threshold=5.0)
    if loc is not None and loc["dark"] is not None:
        dy0, dx0 = loc["dark"][:2]
        fit = _uot_fit_shadow_from_seed(luma, glyph, distance, dy0, dx0)
        if fit is not None:
            return fit
    k = _uot_stroke_scale(strokes_bin)
    if k < 2 or min(luma.shape) < 64 * k:
        return None
    luma_ds = _uot_downsample_2d(luma, k)
    glyph_ds = _uot_downsample_2d(glyph, k)
    if luma_ds is None or glyph_ds is None:
        return None
    dist_ds = ndimage.distance_transform_edt(~(glyph_ds > np.float32(0.35))).astype(np.float32)
    fit_ds = _uot_fit_dark_shadow(luma_ds, glyph_ds, dist_ds)
    if fit_ds is None:
        return None
    return _uot_upsample_2d(fit_ds[0], luma.shape, k), fit_ds[1]


def _uot_visible_source_edges(source, y, x):
    """Read strong, mostly achromatic gradients that remain visible through the tint."""
    h, w = source.shape[:2]
    points = source[y, x].astype(np.float32)
    for dy, dx in ((0, -2), (0, 2), (-2, 0), (2, 0)):
        yy, xx = y + dy, x + dx
        inside = np.flatnonzero((yy >= 0) & (yy < h) & (xx >= 0) & (xx < w))
        delta = points[inside] - source[yy[inside], xx[inside]]
        gradient = delta @ _UOT_JPEG_LUMA
        stable = (np.abs(gradient) >= 20) & (np.ptp(delta, axis=1) <= 12)
        indices = inside[stable]
        yield indices, yy[indices], xx[indices], gradient[stable]


def _uot_source_edge_guard(source, editable):
    guard = np.zeros(editable.shape, dtype=bool)
    y, x = np.nonzero(editable)
    for indices, _, _, _ in _uot_visible_source_edges(source, y, x):
        guard[y[indices], x[indices]] = True
    return guard


def _uot_clean_recovered_traces(rgb, source, allowed, protected):
    """Suppress unsupported spikes and fill small seam breaks along agreeing edge profiles."""
    deltas_before, deltas_after = [], []
    editable = allowed & ~protected
    if not np.any(editable):
        return deltas_before, deltas_after
    editable &= ~_uot_source_edge_guard(source, editable)
    luma = _uot_luma(rgb)
    smooth = ndimage.median_filter(luma, size=5)
    relief = ndimage.maximum_filter(smooth, size=5) - ndimage.minimum_filter(smooth, size=5)
    lines = _uot_persistent_edges(luma, along=7)

    # Restrict the two-dimensional median to flat metal away from visible source edges.
    # A one-pixel rail can disappear from a square median, so also check for contrast along either axis.
    flat = editable & (relief < 14) & ~lines
    if np.any(flat):
        y, x = np.nonzero(flat)
        values = rgb[y, x]
        weights = np.clip((np.abs(values @ _UOT_JPEG_LUMA - smooth[y, x]) - 3) / 5, 0, 1)
        middle = np.column_stack([ndimage.median_filter(rgb[..., c], size=5)[y, x] for c in range(3)])
        difference = np.max(np.abs(values - middle), axis=1)
        weights = np.maximum(weights, np.clip((difference - 2.5) / 5, 0, 1))
        rgb[y, x] = values + weights[:, None] * (middle - values)
        fixed = difference * weights > 0.5
        deltas_before.append(difference[fixed])
        deltas_after.append((difference * (1 - weights))[fixed])

    edge = editable & ((relief >= 14) | lines)
    y, x = np.nonzero(edge)
    if not y.size:
        return deltas_before, deltas_after
    luma = _uot_luma(rgb)
    edge_guide = ndimage.median_filter(luma, size=3)
    gx = ndimage.sobel(edge_guide, axis=1)
    gy = ndimage.sobel(edge_guide, axis=0)
    energy_x = ndimage.gaussian_filter(gx * gx, 3)[y, x]
    energy_y = ndimage.gaussian_filter(gy * gy, 3)[y, x]
    energy_xy = ndimage.gaussian_filter(gx * gy, 3)[y, x]
    del gx, gy, edge_guide
    normal = 0.5 * np.arctan2(2 * energy_xy, energy_x - energy_y)
    coherence = np.hypot(energy_x - energy_y, 2 * energy_xy) / np.maximum(energy_x + energy_y, 1)
    interior = (y >= 11) & (y < luma.shape[0] - 11) & (x >= 11) & (x < luma.shape[1] - 11)
    coherent = (coherence >= 0.55) & interior
    y, x, normal = y[coherent], x[coherent], normal[coherent]
    if not y.size:
        return deltas_before, deltas_after

    best = np.full(y.size, 17, dtype=np.float32)
    original = rgb[y, x]
    values = original.copy()
    before, after = np.zeros(y.size, np.float32), np.zeros(y.size, np.float32)
    axial = np.rint(normal / (np.pi / 2)) * (np.pi / 2)
    for angle in (normal, normal - 0.08, normal + 0.08, normal - 0.16, normal + 0.16, axial):
        ny, nx = np.sin(angle), np.cos(angle)
        ty, tx = nx, -ny

        def trace(field, t, n=0):
            return ndimage.map_coordinates(field, (y + t * ty + n * ny, x + t * tx + n * nx), order=1)

        left = np.median([trace(luma, -s) for s in (3, 5, 7)], axis=0)
        right = np.median([trace(luma, s) for s in (3, 5, 7)], axis=0)
        low_before, low_after = trace(luma, -5, -2), trace(luma, 5, -2)
        high_before, high_after = trace(luma, -5, 2), trace(luma, 5, 2)
        low, high = (low_before + low_after) * 0.5, (high_before + high_after) * 0.5
        target = (left + right) * 0.5
        current = luma[y, x]
        profile_error = np.maximum(np.abs(low_before - low_after), np.abs(high_before - high_after))
        center_error = np.maximum(np.abs(low - trace(luma, 0, -2)), np.abs(high - trace(luma, 0, 2)))
        contrast = np.maximum(np.abs(low - target), np.abs(high - target))
        score = np.abs(left - right) * 0.65 + profile_error * 0.3 + center_error * 0.2
        take = (score < best) & (contrast >= 8) & (center_error < 23) & (np.abs(current - target) < 55)
        if np.any(take):
            best[take] = score[take]
            color = np.column_stack([
                (np.median([trace(rgb[..., c], -s)[take] for s in (3, 5, 7)], axis=0)
                 + np.median([trace(rgb[..., c], s)[take] for s in (3, 5, 7)], axis=0)) * 0.5
                for c in range(3)
            ])
            color += (target[take] - color @ _UOT_JPEG_LUMA)[:, None]
            delta = np.max(np.abs(color - original[take]), axis=1)
            weight = np.clip((delta - 2.5) / 5, 0, 1)
            values[take] = original[take] + weight[:, None] * (color - original[take])
            before[take], after[take] = delta, delta * (1 - weight)

    rgb[y, x] = np.clip(values, np.float32(0.0), np.float32(255.0))
    fixed = before - after > 0.5
    deltas_before.append(before[fixed])
    deltas_after.append(after[fixed])
    return deltas_before, deltas_after


def _uot_repair_shadow_rim_extremes(recovered, source, uncertain, direct, dark):
    """Correct overbright inversion rims and dark spill using compatible light-metal donors."""
    tone = recovered @ _UOT_JPEG_LUMA
    bright = uncertain & (direct > 247) & (tone > 245)
    repair = bright | (dark & ~_uot_source_edge_guard(source, dark))
    y, x = np.nonzero(repair)
    if not y.size:
        return
    current = tone[y, x]
    lighten = ~bright[y, x]
    best = np.full(y.size, 17, dtype=np.float32)
    replacement = recovered[y, x].copy()
    for dy, dx in _UOT_RIM_RAYS:
        before_dist, before = _uot_rim_endpoint(y, x, -dy, -dx, repair, recovered)
        after_dist, after = _uot_rim_endpoint(y, x, dy, dx, repair, recovered)
        span = before_dist + after_dist
        middle = (before + after) @ (_UOT_JPEG_LUMA * 0.5)
        error = np.max(np.abs(before - after), axis=1) + 0.6 * span * math.hypot(dy, dx)
        # Light donors must agree across the trace. The lower bound excludes the adjacent slot and seam cavities.
        compatible = np.where(lighten, (middle > current + 12) & (middle < 246), middle < current - 5)
        take = (before_dist > 0) & (after_dist > 0) & (error < best) & compatible & (middle > 199)
        best[take] = error[take]
        weight = (before_dist[take] / span[take]).astype(np.float32)
        replacement[take] = before[take] + (after[take] - before[take]) * weight[:, None]

    # Retain the original signed contrast when a genuine highlight crosses the tint.
    # The cap at the existing tone keeps this pass from creating a brighter highlight.
    darken = ~lighten
    floor = np.full(int(darken.sum()), -np.inf, dtype=np.float32)
    for indices, yy, xx, gradient in _uot_visible_source_edges(source, y[darken], x[darken]):
        higher = gradient > 0
        selected = indices[higher]
        bound = tone[yy[higher], xx[higher]] + 0.90 * gradient[higher]
        floor[selected] = np.maximum(floor[selected], bound)
    proposed = replacement[darken] @ _UOT_JPEG_LUMA
    replacement[darken] += np.maximum(0, np.minimum(current[darken], floor) - proposed)[:, None]
    recovered[y, x] = replacement


def _uot_level_shadow_residual(recovered, supported, plate_mask=None):
    """Smooth faint low-frequency shadow bias on flat panels while keeping rivets, seams, and grain intact."""
    luma = np.einsum("...c,c->...", recovered, _UOT_JPEG_LUMA)
    # Guard seams, rivets, locks, and plates so only genuinely flat metal or backdrop receives low-pass leveling.
    med3 = ndimage.median_filter(luma, size=3)
    relief = ndimage.maximum_filter(med3, size=7) - ndimage.minimum_filter(med3, size=7)
    lines = _uot_persistent_edges(luma, along=7)
    guard = (relief > np.float32(12.0)) | lines
    if plate_mask is not None:
        guard |= ndimage.binary_dilation(plate_mask, iterations=2)
    flat = ~guard
    clean_flat = flat & ~supported
    edit_flat = flat & supported
    if not np.any(edit_flat) or not np.any(clean_flat):
        return
    # Fit a robust lighting plane per connected flat panel (door face or studio wall) so even wide
    # lettering that spans the middle of a door receives an accurate low-frequency shadow correction
    # while preserving micro-grain and leaving rivets, seams, locks, and plates untouched.
    lbl, _ = ndimage.label(flat & ndimage.binary_dilation(edit_flat, iterations=48))
    for cid, sl in enumerate(ndimage.find_objects(lbl), 1):
        if sl is None:
            continue
        comp = lbl[sl] == cid
        inp = comp & edit_flat[sl]
        sur = comp & clean_flat[sl]
        if int(inp.sum()) < 32 or int(sur.sum()) < 48:
            continue
        sub_l = luma[sl]
        sh, sw = comp.shape
        ym, xm = sh * 0.5, sw * 0.5
        sy, sx = np.where(sur)
        yn = (sy.astype(np.float64) - ym) / max(sh, 1)
        xn = (sx.astype(np.float64) - xm) / max(sw, 1)
        A = np.stack([np.ones_like(xn), xn, yn], axis=1)
        vals = sub_l[sur].astype(np.float64)
        inliers = np.ones(len(vals), dtype=bool)
        for _ in range(2):
            coef, _, _, _ = np.linalg.lstsq(A[inliers], vals[inliers], rcond=None)
            res = np.abs(vals - (A @ coef))
            keep = res <= max(float(np.median(res)) * 3.0 + 1.5, 3.0)
            if int(keep.sum()) >= max(32, len(vals) // 2):
                inliers = keep
        coef, _, _, _ = np.linalg.lstsq(A[inliers], vals[inliers], rcond=None)
        sur_std = float((vals[inliers] - (A[inliers] @ coef)).std())
        if sur_std > 4.5:
            continue
        yy, xx = np.mgrid[0:sh, 0:sw]
        plane = (coef[0] + coef[1] * ((xx - xm) / max(sw, 1)) + coef[2] * ((yy - ym) / max(sh, 1))).astype(np.float32)
        sur_f = sur.astype(np.float32)
        all_f = (sur | inp).astype(np.float32)
        r_den = ndimage.gaussian_filter(sur_f, sigma=np.float32(16.0))
        r_num = ndimage.gaussian_filter((sub_l - plane) * sur_f, sigma=np.float32(16.0))
        ref_l = plane + np.clip(r_num / (r_den + np.float32(0.02)), np.float32(-10.0), np.float32(10.0))
        c_den = ndimage.gaussian_filter(all_f, sigma=np.float32(2.2))
        c_num = ndimage.gaussian_filter(sub_l * all_f, sigma=np.float32(2.2))
        cur_low = np.where(c_den > np.float32(1e-3), c_num / np.maximum(c_den, np.float32(1e-3)), sub_l)
        delta = np.clip(ref_l - cur_low, np.float32(-12.0), np.float32(12.0))
        reliable = inp & (np.abs(sub_l - ref_l) < np.float32(22.0))
        if np.any(reliable):
            dist_g = ndimage.distance_transform_edt(comp).astype(np.float32)
            w = np.clip(dist_g / np.float32(1.5), np.float32(0.0), np.float32(1.0)) * reliable.astype(np.float32)
            recovered[sl] = np.clip(recovered[sl] + (w * delta)[..., None], np.float32(0.0), np.float32(255.0))


def _uot_recover_shadowed_detail(rgb, seed, fringe, est, studio_white, plate_mask=None):
    """Undo the tint and a fitted dark companion using the photo's luminance."""
    luma = np.einsum("...c,c->...", rgb, _UOT_JPEG_LUMA)
    ink = est["overlay"]
    ink_luma = ink @ _UOT_JPEG_LUMA
    opacity = np.float32(est["alpha"])
    distance = ndimage.distance_transform_edt(~fringe).astype(np.float32)
    near = distance <= 3
    if np.all(near):
        return None
    nearest = ndimage.distance_transform_edt(near, return_distances=False, return_indices=True)
    yy, xx = np.nonzero(near)
    ny, nx = nearest[:, yy, xx]
    reference = rgb[ny, nx] - luma[ny, nx, None]
    # A neutral shadow changes the luma more than the tint's chroma direction.
    axis = ink - ink_luma
    chroma = rgb[yy, xx] - luma[yy, xx, None]
    projection = (chroma - reference) @ axis
    glyph = np.zeros(fringe.shape, dtype=np.float32)
    glyph[yy, xx] = np.clip(projection / max(1, float(axis @ axis)) / opacity, 0, 1)
    glyph = np.clip(glyph + 0.85 * (glyph - ndimage.gaussian_filter(glyph, 1.25)), 0, 1)
    glyph[(glyph < 0.035) | ~near] = 0
    glyph[ndimage.binary_erosion(seed, iterations=3)] = 1
    shadow = _uot_fit_dark_shadow(luma, glyph, distance)
    light_bevel = None
    if shadow is not None:
        fft_loc = _uot_fft_shadow_locate(luma, fringe, max_shift=18, psr_threshold=5.0)
        if fft_loc is not None and fft_loc["bevelPair"]:
            ldy, ldx = fft_loc["light"][:2]
            light_bevel = _uot_fit_shadow_from_seed(np.float32(255.0) - luma, glyph, distance, ldy, ldx)
    del distance, projection, chroma, nearest, ny, nx
    if shadow is None:
        return None

    cover, shade = shadow
    # Exact gamma-sRGB Porter-Duff knockout unmixing:
    #   I = (1 - alpha_ink) * ((1 - alpha_sh) * B + alpha_sh * C_sh) + alpha_ink * C_ink
    # Invert ink first, then lift shadow multiplicatively with denominator floor 0.15 so
    # antialiased rims never over-amplify under additive (1 - tint - cover) denominators
    # and coloured substrates retain full saturation.
    cover = np.minimum(cover, np.float32(0.85)) * (np.float32(1.0) - glyph)
    tint = opacity * glyph
    inv_ink = np.maximum(np.float32(1.0) - tint, np.float32(0.12))
    inv_sh = np.maximum(np.float32(1.0) - cover, np.float32(0.15))
    luma_no_ink = (luma - tint * ink_luma) / inv_ink
    direct = (luma_no_ink - cover * shade) / inv_sh
    dark_hardware = (glyph == 0) & (luma < 48) & (direct < 55)
    recovered = (rgb - (cover * shade)[..., None]) / inv_sh[..., None]
    recovered[yy, xx] = direct[yy, xx, None] + reference
    bevel_support = np.zeros_like(fringe)
    if light_bevel is not None:
        l_cover, l_shade_inv = light_bevel
        l_cover = np.minimum(l_cover, np.float32(0.85)) * (np.float32(1.0) - glyph)
        l_shade = np.float32(255.0) - l_shade_inv
        inv_lt = np.maximum(np.float32(1.0) - l_cover, np.float32(0.15))
        direct = (direct - l_cover * l_shade) / inv_lt
        recovered = (recovered - (l_cover * l_shade)[..., None]) / inv_lt[..., None]
        recovered[yy, xx] = direct[yy, xx, None] + reference
        bevel_support = l_cover > np.float32(0.01)
    # Cap bright rim overshoot from chroma-lag or knockout misalignment against nearest
    # unshadowed exterior luminance, sparing genuine highlights, rivets, and white plates.
    clean_ext = ~near & (cover < np.float32(0.03))
    if np.any(clean_ext):
        _, c_idx = ndimage.distance_transform_edt(~clean_ext, return_indices=True)
        clean_luma = luma[c_idx[0], c_idx[1]]
        rim_cap_mask = near & ~ndimage.binary_erosion(seed, iterations=2)
        if plate_mask is not None:
            rim_cap_mask &= ~plate_mask
        if np.any(rim_cap_mask):
            cap = np.maximum(clean_luma[rim_cap_mask] + np.float32(8.0), luma[rim_cap_mask])
            excess = np.maximum(direct[rim_cap_mask] - cap, np.float32(0.0))
            direct[rim_cap_mask] -= excess
            recovered[rim_cap_mask] -= excess[:, None]
        del c_idx, clean_luma, rim_cap_mask
    del clean_ext, yy, xx, reference, inv_ink, inv_sh, luma_no_ink
    core = ndimage.binary_erosion(seed, iterations=4)
    core_luma = (luma - opacity * ink_luma) / (1 - opacity)
    for channel in range(3):
        chroma = (rgb[..., channel] - opacity * ink[channel]) / (1 - opacity) - core_luma
        recovered[core, channel] = core_luma[core] + ndimage.median_filter(chroma, size=5)[core]
    del chroma, core_luma, tint, luma

    # Restrict ray fill strictly to the narrow antialiased stroke rim (near & ~core).
    # Outside the stroke rim, the shadow is purely low-frequency, so direct inversion already preserves
    # rivets, locks, seams, and plates at native sharpness without smearing across them.
    rim_uncertain = near & ~core
    y, x = np.nonzero(rim_uncertain)
    best = _uot_seam_following_rim_fill(
        recovered,
        rgb,
        rim_uncertain,
        direct[y, x],
        glyph * opacity,
        seed,
        fringe,
        ink_luma,
        opacity,
        plate_mask=plate_mask,
        cover=cover,
        shade=shade,
    )
    del glyph
    dark_spill = np.zeros_like(rim_uncertain)
    if y.size:
        observed = direct[y, x]
        dark_spill[y, x] = (observed > 210) & (observed - (recovered[y, x] @ _UOT_JPEG_LUMA) > 45) & (best < 20)
    _uot_repair_shadow_rim_extremes(recovered, rgb, rim_uncertain | (cover > 0.045), direct, dark_spill)

    # Spare untinted dark ink and cavities at writeback.
    supported = (near | (cover > 0.01) | bevel_support) & ~dark_hardware
    _uot_level_shadow_residual(recovered, supported, plate_mask=plate_mask)

    white = np.zeros_like(supported)
    if studio_white:
        shadow_collar = ndimage.binary_dilation(fringe, iterations=20) | (cover > 0.005)
        lines, backdrop, clean_product = _ror_detect_straight_silhouettes(rgb, shadow_collar, shadow_collar, fringe)
        if float(backdrop.min()) >= 252:
            for line in lines:
                white |= _ror_silhouette_backdrop_mask(line, shadow_collar, dark_hardware, clean_product, 48)
            recovered[white] = 255
    return recovered, supported | white, white


def _uot_recover_source_detail(rgb, seed, fringe, est, studio_white, plate_mask=None):
    """Invert the tint in the core and recover the antialiased rim from the same photo."""
    opacity = np.float32(est["alpha"])
    ink = est["overlay"]
    ink_luma = ink @ _UOT_JPEG_LUMA
    luma = np.einsum("...c,c->...", rgb, _UOT_JPEG_LUMA)
    # Sample beyond the chroma fringe. JPEG blurs chroma farther than the original luminance edge.
    nearby = ndimage.binary_dilation(fringe, iterations=7)
    if np.all(nearby):
        return None
    nearest = ndimage.distance_transform_edt(nearby, return_distances=False, return_indices=True)
    y, x = np.nonzero(nearby)
    yy, xx = nearest[:, y, x]
    reference = rgb[yy, xx] - luma[yy, xx, None]
    delta = ink - ink_luma - reference
    chroma = rgb[y, x] - luma[y, x, None] - reference
    matte = np.zeros(fringe.shape, dtype=np.float32)
    matte[y, x] = np.clip(
        np.einsum("ij,ij->i", chroma, delta) / np.maximum(1, np.einsum("ij,ij->i", delta, delta)), 0, opacity,
    )
    del chroma, delta, reference, yy, xx, y, x
    boundary_fit = est.get("boundaryFit", False)
    erosion = 1 if boundary_fit else 4
    seed_interior = ndimage.binary_erosion(seed, iterations=erosion)
    matte[seed_interior] = opacity
    y, x = np.nonzero(nearby & ~seed_interior & (matte > 0.01))
    # A locally constant exposed surface gives luminance a sharper contour than the chroma estimate.
    ref_luma = luma[tuple(nearest)]
    ref_span = ndimage.maximum_filter(ref_luma, size=3) - ndimage.minimum_filter(ref_luma, size=3)
    contrast = ink_luma - ref_luma[y, x]
    luma_tint = (luma[y, x] - ref_luma[y, x]) / np.where(np.abs(contrast) > 20, contrast, 1)
    agrees = (ref_span[y, x] < 10) & (np.abs(contrast) > 20) & (np.abs(luma_tint - matte[y, x]) < 0.18)
    matte[y[agrees], x[agrees]] = np.clip(luma_tint[agrees], 0, opacity)
    del ref_luma, ref_span, contrast, luma_tint, agrees, y, x
    core = ndimage.binary_erosion(matte >= opacity * 0.90, iterations=erosion)
    if boundary_fit:
        # Eroding a narrow stroke twice loses its observed interior. Its
        # recovered colour still comes from the actual transmitted RGB.
        core |= seed_interior
    del seed_interior
    outer = ndimage.binary_dilation(matte > opacity * 0.18, iterations=4) & nearby
    rim = outer & ~core
    recovered = rgb.copy()
    # Undo the constant tint using the original high-resolution luminance. Filter only chroma so fine print
    # and brushed grain do not inherit the blur used to remove amplified JPEG color noise.
    core_luma = (luma - opacity * ink_luma) / (1 - opacity)
    for channel in range(3):
        core_chroma = (rgb[..., channel] - opacity * ink[channel]) / (1 - opacity) - core_luma
        smooth_chroma = core_chroma if boundary_fit else ndimage.median_filter(core_chroma, size=5)
        recovered[core, channel] = np.clip(core_luma[core] + smooth_chroma[core], 0, 255)
    del core_luma, core_chroma, smooth_chroma

    y, x = np.nonzero(rim)
    yy, xx = nearest[:, y, x]
    reference = rgb[yy, xx] - luma[yy, xx, None]
    del nearest
    # A small unsharp correction compensates for subsampling where no same-surface samples span the rim.
    blurred = ndimage.gaussian_filter(matte, sigma=1.25)
    tint = np.clip(matte[y, x] + 0.85 * (matte[y, x] - blurred[y, x]), 0, opacity)
    del blurred
    direct_luma = (luma[y, x] - tint * ink_luma) / (1 - tint)
    recovered[y, x] = np.clip(direct_luma[:, None] + reference, 0, 255)
    _uot_seam_following_rim_fill(
        recovered,
        rgb,
        rim,
        direct_luma,
        matte,
        seed,
        fringe,
        ink_luma,
        opacity,
        plate_mask=plate_mask,
    )
    del reference, yy, xx, y, x

    white = np.zeros(fringe.shape, dtype=bool)
    if studio_white:
        darkest = rgb.min(axis=-1)
        exposed_white = ~nearby & (darkest >= 250)
        if np.any(exposed_white):
            white_distance = ndimage.distance_transform_edt(~exposed_white)
            recovered_luma = np.einsum("...c,c->...", recovered, _UOT_JPEG_LUMA)
            # Coherent dark samples distinguish real content from isolated JPEG ringing. Recovered
            # stroke cores provide content evidence even where the tint crosses a cabinet edge.
            dark = (~nearby & (luma < 232)) | (core & (recovered_luma < 230))
            dark_density = ndimage.uniform_filter(dark.astype(np.float32), size=5)
            content = dark & ndimage.binary_dilation(dark_density >= 0.24, iterations=2)
            if np.any(content):
                content_distance = ndimage.distance_transform_edt(~content)
                white = white_distance + 5 < content_distance
                clear_margin = white_distance + 18 < content_distance
            else:
                white.fill(True)
                clear_margin = white.copy()
            for channel in range(3):
                expected = 255 + matte * (ink[channel] - 255)
                white &= np.abs(expected - rgb[..., channel]) < 24
            # A wider collar catches JPEG luma ringing that survives the fitted chroma contour.
            # Allow its darker samples only in clear margins, away from the lightest product edges.
            collar = ndimage.maximum_filter(fringe, size=23)
            luma_floor = 255 + opacity * (ink_luma - 255) - 42
            white = collar & ((white & (recovered_luma >= 224)) | (clear_margin & ~core & (luma >= luma_floor)))
            # Clean samples on either side of a crossed silhouette can resolve which pixels belong to
            # the backdrop. Use the fitted line only on its white side and stop at observed content.
            lines, backdrop_rgb, exposed_product = _ror_detect_straight_silhouettes(rgb, fringe, collar, nearby)
            if float(backdrop_rgb.min()) >= 252:
                for line in lines:
                    white |= _ror_silhouette_backdrop_mask(line, collar, content, exposed_product, 48)
            # A JPEG spike can disagree with the tint equation. Clamp it only when every
            # adjacent pixel corroborates exterior white, well away from the silhouette.
            ring = np.ones((3, 3), dtype=bool)
            ring[1, 1] = False
            white |= clear_margin & collar & ndimage.binary_erosion(white, structure=ring)
            recovered[white] = 255
            # Repair notches along straight product silhouettes meeting the studio-white backdrop.
            # Restrict silhouette rewriting to the outer antialiased rim and white margin (outside the
            # eroded stroke core) while sparing visible achromatic source edges and their neighbors.
            if lines and float(backdrop_rgb.min()) >= 252:
                sil_allowed = (rim | white) & ~ndimage.binary_erosion(seed, iterations=1)
                sil_guard = ndimage.binary_dilation(_uot_source_edge_guard(rgb, sil_allowed | core), iterations=1)
                if plate_mask is not None:
                    sil_guard |= ndimage.binary_dilation(plate_mask, iterations=2)
                _ror_finalize_straight_silhouettes(
                    recovered, rgb, lines, np.full(3, 255.0, dtype=np.float32), sil_allowed, nearby, sil_guard, exposed_product, 48
                )
    return recovered, outer | core | white, white


def _uot_source_strokes(source, overlay_mask, crop, overlay_color, evidence):
    # Evidence belongs to one original raster and overlay mask. A crop changes Lab arrays and the fit's sample domain.
    key = tuple((part.start, part.stop) for part in crop)
    if evidence is not None and key in evidence:
        return evidence[key]
    lightness, a, b = _uot_rgb_to_lab_u8(source[crop][..., :3])
    seed, fringe = _uot_detect_strokes(lightness, a, b, overlay_mask[crop], overlay_color)
    data = (seed, fringe, {} if evidence is not None else None)
    if evidence is not None:
        evidence[key] = data
    return data


def _uot_cached_fit(evidence, name, compute):
    if evidence is None:
        return compute()
    if name not in evidence:
        evidence[name] = compute()
    return evidence[name]


def unmix_overlay_text(
    image_rgba,
    overlay_mask,
    *,
    mode="auto",
    base_rgba=None,
    plate_mask=None,
    edit_mask=None,
    overlay_color="auto",
    clean_white_backdrop=True,
    report_opacity_evidence=False,
    allow_boundary_recovery=False,
    _measured_evidence=None,
    _require_measured_fit=False,
    _thin_stroke_fit=False,
):
    """Recovers small white/light nameplates and translucent coloured text overlays on device by alpha-unmixing.

    Estimates the overlay colour O and opacity alpha from eroded strokes over nearby plain backgrounds, detects
    dark/light drop-shadow companions (hasDropShadow / unmixFirstAllowed), solves
    U = (C - alpha * O) / (1 - alpha), detects overlapped small white/light nameplates and printed/embossed labels
    (plateRects). In mode='plates' it composites the nameplates onto base_rgba within overlay_mask and edit_mask while
    snapping studio-white exteriors to pure white when clean_white_backdrop=True. Plate detection reads across
    the full overlay even if a repair is scoped to a small finding. In auto and unmix modes, fitted shadow
    recovery writes within the permitted glyph and shadow footprint and protects recovered seams. Returns dict with revision, uint8 RGBA
    pixels, plates, plateRects, and flat numeric measurements (<= 20 keys).
    """
    if mode not in ("auto", "plates", "unmix"):
        raise ValueError("mode must be 'auto', 'plates', or 'unmix'")
    if base_rgba is not None and mode != "plates":
        raise ValueError("unmix_overlay_text with base_rgba only allows mode='plates'; never run mode='auto' or mode='unmix' over an edited result.")
    src = np.asarray(image_rgba)
    if src.ndim != 3 or src.shape[2] != 4 or src.dtype != np.uint8:
        raise ValueError("image_rgba must be uint8 HxWx4")
    h, w, _ = src.shape
    if h * w > _UOT_MAX_PIXELS:
        raise ValueError("image exceeds 4194304 pixel limit")
    ov_mask = _uot_as_mask(overlay_mask, (h, w), "overlay_mask")
    perm_full = _uot_as_mask(edit_mask, (h, w), "edit_mask") if edit_mask is not None else None
    user_pm_full = _uot_as_mask(plate_mask, (h, w), "plate_mask") if plate_mask is not None else None
    if base_rgba is not None:
        base = np.asarray(base_rgba)
        if base.shape != src.shape or base.dtype != np.uint8:
            raise ValueError("base_rgba must be uint8 HxWx4 matching image_rgba")
    else:
        base = src

    def _empty_result(stroke_px):
        return {
            "revision": UNMIX_OVERLAY_TEXT_REVISION,
            "pixels": base.copy(),
            "plates": [],
            "plateRects": [],
            "measurements": {
                "isTranslucent": 0,
                "hasDropShadow": 0,
                "unmixFirstAllowed": 0,
                "overlayAlpha": 0.0,
                "overlayR": 0.0,
                "overlayG": 0.0,
                "overlayB": 0.0,
                "fitMae": 99.0,
                "samplePairs": 0,
                "strokePixels": stroke_px,
                "platesRecovered": 0,
                "platePixels": 0,
                "whiteBackdropCleanedPx": 0,
                "shadowPixelsCorrected": 0,
                "changedPixels": 0,
                "residualChromaP95": 0.0,
            },
        }

    # Crop all processing to the overlay mask bounding box + 48 px margin to keep memory well inside the 512 MiB sandbox.
    crop = _uot_mask_crop(ov_mask, 48)
    if crop is None:
        return _empty_result(0)
    cy0, cy1 = crop[0].start, crop[0].stop
    cx0, cx1 = crop[1].start, crop[1].stop

    src_c = src[cy0:cy1, cx0:cx1, :3]
    ov_c = ov_mask[cy0:cy1, cx0:cx1]
    perm = perm_full[cy0:cy1, cx0:cx1] if perm_full is not None else np.ones(ov_c.shape, dtype=bool)

    stroke_seed, stroke_fringe, fits = _uot_source_strokes(
        src, ov_mask, crop, overlay_color, _measured_evidence,
    )
    stroke_px = int(stroke_fringe.sum())
    rgb = src_c.astype(np.float32)
    source_luma = _uot_luma(rgb)
    shadow_fit = None
    if mode != "plates" and stroke_px >= 16:
        shadow_fit = _uot_fit_drop_shadow(source_luma, stroke_fringe, directional=allow_boundary_recovery, evidence=fits)
    shadow = shadow_fit[0] if shadow_fit is not None else None
    est = None
    if report_opacity_evidence and shadow is None:
        est = _uot_cached_fit(fits, "across_strokes", lambda: _uot_fit_overlay_across_strokes(rgb, stroke_seed, stroke_fringe))
    if est is None and int(stroke_seed.sum()) >= 16:
        def _estimate():
            fit = _uot_estimate_overlay(rgb, stroke_seed, stroke_fringe, min(h, w), shadow)
            if fit is None and _thin_stroke_fit and _require_measured_fit:
                # Measured removal's last unmix attempt: a thin-stroke fit is kept only if corroborated.
                thin = _uot_estimate_overlay_thin(rgb, stroke_seed, stroke_fringe, shadow)
                fit = thin if _uot_corroborated_fit(thin) else None
            return fit

        est = _uot_cached_fit(fits, "with_shadow" if shadow is not None else "without_shadow", _estimate)
        if (report_opacity_evidence and allow_boundary_recovery
                and (est is None or est["pairs"] < 32 or est["fitMae"] > 3.5
                     or est["pairedSurfaceSpan"] < 25 or not est["isTranslucent"])):
            visible_shadow = None
            if shadow_fit is not None:
                supported, _ = _uot_shadow_recovery(source_luma, stroke_fringe, shadow_fit)
                visible_shadow = np.where(supported, shadow, 0)
            est = _uot_fit_overlay_at_boundary(rgb, stroke_seed, stroke_fringe, visible_shadow) or est
    if est is None:
        return _empty_result(stroke_px)

    if _require_measured_fit:
        fit_limit = 3.5 if allow_boundary_recovery and est.get("boundaryFit") else 3.0
        if not _uot_corroborated_fit(est, fit_limit):
            # Measured removal falls back on this fit regardless of the rendered pixels.
            return _empty_result(stroke_px)

    alpha_core = np.float32(est["alpha"])
    overlay_o = est["overlay"]
    d_o = overlay_o - overlay_o.mean()
    d_o2 = np.float32(max(float((d_o * d_o).sum()), 1.0))

    ov_perm = ov_c & perm
    # Analyze the whole overlay even when a follow-up permits writing only a small label crop.
    analysis_mask = ov_c if mode == "plates" else ov_perm
    active = ndimage.binary_dilation(stroke_fringe, iterations=4) & analysis_mask
    deep_it = 4 if min(h, w) >= 400 else 2
    deep_interior = ndimage.binary_erosion(stroke_seed, iterations=deep_it) & analysis_mask
    collar = active & ~deep_interior

    unmixed = rgb.copy()
    shadow_write = np.zeros_like(ov_c)
    if np.any(deep_interior):
        inv_s = np.float32(1.0 / max(1.0 - float(alpha_core), 0.12))
        unmixed[deep_interior] = np.clip((rgb[deep_interior] - alpha_core * overlay_o) * inv_s, np.float32(0.0), np.float32(255.0))
    if np.any(collar):
        col_rgb = rgb[collar]
        col_dc = col_rgb - col_rgb.mean(axis=-1, keepdims=True)
        ac = np.clip((col_dc * d_o).sum(axis=-1) / d_o2, np.float32(0.0), alpha_core)[..., None]
        unmixed[collar] = np.clip((col_rgb - ac * overlay_o) / np.maximum(np.float32(1.0) - ac, np.float32(1.0) - alpha_core), np.float32(0.0), np.float32(255.0))
        del col_rgb, col_dc, ac
    if shadow_fit is not None:
        support, gain = _uot_shadow_recovery(source_luma, stroke_fringe, shadow_fit)
        # Both inversions read the original so brightening the shadow cannot inflate the estimated ink opacity.
        shadow_rgb = unmixed[support]
        shadow_luma = _uot_luma(shadow_rgb)
        target_luma = source_luma[support] + gain[support]
        unmixed[support] = _uot_lift_shadow(shadow_rgb, shadow_luma, target_luma - shadow_luma)
        shadow_write = support & ov_perm
        del support, gain, shadow_rgb, shadow_luma, target_luma
    fitted_strokes = shadow_fit is not None and est["isTranslucent"]
    if fitted_strokes:
        shadow_strokes, shadow_unmixed = _uot_unmix_shadowed_strokes(rgb, active, stroke_seed, stroke_fringe, est, shadow_fit)

    # Suppress residual opposing cyan/red 4:2:0 JPEG chroma ringing along the overlay chroma axis on active pixels only,
    # so unstroked warm-coloured cabinet metal around a white tag keeps its natural hue.
    u_neutral = unmixed.copy()
    if np.any(active):
        act_u = unmixed[active]
        act_mean = act_u.mean(axis=-1, keepdims=True)
        proj = ((act_u - act_mean) * d_o).sum(axis=-1, keepdims=True) / d_o2
        u_neutral[active] = np.clip(act_u - proj * d_o[None, :], np.float32(0.0), np.float32(255.0))
        del act_u, act_mean, proj

    luma_u = _uot_luma(u_neutral)
    if allow_boundary_recovery:
        # A displaced bright halo can prevent direct inversion without needing a dark-shadow lift.
        has_drop_shadow = int(shadow_fit is not None
                              or _uot_fit_drop_shadow(255 - source_luma, stroke_fringe, directional=True) is not None)
    else:
        has_drop_shadow = int(shadow_fit is not None) or _uot_measure_shadow_companion(
            source_luma, luma_u, stroke_seed, stroke_fringe, min(h, w),
        )
    del source_luma, shadow, shadow_fit
    unmix_first_allowed = 1 if (int(est["isTranslucent"]) == 1 and has_drop_shadow == 0) else 0
    det_plates, ext_bg, light_surface, plate_boxes = _uot_detect_plates(luma_u, stroke_seed, stroke_fringe, cx0, cy0)
    if user_pm_full is not None:
        user_pm = user_pm_full[cy0:cy1, cx0:cx1]
        det_plates |= user_pm
        light_surface |= user_pm
        if np.any(user_pm):
            ys_u, xs_u = np.where(user_pm)
            plate_boxes.insert(0, (int(xs_u.min() + cx0), int(ys_u.min() + cy0), int(xs_u.max() + 1 + cx0), int(ys_u.max() + 1 + cy0), int(user_pm.sum())))
    shadow_write &= ~det_plates

    white_cleaned_px = 0
    source_detail_recovered = 0
    out_c = base[cy0:cy1, cx0:cx1, :3].astype(np.float32, copy=True)
    source_detail = None
    fit_limit = 3.5 if est.get("boundaryFit") else 3.0
    if mode == "auto" and est["isTranslucent"] and est["hasOpacityAnchor"] and est["pairs"] >= 12 and est["fitMae"] <= fit_limit:
        studio_white = clean_white_backdrop and _uot_has_studio_white_border(src_c, stroke_fringe)
        if has_drop_shadow:
            source_detail = _uot_recover_shadowed_detail(rgb, stroke_seed, stroke_fringe, est, studio_white, plate_mask=det_plates)
        else:
            source_detail = _uot_recover_source_detail(rgb, stroke_seed, stroke_fringe, est, studio_white, plate_mask=det_plates)
    if mode == "plates":
        pm_active = det_plates & ov_perm
        if np.any(pm_active):
            # Neutralize orthogonal green/cyan 4:2:0 JPEG chroma ringing on stroked pixels of achromatic white/silver plates.
            plate_rgb = u_neutral.copy()
            pm_lbl, _ = ndimage.label(pm_active)
            for cid, sl in enumerate(ndimage.find_objects(pm_lbl), 1):
                if sl is None:
                    continue
                comp = pm_lbl[sl] == cid
                clean_p = comp & ~active[sl]
                if int(clean_p.sum()) >= 8:
                    c_rgb = rgb[sl][clean_p]
                    c_chroma = float(np.median(np.abs(c_rgb - c_rgb.mean(axis=-1, keepdims=True)).max(axis=-1)))
                else:
                    u_rgb = u_neutral[sl][comp]
                    c_chroma = float(np.median(np.abs(u_rgb - u_rgb.mean(axis=-1, keepdims=True)).max(axis=-1)))
                if c_chroma < 10.0:
                    stroked_p = comp & active[sl]
                    if np.any(stroked_p):
                        plate_rgb[sl][stroked_p] = np.repeat(luma_u[sl][stroked_p][..., None], 3, axis=-1)
            del pm_lbl
            w_core = pm_active.astype(np.float32)
            w_soft = np.maximum(w_core, ndimage.gaussian_filter(w_core, sigma=0.7) * (light_surface & ov_perm).astype(np.float32))[..., None]
            out_c = out_c * (np.float32(1.0) - w_soft) + plate_rgb * w_soft
            del w_core, w_soft, plate_rgb
        if clean_white_backdrop and _uot_has_studio_white_border(src_c, ov_c):
            bg_clean = ov_c & perm & ndimage.binary_erosion(ext_bg, iterations=1) & ~det_plates
            if np.any(bg_clean):
                white_cleaned_px = int(np.any(np.round(out_c[bg_clean]) < 255, axis=-1).sum())
                out_c[bg_clean] = np.float32(255.0)
    elif mode == "unmix":
        direct = active | shadow_write
        out_c[direct] = u_neutral[direct]
        if fitted_strokes:
            out_c[shadow_strokes & ~det_plates] = shadow_unmixed[~det_plates[shadow_strokes]]
        if clean_white_backdrop and _uot_has_studio_white_border(src_c, ov_c):
            bg_clean = active & ndimage.binary_erosion(ext_bg, iterations=1)
            white_cleaned_px = int(np.any(np.round(out_c[bg_clean]) < 255, axis=-1).sum())
            out_c[bg_clean] = np.float32(255.0)
    elif source_detail is not None:
        recovered, supported, white = source_detail
        write = supported & ov_perm
        if report_opacity_evidence and allow_boundary_recovery and not has_drop_shadow:
            write &= ~_uot_flat_clear_collar(src_c, stroke_fringe, write & ~white)
        _uot_clean_recovered_traces(recovered, src_c, write & ~white, det_plates)
        out_c[write] = recovered[write]
        white_cleaned_px = int((white & write & np.any(src_c < 255, axis=-1)).sum())
        source_detail_recovered = 1
        del recovered, supported, white, source_detail
    else:
        # Full on-device recovery: harmonic collar fill + bounded 1-2 px rim clean-up strictly inside ov_perm,
        # preserving crisp alpha-unmix on plates and real structural edges (seams, locks, rivets).
        luma_u_med = ndimage.median_filter(luma_u, size=3)
        u_edge_range = ndimage.maximum_filter(luma_u_med, size=5) - ndimage.minimum_filter(luma_u_med, size=5)
        struct_guard = (u_edge_range > np.float32(26.0)) | det_plates
        del luma_u_med, u_edge_range

        filled = unmixed
        if np.any(deep_interior):
            # Despike 1/(1-alpha)-amplified JPEG ringing impulses along the inner transition of deep_interior,
            # sparing coherent structural edges and recovered plates.
            deep_ring = deep_interior & ~ndimage.binary_erosion(deep_interior, iterations=4) & ~struct_guard
            if np.any(deep_ring):
                for ch in range(3):
                    med = ndimage.median_filter(filled[..., ch], size=5)
                    diff = np.abs(filled[..., ch] - med)
                    w_imp = np.clip((diff - np.float32(3.5)) / np.float32(8.0), np.float32(0.0), np.float32(1.0))
                    filled[deep_ring, ch] = (np.float32(1.0) - w_imp[deep_ring]) * filled[deep_ring, ch] + w_imp[deep_ring] * med[deep_ring]
                del med, diff, w_imp
            del deep_ring

        # Bounded 1-2 px rim clean-up inside overlay_mask & edit_mask only (never crosses outside ov_perm).
        deep_inner_rim = deep_interior & ~ndimage.binary_erosion(deep_interior, iterations=2) & ~struct_guard
        outer_rim = ndimage.binary_dilation(active, iterations=2) & ~active & ov_perm & ~struct_guard
        active_ext = active | outer_rim
        work_collar = (collar | deep_inner_rim | outer_rim) & ~det_plates & ~shadow_write
        del struct_guard, deep_inner_rim, outer_rim

        if np.any(work_collar):
            _, idx = ndimage.distance_transform_edt(work_collar, return_indices=True)
            filled[work_collar] = filled[idx[0][work_collar], idx[1][work_collar]]
            del idx
            buf = np.empty(ov_c.shape, dtype=np.float32)
            for _ in range(55):
                for ch in range(3):
                    ndimage.uniform_filter(filled[..., ch], size=3, output=buf)
                    filled[work_collar, ch] = buf[work_collar]
            del buf
        del work_collar

        # Compute edge range on 3x3 median-despiked luma_f so flat panels never false-trigger on ringing impulses.
        luma_f = _uot_luma(filled)
        luma_f_med = ndimage.median_filter(luma_f, size=3)
        f_range = ndimage.maximum_filter(luma_f_med, size=7) - ndimage.minimum_filter(luma_f_med, size=7)
        del luma_f_med
        sc = collar & ~det_plates
        if np.any(sc):
            sw = np.clip((f_range[sc] - np.float32(22.0)) / np.float32(25.0), np.float32(0.0), np.float32(0.85))[..., None]
            u_sc = np.clip(filled[sc] + (luma_u[sc] - luma_f[sc])[..., None], np.float32(0.0), np.float32(255.0))
            filled[sc] = (np.float32(1.0) - sw) * filled[sc] + sw * u_sc
            del sw, u_sc
        del luma_f, f_range, sc

        pm_active = det_plates & active
        if np.any(pm_active):
            filled[pm_active] = u_neutral[pm_active]

        # Local per-pixel achromatic surround check via nearest clean exterior pixel: damps both red/cyan and
        # orthogonal green/magenta 4:2:0 JPEG ringing on neutral/white/silver surfaces while keeping warm product hues intact.
        if np.any(active_ext) and np.any(~active_ext):
            _, c_idx = ndimage.distance_transform_edt(active_ext, return_indices=True)
            ref_rgb = rgb[c_idx[0][active_ext], c_idx[1][active_ext]]
            del c_idx
            ref_chroma = np.abs(ref_rgb - ref_rgb.mean(axis=-1, keepdims=True)).max(axis=-1)
            del ref_rgb
            w_neutral = np.clip((np.float32(12.0) - ref_chroma) / np.float32(6.0), np.float32(0.0), np.float32(1.0))[..., None]
            del ref_chroma
            act_rgb = filled[active_ext]
            act_mean = act_rgb.mean(axis=-1, keepdims=True)
            damped = np.clip(act_mean + np.float32(0.15) * (act_rgb - act_mean), np.float32(0.0), np.float32(255.0))
            filled[active_ext] = (np.float32(1.0) - w_neutral) * act_rgb + w_neutral * damped
            del w_neutral, act_rgb, act_mean, damped

        if clean_white_backdrop and _uot_has_studio_white_border(src_c, ov_c):
            # Re-trace border-connected studio white on cleaned filled luma so 1-2 px ringing dips at stroke edges snap cleanly to 255.
            luma_clean = _uot_luma(filled)
            bw_lbl, _ = ndimage.label(luma_clean > np.float32(238.0))
            border_ids = set(np.unique(np.concatenate([bw_lbl[0, :], bw_lbl[-1, :], bw_lbl[:, 0], bw_lbl[:, -1]]))) - {0}
            ext_bg_clean = np.isin(bw_lbl, list(border_ids)) if border_ids else ext_bg
            del luma_clean, bw_lbl
            bg_clean = ov_perm & ndimage.binary_erosion(ext_bg_clean, iterations=1) & ~det_plates
            del ext_bg_clean
            white_cleaned_px = int(np.any(np.round(filled[bg_clean]) < 255, axis=-1).sum())
            filled[bg_clean] = np.float32(255.0)
            active_ext = active_ext | bg_clean
            del bg_clean
        restored = active_ext | shadow_write
        out_c[restored] = filled[restored]
        if fitted_strokes:
            # Pixel-wise inversion keeps seams and hardware visible through the ink. On plain panels,
            # the surrounding surface is a better guide because the inversion amplifies JPEG ringing.
            detail_luma = luma_u.copy()
            detail_luma[shadow_strokes] = _uot_luma(shadow_unmixed)
            detail = _uot_persistent_edges(detail_luma, along=29)
            smooth = ndimage.median_filter(detail_luma, size=3)
            detail |= (ndimage.maximum_filter(smooth, size=5) - ndimage.minimum_filter(smooth, size=5)) > 56
            detail = ndimage.binary_dilation(detail, iterations=1) & ~det_plates
            direct = detail & shadow_strokes
            out_c[direct] = shadow_unmixed[detail[shadow_strokes]]
        del active_ext
    del unmixed, u_neutral, luma_u, rgb, light_surface

    out_c_u8 = np.round(np.clip(out_c, np.float32(0.0), np.float32(255.0))).astype(np.uint8)
    del out_c

    # Measure residual chroma strictly on stroke pixels to avoid a second full-frame Lab conversion.
    stroke_eval = (det_plates & stroke_fringe & perm) if mode == "plates" else (stroke_fringe & perm)
    if np.any(stroke_eval):
        _, a_after, b_after = _uot_rgb_to_lab_u8(out_c_u8[stroke_eval])
        _, a_before, b_before = _uot_rgb_to_lab_u8(src_c[stroke_eval])
        orig_a = float(np.median(a_before))
        orig_b = float(np.median(b_before))
        norm_ab = max(math.hypot(orig_a, orig_b), 1.0)
        res_proj = (a_after * np.float32(orig_a) + b_after * np.float32(orig_b)) / np.float32(norm_ab)
        res_p95 = float(np.percentile(np.maximum(res_proj, np.float32(0.0)), 95))
    else:
        res_p95 = 0.0

    changed_px = int(np.any(out_c_u8 != base[cy0:cy1, cx0:cx1, :3], axis=-1).sum())
    out = base.copy()
    out[cy0:cy1, cx0:cx1, :3] = out_c_u8

    measurements = {
        "isTranslucent": int(est["isTranslucent"]),
        "hasDropShadow": int(has_drop_shadow),
        "unmixFirstAllowed": int(unmix_first_allowed),
        "overlayAlpha": round(float(alpha_core), 4),
        "overlayR": round(float(overlay_o[0]), 2),
        "overlayG": round(float(overlay_o[1]), 2),
        "overlayB": round(float(overlay_o[2]), 2),
        "fitMae": round(float(est["fitMae"]), 3),
        "samplePairs": int(est["pairs"]),
        "strokePixels": stroke_px,
        "platesRecovered": len(plate_boxes),
        "platePixels": int((det_plates & ov_perm).sum()),
        "whiteBackdropCleanedPx": int(white_cleaned_px),
        "shadowPixelsCorrected": int(shadow_write.sum()),
        "changedPixels": changed_px,
        "residualChromaP95": round(res_p95, 2),
    }
    if source_detail_recovered:
        measurements["sourceDetailRecovered"] = source_detail_recovered
    if report_opacity_evidence:
        measurements["pairedSurfaceSpan"] = round(est["pairedSurfaceSpan"], 3)
        if est.get("boundaryFit"):
            measurements["boundaryFit"] = 1
        if est.get("thinFit"):
            measurements["thinStrokeFit"] = 1
    plates_out = []
    plate_rects = []
    for idx_b, box in enumerate(plate_boxes, 1):
        plate_rects.append([box[0], box[1], box[2], box[3]])
        if idx_b <= 2:
            plates_out.append({"bbox": [box[0], box[1], box[2], box[3]], "pixels": box[4]})
        # Directly recovered drafts have no plate follow-up. Keep the boxes in
        # plateRects without duplicating their coordinates in the bounded report.
        if idx_b == 1 and not source_detail_recovered:
            measurements["plate1X0"] = box[0]
            measurements["plate1Y0"] = box[1]
            measurements["plate1X1"] = box[2]
            measurements["plate1Y1"] = box[3]

    return {
        "revision": UNMIX_OVERLAY_TEXT_REVISION,
        "pixels": out,
        "plates": plates_out,
        "plateRects": plate_rects,
        "measurements": measurements,
    }


LEVEL_FLAT_PANELS_REVISION = "level-flat-panels-v1"


def level_flat_panels(
    image_rgba,
    edit_mask,
    *,
    protect_mask=None,
    sigma=4.0,
):
    """Deterministically levels low-frequency grey tonal variation inside removed overlay areas on flat/brushed panels.

    Matches the low-frequency luminance (and subtle residual chroma drift) of each cleaned smooth panel area
    inside `edit_mask` to a robust linear studio-lighting plane fitted on the immediately surrounding clean
    pixels of that same panel. Preserves high-frequency brushed-metal grain, hardware/lock cores, panel seams,
    and any `protect_mask` (such as recovered nameplates). Leaves pixels outside `edit_mask` and alpha bit-exact.
    """
    src = np.asarray(image_rgba)
    if src.ndim != 3 or src.shape[2] != 4 or src.dtype != np.uint8:
        raise ValueError("image_rgba must be uint8 HxWx4")
    h, w, _ = src.shape
    if h * w > _UOT_MAX_PIXELS:
        raise ValueError("image exceeds 4194304 pixel limit")
    em_full = _uot_as_mask(edit_mask, (h, w), "edit_mask")
    pm_full = _uot_as_mask(protect_mask, (h, w), "protect_mask") if protect_mask is not None else None
    sigma_f = float(max(1.5, min(16.0, sigma)))

    def _empty():
        return {
            "revision": LEVEL_FLAT_PANELS_REVISION,
            "pixels": src.copy(),
            "panelRects": [],
            "measurements": {
                "flatPanelLeveled": 0,
                "flatPanelCount": 0,
                "flatPanelPixels": 0,
                "flatPanelShiftBefore": 0.0,
                "flatPanelShiftAfter": 0.0,
                "flatPanelVarRatioBefore": 0.0,
                "flatPanelVarRatioAfter": 0.0,
            },
        }

    ey, ex = np.where(em_full)
    if len(ey) < 150:
        return _empty()
    pad = 48
    cy0, cy1 = max(0, int(ey.min()) - pad), min(h, int(ey.max()) + pad + 1)
    cx0, cx1 = max(0, int(ex.min()) - pad), min(w, int(ex.max()) + pad + 1)
    del ey, ex

    rgb = src[cy0:cy1, cx0:cx1, :3].astype(np.float32)
    em = em_full[cy0:cy1, cx0:cx1]
    pm = pm_full[cy0:cy1, cx0:cx1] if pm_full is not None else None
    ch_h, ch_w, _ = rgb.shape

    L = _uot_luma(rgb)
    lrange5 = ndimage.maximum_filter(L, size=5) - ndimage.minimum_filter(L, size=5)
    gx = ndimage.sobel(L, axis=1) * np.float32(0.125)
    gy = ndimage.sobel(L, axis=0) * np.float32(0.125)
    gmag = np.hypot(gx, gy)
    del gx, gy

    # Exclude studio-white exterior backdrops connected to the crop perimeter so white backgrounds are never treated as metal panels.
    border_white = L > np.float32(240.0)
    bw_lbl, _ = ndimage.label(border_white)
    border_ids = set(np.unique(np.concatenate([bw_lbl[0, :], bw_lbl[-1, :], bw_lbl[:, 0], bw_lbl[:, -1]]))) - {0}
    ext_white = np.isin(bw_lbl, list(border_ids)) if border_ids else np.zeros((ch_h, ch_w), dtype=bool)
    near_ext_white = ndimage.binary_dilation(ext_white, iterations=2)
    del bw_lbl, border_white, ext_white

    # Guard structural edges, seams, locks, rivets, and recovered plates; lrange5 already spans a 2 px radius.
    hard_guard = (lrange5 > np.float32(15.0)) | ndimage.binary_dilation(gmag > np.float32(5.0), iterations=1)
    if pm is not None:
        hard_guard |= ndimage.binary_dilation(pm, iterations=2)
    del gmag

    smooth = (~hard_guard) & (~near_ext_white) & (lrange5 <= np.float32(12.0))
    del hard_guard, near_ext_white, lrange5
    near_mask = ndimage.binary_dilation(em, iterations=36)
    comp_lbl, _ = ndimage.label(smooth & (em | near_mask))
    del smooth, near_mask

    out_c = rgb.copy()
    panels_leveled = 0
    pixels_leveled = 0
    max_shift_before = 0.0
    max_shift_after = 0.0
    max_var_ratio_before = 0.0
    max_var_ratio_after = 0.0
    raw_rects = []

    for cid, sl in enumerate(ndimage.find_objects(comp_lbl), 1):
        if sl is None:
            continue
        comp = comp_lbl[sl] == cid
        em_s = em[sl]
        in_p = comp & em_s
        sur_p = comp & (~em_s)
        in_cnt = int(in_p.sum())
        sur_cnt = int(sur_p.sum())
        if in_cnt < 150 or sur_cnt < 150:
            continue
        in_y, in_x = np.where(in_p)
        if (int(in_x.max()) - int(in_x.min()) + 1) < 12 or (int(in_y.max()) - int(in_y.min()) + 1) < 12:
            continue

        L_s = L[sl]
        rgb_s = rgb[sl]
        sh, sw = comp.shape
        ym, xm = sh * 0.5, sw * 0.5
        sy, sx = np.where(sur_p)
        yn = (sy.astype(np.float64) - ym) / max(sh, 1)
        xn = (sx.astype(np.float64) - xm) / max(sw, 1)
        A = np.stack([np.ones_like(xn), xn, yn], axis=1)
        val_s = L_s[sur_p].astype(np.float64)

        # Two-pass outlier-trimmed linear plane fit models natural studio light gradients across the clean panel surround.
        inliers = np.ones(len(val_s), dtype=bool)
        for _ in range(2):
            coef, _, _, _ = np.linalg.lstsq(A[inliers], val_s[inliers], rcond=None)
            res_s = np.abs(val_s - (A @ coef))
            mad = float(np.median(res_s))
            keep = res_s <= max(mad * 3.0 + 1.5, 3.0)
            if int(keep.sum()) >= max(50, len(val_s) // 2):
                inliers = keep
        coef, _, _, _ = np.linalg.lstsq(A[inliers], val_s[inliers], rcond=None)
        sur_resid = val_s[inliers] - (A[inliers] @ coef)
        sur_resid_std = float(sur_resid.std())
        sur_resid_var = float(sur_resid.var())
        if sur_resid_std > 4.0:
            continue

        # Restrict correction to interior pixels whose base tone belongs to the same surface as the clean surround.
        sur_rgb_med = np.median(rgb_s[sur_p][inliers], axis=0)
        in_rgb_diff = np.abs(rgb_s[in_p] - sur_rgb_med[None, :]).max(axis=-1)
        same_panel_in = in_p.copy()
        same_panel_in[in_p] = in_rgb_diff <= np.float32(22.0)
        if int(same_panel_in.sum()) < 150:
            continue

        yy, xx = np.mgrid[0:sh, 0:sw]
        L_plane = (coef[0] + coef[1] * ((xx - xm) / max(sw, 1)) + coef[2] * ((yy - ym) / max(sh, 1))).astype(np.float32)
        # Preserve smooth non-planar edge/mullion shading present in the clean surround via damped normalized convolution.
        sur_f = sur_p.astype(np.float32)
        r_num = ndimage.gaussian_filter((L_s - L_plane) * sur_f, sigma=np.float32(18.0))
        r_den = ndimage.gaussian_filter(sur_f, sigma=np.float32(18.0))
        L_target = L_plane + np.clip(r_num / (r_den + np.float32(0.02)), np.float32(-14.0), np.float32(14.0))

        # Normalized convolution computes low-frequency luminance strictly over valid panel pixels so seams and locks never bleed in.
        valid_f = (sur_p | same_panel_in).astype(np.float32)
        num = ndimage.gaussian_filter(L_s * valid_f, sigma=sigma_f)
        den = ndimage.gaussian_filter(valid_f, sigma=sigma_f)
        L_low = np.where(den > np.float32(1e-3), num / np.maximum(den, np.float32(1e-3)), L_s)
        delta_L = np.clip(L_target - L_low, np.float32(-18.0), np.float32(18.0))

        err_before = L_s[same_panel_in] - L_target[same_panel_in]
        low_err_before = L_low[same_panel_in] - L_target[same_panel_in]
        shift_before = float(np.abs(low_err_before).mean())
        mean_bias_before = abs(float(err_before.mean()))
        var_ratio_before = float(err_before.var()) / max(sur_resid_var, 0.25)
        low_p95_before = float(np.percentile(np.abs(low_err_before), 95))
        if low_p95_before < 1.2 and mean_bias_before < 0.8:
            continue

        not_panel = ~(sur_p | same_panel_in)
        dist_from_edge = ndimage.distance_transform_edt(~not_panel)
        w_edge = np.clip(dist_from_edge / np.float32(1.5), np.float32(0.0), np.float32(1.0)).astype(np.float32)
        dist_in_mask = ndimage.distance_transform_edt(em_s)
        w_mask = np.clip(dist_in_mask / np.float32(2.0), np.float32(0.0), np.float32(1.0)).astype(np.float32)
        weight = same_panel_in.astype(np.float32) * w_edge * w_mask

        out_s = out_c[sl]
        corr_L = weight * delta_L
        for c in range(3):
            ch_off = rgb_s[..., c] - L_s
            sur_ch_off = float(np.median(ch_off[sur_p][inliers]))
            ch_num = ndimage.gaussian_filter(ch_off * valid_f, sigma=sigma_f)
            ch_low = np.where(den > np.float32(1e-3), ch_num / np.maximum(den, np.float32(1e-3)), ch_off)
            delta_ch = np.clip(np.float32(sur_ch_off) - ch_low, np.float32(-6.0), np.float32(6.0))
            out_s[..., c] = np.clip(out_s[..., c] + corr_L + weight * delta_ch, np.float32(0.0), np.float32(255.0))
        out_c[sl] = out_s

        L_after = _uot_luma(out_s)
        num_after = ndimage.gaussian_filter(L_after * valid_f, sigma=sigma_f)
        L_after_low = np.where(den > np.float32(1e-3), num_after / np.maximum(den, np.float32(1e-3)), L_after)
        low_err_after = L_after_low[same_panel_in] - L_target[same_panel_in]
        err_after = L_after[same_panel_in] - L_target[same_panel_in]
        shift_after = float(np.abs(low_err_after).mean())
        var_ratio_after = float(err_after.var()) / max(sur_resid_var, 0.25)

        py, px = np.where(same_panel_in)
        bx0 = int(px.min()) + sl[1].start + cx0
        by0 = int(py.min()) + sl[0].start + cy0
        bx1 = int(px.max()) + 1 + sl[1].start + cx0
        by1 = int(py.max()) + 1 + sl[0].start + cy0
        area = int(same_panel_in.sum())
        raw_rects.append((bx0, by0, bx1, by1, area, shift_before))

        panels_leveled += 1
        pixels_leveled += int((weight > np.float32(0.01)).sum())
        max_shift_before = max(max_shift_before, shift_before)
        max_shift_after = max(max_shift_after, shift_after)
        max_var_ratio_before = max(max_var_ratio_before, var_ratio_before)
        max_var_ratio_after = max(max_var_ratio_after, var_ratio_after)

    del comp_lbl, L, rgb
    out_c_u8 = np.round(np.clip(out_c, np.float32(0.0), np.float32(255.0))).astype(np.uint8)
    del out_c

    out = src.copy()
    if panels_leveled > 0:
        crop_out = out[cy0:cy1, cx0:cx1, :3]
        crop_out[em] = out_c_u8[em]
        out[cy0:cy1, cx0:cx1, :3] = crop_out
    out[..., 3] = src[..., 3]

    raw_rects.sort(key=lambda item: (-(item[4] * item[5]), -item[4]))
    panel_rects = [[r[0], r[1], r[2], r[3]] for r in raw_rects]

    return {
        "revision": LEVEL_FLAT_PANELS_REVISION,
        "pixels": out,
        "panelRects": panel_rects,
        "measurements": {
            "flatPanelLeveled": 1 if panels_leveled > 0 else 0,
            "flatPanelCount": int(panels_leveled),
            "flatPanelPixels": int(pixels_leveled),
            "flatPanelShiftBefore": round(float(max_shift_before), 2),
            "flatPanelShiftAfter": round(float(max_shift_after), 2),
            "flatPanelVarRatioBefore": round(float(max_var_ratio_before), 2),
            "flatPanelVarRatioAfter": round(float(max_var_ratio_after), 2),
        },
    }


REFINE_OVERLAY_RESIDUE_REVISION = "refine-overlay-residue-v4"


def _ror_boxes_mask(boxes, h, w):
    # Integer dictionaries are the sandbox's working-pixel finding rectangles, including 1 px boxes.
    mask = np.zeros((h, w), dtype=bool)
    for box in boxes:
        if isinstance(box, dict):
            x = float(box["x"])
            y = float(box["y"])
            bw = float(box["width"])
            bh = float(box["height"])
            if not all(v.is_integer() for v in (x, y, bw, bh)) and max(abs(x), abs(y), abs(bw), abs(bh)) <= 1.001 and h > 4 and w > 4:
                x0, y0 = int(math.floor(x * w)), int(math.floor(y * h))
                x1, y1 = int(math.ceil((x + bw) * w)), int(math.ceil((y + bh) * h))
            else:
                x0, y0 = int(math.floor(x)), int(math.floor(y))
                x1, y1 = int(math.ceil(x + bw)), int(math.ceil(y + bh))
        else:
            vals = [float(v) for v in box]
            if len(vals) != 4:
                raise ValueError("each box must have 4 coordinates")
            a, b0, c, d = vals
            if max(abs(a), abs(b0), abs(c), abs(d)) <= 1.001 and h > 4 and w > 4:
                x0, y0 = int(math.floor(a * w)), int(math.floor(b0 * h))
                x1, y1 = int(math.ceil((a + c) * w)), int(math.ceil((b0 + d) * h))
            else:
                x0, y0 = int(math.floor(a)), int(math.floor(b0))
                x1, y1 = int(math.ceil(c)), int(math.ceil(d))
        x0, x1 = max(0, min(w, x0)), max(0, min(w, x1))
        y0, y1 = max(0, min(h, y0)), max(0, min(h, y1))
        if x1 > x0 and y1 > y0:
            mask[y0:y1, x0:x1] = True
    return mask


def _ror_harmonic_fill(field, fixed_mask, valid_mask, n_iter):
    # Initialize unknown interior pixels from the nearest clean surface pixel and relax harmonically inside valid_mask.
    fill_mask = valid_mask & (~fixed_mask)
    if not np.any(fill_mask) or not np.any(fixed_mask):
        return field.copy()
    _, idx = ndimage.distance_transform_edt(~fixed_mask, return_indices=True)
    out = field.copy()
    out[fill_mask] = field[idx[0][fill_mask], idx[1][fill_mask]]
    del idx
    valid_f = valid_mask.astype(np.float32)
    den = np.maximum(ndimage.uniform_filter(valid_f, size=3), np.float32(1e-3))
    buf = np.empty_like(out)
    for _ in range(n_iter):
        ndimage.uniform_filter(out * valid_f, size=3, output=buf)
        out[fill_mask] = buf[fill_mask] / den[fill_mask]
    del buf, den, valid_f
    return out


def _ror_fit_lines_1d(t_arr, u_arr, n_t):
    """Fits long straight edge lines u = m*t + b (|m| <= 0.35) deterministically via slope-binned Hough + IRLS."""
    min_pts = max(18, min(32, n_t // 12))
    if len(t_arr) < min_pts:
        return []
    rem = np.ones(len(t_arr), dtype=bool)
    slopes = np.linspace(-0.35, 0.35, 141)
    lines = []
    for _ in range(4):
        if int(rem.sum()) < min_pts:
            break
        ts, us = t_arr[rem], u_arr[rem]
        best = (0, 0.0, 0.0)
        for m in slopes:
            bv = us - m * ts
            b_min = float(bv.min())
            counts = np.bincount(np.floor(bv - b_min).astype(np.int64))
            pair = counts[:-1] + counts[1:] if len(counts) > 1 else counts
            k = int(np.argmax(pair))
            if int(pair[k]) > best[0]:
                best = (int(pair[k]), float(m), b_min + k + (1.0 if len(counts) > 1 else 0.5))
        if best[0] < min_pts:
            break
        m_fit, b_fit = best[1], best[2]
        inlier = rem & (np.abs(u_arr - (m_fit * t_arr + b_fit)) <= 1.75)
        for tol in (1.5, 1.15, 0.95):
            if int(inlier.sum()) < min_pts:
                break
            ti, ui = t_arr[inlier], u_arr[inlier]
            coef, _, _, _ = np.linalg.lstsq(np.stack([ti, np.ones_like(ti)], axis=1), ui, rcond=None)
            m_fit, b_fit = float(coef[0]), float(coef[1])
            if abs(m_fit) > 0.38:
                break
            inlier = rem & (np.abs(u_arr - (m_fit * t_arr + b_fit)) <= tol)
        if int(inlier.sum()) >= min_pts and abs(m_fit) <= 0.36:
            ti, ui = t_arr[inlier], u_arr[inlier]
            res = np.abs(ui - (m_fit * ti + b_fit))
            t_sorted = np.sort(np.unique(np.rint(ti).astype(np.int64)))
            breaks = np.concatenate(([0], np.nonzero(np.diff(t_sorted) > 2)[0] + 1, [len(t_sorted)]))
            if float(ti.max() - ti.min()) >= 24.0 and int(np.diff(breaks).max()) >= 12 and float(np.median(res)) <= 0.45 and float(np.percentile(res, 90)) <= 0.95:
                lines.append((m_fit, b_fit, t_sorted))
        rem &= np.abs(u_arr - (m_fit * t_arr + b_fit)) > 2.5
    return lines


def _ror_detect_straight_silhouettes(src_f, stroke_raw, allowed, ov_c):
    """Detects long straight product-vs-white-backdrop silhouette edges from clean original pixels outside strokes."""
    ch_h, ch_w = ov_c.shape
    clean_src = ~ndimage.binary_dilation(stroke_raw, iterations=3)
    src_luma = _uot_luma(src_f)
    src_chroma = np.abs(src_f - src_f.mean(axis=-1, keepdims=True)).max(axis=-1)
    bw_lbl, _ = ndimage.label((src_luma >= np.float32(242.0)) & (src_chroma <= np.float32(10.0)) & clean_src)
    b_ids = set(np.unique(np.concatenate([bw_lbl[0, :], bw_lbl[-1, :], bw_lbl[:, 0], bw_lbl[:, -1]]))) - {0}
    clean_white = np.isin(bw_lbl, list(b_ids)) if b_ids else np.zeros((ch_h, ch_w), dtype=bool)
    del src_chroma, bw_lbl
    if int(clean_white.sum()) < 32:
        return [], np.full(3, 255.0, dtype=np.float32), np.zeros((ch_h, ch_w), dtype=bool)
    bg_rgb = np.median(src_f[clean_white], axis=0).astype(np.float32)
    if float(bg_rgb.min()) >= 252.0:
        bg_rgb = np.full(3, 255.0, dtype=np.float32)
    clean_prod = clean_src & (~clean_white) & (src_luma < np.float32(float(_uot_luma(bg_rgb)) - 24.0))
    bridge = ndimage.binary_dilation(stroke_raw, iterations=5) | ndimage.binary_dilation(allowed, iterations=3)
    st3, st9 = np.ones((1, 3), dtype=bool), np.ones((1, 9), dtype=bool)
    detected = []
    for axis in ("v", "h"):
        la, wa, pa, ca, ba, aa = (src_luma, clean_white, clean_prod, clean_src, bridge, allowed) if axis == "v" else (src_luma.T, clean_white.T, clean_prod.T, clean_src.T, bridge.T, allowed.T)
        n_t, n_u = la.shape
        if n_t < 30 or n_u < 14:
            continue
        c_band = ndimage.binary_erosion(ca, structure=st9)[:, 4:n_u - 4]
        w3, p3 = ndimage.binary_erosion(wa, structure=st3), ndimage.binary_erosion(pa, structure=st3)
        for side in (1, -1):
            cand = c_band & (w3[:, 1:n_u - 7] & p3[:, 7:n_u - 1] if side == 1 else p3[:, 1:n_u - 7] & w3[:, 7:n_u - 1])
            grad = (la[:, 3:n_u - 5] - la[:, 5:n_u - 3]) * np.float32(side)
            cand &= grad >= np.float32(24.0)
            if not np.any(cand):
                continue
            gp = np.pad(np.where(cand, grad, np.float32(-1.0)), ((0, 0), (1, 1)), constant_values=np.float32(-1.0))
            ts_idx, us_off = np.where(cand & (grad >= gp[:, :-2]) & (grad > gp[:, 2:]))
            if len(ts_idx) < 18:
                continue
            pts = []
            for ti_i, ui_i in zip(ts_idx.tolist(), (us_off + 4).tolist()):
                wl = float(np.median(la[ti_i, ui_i - 4:ui_i - 1] if side == 1 else la[ti_i, ui_i + 2:ui_i + 5]))
                pl = float(np.median(la[ti_i, ui_i + 2:ui_i + 5] if side == 1 else la[ti_i, ui_i - 4:ui_i - 1]))
                if wl - pl < 24.0:
                    continue
                mid = 0.5 * (wl + pl)
                pu, pv = None, 0.0
                for cu in (range(ui_i - 2, ui_i + 3) if side == 1 else range(ui_i + 2, ui_i - 3, -1)):
                    cv = float(la[ti_i, cu])
                    if pu is not None and pv >= mid >= cv and pv > cv + 1.0:
                        pts.append((float(ti_i), float(pu) + ((pv - mid) / (pv - cv)) * float(cu - pu), min(2.2, max(1.0, (wl - pl) / max(pv - cv, 1.0)))))
                        break
                    pu, pv = cu, cv
            if len(pts) < 18:
                continue
            arr = np.asarray(pts, dtype=np.float64)
            for m_fit, b_fit, t_in in _ror_fit_lines_1d(arr[:, 0], arr[:, 1], n_t):
                active_t = np.zeros(n_t, dtype=bool)
                active_t[t_in] = True
                for k in range(len(t_in) - 1):
                    ta, tb = int(t_in[k]), int(t_in[k + 1])
                    if tb - ta <= 6:
                        active_t[ta:tb + 1] = True
                    else:
                        gt = np.arange(ta + 1, tb)
                        gu = np.clip(np.rint(m_fit * gt + b_fit).astype(np.int64), 0, n_u - 1)
                        if float(np.any([ba[gt, np.clip(gu + du, 0, n_u - 1)] for du in range(-3, 4)], axis=0).mean()) >= 0.45:
                            active_t[ta:tb + 1] = True
                t_act = np.where(active_t)[0]
                u_act = np.clip(np.rint(m_fit * t_act + b_fit).astype(np.int64), 0, n_u - 1)
                if len(t_act) and any(bool(np.any(aa[ti_i, max(0, ui_i - 12):min(n_u, ui_i + 13)])) for ti_i, ui_i in zip(t_act.tolist(), u_act.tolist())):
                    in_m = np.abs(arr[:, 1] - (m_fit * arr[:, 0] + b_fit)) <= 1.1
                    w_aa = float(np.clip(np.median(arr[in_m, 2]) if np.any(in_m) else 1.35, 1.0, 2.2))
                    detected.append((axis, side, m_fit, b_fit, active_t, t_in, w_aa))
    return detected, bg_rgb, clean_prod


def _ror_silhouette_backdrop_mask(line, allowed, plate_guard, clean_prod, max_whisker_px):
    """Returns allowed & ~plate_guard pixels on the backdrop side of a straight silhouette up to any clean-object barrier."""
    axis, side, m_fit, b_fit, active_t, _, w_aa = line
    inv_norm, half_aa = 1.0 / math.hypot(1.0, m_fit), 0.5 * w_aa
    aa = allowed if axis == "v" else allowed.T
    barrier = (clean_prod | plate_guard) if axis == "v" else (clean_prod | plate_guard).T
    n_t, n_u = aa.shape
    mask_a = np.zeros((n_t, n_u), dtype=bool)
    for ti in np.where(active_t & aa.any(axis=1))[0].tolist():
        u0 = m_fit * float(ti) + b_fit
        u_start = int(math.floor(u0 - half_aa / inv_norm)) if side == 1 else int(math.ceil(u0 + half_aa / inv_norm))
        for k in range(max_whisker_px + 1):
            u = u_start - side * k
            if u < 0 or u >= n_u or barrier[ti, u]:
                break
            if (float(u) - u0) * float(side) * inv_norm <= -half_aa and aa[ti, u]:
                mask_a[ti, u] = True
    return mask_a if axis == "v" else mask_a.T


def _ror_finalize_straight_silhouettes(out_c, src_f, sil_lines, bg_rgb, allowed, footprint, plate_guard, clean_prod, max_whisker_px):
    """Repairs silhouette-rim notches parallel to straight edges and composites a clean antialiased backdrop edge."""
    ch_h, ch_w, _ = out_c.shape
    fixed_px, deltas_b, deltas_a = 0, [], []
    aa_cov = np.ones((ch_h, ch_w), dtype=np.float32)
    aa_touch = np.zeros((ch_h, ch_w), dtype=bool)
    aa_prod_rgb = np.zeros((ch_h, ch_w, 3), dtype=np.float32)
    for line in sil_lines:
        axis, side, m_fit, b_fit, active_t, t_in, w_aa = line
        inv_norm, half_aa = 1.0 / math.hypot(1.0, m_fit), 0.5 * w_aa
        bg_mask = _ror_silhouette_backdrop_mask(line, allowed, plate_guard, clean_prod, max_whisker_px)
        if np.any(bg_mask):
            err = np.abs(out_c[bg_mask] - bg_rgb[None, :]).max(axis=-1)
            nz = err > np.float32(1.5)
            if np.any(nz):
                deltas_b.append(err[nz])
                deltas_a.append(np.zeros(int(nz.sum()), dtype=np.float32))
                fixed_px += int(nz.sum())
            out_c[bg_mask] = bg_rgb

        if axis == "v":
            out_a, src_a, aa, fpa, ga, cov_a, tch_a, pr_a = out_c, src_f, allowed, footprint, plate_guard, aa_cov, aa_touch, aa_prod_rgb
        else:
            out_a, src_a, aa, fpa, ga, cov_a, tch_a, pr_a = np.swapaxes(out_c, 0, 1), np.swapaxes(src_f, 0, 1), allowed.T, footprint.T, plate_guard.T, aa_cov.T, aa_touch.T, np.swapaxes(aa_prod_rgb, 0, 1)
        n_t, n_u = aa.shape
        anchors = np.asarray([int(t) for t in t_in if 0 <= int(round(m_fit * float(t) + b_fit + side * 2.0)) < n_u and not fpa[int(t), int(round(m_fit * float(t) + b_fit + side * 2.0))]], dtype=np.int64)
        pcache = {}
        for ti in np.where(active_t & aa.any(axis=1))[0].tolist():
            u0 = m_fit * float(ti) + b_fit
            u_lo = max(0, int(math.floor(u0 - (half_aa if side == 1 else 6.0) / inv_norm - 1.0)))
            u_hi = min(n_u - 1, int(math.ceil(u0 + (6.0 if side == 1 else half_aa) / inv_norm + 1.0)))
            if not np.any(aa[ti, u_lo:u_hi + 1] & (~ga[ti, u_lo:u_hi + 1])):
                continue
            rim_ref = None
            if len(anchors) >= 2:
                pos = int(np.searchsorted(anchors, ti))
                if 0 < pos < len(anchors) and int(anchors[pos] - anchors[pos - 1]) <= 280:
                    tp, tn = int(anchors[pos - 1]), int(anchors[pos])
                    for tc in (tp, tn):
                        if tc not in pcache:
                            rows = anchors[max(0, int(np.searchsorted(anchors, tc - 4))):min(len(anchors), int(np.searchsorted(anchors, tc + 5)))]
                            rows = rows if len(rows) else np.array([tc], dtype=np.int64)
                            pcache[tc] = [np.median(src_a[rows, np.clip(np.rint(m_fit * rows + b_fit + side * float(max(1, k))).astype(np.int64), 0, n_u - 1)], axis=0) for k in range(6)]
                    rim_ref = (pcache[tp], pcache[tn], float(ti - tp) / float(max(1, tn - tp)))
            for u in range(u_lo, u_hi + 1):
                if not aa[ti, u] or ga[ti, u]:
                    continue
                d = (float(u) - u0) * float(side) * inv_norm
                if half_aa <= d <= 5.2 and rim_ref is not None:
                    k = min(5, max(1, int(round(d))))
                    pp, pn, frac = rim_ref
                    if float(np.abs(pp[k] - pn[k]).max()) < 32.0:
                        ref_rgb = (1.0 - frac) * pp[k] + frac * pn[k]
                        err = float(np.abs(out_a[ti, u] - ref_rgb).max())
                        if err > 6.5:
                            w_rim = min(1.0, max(0.0, (5.2 - d) / 1.8)) * min(1.0, (err - 5.5) / 5.0)
                            if w_rim > 0.0:
                                new_rgb = (1.0 - w_rim) * out_a[ti, u] + w_rim * ref_rgb
                                deltas_b.append(np.array([err], dtype=np.float32))
                                deltas_a.append(np.array([float(np.abs(new_rgb - ref_rgb).max())], dtype=np.float32))
                                out_a[ti, u] = new_rgb
                                fixed_px += 1
            edge_prod = out_a[ti, int(np.clip(round(u0 + float(side) * max(1.6, (half_aa + 0.8) / inv_norm)), 0, n_u - 1))].copy()
            for u in range(u_lo, u_hi + 1):
                if not aa[ti, u] or ga[ti, u]:
                    continue
                d = (float(u) - u0) * float(side) * inv_norm
                if -half_aa < d < half_aa:
                    cov = float(np.clip(0.5 + d / w_aa, 0.0, 1.0))
                    if cov < cov_a[ti, u]:
                        cov_a[ti, u] = cov
                        pr_a[ti, u] = edge_prod
                    tch_a[ti, u] = True
    if np.any(aa_touch):
        cw = aa_cov[aa_touch, None]
        tgt = cw * aa_prod_rgb[aa_touch] + (np.float32(1.0) - cw) * bg_rgb[None, :]
        err_aa = np.abs(out_c[aa_touch] - tgt).max(axis=-1)
        nz = err_aa > np.float32(1.5)
        if np.any(nz):
            deltas_b.append(err_aa[nz])
            deltas_a.append(np.zeros(int(nz.sum()), dtype=np.float32))
            fixed_px += int(nz.sum())
            cur = out_c[aa_touch]
            cur[nz] = tgt[nz]
            out_c[aa_touch] = cur
    return fixed_px, deltas_b, deltas_a


def _ror_shadow_fit_in_crop(src, overlay_mask, crop, luma, strokes, overlay_color, *, directional, evidence=None):
    # The finding limits writes. Fitting only inside a finding can mistake one seam for the shadow of an entire word.
    fit_crop = _uot_mask_crop(overlay_mask, 48)
    overlap = tuple(slice(max(a.start, b.start), min(a.stop, b.stop)) for a, b in zip(fit_crop, crop))
    local = tuple(slice(a.start - b.start, a.stop - b.start) for a, b in zip(overlap, crop))
    if evidence is not None:
        _, original_strokes, fits = _uot_source_strokes(src, overlay_mask, fit_crop, overlay_color, evidence)
    else:
        fits = None
    if fit_crop == overlap:
        same_strokes = fits is not None and np.array_equal(strokes[local], original_strokes)
        fit = _uot_fit_drop_shadow(luma[local], strokes[local], directional=directional, evidence=fits if same_strokes else None)
        return local, fit

    source = src[fit_crop][..., :3]
    _, full_strokes, _ = _uot_source_strokes(src, overlay_mask, fit_crop, overlay_color, evidence)
    fit = _uot_fit_drop_shadow(_uot_luma(source), full_strokes, directional=directional, evidence=fits)
    if fit is None:
        return local, None
    fit_overlap = tuple(slice(a.start - b.start, a.stop - b.start) for a, b in zip(overlap, fit_crop))
    return local, tuple(field[fit_overlap] for field in fit)


def _ror_reduce_residual_ink(out, source, strokes, permitted, ink, writes):
    # Chroma evidence in the original glyph can survive on seams and plates. Use
    # nearby clean chroma while retaining the recovered luminance of the structure.
    high = ink > (ink.min() + ink.max()) / 2
    if high.all() or not high.any():
        return None

    def opponent(rgb):
        return rgb[..., high].min(axis=-1) - rgb[..., ~high].max(axis=-1)

    y, x = np.nonzero(strokes & permitted)
    source_chroma = opponent(source[y, x].astype(np.int16))
    current = opponent(out[y, x])
    residual = (source_chroma >= 40) & (current >= 40)
    if not residual.any():
        return None
    y, x, current = y[residual], x[residual], current[residual]
    clean = (~strokes | permitted) & (opponent(out) < 28)
    if not clean.any():
        return None
    distance, nearest = ndimage.distance_transform_edt(~clean, return_indices=True)
    supported = distance[y, x] <= 16
    y, x, current = y[supported], x[supported], current[supported]
    nearby = out[tuple(nearest[:, y, x])]
    values = out[y, x]
    out[y, x] = np.clip(nearby + (_uot_luma(values) - _uot_luma(nearby))[:, None], 0, 255)
    writes[y, x] = True
    return current, opponent(out[y, x])


def refine_overlay_residue(
    base_rgba,
    source_rgba,
    overlay_mask,
    *,
    edit_mask=None,
    boxes=None,
    overlay_color="auto",
    antialias_px=5,
    protect_mask=None,
    clean_white_backdrop=True,
    from_measured_unmix=False,
    fitted_ink=None,
    _measured_evidence=None,
):
    """Refines residual ghost outlines, edge ticks, and panel mottling on a candidate using the original photo as the map.

    Derives the exact letter footprint from the overlay colour's chroma/alpha in `source_rgba` inside `overlay_mask`
    (dilated by `antialias_px`) and fits a visible drop shadow from the original. Then strictly inside
    `footprint & overlay_mask & edit_mask` it detects
    pixels in `base_rgba` that still deviate from their surrounding surface (edge ghosts, mottling, luma/chroma
    steps) and replaces them from that surface's own local statistics and texture while keeping structural seams,
    rivets, locks, and plates sharp. Supplying `boxes` limits writes to their union, including zero writes for
    an empty list. Protected pixels and all alpha bytes stay byte-identical to `base_rgba`.
    `from_measured_unmix` indicates that the base comes from fitted translucent recovery.
    """
    base = np.asarray(base_rgba)
    src = np.asarray(source_rgba)
    if base.ndim != 3 or base.shape[2] != 4 or base.dtype != np.uint8:
        raise ValueError("base_rgba must be uint8 HxWx4")
    if src.shape != base.shape or src.dtype != np.uint8:
        raise ValueError("source_rgba must be uint8 HxWx4 matching base_rgba")
    h, w, _ = base.shape
    if h * w > _UOT_MAX_PIXELS:
        raise ValueError("image exceeds 4194304 pixel limit")
    aa = int(antialias_px)
    if aa < 1 or aa > 12:
        raise ValueError("antialias_px must be between 1 and 12")

    ov_full = _uot_as_mask(overlay_mask, (h, w), "overlay_mask")
    perm_full = _uot_as_mask(edit_mask, (h, w), "edit_mask") if edit_mask is not None else np.ones((h, w), dtype=bool)
    box_filtered = int(boxes is not None)
    if boxes is not None:
        perm_full = perm_full & _ror_boxes_mask(boxes, h, w)
    prot_full = _uot_as_mask(protect_mask, (h, w), "protect_mask") if protect_mask is not None else None
    if prot_full is not None:
        perm_full = perm_full & ~prot_full

    def _empty_result(fp_px=0, prot_px=0):
        return {
            "revision": REFINE_OVERLAY_RESIDUE_REVISION,
            "pixels": base.copy(),
            "measurements": {
                "footprintPixels": int(fp_px),
                "residuePixelsFound": 0,
                "residuePixelsFixed": 0,
                "changedPixels": 0,
                "whiteBackdropCleanedPx": 0,
                "edgeGhostsFixedPx": 0,
                "panelResidueFixedPx": 0,
                "shadowPixelsCorrected": 0,
                "panelsRefined": 0,
                "protectedEdgePixels": int(prot_px),
                "maxDeltaBefore": 0.0,
                "maxDeltaAfter": 0.0,
                "p95DeltaBefore": 0.0,
                "p95DeltaAfter": 0.0,
                "meanDeltaBefore": 0.0,
                "meanDeltaAfter": 0.0,
                "boxFiltered": int(box_filtered),
            },
        }

    # Crop all work to the active overlay/permission bounding box + margin so peak RAM stays well under the 512 MiB cap.
    crop = _uot_mask_crop(ov_full & perm_full, 96)
    if crop is None:
        return _empty_result()
    cy0, cy1 = crop[0].start, crop[0].stop
    cx0, cx1 = crop[1].start, crop[1].stop

    src_c = src[cy0:cy1, cx0:cx1, :3]
    base_c = base[cy0:cy1, cx0:cx1, :3].astype(np.float32)
    ov_c = ov_full[cy0:cy1, cx0:cx1]
    perm_c = perm_full[cy0:cy1, cx0:cx1]
    ch_h, ch_w, _ = base_c.shape

    stroke_seed, stroke_fringe, fits = _uot_source_strokes(src, ov_full, crop, overlay_color, _measured_evidence)
    if int(stroke_fringe.sum()) < 4:
        return _empty_result()

    src_f = src_c.astype(np.float32)
    est = _uot_cached_fit(fits, "without_shadow", lambda: _uot_estimate_overlay(
        src_f, stroke_seed, stroke_fringe, min(h, w),
    )) if int(stroke_seed.sum()) >= 16 else None
    stroke_raw = stroke_fringe.copy()
    if est is not None:
        overlay_o = est["overlay"]
        d_o = overlay_o - overlay_o.mean()
        d_o2 = np.float32(max(float((d_o * d_o).sum()), 1.0))
        near_f = ndimage.binary_dilation(stroke_fringe, iterations=2) & (~stroke_fringe) & ov_c
        if np.any(near_f):
            nf_rgb = src_f[near_f]
            nf_dc = nf_rgb - nf_rgb.mean(axis=-1, keepdims=True)
            ac = (nf_dc * d_o).sum(axis=-1) / d_o2
            stroke_raw[near_f] = ac > np.float32(0.08)
            del nf_rgb, nf_dc, ac
        del near_f

    footprint = ndimage.binary_dilation(stroke_raw, iterations=aa)
    luma_base = _uot_luma(base_c)
    allowed = footprint & ov_c & perm_c
    if from_measured_unmix:
        # An unchanged collar needs visible ink or separately fitted shadow evidence before refinement.
        clean_white = (src_c.min(axis=-1) == 255) & (base_c.min(axis=-1) == 255)
        allowed &= ~clean_white & (stroke_fringe | np.any(base_c != src_c, axis=-1))

    # Reuse unmix_overlay_text's plate detector on unmixed source luma so crisp small stickers/labels stay untouched.
    if est is not None:
        inv_s = np.float32(1.0 / max(1.0 - float(est["alpha"]), 0.12))
        unmix_luma = luma_base.copy()
        deep = ndimage.binary_erosion(stroke_seed, iterations=2)
        if np.any(deep):
            u_rgb = np.clip((src_f[deep] - np.float32(est["alpha"]) * est["overlay"]) * inv_s, np.float32(0.0), np.float32(255.0))
            unmix_luma[deep] = _uot_luma(u_rgb)
            del u_rgb
        del deep
    else:
        unmix_luma = luma_base
    det_plates, _, _, _ = _uot_detect_plates(unmix_luma, stroke_seed, stroke_fringe, cx0, cy0)
    del unmix_luma
    plate_guard = ndimage.binary_dilation(det_plates, iterations=2)
    if from_measured_unmix:
        plate_guard |= clean_white
    del det_plates
    if prot_full is not None:
        plate_guard |= ndimage.binary_dilation(prot_full[cy0:cy1, cx0:cx1], iterations=2)

    stroke_rim = allowed & (~ndimage.binary_erosion(stroke_seed, iterations=max(3, aa)))
    work = base_c.copy()
    shadow_write = np.zeros_like(allowed)
    source_luma = _uot_luma(src_f)
    shadow_crop, shadow_fit = _ror_shadow_fit_in_crop(
        src, ov_full, crop, source_luma, stroke_fringe, overlay_color,
        directional=from_measured_unmix, evidence=_measured_evidence,
    )
    shadow_footprint = None
    if shadow_fit is not None:
        shadow_footprint = shadow_fit[0] >= 0.015
        original = source_luma[shadow_crop]
        current = luma_base[shadow_crop]
        support, gain = _uot_shadow_recovery(original, stroke_fringe[shadow_crop], shadow_fit)
        remaining = np.minimum(gain, original + gain - current)
        fix_shadow = support & ov_c[shadow_crop] & perm_c[shadow_crop] & ~plate_guard[shadow_crop]
        fix_shadow &= (remaining >= 2.0) & (current >= original - 3)
        work[shadow_crop][fix_shadow] = _uot_lift_shadow(
            base_c[shadow_crop][fix_shadow], current[fix_shadow], remaining[fix_shadow]
        )
        shadow_write[shadow_crop] = fix_shadow
        del original, current, support, gain, remaining, fix_shadow
    del shadow_fit, source_luma
    write_mask = allowed | shadow_write
    if not np.any(write_mask):
        return _empty_result()
    shadow_px = int(shadow_write.sum())
    white_found = 0
    white_fixed = 0

    # The original luminance protects existing edges while directional samples
    # can still repair speckles alongside rails and breaks unsupported by the source.
    edge_region = (ndimage.maximum_filter(luma_base, size=5) - ndimage.minimum_filter(luma_base, size=5)) > 20
    if from_measured_unmix:
        # Before shadow lifting, protect bevels that still have coherent contrast after direct inversion.
        recovered_edges = _uot_persistent_edges(luma_base, along=21, contrast=14)
        if shadow_footprint is not None:
            # A long glyph edge can leave a straight shadow. Require continuity
            # farther along the candidate before protecting it from smoothing.
            longer = _uot_persistent_edges(luma_base, along=41, contrast=14)
            recovered_edges[shadow_crop] &= ~shadow_footprint | longer[shadow_crop]
            del longer
        edge_region &= ~recovered_edges
    deltas_before_list, deltas_after_list = _uot_clean_recovered_traces(work, src_c, allowed & edge_region, plate_guard)
    edge_ghosts_found = edge_ghosts_fixed = sum(delta.size for delta in deltas_before_list)
    del edge_region

    # Use the silhouette to separate exterior white from the antialiased product edge.
    luma_w = _uot_luma(work)
    chroma_w = np.abs(work - work.mean(axis=-1, keepdims=True)).max(axis=-1)
    ext_white = np.zeros((ch_h, ch_w), dtype=bool)
    sil_lines = []
    bg_rgb = np.full(3, 255.0, dtype=np.float32)
    clean_prod = None
    max_whisker_px = max(36, 5 * aa + 16)
    if clean_white_backdrop and _uot_has_studio_white_border(src_c, footprint):
        # The letter rim misses a cast shadow projecting out onto the white field.
        # Search its collar for backdrop only; the metal-side pass keeps the narrower mask.
        backdrop_search = allowed
        if shadow_footprint is not None:
            shadow_collar = ndimage.binary_dilation(stroke_raw, iterations=20)
            shadow_collar[shadow_crop] |= shadow_footprint
            backdrop_search = (allowed | shadow_collar) & ov_c & perm_c
        sil_lines, bg_rgb, clean_prod = _ror_detect_straight_silhouettes(src_f, stroke_raw, backdrop_search, ov_c)
        near_white = (luma_w > np.float32(236.0)) & (chroma_w < np.float32(14.0))
        bw_lbl, _ = ndimage.label(near_white)
        b_ids = set(np.unique(np.concatenate([bw_lbl[0, :], bw_lbl[-1, :], bw_lbl[:, 0], bw_lbl[:, -1]]))) - {0}
        ext_white = np.isin(bw_lbl, list(b_ids)) if b_ids else np.zeros((ch_h, ch_w), dtype=bool)
        del near_white, bw_lbl
        ext_closed = ndimage.binary_closing(ext_white, iterations=3)
        speck_in_white = ext_closed & (~ext_white) & allowed & (~plate_guard) & (luma_w > np.float32(165.0))
        ext_white = ext_white | speck_in_white
        del ext_closed, speck_in_white
        snap_white = allowed & ext_white & ~plate_guard
        for line in sil_lines:
            snap_white |= _ror_silhouette_backdrop_mask(line, backdrop_search, plate_guard, clean_prod, max_whisker_px)
        ext_white |= snap_white
        write_mask |= snap_white
        if np.any(snap_white):
            w_err = np.abs(bg_rgb[None, :] - work[snap_white]).max(axis=-1)
            w_res = w_err > np.float32(1.5)
            white_found = int(w_res.sum())
            if white_found > 0:
                deltas_before_list.append(w_err[w_res])
                work[snap_white] = bg_rgb
                deltas_after_list.append(np.zeros(white_found, dtype=np.float32))
                white_fixed = white_found
            del w_err, w_res
        del snap_white
    del chroma_w, luma_w

    # Stage 3: Structural-edge guard (reusing unmix_overlay_text's >26 range guard across R/G/B and R-B chroma)
    # kept uniform across interior and rim so 5-15 level crisp ghost outlines are cleaned while real seams/rivets stay sharp.
    edge_range5 = np.zeros((ch_h, ch_w), dtype=np.float32)
    for ch in range(3):
        cm = ndimage.median_filter(work[..., ch], size=3)
        r5 = ndimage.maximum_filter(cm, size=5) - ndimage.minimum_filter(cm, size=5)
        np.maximum(edge_range5, r5, out=edge_range5)
        del cm, r5
    rb = ndimage.median_filter(work[..., 0] - work[..., 2], size=3)
    rb_range5 = ndimage.maximum_filter(rb, size=5) - ndimage.minimum_filter(rb, size=5)
    del rb

    struct_core = (edge_range5 > np.float32(26.0)) | (rb_range5 > np.float32(26.0))
    # A 2D median erases one-pixel seams before the surface fit sees them.
    # Pool along each line first so only contrast persistent along a seam guards it.
    persistent = _uot_persistent_edges(luma_base)
    if shadow_footprint is not None:
        # Short horizontal sections of a letter cast shadow can survive the first pass as seam-like dashes.
        longer = _uot_persistent_edges(luma_base, along=29)
        np.copyto(persistent[shadow_crop], longer[shadow_crop], where=shadow_footprint)
        del longer
    struct_core |= persistent
    if from_measured_unmix:
        struct_core |= recovered_edges
        del recovered_edges
    del persistent
    del edge_range5, rb_range5
    struct_guard = ndimage.binary_dilation(struct_core, iterations=1) | plate_guard | ext_white
    del struct_core
    protected_edge_px = int((allowed & struct_guard & (~ext_white)).sum())
    sur_exclude = ndimage.binary_dilation(struct_guard, iterations=1)

    surface_ok = ~struct_guard
    near_allowed = ndimage.binary_dilation(allowed, iterations=40)
    comp_lbl, _ = ndimage.label(surface_ok & (allowed | near_allowed))
    del surface_ok, near_allowed, struct_guard, ext_white

    out_c = work.copy()
    panels_refined = 0
    panel_found = 0
    panel_fixed = 0

    for cid, sl in enumerate(ndimage.find_objects(comp_lbl), 1):
        if sl is None:
            continue
        comp = comp_lbl[sl] == cid
        inp = comp & allowed[sl]
        sur = comp & (~footprint[sl]) & (~sur_exclude[sl])
        if int(sur.sum()) < 24:
            sur = comp & (~footprint[sl])
        in_cnt = int(inp.sum())
        sur_cnt = int(sur.sum())
        if in_cnt < 12 or sur_cnt < 24:
            continue

        rgb_s = work[sl]
        sh, sw = comp.shape
        ym, xm = sh * 0.5, sw * 0.5
        sy, sx = np.where(sur)
        yn = (sy.astype(np.float64) - ym) / max(sh, 1)
        xn = (sx.astype(np.float64) - xm) / max(sw, 1)
        A = np.stack([np.ones_like(xn), xn, yn], axis=1)
        yy, xx = np.mgrid[0:sh, 0:sw]
        yn_g = (yy - ym) / max(sh, 1)
        xn_g = (xx - xm) / max(sw, 1)

        sur_luma = _uot_luma(rgb_s)[sur].astype(np.float64)
        inliers = np.ones(len(sur_luma), dtype=bool)
        for _ in range(2):
            c_l, _, _, _ = np.linalg.lstsq(A[inliers], sur_luma[inliers], rcond=None)
            res_l = np.abs(sur_luma - (A @ c_l))
            mad = float(np.median(res_l))
            keep = res_l <= max(mad * 3.0 + 1.5, 3.0)
            if int(keep.sum()) >= max(20, len(sur_luma) // 2):
                inliers = keep
        sur_std = float((sur_luma[inliers] - (A[inliers] @ c_l)).std())
        if sur_std > 14.0:
            continue

        sur_rb = (rgb_s[sur, 0] - rgb_s[sur, 2]).astype(np.float64)
        sur_chroma_std = float(sur_rb.std())
        sur_inlier_mask = np.zeros((sh, sw), dtype=bool)
        sur_inlier_mask[sy[inliers], sx[inliers]] = True
        use_global_plane = (sur_std <= 5.5) and (sur_chroma_std <= 4.0)

        S = np.empty_like(rgb_s)
        n_iter = min(65, max(20, int(math.sqrt(in_cnt))))
        if use_global_plane:
            sur_f = sur_inlier_mask.astype(np.float32)
            valid_m = sur_inlier_mask | inp
            for ch in range(3):
                vals = rgb_s[sur, ch].astype(np.float64)
                coef, _, _, _ = np.linalg.lstsq(A[inliers], vals[inliers], rcond=None)
                plane = (coef[0] + coef[1] * xn_g + coef[2] * yn_g).astype(np.float32)
                res_sur_num = ndimage.gaussian_filter((rgb_s[..., ch] - plane) * sur_f, sigma=np.float32(5.0))
                res_sur_den = ndimage.gaussian_filter(sur_f, sigma=np.float32(5.0))
                res_field = np.where(res_sur_den > np.float32(1e-3), res_sur_num / np.maximum(res_sur_den, np.float32(1e-3)), np.float32(0.0)).astype(np.float32)
                res_h = _ror_harmonic_fill(res_field, sur_inlier_mask, valid_m, n_iter)
                S[..., ch] = np.clip(plane + np.clip(res_h, np.float32(-25.0), np.float32(25.0)), np.float32(0.0), np.float32(255.0))
            if shadow_footprint is not None:
                # With shadow-covered samples excluded, a narrow clean strip can fit luma well but
                # extrapolate each RGB channel differently. Bound its chroma by the clean strip.
                donors = rgb_s[sur_inlier_mask]
                donor_chroma = donors - _uot_luma(donors)[:, None]
                lo, hi = np.percentile(donor_chroma, [2, 98], axis=0).astype(np.float32)
                expected_luma = _uot_luma(S)
                expected_chroma = S - expected_luma[..., None]
                unsupported_chroma = inp & np.any((expected_chroma < lo - 4) | (expected_chroma > hi + 4), axis=-1)
                chroma = np.clip(expected_chroma[unsupported_chroma], lo - 4, hi + 4)
                S[unsupported_chroma] = np.clip(expected_luma[unsupported_chroma, None] + chroma - _uot_luma(chroma)[:, None], 0, 255)
                del donors, donor_chroma, lo, hi, expected_luma, expected_chroma, unsupported_chroma, chroma
        else:
            # Multi-tone or shaded component: interpolate purely locally from clean surround with zero cross-panel plane bias.
            sur_f = sur.astype(np.float32)
            valid_m = sur | inp
            for ch in range(3):
                sm_num = ndimage.gaussian_filter(rgb_s[..., ch] * sur_f, sigma=np.float32(3.0))
                sm_den = ndimage.gaussian_filter(sur_f, sigma=np.float32(3.0))
                sm_field = np.where(sm_den > np.float32(1e-3), sm_num / np.maximum(sm_den, np.float32(1e-3)), rgb_s[..., ch]).astype(np.float32)
                S[..., ch] = np.clip(_ror_harmonic_fill(sm_field, sur, valid_m, n_iter), np.float32(0.0), np.float32(255.0))

        # Low-pass at sigma=1.8 averages out independent fine grain while keeping 2-5 px ghost outlines clearly visible.
        stat_sur = sur_inlier_mask if use_global_plane else sur
        valid_f = (stat_sur | inp).astype(np.float32)
        den_lp = ndimage.gaussian_filter(valid_f, sigma=np.float32(1.8))
        den_lp_safe = np.maximum(den_lp, np.float32(1e-3))
        base_lp = np.empty_like(rgb_s)
        for ch in range(3):
            base_lp[..., ch] = ndimage.gaussian_filter(rgb_s[..., ch] * valid_f, sigma=np.float32(1.8)) / den_lp_safe
        hf = rgb_s - base_lp
        hf_luma = _uot_luma(hf)
        sur_hf_std = float(np.std(hf_luma[stat_sur]))
        in_hf_std = float(np.std(hf_luma[inp]))
        sur_lp_std = float(np.std(_uot_luma(base_lp - S)[stat_sur]))
        sur_c_off = rgb_s[stat_sur] - _uot_luma(rgb_s)[stat_sur, None]
        sur_c_std = float(np.std(sur_c_off))

        drift_before = np.abs(base_lp - S).max(axis=-1)
        hf_excess_before = np.maximum(np.float32(0.0), np.abs(hf).max(axis=-1) - np.float32(max(2.5, 2.5 * sur_hf_std)))
        chroma_before = np.abs((rgb_s - _uot_luma(rgb_s)[..., None]) - (S - _uot_luma(S)[..., None])).max(axis=-1)
        chroma_excess_before = np.maximum(np.float32(0.0), chroma_before - np.float32(max(2.0, 2.5 * sur_c_std)))
        delta_before = np.maximum(drift_before, np.maximum(hf_excess_before, chroma_excess_before))
        res_thresh = np.float32(max(1.8, 2.4 * sur_lp_std))
        res_mask = inp & (delta_before > res_thresh)
        res_cnt = int(res_mask.sum())
        if res_cnt == 0:
            continue

        rim_s = stroke_rim[sl] & inp
        core_s = inp & (~rim_s)
        hf_scale = min(1.0, sur_hf_std / max(in_hf_std, 1e-3)) if in_hf_std > sur_hf_std * 1.15 else 1.0
        hf_out = hf * np.float32(hf_scale)

        hf_cap = np.float32(max(1.2, 2.0 * sur_hf_std))
        hf_clamped = np.sign(hf_out) * np.minimum(np.abs(hf_out), hf_cap)
        hf_rim_final = hf_clamped * np.float32(0.2) if sur_hf_std < 0.8 else hf_clamped

        core_cap = np.float32(max(2.5, 3.0 * sur_hf_std + 1.0))
        hf_core_final = np.sign(hf_out) * np.minimum(np.abs(hf_out), core_cap)
        if sur_hf_std < 0.5:
            hf_core_final = hf_core_final * np.float32(0.25)
        if sur_c_std < 2.0:
            hf_core_final = _uot_luma(hf_core_final)[..., None] * np.float32(0.85) + hf_core_final * np.float32(0.15)
            hf_rim_final = _uot_luma(hf_rim_final)[..., None] * np.float32(0.85) + hf_rim_final * np.float32(0.15)

        recon = S.copy()
        recon[core_s] = S[core_s] + hf_core_final[core_s]
        recon[rim_s] = S[rim_s] + hf_rim_final[rim_s]

        # Smooth compatibility weight prevents overwriting an unguarded distinct material while fixing 5-35 level ghosts.
        w_compat = np.clip((np.float32(44.0) - drift_before) / np.float32(14.0), np.float32(0.0), np.float32(1.0))
        res_grow = ndimage.binary_dilation(res_mask, iterations=3) & inp
        w_res = np.clip(ndimage.gaussian_filter(res_grow.astype(np.float32), sigma=np.float32(1.2)) * np.float32(1.4), np.float32(0.0), np.float32(1.0))
        w_res = np.where(res_mask, np.float32(1.0), w_res)
        dist_in = ndimage.distance_transform_edt(allowed[sl]).astype(np.float32)
        w_edge = np.clip(dist_in / np.float32(1.2), np.float32(0.0), np.float32(1.0))
        w = (w_res * w_edge * w_compat)[inp, None]
        out_s = out_c[sl]
        out_s[inp] = np.clip(out_s[inp] * (np.float32(1.0) - w) + recon[inp] * w, np.float32(0.0), np.float32(255.0))
        out_c[sl] = out_s

        # Re-measure local surface delta on the exact same residue pixels after refinement.
        after_lp = np.empty_like(out_s)
        for ch in range(3):
            after_lp[..., ch] = ndimage.gaussian_filter(out_s[..., ch] * valid_f, sigma=np.float32(1.8)) / den_lp_safe
        hf_a = out_s - after_lp
        drift_after = np.abs(after_lp - S).max(axis=-1)
        hf_excess_after = np.maximum(np.float32(0.0), np.abs(hf_a).max(axis=-1) - np.float32(max(2.5, 2.5 * sur_hf_std)))
        chroma_after = np.abs((out_s - _uot_luma(out_s)[..., None]) - (S - _uot_luma(S)[..., None])).max(axis=-1)
        chroma_excess_after = np.maximum(np.float32(0.0), chroma_after - np.float32(max(2.0, 2.5 * sur_c_std)))
        delta_after = np.maximum(drift_after, np.maximum(hf_excess_after, chroma_excess_after))

        panel_found += res_cnt
        panel_fixed += int(((delta_after[res_mask] <= res_thresh) | (delta_after[res_mask] <= delta_before[res_mask] * np.float32(0.7))).sum())
        deltas_before_list.append(delta_before[res_mask])
        deltas_after_list.append(delta_after[res_mask])
        panels_refined += 1

    del comp_lbl, sur_exclude, work, base_c
    if sil_lines and clean_prod is not None:
        sil_fixed, sil_db, sil_da = _ror_finalize_straight_silhouettes(
            out_c, src_f, sil_lines, bg_rgb, allowed, footprint, plate_guard, clean_prod, max_whisker_px
        )
        edge_ghosts_found += sil_fixed
        edge_ghosts_fixed += sil_fixed
        deltas_before_list.extend(sil_db)
        deltas_after_list.extend(sil_da)
    if from_measured_unmix and fitted_ink is not None:
        # These pixels already have colour and permission evidence. Structural
        # guards still protect their luminance and all explicitly protected pixels.
        correction = _ror_reduce_residual_ink(out_c, src_c, stroke_raw, ov_c & perm_c, fitted_ink, write_mask)
        if correction is not None:
            before, after = correction
            edge_ghosts_found += before.size
            edge_ghosts_fixed += int(np.count_nonzero(after < 40))
            deltas_before_list.append(before)
            deltas_after_list.append(np.abs(after))
    del src_f, plate_guard, clean_prod
    out_u8 = np.round(np.clip(out_c, np.float32(0.0), np.float32(255.0))).astype(np.uint8)
    del out_c

    out = base.copy()
    out_crop = out[cy0:cy1, cx0:cx1, :3]
    out_crop[write_mask] = out_u8[write_mask]
    out[cy0:cy1, cx0:cx1, :3] = out_crop
    out[..., 3] = base[..., 3]
    changed_px = int(np.any(out[cy0:cy1, cx0:cx1, :3] != base[cy0:cy1, cx0:cx1, :3], axis=-1).sum())

    if any(delta.size for delta in deltas_before_list):
        db = np.concatenate(deltas_before_list)
        da = np.concatenate(deltas_after_list)
        max_b, max_a = float(db.max()), float(da.max())
        p95_b, p95_a = float(np.percentile(db, 95)), float(np.percentile(da, 95))
        mean_b, mean_a = float(db.mean()), float(da.mean())
    else:
        max_b = max_a = p95_b = p95_a = mean_b = mean_a = 0.0

    return {
        "revision": REFINE_OVERLAY_RESIDUE_REVISION,
        "pixels": out,
        "measurements": {
            "footprintPixels": int(write_mask.sum()),
            "residuePixelsFound": int(edge_ghosts_found + white_found + panel_found + shadow_px),
            "residuePixelsFixed": int(edge_ghosts_fixed + white_fixed + panel_fixed + shadow_px),
            "changedPixels": int(changed_px),
            "whiteBackdropCleanedPx": int(white_fixed),
            "edgeGhostsFixedPx": int(edge_ghosts_fixed),
            "panelResidueFixedPx": int(panel_fixed),
            "shadowPixelsCorrected": shadow_px,
            "panelsRefined": int(panels_refined),
            "protectedEdgePixels": int(protected_edge_px),
            "maxDeltaBefore": round(max_b, 2),
            "maxDeltaAfter": round(max_a, 2),
            "p95DeltaBefore": round(p95_b, 2),
            "p95DeltaAfter": round(p95_a, 2),
            "meanDeltaBefore": round(mean_b, 2),
            "meanDeltaAfter": round(mean_a, 2),
            "boxFiltered": int(box_filtered),
        },
    }


def _uot_recover_novel_translucent_overlay(source, mask):
    """Recover a translucent overlay missed by Lab auto-detection using exterior-novel pixels and two-sided flanks."""
    rgb_u8 = source[..., :3]
    rgb = rgb_u8.astype(np.float32)
    h, w = mask.shape
    ext = ~mask
    if not ext.any() or int(mask.sum()) < 64:
        return None
    ext_ring = ndimage.binary_dilation(mask, iterations=24) & ext
    ext_rgb = np.unique(rgb_u8[ext_ring if ext_ring.any() else ext], axis=0)
    dist_ext, _ = spatial.cKDTree(ext_rgb).query(rgb_u8[mask], p=np.inf)
    novel = np.zeros(mask.shape, dtype=bool)
    novel[mask] = dist_ext >= 12
    if int(novel.sum()) < 48:
        return None
    core = ndimage.binary_erosion(novel, iterations=2)
    if int(core.sum()) < 32:
        core = ndimage.binary_erosion(novel, iterations=1)
    fit_pts = core if int(core.sum()) >= 32 else novel
    ny, nx = np.nonzero(fit_pts)
    stride = max(1, len(ny) // 4000)
    ny, nx = ny[::stride], nx[::stride]

    us, cs = [], []
    clean_flank = ~ndimage.binary_dilation(novel, iterations=3)
    for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):
        for d in (8, 14, 22, 32, 44):
            y1, x1 = ny - dy * d, nx - dx * d
            y2, x2 = ny + dy * d, nx + dx * d
            ok = (y1 >= 0) & (y1 < h) & (x1 >= 0) & (x1 < w) & (y2 >= 0) & (y2 < h) & (x2 >= 0) & (x2 < w)
            idx = np.flatnonzero(ok)
            if not idx.size:
                continue
            idx = idx[clean_flank[y1[idx], x1[idx]] & clean_flank[y2[idx], x2[idx]]]
            if not idx.size:
                continue
            p1, p2, pc = rgb[y1[idx], x1[idx]], rgb[y2[idx], x2[idx]], rgb[ny[idx], nx[idx]]
            agree = np.max(np.abs(p1 - p2), axis=1) <= 14
            if agree.any():
                u_mid = 0.5 * (p1[agree] + p2[agree])
                valid = np.max(np.abs(pc[agree] - u_mid), axis=1) >= 12
                if valid.any():
                    us.append(u_mid[valid])
                    cs.append(pc[agree][valid])
    if not us:
        return None
    u_all, c_all = np.concatenate(us), np.concatenate(cs)
    if len(u_all) < 32:
        return None
    keep = np.ones(len(u_all), dtype=bool)
    alpha, ink_o = 0.0, np.zeros(3, dtype=np.float32)
    for it in range(6):
        ui, ci = u_all[keep], c_all[keep]
        if len(ui) < 32:
            return None
        um, cm = ui.mean(axis=0), ci.mean(axis=0)
        du, dc = ui - um, ci - cm
        denom = float((du * du).sum())
        if denom < 1.0:
            return None
        slope = float(np.clip((du * dc).sum() / denom, 0.05, 0.95))
        alpha = 1.0 - slope
        ink_o = np.clip((cm - slope * um) / max(alpha, 1e-4), 0.0, 255.0)
        err = np.abs(c_all - ((1.0 - alpha) * u_all + alpha * ink_o)).mean(axis=1)
        nxt = err <= max(4.0, 12.0 - 1.5 * it)
        if int(nxt.sum()) < 32:
            return None
        if np.array_equal(keep, nxt):
            break
        keep = nxt
    inl = err <= 4.0
    if int(inl.sum()) < 32 or not (0.15 <= alpha <= 0.85):
        return None
    lo, hi = np.percentile(u_all[inl], (2, 98), axis=0)
    span = float((hi - lo).max())
    mae = float(err[inl].mean())
    med_shift = float(np.median(np.max(np.abs(c_all[inl] - u_all[inl]), axis=1)))
    if span < 35.0 or mae > 3.0 or med_shift < 14.0:
        return None

    # Respect unmix's refusal when Lab auto-detection already targeted this same overlay hue
    # (for example, when a same-colour product part inside the mask contaminated the fit).
    L, a_ch, b_ch = _uot_rgb_to_lab_u8(rgb_u8)
    auto_seed, _ = _uot_detect_strokes(L, a_ch, b_ch, mask, "auto")
    col_u8 = np.clip(np.rint(ink_o), 0, 255).astype(np.uint8).reshape(1, 1, 3)
    _, oa, ob = _uot_rgb_to_lab_u8(col_u8)
    o_a, o_b = float(oa[0, 0]), float(ob[0, 0])
    o_c = float(np.hypot(o_a, o_b))
    if o_c >= 24.0 and int(auto_seed.sum()) >= 64:
        s_a, s_b = float(np.median(a_ch[auto_seed])), float(np.median(b_ch[auto_seed]))
        s_c = float(np.hypot(s_a, s_b))
        if s_c >= 20.0 and (s_a * o_a + s_b * o_b) / (s_c * o_c) >= 0.85:
            return None

    low_chroma = o_c < 24.0
    t_cap = min(0.85, max(alpha, alpha * 1.18))

    def estimate_t(u_ref, c_obs, *, sep_min=32.0, t_frac=0.14, perp_frac=0.18, perp_cap=None):
        ou = ink_o[None, :] - u_ref
        cu = c_obs - u_ref
        ou2 = np.sum(ou * ou, axis=1)
        norm = np.sqrt(ou2)
        sep = ou2 >= sep_min ** 2
        t_clip = np.clip(np.sum(cu * ou, axis=1) / np.maximum(ou2, 1.0), 0.0, t_cap)
        perp = np.max(np.abs(c_obs - (u_ref + t_clip[:, None] * ou)), axis=1)
        tol = np.maximum(8.5, perp_frac * norm)
        if perp_cap is not None:
            tol = np.minimum(perp_cap, tol)
        valid_t = sep & (t_clip >= t_frac * alpha) & (perp <= tol)
        return np.where(valid_t, t_clip, np.float32(0.0))

    def flank_u(pts_y, pts_x, exclude, mdiff=18.0):
        best_u = np.zeros((len(pts_y), 3), dtype=np.float32)
        best_sc = np.full(len(pts_y), 1e9, dtype=np.float32)
        for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):
            for d in (6, 12, 18, 26, 36, 48):
                y1, x1 = pts_y - dy * d, pts_x - dx * d
                y2, x2 = pts_y + dy * d, pts_x + dx * d
                ok = (y1 >= 0) & (y1 < h) & (x1 >= 0) & (x1 < w) & (y2 >= 0) & (y2 < h) & (x2 >= 0) & (x2 < w)
                idx = np.flatnonzero(ok)
                if not idx.size:
                    continue
                idx = idx[~exclude[y1[idx], x1[idx]] & ~exclude[y2[idx], x2[idx]]]
                if not idx.size:
                    continue
                p1, p2 = rgb[y1[idx], x1[idx]], rgb[y2[idx], x2[idx]]
                df = np.max(np.abs(p1 - p2), axis=1)
                good = df <= mdiff
                if not good.any():
                    continue
                gidx = idx[good]
                sc = df[good] + 0.2 * d
                better = sc < best_sc[gidx]
                if better.any():
                    bidx = gidx[better]
                    best_sc[bidx] = sc[better]
                    best_u[bidx] = 0.5 * (p1[good][better] + p2[good][better])
        return best_u, best_sc < 1e8

    my, mx = np.nonzero(mask)
    u1, ok1 = flank_u(my, mx, novel, mdiff=18.0 if low_chroma else 16.0)
    t_map = np.zeros(mask.shape, dtype=np.float32)
    r1 = np.flatnonzero(ok1)
    p_cap = None if low_chroma else 16.0
    if r1.size:
        t_map[my[r1], mx[r1]] = estimate_t(
            u1[r1], rgb[my[r1], mx[r1]], sep_min=32.0, perp_frac=0.20 if low_chroma else 0.15, perp_cap=p_cap,
        )

    novel_anchor = novel & (t_map >= 0.25 * alpha)
    lbl_n, _ = ndimage.label(novel_anchor)
    clean_anchor = np.zeros(mask.shape, dtype=bool)
    for cid, sl in enumerate(ndimage.find_objects(lbl_n), 1):
        if sl is None:
            continue
        comp = lbl_n[sl] == cid
        if int(comp.sum()) >= 8:
            clean_anchor[sl] |= comp
    if not clean_anchor.any():
        return None

    def pick_seeds(tm):
        lbl_s, _ = ndimage.label(((tm >= 0.25 * alpha) | clean_anchor) & mask)
        cs_m = np.zeros(mask.shape, dtype=bool)
        for cid, sl in enumerate(ndimage.find_objects(lbl_s), 1):
            if sl is None:
                continue
            comp = lbl_s[sl] == cid
            n_c = int(comp.sum())
            if n_c >= 16 and (np.any(comp & clean_anchor[sl]) or (
                low_chroma and n_c >= 64 and float(np.percentile(tm[sl][comp], 75)) >= 0.45 * alpha
            )):
                cs_m[sl] |= comp
        return cs_m

    clean_seed = pick_seeds(t_map)
    if not clean_seed.any():
        return None
    for _ in range(2):
        grow = ndimage.binary_dilation(clean_seed, iterations=12 if low_chroma else 6) & mask
        gy, gx = np.nonzero(grow)
        ug, okg = flank_u(gy, gx, clean_seed, mdiff=26.0 if low_chroma else 16.0)
        rg = np.flatnonzero(okg)
        if rg.size:
            t_map[gy[rg], gx[rg]] = np.maximum(
                t_map[gy[rg], gx[rg]],
                estimate_t(ug[rg], rgb[gy[rg], gx[rg]], sep_min=32.0, perp_frac=0.20 if low_chroma else 0.15, perp_cap=p_cap),
            )
        clean_bg = ~ndimage.binary_dilation(clean_seed, iterations=3)
        if clean_bg.any():
            dist_bg, nearest = ndimage.distance_transform_edt(~clean_bg, return_indices=True)
            fp_zone = grow if low_chroma else ((ndimage.binary_closing(clean_seed, iterations=2) | ndimage.binary_fill_holes(clean_seed)) & mask)
            fp = fp_zone & (t_map == 0) & (dist_bg <= 36)
            if fp.any():
                fy, fx = np.nonzero(fp)
                t_map[fy, fx] = estimate_t(
                    rgb[nearest[0, fy, fx], nearest[1, fy, fx]], rgb[fy, fx],
                    sep_min=36.0, t_frac=0.24 if low_chroma else 0.25, perp_frac=0.20 if low_chroma else 0.14, perp_cap=p_cap,
                )
        clean_seed = pick_seeds(t_map)

    lbl_f, _ = ndimage.label((t_map >= 0.14 * alpha) & mask)
    w_mask = np.zeros(mask.shape, dtype=bool)
    for cid, sl in enumerate(ndimage.find_objects(lbl_f), 1):
        if sl is None:
            continue
        comp = lbl_f[sl] == cid
        if int(comp.sum()) >= 16 and np.any(comp & clean_seed[sl]):
            w_mask[sl] |= comp
    if not w_mask.any():
        return None
    out = source.copy()
    t_w = t_map[w_mask]
    rec = (rgb[w_mask] - t_w[:, None] * ink_o[None, :]) / np.maximum(1.0 - t_w[:, None], 0.12)
    out[w_mask, :3] = np.clip(np.rint(rec), 0, 255).astype(np.uint8)
    return out, {
        "isTranslucent": 1,
        "overlayAlpha": round(float(alpha), 4),
        "overlayR": round(float(ink_o[0]), 2),
        "overlayG": round(float(ink_o[1]), 2),
        "overlayB": round(float(ink_o[2]), 2),
        "fitMae": round(mae, 2),
        "samplePairs": int(inl.sum()),
        "pairedSurfaceSpan": round(span, 2),
        "changedPixels": int(w_mask.sum()),
    }


def recover_refused_overlay(source, mask, *, _measured_evidence=None):
    """Try the boundary fit and seam-safe refinement after measured removal refuses the established fit."""
    unmixed = unmix_overlay_text(source, mask, mode="auto", edit_mask=mask,
                                 report_opacity_evidence=True, allow_boundary_recovery=True,
                                 _measured_evidence=_measured_evidence, _require_measured_fit=True)
    fit = unmixed["measurements"]
    fit_limit = 3.5 if fit.get("boundaryFit") else 3.0
    if not (fit["isTranslucent"] and fit["samplePairs"] >= 12 and fit.get("pairedSurfaceSpan", 0) >= 25
            and fit["fitMae"] <= fit_limit and fit["changedPixels"] > 0):
        return _uot_recover_novel_translucent_overlay(source, mask)
    ink = np.array([fit["overlayR"], fit["overlayG"], fit["overlayB"]], dtype=np.float32)
    recovered = refine_overlay_residue(unmixed["pixels"], source, mask, edit_mask=mask,
                                       clean_white_backdrop=True, from_measured_unmix=True, fitted_ink=ink,
                                       _measured_evidence=_measured_evidence)["pixels"]
    return recovered, fit
