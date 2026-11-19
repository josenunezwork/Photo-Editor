import math
import numpy as np
from scipy import ndimage

UNMIX_OVERLAY_TEXT_REVISION = "unmix-overlay-text-v1"
_UOT_MAX_PIXELS = 4194304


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
    return np.asarray(arr, dtype=np.float64) >= 0.5


def _uot_rgb_to_lab(rgb_u8_or_f):
    s = np.clip(np.asarray(rgb_u8_or_f, dtype=np.float64) / 255.0, 0.0, 1.0)
    lin = np.where(s <= 0.04045, s / 12.92, ((s + 0.055) / 1.055) ** 2.4)
    x = (0.4124564 * lin[..., 0] + 0.3575761 * lin[..., 1] + 0.1804375 * lin[..., 2]) / 0.95047
    y = 0.2126729 * lin[..., 0] + 0.7151522 * lin[..., 1] + 0.0721750 * lin[..., 2]
    z = (0.0193339 * lin[..., 0] + 0.1191920 * lin[..., 1] + 0.9503041 * lin[..., 2]) / 1.08883
    t0 = 216.0 / 24389.0
    k = 24389.0 / 27.0
    fx = np.where(x > t0, np.cbrt(x), (k * x + 16.0) / 116.0)
    fy = np.where(y > t0, np.cbrt(y), (k * y + 16.0) / 116.0)
    fz = np.where(z > t0, np.cbrt(z), (k * z + 16.0) / 116.0)
    return 116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)


def _uot_luma(rgb):
    return 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]


def _uot_detect_strokes(L, a, b, overlay_mask, overlay_color):
    # Match the deterministic CIE Lab chroma thresholds used by the worker mask path when colour is named or auto-detected.
    if isinstance(overlay_color, str):
        name = overlay_color.strip().lower()
    else:
        name = "custom"
    if name == "auto":
        c_mag = np.hypot(a, b)
        in_m = overlay_mask & (L > 12.0) & (L < 95.0)
        if not np.any(in_m):
            return np.zeros_like(overlay_mask), np.zeros_like(overlay_mask)
        strong = in_m & (c_mag > 22.0)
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
            # Generic chromatic overlay aligned with the median chroma direction inside overlay_mask.
            norm = max(math.hypot(med_a, med_b), 1.0)
            proj = (a * med_a + b * med_b) / norm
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
        col = np.asarray(overlay_color, dtype=np.float64).reshape(3)
        tL, ta, tb = _uot_rgb_to_lab(col[None, None, :])
        tn = max(math.hypot(float(ta[0, 0]), float(tb[0, 0])), 1.0)
        proj = (a * float(ta[0, 0]) + b * float(tb[0, 0])) / tn
        seed = overlay_mask & (proj > 22.0) & (L > 14.0) & (L < 93.0)
        fringe = overlay_mask & (proj > 12.0) & (L > 10.0) & (L < 96.0)
    else:
        raise ValueError(f"unsupported overlay_color: {overlay_color}")
    return seed, fringe


def _uot_estimate_overlay(rgb, stroke_seed, stroke_fringe):
    # Pair eroded stroke interiors with nearby uniform clean backgrounds to fit C = (1 - a) * U + a * O.
    h, w, _ = rgb.shape
    erode_it = 4 if min(h, w) >= 400 else 2
    core = ndimage.binary_erosion(stroke_seed, iterations=erode_it)
    if int(core.sum()) < 24:
        core = ndimage.binary_erosion(stroke_seed, iterations=1)
    if int(core.sum()) < 16:
        core = stroke_seed
    clean_mask = ~ndimage.binary_dilation(stroke_fringe, iterations=5)
    ys, xs = np.where(core)
    if len(ys) < 16:
        return None
    step = max(1, len(ys) // 2400)
    win = 40 if min(h, w) >= 400 else 28
    pu, pc = [], []
    for y, x in zip(ys[::step], xs[::step]):
        # Require a locally uniform 7x7 stroke patch so small plates or printed text under the stroke never pair with an adjacent plain panel.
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
        # Relax clean patch uniformity slightly when plain areas are small or subtly textured.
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

    pu_arr = np.asarray(pu, dtype=np.float64)
    pc_arr = np.asarray(pc, dtype=np.float64)
    u_span = float((pu_arr.max(axis=0) - pu_arr.min(axis=0)).max())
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
        else:
            slope = 0.4
        alpha_core = 1.0 - slope
        overlay_o = np.clip((c_plain - slope * u_plain) / max(alpha_core, 1e-4), 0.0, 255.0)

    pred = (1.0 - alpha_core) * pu_arr + alpha_core * overlay_o[None, :]
    fit_mae = float(np.abs(pc_arr - pred).mean())
    is_translucent = 1 if (0.15 <= alpha_core <= 0.85 and fit_mae <= 8.5) else 0
    return {
        "alpha": alpha_core,
        "overlay": overlay_o,
        "fitMae": fit_mae,
        "pairs": len(pu_arr),
        "isTranslucent": is_translucent,
    }


def _uot_detect_plates(u_neutral, stroke_seed, stroke_fringe):
    # Locate small white/light nameplates and embossed/printed labels overlapped by the translucent strokes.
    h, w, _ = u_neutral.shape
    luma_u = _uot_luma(u_neutral)
    border_white = luma_u > 232.0
    bw_lbl, _ = ndimage.label(border_white)
    border_ids = set(np.unique(np.concatenate([bw_lbl[0, :], bw_lbl[-1, :], bw_lbl[:, 0], bw_lbl[:, -1]]))) - {0}
    ext_bg = np.isin(bw_lbl, list(border_ids)) if border_ids else np.zeros((h, w), dtype=bool)
    near_ext_bg = ndimage.binary_dilation(ext_bg, iterations=4)
    # Exclude the narrow 2 px stroke edge ring from bright-plate closing so JPEG ringing on metal cannot bridge into a white plate.
    stroke_edge = ndimage.binary_dilation(stroke_fringe, iterations=2) & ~ndimage.binary_erosion(stroke_seed, iterations=2)

    plate_mask = np.zeros((h, w), dtype=bool)
    boxes = []

    # Compact white or light nameplates/stickers (e.g. U.S. MAIL, 1P) containing dark printed ink.
    bright_px = (luma_u > 205.0) & ~near_ext_bg & ~stroke_edge
    bright_closed = ndimage.binary_closing(bright_px, iterations=3) & ~near_ext_bg
    bp_lbl, _ = ndimage.label(bright_closed)
    for cid, sl in enumerate(ndimage.find_objects(bp_lbl), 1):
        if sl is None:
            continue
        comp = bp_lbl[sl] == cid
        if not np.any(comp & stroke_fringe[sl]):
            continue
        ph = sl[0].stop - sl[0].start
        pw = sl[1].stop - sl[1].start
        area = int(comp.sum())
        if 150 <= area <= 12000 and pw <= 180 and ph <= 120 and int((luma_u[sl][comp] < 120.0).sum()) >= 15:
            y0, y1 = max(0, sl[0].start - 2), min(h, sl[0].stop + 2)
            x0, x1 = max(0, sl[1].start - 2), min(w, sl[1].stop + 2)
            sub = np.zeros((y1 - y0, x1 - x0), dtype=bool)
            sub[sl[0].start - y0:sl[0].stop - y0, sl[1].start - x0:sl[1].stop - x0] = comp
            plate_mask[y0:y1, x0:x1] |= ndimage.binary_dilation(sub, iterations=2)
            boxes.append((int(x0), int(y0), int(x1), int(y1), area))

    # Fine dark printed/embossed lettering on light metal (e.g. OUTGOING MAIL), filtered by glyph size to reject door seams and slots.
    local_bg = ndimage.percentile_filter(luma_u, percentile=85, size=11)
    dark_local = (local_bg > 170.0) & (luma_u < 128.0) & ((local_bg - luma_u) > 48.0) & ~near_ext_bg
    g_lbl, _ = ndimage.label(dark_local)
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

    word_dil = ndimage.binary_dilation(glyphs, structure=np.ones((3, 10), dtype=bool))
    w_lbl, _ = ndimage.label(word_dil)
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
            y0, y1 = max(0, sl[0].start - 3), min(h, sl[0].stop + 3)
            x0, x1 = max(0, sl[1].start - 3), min(w, sl[1].stop + 3)
            sub = np.zeros((y1 - y0, x1 - x0), dtype=bool)
            sub[sl[0].start - y0:sl[0].stop - y0, sl[1].start - x0:sl[1].stop - x0] = comp
            plate_mask[y0:y1, x0:x1] |= ndimage.binary_dilation(sub, iterations=3)
            boxes.append((int(x0), int(y0), int(x1), int(y1), int(comp.sum())))

    boxes.sort(key=lambda item: -item[4])
    return plate_mask, ext_bg, boxes


def unmix_overlay_text(
    image_rgba,
    overlay_mask,
    *,
    mode="auto",
    base_rgba=None,
    plate_mask=None,
    edit_mask=None,
    overlay_color="auto",
):
    """Recovers small white/light nameplates and translucent coloured text overlays on device by alpha-unmixing.

    Estimates the overlay colour O and opacity alpha from eroded strokes over nearby plain backgrounds, solves
    U = (C - alpha * O) / (1 - alpha), detects overlapped small white/light nameplates and printed/embossed labels,
    and returns dict with revision, uint8 RGBA pixels, plates, and flat numeric measurements (<= 20 keys).
    """
    if mode not in ("auto", "plates", "unmix"):
        raise ValueError("mode must be 'auto', 'plates', or 'unmix'")
    src = np.asarray(image_rgba)
    if src.ndim != 3 or src.shape[2] != 4 or src.dtype != np.uint8:
        raise ValueError("image_rgba must be uint8 HxWx4")
    h, w, _ = src.shape
    if h * w > _UOT_MAX_PIXELS:
        raise ValueError("image exceeds 4194304 pixel limit")
    ov_mask = _uot_as_mask(overlay_mask, (h, w), "overlay_mask")
    perm = _uot_as_mask(edit_mask, (h, w), "edit_mask") if edit_mask is not None else np.ones((h, w), dtype=bool)
    if base_rgba is not None:
        base = np.asarray(base_rgba)
        if base.shape != src.shape or base.dtype != np.uint8:
            raise ValueError("base_rgba must be uint8 HxWx4 matching image_rgba")
    else:
        base = src

    rgb = src[..., :3].astype(np.float64)
    L, a_lab, b_lab = _uot_rgb_to_lab(rgb)
    stroke_seed, stroke_fringe = _uot_detect_strokes(L, a_lab, b_lab, ov_mask, overlay_color)
    est = _uot_estimate_overlay(rgb, stroke_seed, stroke_fringe) if int(stroke_seed.sum()) >= 16 else None

    if est is None:
        return {
            "revision": UNMIX_OVERLAY_TEXT_REVISION,
            "pixels": base.copy(),
            "plates": [],
            "measurements": {
                "isTranslucent": 0,
                "overlayAlpha": 0.0,
                "overlayR": 0.0,
                "overlayG": 0.0,
                "overlayB": 0.0,
                "fitMae": 99.0,
                "samplePairs": 0,
                "strokePixels": int(stroke_fringe.sum()),
                "platesRecovered": 0,
                "platePixels": 0,
                "changedPixels": 0,
                "residualChromaP95": 0.0,
            },
        }

    alpha_core = est["alpha"]
    overlay_o = est["overlay"]
    d_o = overlay_o - overlay_o.mean()
    d_o2 = max(float((d_o * d_o).sum()), 1.0)
    d_c = rgb - rgb.mean(axis=-1, keepdims=True)
    a_chroma = np.clip((d_c * d_o).sum(axis=-1) / d_o2, 0.0, alpha_core)

    active = ndimage.binary_dilation(stroke_fringe, iterations=4) & perm
    deep_it = 4 if min(h, w) >= 400 else 2
    deep_interior = ndimage.binary_erosion(stroke_seed, iterations=deep_it) & perm
    collar = active & ~deep_interior

    unmixed = rgb.copy()
    if np.any(deep_interior):
        unmixed[deep_interior] = np.clip((rgb[deep_interior] - alpha_core * overlay_o) / max(1.0 - alpha_core, 0.12), 0.0, 255.0)
    if np.any(collar):
        ac = a_chroma[collar][..., None]
        unmixed[collar] = np.clip((rgb[collar] - ac * overlay_o) / np.maximum(1.0 - ac, 1.0 - alpha_core), 0.0, 255.0)

    # Suppress residual opposing cyan/red 4:2:0 JPEG chroma ringing along the overlay chroma axis on near-neutral pixels.
    d_u = unmixed - unmixed.mean(axis=-1, keepdims=True)
    proj = (d_u * d_o).sum(axis=-1) / d_o2
    u_neutral = np.clip(unmixed - proj[..., None] * d_o[None, None, :], 0.0, 255.0)

    det_plates, ext_bg, plate_boxes = _uot_detect_plates(u_neutral, stroke_seed, stroke_fringe)
    if plate_mask is not None:
        user_pm = _uot_as_mask(plate_mask, (h, w), "plate_mask")
        det_plates |= user_pm
        if np.any(user_pm):
            ys_u, xs_u = np.where(user_pm)
            plate_boxes.insert(0, (int(xs_u.min()), int(ys_u.min()), int(xs_u.max() + 1), int(ys_u.max() + 1), int(user_pm.sum())))

    out_rgb = base[..., :3].astype(np.float64).copy()
    if mode == "plates":
        pm_active = det_plates & perm
        if np.any(pm_active):
            w_soft = ndimage.gaussian_filter(pm_active.astype(np.float64), sigma=0.8) * perm
            out_rgb = out_rgb * (1.0 - w_soft[..., None]) + u_neutral * w_soft[..., None]
    elif mode == "unmix":
        out_rgb[active] = u_neutral[active]
        bg_clean = active & ndimage.binary_erosion(ext_bg, iterations=1)
        out_rgb[bg_clean] = 255.0
    else:
        # Full on-device recovery: harmonic collar cleanup on smooth panels, razor-sharp alpha-unmix on plates and structural edges.
        filled = unmixed.copy()
        if np.any(collar):
            _, idx = ndimage.distance_transform_edt(collar, return_indices=True)
            filled[collar] = unmixed[idx[0][collar], idx[1][collar]]
            for _ in range(55):
                sm = ndimage.uniform_filter(filled, size=(3, 3, 1))
                filled[collar] = sm[collar]
        luma_f = _uot_luma(filled)
        luma_u = _uot_luma(u_neutral)
        f_range = ndimage.maximum_filter(luma_f, size=7) - ndimage.minimum_filter(luma_f, size=7)
        res_rgb = filled.copy()
        struct_w = np.clip((f_range - 22.0) / 25.0, 0.0, 0.85) * (~det_plates)
        u_struct = np.clip(filled + (luma_u - luma_f)[..., None], 0.0, 255.0)
        sc = collar & ~det_plates
        if np.any(sc):
            res_rgb[sc] = (1.0 - struct_w[sc, None]) * filled[sc] + struct_w[sc, None] * u_struct[sc]
        pm_active = det_plates & active
        if np.any(pm_active):
            res_rgb[pm_active] = u_neutral[pm_active]
        sur_clean = ndimage.binary_dilation(active, iterations=10) & ~active
        if np.any(sur_clean):
            sur_chroma = np.abs(rgb[sur_clean] - rgb[sur_clean].mean(axis=-1, keepdims=True)).max(axis=-1)
            if float(np.median(sur_chroma)) < 8.0:
                d_out = res_rgb - res_rgb.mean(axis=-1, keepdims=True)
                p_out = (d_out * d_o).sum(axis=-1) / d_o2
                res_rgb[active] = np.clip(res_rgb[active] - 0.90 * p_out[active, None] * d_o[None, None, :], 0.0, 255.0)
        bg_clean = active & ndimage.binary_erosion(ext_bg, iterations=1)
        res_rgb[bg_clean] = 255.0
        out_rgb[active] = res_rgb[active]

    out = base.copy()
    out[..., :3] = np.round(np.clip(out_rgb, 0.0, 255.0)).astype(np.uint8)
    out[..., 3] = src[..., 3]

    # Measure residual chroma along the overlay colour axis on the recovered strokes.
    _, a_after, b_after = _uot_rgb_to_lab(out[..., :3])
    stroke_eval = (det_plates & stroke_fringe & perm) if mode == "plates" else (stroke_fringe & perm)
    if np.any(stroke_eval):
        orig_a = float(np.median(a_lab[stroke_eval]))
        orig_b = float(np.median(b_lab[stroke_eval]))
        norm_ab = max(math.hypot(orig_a, orig_b), 1.0)
        res_proj = (a_after[stroke_eval] * orig_a + b_after[stroke_eval] * orig_b) / norm_ab
        res_p95 = float(np.percentile(np.maximum(res_proj, 0.0), 95))
    else:
        res_p95 = 0.0

    changed_px = int(np.any(out[..., :3] != base[..., :3], axis=-1).sum())
    measurements = {
        "isTranslucent": int(est["isTranslucent"]),
        "overlayAlpha": round(float(alpha_core), 4),
        "overlayR": round(float(overlay_o[0]), 2),
        "overlayG": round(float(overlay_o[1]), 2),
        "overlayB": round(float(overlay_o[2]), 2),
        "fitMae": round(float(est["fitMae"]), 3),
        "samplePairs": int(est["pairs"]),
        "strokePixels": int(stroke_fringe.sum()),
        "platesRecovered": len(plate_boxes),
        "platePixels": int((det_plates & perm).sum()),
        "changedPixels": changed_px,
        "residualChromaP95": round(res_p95, 2),
    }
    plates_out = []
    for idx_b, box in enumerate(plate_boxes[:2], 1):
        measurements[f"plate{idx_b}X0"] = box[0]
        measurements[f"plate{idx_b}Y0"] = box[1]
        measurements[f"plate{idx_b}X1"] = box[2]
        measurements[f"plate{idx_b}Y1"] = box[3]
        plates_out.append({"bbox": [box[0], box[1], box[2], box[3]], "pixels": box[4]})

    return {
        "revision": UNMIX_OVERLAY_TEXT_REVISION,
        "pixels": out,
        "plates": plates_out,
        "measurements": measurements,
    }
