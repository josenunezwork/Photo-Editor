# glass_recess: deterministic bank-wide glass realism with per-pane interior depth in one call.
# Host-shipped experiment prelude (NumPy/SciPy only). Shades recessed interiors
# top-down with a darker back cavity behind stored items and shelf contact occlusion,
# softens contrast/saturation through glass, applies ONE continuous low-contrast
# bank-wide reflection in global image coordinates, and feathers pane edges inward
# while keeping every pixel outside pane_mask & edit_mask byte-identical (ADR 0163).
import math as _glr_math
import numpy as _glr_np
from scipy import ndimage as _glr_ndi

GLASS_RECESS_REVISION = "glass-recess-v2"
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
    # Deterministic SplitMix64 step so global reflection alignment never depends on PYTHONHASHSEED.
    state = (state + 0x9E3779B97F4A7C15) & 0xFFFFFFFFFFFFFFFF
    z = state
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & 0xFFFFFFFFFFFFFFFF
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & 0xFFFFFFFFFFFFFFFF
    z = z ^ (z >> 31)
    return state, (z >> 11) / float(1 << 53)


def _glr_border_aware_dist(m, y0, y1, x0, x1, h, w):
    # Pad canvas-clipped pane borders as inside so panes touching photo edges get no false edge feather or rim AO.
    ph, pw = m.shape
    pad = max(16, min(ph, pw) // 2 + 2)
    padded = _glr_np.zeros((ph + 2 * pad, pw + 2 * pad), dtype=bool)
    padded[pad:pad + ph, pad:pad + pw] = m
    if y0 == 0:
        padded[:pad, pad:pad + pw] = m[0:1, :]
    if y1 == h:
        padded[pad + ph:, pad:pad + pw] = m[-1:, :]
    if x0 == 0:
        padded[pad:pad + ph, :pad] = m[:, 0:1]
    if x1 == w:
        padded[pad:pad + ph, pad + pw:] = m[:, -1:]
    dist = _glr_ndi.distance_transform_edt(padded).astype(_glr_np.float32)
    return dist[pad:pad + ph, pad:pad + pw]


def _glr_back_cavity_depth(lin, y_lin, m, v, lx, ly, ph, pw, depth_strength):
    # Separate brighter/chromatic foreground items from the darker empty cavity behind them
    # using masked Gaussian smoothing so back-wall deepening never introduces cutout halos.
    if depth_strength <= 0.0:
        return _glr_np.ones((ph, pw), dtype=_glr_np.float32)
    mf = m.astype(_glr_np.float32)
    min_dim = float(min(pw, ph))
    sig_s = max(1.1, 0.028 * min_dim)
    den = _glr_np.maximum(_glr_ndi.gaussian_filter(mf, sigma=sig_s), 1e-4)
    y_s = _glr_ndi.gaussian_filter(y_lin * mf, sigma=sig_s) / den
    vals = y_s[m]
    if vals.size < 20:
        return _glr_np.ones((ph, pw), dtype=_glr_np.float32)
    q15, q50, q85 = _glr_np.percentile(vals, [15.0, 50.0, 85.0])
    spread = float(q85 - q15)
    if spread < 0.022:
        return _glr_np.ones((ph, pw), dtype=_glr_np.float32)

    chroma = lin.max(axis=-1) - lin.min(axis=-1)
    c_s = _glr_ndi.gaussian_filter(chroma * mf, sigma=sig_s) / den

    # Smooth item likelihood: brighter than lower-mid cavity or clearly chromatic relative to neutral metal walls.
    luma_lo = float(q15 + 0.22 * spread)
    luma_hi = float(q15 + 0.62 * spread)
    item_luma = _glr_np.clip((y_s - luma_lo) / max(0.025, luma_hi - luma_lo), 0.0, 1.0)
    item_chroma = _glr_np.clip((c_s - 0.030) / 0.095, 0.0, 1.0)
    item_raw = _glr_np.maximum(item_luma, 0.85 * item_chroma) * mf

    sig_smooth = max(1.4, 0.045 * min_dim)
    den_sm = _glr_np.maximum(_glr_ndi.gaussian_filter(mf, sigma=sig_smooth), 1e-4)
    item_prob = _glr_np.clip(_glr_ndi.gaussian_filter(item_raw, sigma=sig_smooth) / den_sm, 0.0, 1.0)
    cavity_prob = (1.0 - item_prob) * mf

    # Soft ambient occlusion cast by the foreground item silhouette onto the back wall behind and beside it.
    sig_ao = max(2.8, 0.115 * min_dim)
    item_halo = _glr_np.clip(_glr_ndi.gaussian_filter(item_prob, sigma=sig_ao), 0.0, 1.0)
    # Shift item-cast wall shadow slightly away from the room light direction for physical depth.
    shift_x = int(round(-lx * max(1.0, 0.055 * pw)))
    shift_y = int(round(-ly * max(1.0, 0.045 * ph)))
    if shift_x != 0 or shift_y != 0:
        shifted = _glr_np.zeros_like(item_halo)
        sy0 = max(0, shift_y)
        sy1 = min(ph, ph + shift_y)
        sx0 = max(0, shift_x)
        sx1 = min(pw, pw + shift_x)
        if sy1 > sy0 and sx1 > sx0:
            shifted[sy0:sy1, sx0:sx1] = item_halo[sy0 - shift_y:sy1 - shift_y, sx0 - shift_x:sx1 - shift_x]
        item_halo = _glr_np.maximum(item_halo * 0.72, shifted)

    # Darken the back cavity behind items more strongly toward the upper/back interior.
    cavity_att = depth_strength * cavity_prob * (0.56 + 0.56 * item_halo + 0.36 * ((1.0 - v) ** 1.3))

    # Gentle 3D silhouette wrap shading on foreground items so outer edges recede into the dim cubby.
    sig_core = max(2.4, 0.095 * min_dim)
    item_core = _glr_ndi.gaussian_filter(item_prob, sigma=sig_core)
    core_peak = float(item_core[m].max()) if m.any() else 0.0
    if core_peak > 0.15:
        norm_core = _glr_np.clip(item_core / core_peak, 0.0, 1.0)
        item_wrap = item_prob * (1.0 - norm_core) * (0.55 + 0.45 * (1.0 - v))
    else:
        item_wrap = _glr_np.zeros((ph, pw), dtype=_glr_np.float32)
    wrap_att = depth_strength * 0.28 * item_wrap

    return _glr_np.exp(-1.48 * (cavity_att + wrap_att)).astype(_glr_np.float32)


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
    sigma_down = max(2.2, 0.10 * ph)
    sigma_up = max(1.8, 0.062 * ph)
    shift_x = int(round(-lx * max(1.0, 0.04 * pw)))
    cols = _glr_np.nonzero(has_obj)[0]
    for c in cols:
        yb = int(bot_row[c])
        r0 = max(0, yb - max(3, int(round(0.08 * ph))))
        col_mask = obj[r0:yb + 1, c]
        obj_y = float(y_s[r0:yb + 1, c][col_mask].mean()) if col_mask.any() else float(y_s[yb, c])
        w_col = min(1.0, max(0.32, (obj_y - float(q20)) / max(0.08, float(q92 - q20))))
        below_px = int(m[yb + 1:, c].sum())
        has_shelf_below = below_px >= 2
        near_bottom = yb >= int(round(0.68 * (ph - 1)))
        if not (has_shelf_below or near_bottom):
            w_col *= 0.45
        dy = yy[:, 0] - float(yb)
        down_f = _glr_np.exp(-0.5 * (_glr_np.maximum(dy, 0.0) / sigma_down) ** 2)
        up_f = (0.68 if not has_shelf_below else 0.44) * _glr_np.exp(-0.5 * (_glr_np.minimum(dy, 0.0) / sigma_up) ** 2)
        col_occ = _glr_np.where(dy >= 0.0, down_f, up_f) * w_col
        col_occ = _glr_np.where(dy < -2.5 * sigma_up, 0.0, col_occ)
        tc = min(pw - 1, max(0, c + shift_x))
        _glr_np.maximum(occ[:, tc], col_occ, out=occ[:, tc])
        if tc != c:
            _glr_np.maximum(occ[:, c], 0.72 * col_occ, out=occ[:, c])
    occ = _glr_ndi.gaussian_filter(occ, sigma=(0.85, max(1.4, 0.055 * pw)))
    occ = _glr_np.clip(occ, 0.0, 1.0) * mf
    return occ, int(cols.size)


def _glr_bank_reflection(x0, x1, y0, y1, bank_x0, bank_y0, bank_w, bank_h, lx, seed, reflection_strength):
    # Compute ONE continuous low-contrast reflection across the whole bank in global image coordinates.
    # A single broad environmental band shifts smoothly from pane to pane without repeating per-pane stripes.
    ph, pw = y1 - y0, x1 - x0
    if reflection_strength <= 0.0:
        return _glr_np.zeros((ph, pw, 3), dtype=_glr_np.float32)
    st = ((int(seed) & 0xFFFFFFFF) * 0x9E3779B1 + 0x517CC1B727220A95) & 0xFFFFFFFFFFFFFFFF
    st, r_pos = _glr_rng_next(st)
    st, r_ang = _glr_rng_next(st)
    st, r_tint = _glr_rng_next(st)

    gx = (_glr_np.arange(x0, x1, dtype=_glr_np.float32)[None, :] - float(bank_x0)) / float(max(1, bank_w - 1))
    gy = (_glr_np.arange(y0, y1, dtype=_glr_np.float32)[:, None] - float(bank_y0)) / float(max(1, bank_h - 1))

    tilt_sign = -1.0 if lx < -0.15 else 1.0
    theta = tilt_sign * (0.36 + 0.14 * (r_ang - 0.5))
    ct = _glr_math.cos(theta)
    st_ang = _glr_math.sin(theta)
    s = (gx - 0.5) * ct + (gy - 0.5) * st_ang

    # Single smooth broad reflection band sweeping once across the bank plane (never stamped per pane).
    s0 = -0.22 + 0.44 * r_pos
    band = _glr_np.exp(-0.5 * ((s - s0) / 0.15) ** 2)

    # Upper rows reflect brighter ceiling/windows while lower rows fall off softly toward the room floor.
    vert_env = 0.25 + 0.75 * ((1.0 - _glr_np.clip(gy, 0.0, 1.0)) ** 1.35)
    field = _glr_np.clip(band * vert_env, 0.0, 1.0).astype(_glr_np.float32)

    # Physical indoor Fresnel glass reflectance (~0.0036 linear peak at default reflection_strength=0.20),
    # keeping dark recessed cavities rich and clear rather than washing them into milky grey haze.
    peak_lin = float(reflection_strength) * 0.018
    tint = _glr_np.array(
        [0.94 + 0.04 * (r_tint - 0.5), 0.99, 1.05 - 0.04 * (r_tint - 0.5)],
        dtype=_glr_np.float32,
    )
    return (field * peak_lin)[..., None] * tint


def glass_recess(
    image_rgba,
    pane_mask,
    light_dir="top-right",
    *,
    depth_strength=0.78,
    contact_strength=0.72,
    glass_attenuation=0.42,
    reflection_strength=0.20,
    seed=0,
    min_pane_px=48,
    erode_px=0,
    feather_px=0.5,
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
    feather_f = float(feather_px)
    if not (_glr_math.isfinite(feather_f) and 0.0 <= feather_f <= 8.0):
        raise ValueError("feather_px must be in 0..8")

    lbl, n_comp = _glr_ndi.label(inside)
    slices = _glr_ndi.find_objects(lbl)
    # Sort pane components deterministically top-to-bottom, left-to-right.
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

    # Compute union bounding box of the whole pane bank for one continuous global reflection field.
    bank_y0 = min(item[4][0].start for item in components)
    bank_y1 = max(item[4][0].stop for item in components)
    bank_x0 = min(item[4][1].start for item in components)
    bank_x1 = max(item[4][1].stop for item in components)
    bank_h = max(1, bank_y1 - bank_y0)
    bank_w = max(1, bank_x1 - bank_x0)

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

    for _, _, _, comp_id, sl, _ in components:
        y0, y1 = sl[0].start, sl[0].stop
        x0, x1 = sl[1].start, sl[1].stop
        ph, pw = y1 - y0, x1 - x0
        m_orig = lbl[sl] == comp_id
        # Border-aware distance from the original pane bezel boundary drives reflection rim occlusion and zero-brightening guards.
        dist_orig = _glr_border_aware_dist(m_orig, y0, y1, x0, x1, h, w)
        m = m_orig
        # Optional inward erosion when a caller passes erode_px > 0 for loose masks; default is 0 so bright items near inner bezels leave no unshaded rim halo.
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

        # Normalized pane coordinates and border-aware interior distance from the active pane boundary.
        u = _glr_np.linspace(0.0, 1.0, pw, dtype=_glr_np.float32)[None, :]
        v = _glr_np.linspace(0.0, 1.0, ph, dtype=_glr_np.float32)[:, None]
        dist_edge = dist_orig if m is m_orig else _glr_border_aware_dist(m, y0, y1, x0, x1, h, w)
        # Keep the outer 2 px bezel jamb free of additive reflection and channel lift so inner bezels never show a bright rim halo.
        refl_rim_t = _glr_np.clip((dist_orig - 2.0) / 3.0, 0.0, 1.0)
        refl_rim = (refl_rim_t * refl_rim_t * (3.0 - 2.0 * refl_rim_t)).astype(_glr_np.float32)

        # 1. Per-pane interior depth: top-down shading, directional inner frame jamb, and back-cavity drop-off.
        if ly <= 0.25:
            vert_depth = (1.0 - v) ** 1.45
            vert_w = max(0.45, min(1.0, -ly if ly < 0.0 else 0.65))
        else:
            vert_depth = v ** 1.45
            vert_w = min(1.0, ly)
        side_dir = max(0.0, lx) * (u ** 1.95) + max(0.0, -lx) * ((1.0 - u) ** 1.95)
        sym_side = 0.16 * ((2.0 * u - 1.0) ** 4)
        rim_px = max(3.0, 0.20 * float(min(pw, ph)))
        rim_ao = _glr_np.exp(-dist_edge / rim_px) * (0.50 + 0.50 * (1.0 - v))
        recess_att = depth_strength * (0.28 + 0.66 * vert_w * vert_depth + 0.28 * side_dir + sym_side + 0.24 * rim_ao)
        recess_gain = _glr_np.exp(-1.68 * recess_att).astype(_glr_np.float32)

        y_lin = lin[..., 0] * _glr_LUMA[0] + lin[..., 1] * _glr_LUMA[1] + lin[..., 2] * _glr_LUMA[2]
        cavity_gain = _glr_back_cavity_depth(lin, y_lin, m, v, lx, ly, ph, pw, depth_strength)
        total_depth_gain = recess_gain * cavity_gain

        # Subtle cool interior ambient shift inside deeper shadow cavities; suppress blue lift inside the outer 2 px bezel jamb.
        cool_t = _glr_np.clip(1.0 - total_depth_gain, 0.0, 1.0) * 0.055
        cool_rgb = _glr_np.stack([1.0 - 0.55 * cool_t, _glr_np.ones_like(cool_t), 1.0 + 0.75 * cool_t * refl_rim], axis=-1)
        work = lin * total_depth_gain[..., None] * cool_rgb

        # 2. Contact occlusion directly under the lowest bright objects in this pane.
        if contact_strength > 0.0:
            occ, occ_cols = _glr_contact_occlusion(y_lin, m, lx, ph, pw)
            if occ_cols > 0:
                contact_panes += 1
                contact_px_total += int((occ > 0.08).sum())
                contact_gain = _glr_np.exp(-1.60 * contact_strength * occ).astype(_glr_np.float32)
                work = work * contact_gain[..., None]

        # 3. Slight contrast and saturation reduction of contents viewed through glass.
        # Compress bright highlights gently without lifting dark interior recesses into a milky veil.
        if glass_attenuation > 0.0:
            yw = work[..., 0] * _glr_LUMA[0] + work[..., 1] * _glr_LUMA[1] + work[..., 2] * _glr_LUMA[2]
            sat_keep = 1.0 - 0.44 * glass_attenuation
            work = yw[..., None] + sat_keep * (work - yw[..., None])
            hi_rolloff = 1.0 - (0.36 * glass_attenuation) * (yw / (yw + 0.12))
            work = _glr_np.maximum(0.0, work * hi_rolloff[..., None])

        # 4. ONE continuous low-contrast bank-wide reflection sampled in global image coordinates, occluded in the outer 2 px jamb.
        refl = _glr_bank_reflection(x0, x1, y0, y1, bank_x0, bank_y0, bank_w, bank_h, lx, seed_i, reflection_strength)
        work = work + refl * refl_rim[..., None]

        # 5. Smooth inward edge feathering strictly inside active pane support without double-retreating from the bezel.
        if feather_f > 0.0:
            t_edge = _glr_np.clip(dist_edge / (feather_f + 0.5), 0.0, 1.0)
            edge_feather = (t_edge * t_edge * (3.0 - 2.0 * t_edge)).astype(_glr_np.float32)
        else:
            edge_feather = _glr_np.ones((ph, pw), dtype=_glr_np.float32)

        # Convert back to sRGB and blend strictly inside active pane & edit support (ADR 0163 byte-exact outside).
        srgb_new = _glr_np.clip(_glr_np.rint(_glr_srgb(work) * 255.0), 0.0, 255.0).astype(_glr_np.float32)
        src_u8 = img[sl][..., :3].astype(_glr_np.float32)
        w_eff = _glr_np.where(active, blend * edge_feather, 0.0)[..., None]
        blended = _glr_np.clip(_glr_np.rint(src_u8 * (1.0 - w_eff) + srgb_new * w_eff), 0.0, 255.0).astype(_glr_np.uint8)
        # Hard guard: no pixel in the outer 2 px of any pane may brighten in luma above source.
        outer_rim = active & (dist_orig <= 2.0)
        if outer_rim.any():
            src_rim_u8 = img[sl][..., :3]
            b_luma = blended[..., 0].astype(_glr_np.float32) * _glr_LUMA[0] + blended[..., 1].astype(_glr_np.float32) * _glr_LUMA[1] + blended[..., 2].astype(_glr_np.float32) * _glr_LUMA[2]
            s_luma = src_u8[..., 0] * _glr_LUMA[0] + src_u8[..., 1] * _glr_LUMA[1] + src_u8[..., 2] * _glr_LUMA[2]
            bright_rim = outer_rim & (b_luma > s_luma)
            if bright_rim.any():
                blended[bright_rim] = _glr_np.minimum(blended[bright_rim], src_rim_u8[bright_rim])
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
        "featherPx": round(float(feather_f), 2),
    }
    return {
        "revision": GLASS_RECESS_REVISION,
        "pixels": out,
        "panes": pane_reports,
        "measurements": measurements,
    }
