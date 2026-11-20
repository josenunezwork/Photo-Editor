# glass_recess: deterministic per-pane glass interior realism in one call.
# Host-shipped experiment prelude (NumPy/SciPy only). Darkens recessed interiors
# toward the back/top in linear light, adds shelf contact occlusion under each
# pane's lowest bright object, softens contrast/saturation through glass, and
# adds faint, varied, edge-only reflections seeded per pane.
import math as _glr_math
import numpy as _glr_np
from scipy import ndimage as _glr_ndi

GLASS_RECESS_REVISION = "glass-recess-v1"
_glr_LUMA = _glr_np.array([0.2126, 0.7152, 0.0722], dtype=_glr_np.float32)
_glr_NAMED_DIRS = {
    "top": (0.0, -1.0),
    "overhead": (0.0, -1.0),
    "top-right": (0.65, -0.76),
    "top-left": (-0.65, -0.76),
    "right": (1.0, 0.0),
    "left": (-1.0, 0.0),
    "bottom": (0.0, 1.0),
    "bottom-right": (0.65, 0.76),
    "bottom-left": (-0.65, 0.76),
}


def _glr_linear(srgb):
    return _glr_np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def _glr_srgb(linear):
    linear = _glr_np.clip(linear, 0.0, 1.0)
    return _glr_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * (linear ** (1.0 / 2.4)) - 0.055)


def _glr_parse_light_dir(light_dir):
    if light_dir is None:
        return 0.0, -1.0
    if isinstance(light_dir, str):
        key = light_dir.strip().lower().replace("_", "-").replace(" ", "-")
        if key not in _glr_NAMED_DIRS:
            raise ValueError(f"unsupported light_dir: {light_dir!r}")
        return _glr_NAMED_DIRS[key]
    if isinstance(light_dir, (int, float)) and not isinstance(light_dir, bool):
        deg = float(light_dir)
        if not _glr_math.isfinite(deg):
            raise ValueError("light_dir angle must be finite")
        rad = _glr_math.radians(deg)
        return _glr_math.cos(rad), -_glr_math.sin(rad)
    if isinstance(light_dir, (tuple, list, _glr_np.ndarray)) and len(light_dir) == 2:
        dx, dy = float(light_dir[0]), float(light_dir[1])
        if not (_glr_math.isfinite(dx) and _glr_math.isfinite(dy)):
            raise ValueError("light_dir vector must be finite")
        norm = _glr_math.hypot(dx, dy)
        if norm < 1e-6:
            return 0.0, -1.0
        return dx / norm, dy / norm
    raise ValueError("light_dir must be a direction name, angle in degrees, or (dx, dy) pair")


def _glr_mask_field(name, value, h, w):
    arr = _glr_np.asarray(value)
    if arr.shape != (h, w):
        raise ValueError(f"{name} must be HxW on the image grid")
    if arr.dtype == _glr_np.bool_:
        return arr.astype(_glr_np.float32)
    arr = arr.astype(_glr_np.float32)
    if not _glr_np.isfinite(arr).all():
        raise ValueError(f"{name} must be finite")
    return _glr_np.clip(arr / 255.0 if arr.max() > 1.0 else arr, 0.0, 1.0)


def _glr_rng_next(state):
    # Deterministic SplitMix64 step so per-pane reflections never depend on PYTHONHASHSEED.
    state = (state + 0x9E3779B97F4A7C15) & 0xFFFFFFFFFFFFFFFF
    z = state
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & 0xFFFFFFFFFFFFFFFF
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & 0xFFFFFFFFFFFFFFFF
    z = z ^ (z >> 31)
    return state, (z >> 11) / float(1 << 53)


def _glr_pane_seed(seed, idx, y0, x0, ph, pw):
    s = (int(seed) & 0xFFFFFFFF) * 0x9E3779B1
    for v in (idx + 1, y0 // 4 + 17, x0 // 4 + 31, ph + 7, pw + 13):
        s = ((s ^ (int(v) * 0xBF58476D)) * 0x94D049BB + 0x100000001B3) & 0xFFFFFFFFFFFFFFFF
    return s


def _glr_contact_occlusion(y_lin, m, lx, ph, pw):
    # Normalized masked smoothing prevents frame pixels outside the pane from biasing object edges.
    mf = m.astype(_glr_np.float32)
    den = _glr_np.maximum(_glr_ndi.gaussian_filter(mf, sigma=1.0), 1e-4)
    y_s = _glr_ndi.gaussian_filter(y_lin * mf, sigma=1.0) / den
    vals = y_s[m]
    if vals.size < 16:
        return _glr_np.zeros((ph, pw), dtype=_glr_np.float32), 0
    q20, q55, q92 = _glr_np.percentile(vals, [20.0, 55.0, 92.0])
    if q92 < 0.03:
        return _glr_np.zeros((ph, pw), dtype=_glr_np.float32), 0
    thresh = max(0.055, float(q20 + 0.45 * (q92 - q20)), float(q55 + 0.20 * (q92 - q55)))
    obj = m & (y_s >= thresh)
    if obj.sum() < 8:
        obj = m & (y_s >= max(0.04, float(q20 + 0.32 * (q92 - q20))))
    if obj.sum() >= 12:
        opened = _glr_ndi.binary_opening(obj, structure=_glr_np.ones((2, 2), dtype=bool))
        if opened.sum() >= 8:
            obj = opened
    has_obj = obj.any(axis=0)
    if not has_obj.any():
        return _glr_np.zeros((ph, pw), dtype=_glr_np.float32), 0
    # Detect lowest bright object bottom edge per column and weight by luminance contrast above the edge.
    bot_row = (ph - 1) - _glr_np.argmax(obj[::-1, :], axis=0)
    yy = _glr_np.arange(ph, dtype=_glr_np.float32)[:, None]
    occ = _glr_np.zeros((ph, pw), dtype=_glr_np.float32)
    sigma_down = max(2.2, 0.095 * ph)
    sigma_up = max(1.6, 0.052 * ph)
    shift_x = int(round(-lx * max(1.0, 0.04 * pw)))
    cols = _glr_np.nonzero(has_obj)[0]
    for c in cols:
        yb = int(bot_row[c])
        r0 = max(0, yb - max(3, int(round(0.08 * ph))))
        col_mask = obj[r0:yb + 1, c]
        obj_y = float(y_s[r0:yb + 1, c][col_mask].mean()) if col_mask.any() else float(y_s[yb, c])
        w_col = min(1.0, max(0.30, (obj_y - float(q20)) / max(0.08, float(q92 - q20))))
        below_px = int(m[yb + 1:, c].sum())
        has_shelf_below = below_px >= 2
        near_bottom = yb >= int(round(0.68 * (ph - 1)))
        if not (has_shelf_below or near_bottom):
            w_col *= 0.45
        dy = yy[:, 0] - float(yb)
        down_f = _glr_np.exp(-0.5 * (_glr_np.maximum(dy, 0.0) / sigma_down) ** 2)
        up_f = (0.58 if not has_shelf_below else 0.40) * _glr_np.exp(-0.5 * (_glr_np.minimum(dy, 0.0) / sigma_up) ** 2)
        col_occ = _glr_np.where(dy >= 0.0, down_f, up_f) * w_col
        col_occ = _glr_np.where(dy < -2.4 * sigma_up, 0.0, col_occ)
        tc = min(pw - 1, max(0, c + shift_x))
        _glr_np.maximum(occ[:, tc], col_occ, out=occ[:, tc])
        if tc != c:
            _glr_np.maximum(occ[:, c], 0.72 * col_occ, out=occ[:, c])
    occ = _glr_ndi.gaussian_filter(occ, sigma=(0.85, max(1.4, 0.055 * pw)))
    occ = _glr_np.clip(occ, 0.0, 1.0) * mf
    return occ, int(cols.size)


def _glr_edge_reflection(u, v, dist_edge, m, ph, pw, pane_idx, y0, x0, seed, reflection_strength):
    if reflection_strength <= 0.0:
        return _glr_np.zeros((ph, pw, 3), dtype=_glr_np.float32)
    st = _glr_pane_seed(seed, pane_idx, y0, x0, ph, pw)
    st, r_skip = _glr_rng_next(st)
    st, r_jitter = _glr_rng_next(st)
    st, r_span = _glr_rng_next(st)
    st, r_thick = _glr_rng_next(st)
    st, r_amp = _glr_rng_next(st)
    st, r_lobe = _glr_rng_next(st)
    st, r_lobe_pos = _glr_rng_next(st)
    st, r_tint = _glr_rng_next(st)
    # ~18% of panes catch almost no room specular highlight; the rest vary across perimeter sectors.
    amp_scale = (0.08 + 0.10 * r_amp) if r_skip < 0.18 else (0.42 + 0.65 * r_amp)
    # Golden-ratio angular stratification keeps adjacent panes on distinct edges/corners with compact arcs
    # so even with inward mask erosion, cross-pane reflection correlation stays well below streak thresholds.
    phi = ((pane_idx * 0.6180339887498949 + 0.17 * r_jitter + (seed % 97) * 0.0103) % 1.0) * (2.0 * _glr_math.pi)
    ang = _glr_np.arctan2(v - 0.5, u - 0.5)
    d_ang = _glr_np.arctan2(_glr_np.sin(ang - phi), _glr_np.cos(ang - phi))
    arc_w = 0.24 + 0.34 * r_span
    ang_env = _glr_np.exp(-0.5 * (d_ang / arc_w) ** 2)
    # Optional faint secondary edge lobe for skylight/window breakups rather than one smooth stripe.
    if r_lobe > 0.62:
        phi2 = phi + (0.65 + 0.55 * r_lobe_pos) * (1.0 if r_lobe > 0.81 else -1.0)
        d_ang2 = _glr_np.arctan2(_glr_np.sin(ang - phi2), _glr_np.cos(ang - phi2))
        ang_env = _glr_np.maximum(ang_env, 0.45 * _glr_np.exp(-0.5 * (d_ang2 / (0.22 + 0.20 * r_span)) ** 2))
    # Strict edge-only radial falloff hugging the pane border so centers stay clear.
    min_dim = float(min(pw, ph))
    edge_thick = max(2.0, min_dim * (0.075 + 0.095 * r_thick))
    edge_env = _glr_np.exp(-((_glr_np.maximum(dist_edge - 0.5, 0.0)) / edge_thick) ** 2)
    # Add a thin crisp inner-bevel catchlight right along the glass perimeter inside the varied arc.
    bevel_env = 0.55 * _glr_np.exp(-((_glr_np.maximum(dist_edge - 0.5, 0.0)) / max(1.4, 0.045 * min_dim)) ** 2)
    # Zero out any tail past 36% of half-pane width so the reflection is strictly edge-only.
    center_cut = _glr_np.clip(1.0 - _glr_np.maximum(dist_edge - 0.22 * min_dim, 0.0) / max(1.5, 0.12 * min_dim), 0.0, 1.0)
    field = (_glr_np.minimum(1.0, edge_env + bevel_env) * ang_env * center_cut * m.astype(_glr_np.float32)).astype(_glr_np.float32)
    peak_lin = float(reflection_strength) * 0.085 * amp_scale
    tint = _glr_np.array([0.93 + 0.04 * (r_tint - 0.5), 0.98, 1.05 - 0.04 * (r_tint - 0.5)], dtype=_glr_np.float32)
    return (field * peak_lin)[..., None] * tint


def glass_recess(
    image_rgba,
    pane_mask,
    light_dir="top-right",
    *,
    depth_strength=0.66,
    contact_strength=0.62,
    glass_attenuation=0.38,
    reflection_strength=0.50,
    seed=0,
    min_pane_px=48,
    erode_px=2,
    edit_mask=None,
):
    """Shade each glass pane component as a recessed interior behind real glass in one call.

    Returns dict: revision, pixels (uint8 HxWx4, source alpha unchanged, pixels outside
    pane_mask & edit_mask bit-exact), panes (per-pane bbox and luma stats), and
    measurements (flat numeric dict, <= 20 keys).
    """
    img = _glr_np.asarray(image_rgba)
    if img.dtype != _glr_np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError("glass_recess image must be uint8 HxWx4 RGBA")
    h, w = img.shape[:2]
    if h < 8 or w < 8 or h * w > 4_194_304:
        raise ValueError("glass_recess image size is out of bounds")
    pane_cov = _glr_mask_field("pane_mask", pane_mask, h, w)
    inside = pane_cov > 0.0
    if not inside.any():
        raise ValueError("pane_mask must contain at least one pane pixel")
    if edit_mask is not None:
        allow_cov = _glr_mask_field("edit_mask", edit_mask, h, w)
    else:
        allow_cov = _glr_np.ones((h, w), dtype=_glr_np.float32)
    lx, ly = _glr_parse_light_dir(light_dir)
    for name, val in (
        ("depth_strength", depth_strength),
        ("contact_strength", contact_strength),
        ("glass_attenuation", glass_attenuation),
        ("reflection_strength", reflection_strength),
    ):
        fv = float(val)
        if not (_glr_math.isfinite(fv) and 0.0 <= fv <= 1.0):
            raise ValueError(f"{name} must be in 0..1")
    depth_strength = float(depth_strength)
    contact_strength = float(contact_strength)
    glass_attenuation = float(glass_attenuation)
    reflection_strength = float(reflection_strength)
    seed_i = int(seed)
    min_px = max(1, int(min_pane_px))
    erode_i = int(erode_px)
    if erode_i < 0 or erode_i > 8:
        raise ValueError("erode_px must be an integer in 0..8")

    lbl, n_comp = _glr_ndi.label(inside)
    slices = _glr_ndi.find_objects(lbl)
    # Sort pane components deterministically top-to-bottom, left-to-right so per-pane seeds are stable.
    components = []
    for comp_id, sl in enumerate(slices, 1):
        if sl is None:
            continue
        sub = lbl[sl] == comp_id
        area = int(sub.sum())
        if area < min_px:
            continue
        components.append((sl[0].start // 24, sl[1].start, sl[0].start, comp_id, sl, area))
    components.sort(key=lambda item: (item[0], item[1], item[2]))
    if not components:
        raise ValueError("pane_mask has no pane component at or above min_pane_px")

    out = img.copy()
    pane_reports = []
    total_pane_px = 0
    changed_px = 0
    signed_luma_sum = 0.0
    pos_luma_sum = 0.0
    abs_rgb_sum = 0.0
    max_delta = 0
    contact_panes = 0
    contact_px_total = 0

    for pane_idx, (_, _, _, comp_id, sl, area) in enumerate(components):
        y0, y1 = sl[0].start, sl[0].stop
        x0, x1 = sl[1].start, sl[1].stop
        ph, pw = y1 - y0, x1 - x0
        m = lbl[sl] == comp_id
        # Erode each pane inward clear of frames and keypad bezels while keeping canvas-clipped edges intact.
        eff_erode = min(erode_i, max(0, (min(ph, pw) - 8) // 4))
        if eff_erode > 0:
            padded = _glr_np.zeros((ph + 2 * eff_erode, pw + 2 * eff_erode), dtype=bool)
            padded[eff_erode:eff_erode + ph, eff_erode:eff_erode + pw] = m
            if y0 == 0:
                padded[:eff_erode, eff_erode:eff_erode + pw] = m[0:1, :]
            if y1 == h:
                padded[eff_erode + ph:, eff_erode:eff_erode + pw] = m[-1:, :]
            if x0 == 0:
                padded[eff_erode:eff_erode + ph, :eff_erode] = m[:, 0:1]
            if x1 == w:
                padded[eff_erode:eff_erode + ph, eff_erode + pw:] = m[:, -1:]
            eroded = _glr_ndi.binary_erosion(padded, structure=_glr_np.ones((3, 3), dtype=bool), iterations=eff_erode)
            m_inner = eroded[eff_erode:eff_erode + ph, eff_erode:eff_erode + pw]
            if m_inner.any():
                m = m_inner
        blend = pane_cov[sl] * allow_cov[sl]
        active = m & (blend > 0.0)
        if not active.any():
            continue

        src_patch = img[sl][..., :3].astype(_glr_np.float32) / 255.0
        lin = _glr_linear(src_patch)

        # Normalized pane coordinates and smooth interior distance from the pane frame.
        u = _glr_np.linspace(0.0, 1.0, pw, dtype=_glr_np.float32)[None, :]
        v = _glr_np.linspace(0.0, 1.0, ph, dtype=_glr_np.float32)[:, None]
        dist_edge = _glr_ndi.distance_transform_edt(m).astype(_glr_np.float32)

        # 1. Smooth recess darkening toward the top/back and directional inner frame jamb.
        if ly <= 0.25:
            vert_depth = (1.0 - v) ** 1.55
            vert_w = max(0.35, min(1.0, -ly if ly < 0.0 else 0.55))
        else:
            vert_depth = v ** 1.55
            vert_w = min(1.0, ly)
        side_dir = max(0.0, lx) * (u ** 2.1) + max(0.0, -lx) * ((1.0 - u) ** 2.1)
        sym_side = 0.14 * ((2.0 * u - 1.0) ** 4)
        rim_px = max(2.2, 0.17 * float(min(pw, ph)))
        rim_ao = _glr_np.exp(-dist_edge / rim_px) * (0.55 + 0.45 * (1.0 - v))
        recess_att = depth_strength * (0.24 + 0.58 * vert_w * vert_depth + 0.26 * side_dir + sym_side + 0.28 * rim_ao)
        recess_gain = _glr_np.exp(-1.62 * recess_att).astype(_glr_np.float32)

        # Subtle cool warehouse ambient shift inside deeper recess shadow.
        cool_t = _glr_np.clip(1.0 - recess_gain, 0.0, 1.0) * 0.055
        cool_rgb = _glr_np.stack([1.0 - 0.55 * cool_t, _glr_np.ones_like(cool_t), 1.0 + 0.75 * cool_t], axis=-1)
        work = lin * recess_gain[..., None] * cool_rgb

        # 2. Contact occlusion directly under the lowest bright objects in this pane.
        y_lin = lin[..., 0] * _glr_LUMA[0] + lin[..., 1] * _glr_LUMA[1] + lin[..., 2] * _glr_LUMA[2]
        if contact_strength > 0.0:
            occ, occ_cols = _glr_contact_occlusion(y_lin, m, lx, ph, pw)
            if occ_cols > 0:
                contact_panes += 1
                contact_px_total += int((occ > 0.08).sum())
                contact_gain = _glr_np.exp(-1.55 * contact_strength * occ).astype(_glr_np.float32)
                work = work * contact_gain[..., None]

        # 3. Slight contrast and saturation reduction of contents viewed through glass.
        # Compress bright highlights gently without lifting dark interior recesses into a milky veil.
        if glass_attenuation > 0.0:
            yw = work[..., 0] * _glr_LUMA[0] + work[..., 1] * _glr_LUMA[1] + work[..., 2] * _glr_LUMA[2]
            sat_keep = 1.0 - 0.48 * glass_attenuation
            work = yw[..., None] + sat_keep * (work - yw[..., None])
            hi_rolloff = 1.0 - (0.38 * glass_attenuation) * (yw / (yw + 0.12))
            work = _glr_np.maximum(0.0, work * hi_rolloff[..., None])

        # 4. Faint, varied, edge-only reflection seeded deterministically per pane.
        refl = _glr_edge_reflection(u, v, dist_edge, m, ph, pw, pane_idx, y0, x0, seed_i, reflection_strength)
        work = work + refl

        # Convert back to sRGB and blend strictly inside active pane & edit support.
        srgb_new = _glr_np.clip(_glr_np.rint(_glr_srgb(work) * 255.0), 0.0, 255.0).astype(_glr_np.float32)
        src_u8 = img[sl][..., :3].astype(_glr_np.float32)
        w_eff = _glr_np.where(active, blend, 0.0)[..., None]
        blended = _glr_np.clip(_glr_np.rint(src_u8 * (1.0 - w_eff) + srgb_new * w_eff), 0.0, 255.0).astype(_glr_np.uint8)
        out_patch = out[sl]
        out_patch[active, :3] = blended[active]

        # Accumulate per-pane and aggregate telemetry.
        before_rgb = img[sl][active, :3].astype(_glr_np.float64)
        after_rgb = out_patch[active, :3].astype(_glr_np.float64)
        dl = (after_rgb - before_rgb) @ _glr_np.array([0.2126, 0.7152, 0.0722])
        abs_d = _glr_np.abs(after_rgb - before_rgb)
        px_n = int(active.sum())
        total_pane_px += px_n
        changed_px += int((abs_d.max(axis=1) > 0).sum())
        signed_luma_sum += float(dl.sum())
        pos_luma_sum += float(_glr_np.maximum(dl, 0.0).sum())
        abs_rgb_sum += float(abs_d.mean(axis=1).sum())
        pane_max = int(abs_d.max()) if px_n else 0
        if pane_max > max_delta:
            max_delta = pane_max
        pane_reports.append({
            "bbox": [int(x0), int(y0), int(pw), int(ph)],
            "pixels": px_n,
            "meanSignedLumaDelta": round(float(dl.mean()), 2),
            "meanAbsRgbDelta": round(float(abs_d.mean()), 2),
            "meanPositiveBrightening": round(float(_glr_np.maximum(dl, 0.0).mean()), 2),
        })

    denom = max(1, total_pane_px)
    mean_signed = signed_luma_sum / denom
    mean_pos = pos_luma_sum / denom
    mean_abs = abs_rgb_sum / denom
    pane_deltas = [p["meanSignedLumaDelta"] for p in pane_reports]
    measurements = {
        "paneCount": int(len(pane_reports)),
        "panesEdited": int(sum(1 for p in pane_reports if p["meanAbsRgbDelta"] > 0.5)),
        "panePixels": int(total_pane_px),
        "changedPixels": int(changed_px),
        "meanAbsRgbDelta": round(float(mean_abs), 2),
        "meanSignedLumaDelta": round(float(mean_signed), 2),
        "meanPositiveBrightening": round(float(mean_pos), 2),
        "minPaneLumaDelta": round(float(min(pane_deltas)), 2) if pane_deltas else 0.0,
        "maxPaneLumaDelta": round(float(max(pane_deltas)), 2) if pane_deltas else 0.0,
        "contactPanes": int(contact_panes),
        "contactPixels": int(contact_px_total),
        "maxChannelDelta": int(max_delta),
        "lightDirX": round(float(lx), 3),
        "lightDirY": round(float(ly), 3),
        "depthStrength": round(float(depth_strength), 3),
        "contactStrength": round(float(contact_strength), 3),
        "glassAttenuation": round(float(glass_attenuation), 3),
        "reflectionStrength": round(float(reflection_strength), 3),
        "erodePx": int(erode_i),
    }
    return {
        "revision": GLASS_RECESS_REVISION,
        "pixels": out,
        "panes": pane_reports,
        "measurements": measurements,
    }
