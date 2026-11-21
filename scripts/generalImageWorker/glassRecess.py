# Host-shipped glass_recess experiment prelude. Through-glass mode adds a shared
# reflection over the contents relight. Legacy mode retains the original look.
import math as _glr_math
import numpy as _glr_np
from scipy import ndimage as _glr_ndi

GLASS_RECESS_REVISION = "glass-recess-v5"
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


def _glr_erode_frame_keypad_fringe(img, inside_full, m_orig, y0, y1, x0, x1, h, w, contents=False):
    """Erodes outer mask spillover onto flat door frames or keypads and detects concave keypad notches."""
    ph, pw = m_orig.shape
    pad = 8
    py0, py1 = max(0, y0 - pad), min(h, y1 + pad)
    px0, px1 = max(0, x0 - pad), min(w, x1 + pad)
    oy0, ox0 = y0 - py0, x0 - px0

    sub_rgb = img[py0:py1, px0:px1, :3].astype(_glr_np.float32)
    sub_luma = sub_rgb[..., 0] * _glr_LUMA[0] + sub_rgb[..., 1] * _glr_LUMA[1] + sub_rgb[..., 2] * _glr_LUMA[2]
    sub_chroma = sub_rgb.max(axis=-1) - sub_rgb.min(axis=-1)
    m_pad = _glr_np.zeros((py1 - py0, px1 - px0), dtype=bool)
    m_pad[oy0:oy0 + ph, ox0:ox0 + pw] = m_orig
    other_panes = inside_full[py0:py1, px0:px1] & (~m_pad)

    # Sample the surrounding metal door frame 2..6 px outside this pane (excluding adjacent panes).
    out_ring = _glr_ndi.binary_dilation(m_pad, iterations=6) & (~_glr_ndi.binary_dilation(m_pad, iterations=2)) & (~other_panes)
    out_neutral = out_ring & (sub_chroma <= 22.0)
    frame_sel = out_neutral if int(out_neutral.sum()) >= 24 else out_ring
    m_clean = m_orig
    frame_rgb = None
    if int(frame_sel.sum()) >= 12:
        frame_rgb = _glr_np.median(sub_rgb[frame_sel], axis=0)
        frame_luma = float(frame_rgb[0] * _glr_LUMA[0] + frame_rgb[1] * _glr_LUMA[1] + frame_rgb[2] * _glr_LUMA[2])
        frame_chroma = float(frame_rgb.max() - frame_rgb.min())

        # Detect high-contrast neutral metallic hardware (e.g. digital keypad buttons) immediately outside this pane.
        mean_l = _glr_ndi.uniform_filter(sub_luma, size=5)
        mean_l2 = _glr_ndi.uniform_filter(sub_luma * sub_luma, size=5)
        local_std = _glr_np.sqrt(_glr_np.maximum(mean_l2 - mean_l * mean_l, 0.0))
        out_band = _glr_ndi.binary_dilation(m_pad, iterations=6) & (~m_pad) & (~other_panes)
        keypad_out = out_band & (local_std > 16.0) & (sub_chroma <= 28.0)
        near_keypad = _glr_ndi.binary_dilation(keypad_out, iterations=4)[oy0:oy0 + ph, ox0:ox0 + pw]

        patch_rgb = sub_rgb[oy0:oy0 + ph, ox0:ox0 + pw]
        patch_luma = sub_luma[oy0:oy0 + ph, ox0:ox0 + pw]
        patch_chroma = sub_chroma[oy0:oy0 + ph, ox0:ox0 + pw]
        patch_std = local_std[oy0:oy0 + ph, ox0:ox0 + pw]
        dist_in = _glr_border_aware_dist(m_orig, y0, y1, x0, x1, h, w)
        spill_width = max(8.0, 0.20 * min(ph, pw)) if contents else 8.0
        rim8 = m_orig & (dist_in <= spill_width)
        rim4 = m_orig & (dist_in <= 4.0)
        outer1 = m_orig & (dist_in <= 1.2)

        # Flat door-frame spillover: outer rim pixels closely matching the flat neutral door metal,
        # gated on genuine frame-vs-interior contrast so uniform synthetic panes or same-tone glass are never eroded.
        diff_frame = _glr_np.abs(patch_rgb - frame_rgb[None, None, :]).max(axis=-1)
        inner_core = m_orig & (dist_in > 6.0)
        has_interior_contrast = bool(inner_core.any() and float(_glr_np.median(diff_frame[inner_core])) >= 16.0)
        frame_spill = (
            rim8
            & has_interior_contrast
            & (frame_chroma <= 20.0)
            & (patch_chroma <= 14.0)
            & (diff_frame <= 9.0)
            & (_glr_np.abs(patch_luma - frame_luma) <= 8.0)
        )
        # Keypad spillover: outer 1-4 px rim bordering high-contrast keypad buttons with neutral metallic bezel/button tones.
        keypad_spill = (
            rim4
            & near_keypad
            & (patch_chroma <= 18.0)
            & (
                (diff_frame <= 14.0)
                | ((_glr_np.abs(patch_luma - frame_luma) <= 36.0) & (patch_std >= 12.0))
                | ((dist_in <= 3.0) & (patch_luma >= frame_luma + 12.0) & (patch_chroma <= 14.0))
            )
        )
        spill_cand = frame_spill | keypad_spill
        if contents:
            # Light metallic highlights on badges and lock faces can sit
            # entirely within a connected patch of accidental frame coverage.
            next_to_frame = _glr_ndi.binary_dilation(frame_spill, iterations=3)
            spill_cand |= rim8 & next_to_frame & (patch_chroma <= 12) & (patch_luma > frame_luma + 9)
        if spill_cand.any():
            # Restrict erosion to spillover pixels 8-connected to the outer boundary so interior objects never get holes.
            sp_lbl, _ = _glr_ndi.label(spill_cand, structure=_glr_np.ones((3, 3), dtype=bool))
            touch_ids = _glr_np.unique(sp_lbl[outer1 & spill_cand])
            touch_ids = touch_ids[touch_ids > 0]
            if touch_ids.size > 0:
                connected_spill = _glr_np.isin(sp_lbl, touch_ids)
                # Erode 1 extra px along the inner seam of contiguous flat-frame spillover to clear the 1 px bezel AA transition.
                if int(connected_spill.sum()) >= 20:
                    frame_edge = _glr_ndi.binary_dilation(connected_spill, iterations=1) & rim8 & (~connected_spill) & (diff_frame <= 14.0) & (patch_chroma <= 14.0) & (patch_luma >= frame_luma - 14.0)
                    connected_spill = connected_spill | frame_edge
                cand_m = m_orig & (~connected_spill)
                if int(cand_m.sum()) >= max(24, int(0.55 * int(m_orig.sum()))):
                    m_clean = cand_m

    # Detect concave side notches where a pane mask indents inward around an adjacent keypad/latch across a bright item.
    indent_edge = _glr_np.zeros((ph, pw), dtype=bool)
    if ph >= 24 and pw >= 16:
        row_has = m_clean.any(axis=1)
        row_ids = _glr_np.nonzero(row_has)[0]
        if row_ids.size >= 16:
            mid_lo = int(round(0.14 * ph))
            mid_hi = int(round(0.86 * ph))
            left_x = _glr_np.argmax(m_clean, axis=1)
            right_x = (pw - 1) - _glr_np.argmax(m_clean[:, ::-1], axis=1)
            mid_rows = row_ids[(row_ids >= mid_lo) & (row_ids < mid_hi)]
            if mid_rows.size >= 10:
                ref_l = float(_glr_np.percentile(left_x[mid_rows], 18.0))
                ref_r = float(_glr_np.percentile(right_x[mid_rows], 82.0))
                for r in mid_rows.tolist():
                    lx_r = int(left_x[r])
                    rx_r = int(right_x[r])
                    if lx_r >= ref_l + 2.5 and lx_r > 0:
                        indent_edge[r, lx_r] = True
                    if rx_r <= ref_r - 2.5 and rx_r < pw - 1:
                        indent_edge[r, rx_r] = True
    return m_clean, indent_edge, frame_rgb


def _glr_back_cavity_depth(lin, y_lin, m, u, v, lx, ly, ph, pw, depth_strength):
    # Separate brighter/chromatic foreground items from the darker empty cavity behind them
    # using masked Gaussian smoothing so back-wall deepening and wall/corner AO never introduce cutout halos.
    if depth_strength <= 0.0:
        return _glr_np.ones((ph, pw), dtype=_glr_np.float32), _glr_np.zeros((ph, pw), dtype=_glr_np.float32)
    mf = m.astype(_glr_np.float32)
    min_dim = float(min(pw, ph))
    sig_s = max(1.1, 0.028 * min_dim)
    den = _glr_np.maximum(_glr_ndi.gaussian_filter(mf, sigma=sig_s), 1e-4)
    y_s = _glr_ndi.gaussian_filter(y_lin * mf, sigma=sig_s) / den
    vals = y_s[m]
    if vals.size < 20:
        return _glr_np.ones((ph, pw), dtype=_glr_np.float32), _glr_np.zeros((ph, pw), dtype=_glr_np.float32)
    q15, q50, q85 = _glr_np.percentile(vals, [15.0, 50.0, 85.0])
    spread = float(q85 - q15)
    if spread < 0.022:
        return _glr_np.ones((ph, pw), dtype=_glr_np.float32), _glr_np.zeros((ph, pw), dtype=_glr_np.float32)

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
    cavity_att = depth_strength * cavity_prob * (0.58 + 0.58 * item_halo + 0.38 * ((1.0 - v) ** 1.3))

    # 3D silhouette wrap shading + cubby side-wall and corner ambient occlusion where items meet cubby walls.
    sig_core = max(2.4, 0.095 * min_dim)
    item_core = _glr_ndi.gaussian_filter(item_prob, sigma=sig_core)
    core_peak = float(item_core[m].max()) if m.any() else 0.0
    if core_peak > 0.15:
        norm_core = _glr_np.clip(item_core / core_peak, 0.0, 1.0)
        item_wrap = item_prob * (1.0 - norm_core) * (0.58 + 0.42 * (1.0 - v))
    else:
        item_wrap = _glr_np.zeros((ph, pw), dtype=_glr_np.float32)

    wall_prox = _glr_np.maximum(_glr_np.exp(-u / 0.155), _glr_np.exp(-(1.0 - u) / 0.155))
    corner_prox = wall_prox * _glr_np.maximum((1.0 - v) ** 1.6, v ** 2.3)
    wall_contact_ao = item_prob * (0.50 * wall_prox + 0.36 * corner_prox)
    wrap_att = depth_strength * (0.36 * item_wrap + 0.48 * wall_contact_ao)

    return _glr_np.exp(-1.54 * (cavity_att + wrap_att)).astype(_glr_np.float32), item_prob.astype(_glr_np.float32)


def _glr_contact_occlusion(y_lin, m, item_prob, v, lx, ph, pw):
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
    sigma_up = max(1.8, 0.068 * ph)
    shift_x = int(round(-lx * max(1.0, 0.04 * pw)))
    cols = _glr_np.nonzero(has_obj)[0]
    for c in cols:
        yb = int(bot_row[c])
        r0 = max(0, yb - max(3, int(round(0.08 * ph))))
        col_mask = obj[r0:yb + 1, c]
        obj_y = float(y_s[r0:yb + 1, c][col_mask].mean()) if col_mask.any() else float(y_s[yb, c])
        w_col = min(1.0, max(0.35, (obj_y - float(q20)) / max(0.08, float(q92 - q20))))
        below_px = int(m[yb + 1:, c].sum())
        has_shelf_below = below_px >= 2
        near_bottom = yb >= int(round(0.68 * (ph - 1)))
        if not (has_shelf_below or near_bottom):
            w_col *= 0.45
        dy = yy[:, 0] - float(yb)
        down_f = _glr_np.exp(-0.5 * (_glr_np.maximum(dy, 0.0) / sigma_down) ** 2)
        up_f = (0.76 if not has_shelf_below else 0.50) * _glr_np.exp(-0.5 * (_glr_np.minimum(dy, 0.0) / sigma_up) ** 2)
        col_occ = _glr_np.where(dy >= 0.0, down_f, up_f) * w_col
        col_occ = _glr_np.where(dy < -2.6 * sigma_up, 0.0, col_occ)
        tc = min(pw - 1, max(0, c + shift_x))
        _glr_np.maximum(occ[:, tc], col_occ, out=occ[:, tc])
        if tc != c:
            _glr_np.maximum(occ[:, c], 0.75 * col_occ, out=occ[:, c])

    # Cubby-floor contact crease and lower-flank bounce occlusion where items rest against the bottom shelf.
    lower_band = m & (v >= 0.76)
    if lower_band.any():
        floor_presence = _glr_np.clip(_glr_ndi.gaussian_filter(item_prob * (v >= 0.72).astype(_glr_np.float32), sigma=(max(1.5, 0.05 * ph), max(1.5, 0.08 * pw))) * 1.45, 0.0, 1.0)
        floor_crease = _glr_np.exp(-((1.0 - v) / 0.064) ** 2)
        v_bot = _glr_np.clip((v - 0.78) / 0.22, 0.0, 1.0)
        floor_ao = (0.72 * floor_crease + 0.40 * (v_bot ** 2.0)) * _glr_np.maximum(0.35, floor_presence)
        occ = _glr_np.maximum(occ, _glr_np.clip(floor_ao, 0.0, 1.0).astype(_glr_np.float32))

    occ = _glr_ndi.gaussian_filter(occ, sigma=(0.85, max(1.4, 0.055 * pw)))
    occ = _glr_np.clip(occ, 0.0, 1.0) * mf
    return occ, int(cols.size)


def _glr_bank_reflection(x0, x1, y0, y1, bank_x0, bank_y0, bank_w, bank_h, lx, seed, reflection_strength):
    # Compute ONE continuous low-contrast specular sheen across the whole bank in global image coordinates.
    # Combines a faint bank-wide Fresnel sky/ceiling gradient with broad tilted environmental light reflections
    # in global bank coordinates so every pane reads behind one flat plane of glass without repeating per-pane stripes.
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
    theta = tilt_sign * (0.38 + 0.14 * (r_ang - 0.5))
    ct = _glr_math.cos(theta)
    st_ang = _glr_math.sin(theta)
    s = (gx - 0.5) * ct + (gy - 0.5) * st_ang

    # Single broad tilted overhead reflection band sweeping continuously across the bank plane (never repeated per pane).
    s0 = -0.22 + 0.44 * r_pos
    band = _glr_np.exp(-0.5 * ((s - s0) / 0.155) ** 2)

    # Subtle continuous bank-wide Fresnel ceiling gradient so off-peak panes still share the same flat glass plane.
    horiz_env = gx if lx >= -0.15 else (1.0 - gx)
    env_sheen = 0.20 * (0.22 + 0.78 * (_glr_np.clip(0.65 * (1.0 - gy) + 0.35 * horiz_env, 0.0, 1.0) ** 1.30))

    # Upper rows reflect brighter ceiling/skylights while lower rows fall off softly toward the room floor.
    vert_env = 0.26 + 0.74 * ((1.0 - _glr_np.clip(gy, 0.0, 1.0)) ** 1.25)
    field = _glr_np.clip((env_sheen + 0.94 * band) * vert_env, 0.0, 1.0).astype(_glr_np.float32)

    # Concave physical indoor Fresnel glass reflectance (~0.0086 linear peak at default reflection_strength=0.20,
    # saturating gently at <= 0.022 linear at 1.0) so default specular sheen is unmistakably legible across the
    # bank without turning milky or repeating at high reflection_strength.
    peak_lin = 0.0215 * (float(reflection_strength) ** 0.57)
    tint = _glr_np.array(
        [0.93 + 0.04 * (r_tint - 0.5), 0.99, 1.06 - 0.04 * (r_tint - 0.5)],
        dtype=_glr_np.float32,
    )
    return (field * peak_lin)[..., None] * tint


def _glr_contents_support(m, dist, indent, narrow):
    # Opening removes thin excursions into latches and trim. Preserve the broad
    # pane corners and keep a separate inward safety margin around every edge.
    radius = max(2, min(10, int(round(narrow * 0.12))))
    xy = _glr_np.arange(-radius, radius + 1)
    disk = xy[:, None] ** 2 + xy[None, :] ** 2 <= radius ** 2
    opened = _glr_ndi.binary_dilation(dist > radius, structure=disk)
    protected = m & _glr_ndi.binary_dilation(opened, iterations=2)
    if indent.any():
        protected &= ~indent
    return protected


def _glr_separate_joined_panes(img, inside, labels, slices, min_px):
    # Some masks join whole cubbies along the door metal. A match to the
    # surrounding source frame can split those joins before measuring depth.
    support = inside.copy()
    areas = _glr_np.bincount(labels.ravel())
    pane_areas = [areas[label] for label, (ys, xs) in enumerate(slices, 1)
                  if min(ys.stop - ys.start, xs.stop - xs.start) >= 24 and areas[label] >= min_px]
    typical_area = float(_glr_np.median(pane_areas)) if len(pane_areas) >= 4 else None
    for label, (ys, xs) in enumerate(slices, 1):
        y0, y1, x0, x1 = ys.start, ys.stop, xs.start, xs.stop
        h, w = y1 - y0, x1 - x0
        if min(h, w) < 24 or (typical_area is not None and areas[label] < 1.65 * typical_area):
            continue
        m = labels[ys, xs] == label
        py0, py1 = max(0, y0 - 6), min(img.shape[0], y1 + 6)
        px0, px1 = max(0, x0 - 6), min(img.shape[1], x1 + 6)
        crop = _glr_np.s_[py0:py1, px0:px1]
        in_crop = _glr_np.s_[y0 - py0:y1 - py0, x0 - px0:x1 - px0]
        outer = _glr_np.zeros(inside[crop].shape, dtype=bool)
        outer[in_crop] = m
        ring = _glr_ndi.binary_dilation(outer, iterations=5) & ~inside[crop]
        if ring.sum() < 24:
            continue
        frame = _glr_np.median(img[crop][ring, :3], axis=0)
        rgb = img[ys, xs, :3].astype(_glr_np.float32)
        delta = rgb - frame
        delta_luma = delta @ _glr_LUMA
        hue_delta = _glr_np.max(_glr_np.abs(delta - delta_luma[..., None]), axis=-1)
        matches_frame = m & (_glr_np.abs(delta_luma) < 25) & (hue_delta < 8)
        edge = m & ~_glr_ndi.binary_erosion(m)
        connected = _glr_ndi.binary_propagation(matches_frame & edge, mask=matches_frame)
        nonmetal = m & ~connected
        # Require substantial glass on both sides. A tiny highlight, item edge
        # or a notch for a keypad is insufficient evidence of another pane.
        radius = max(2, min(5, round(min(h, w) * 0.08)))
        core = _glr_ndi.binary_erosion(nonmetal, iterations=radius)
        core_ids, _ = _glr_ndi.label(core)
        minimum_core = max(min_px, round(0.14 * (typical_area or areas[label])))
        sizes = _glr_np.bincount(core_ids.ravel())
        large = sizes >= minimum_core
        large[0] = False
        if large.sum() < 2:
            continue
        near_core = _glr_ndi.binary_dilation(large[core_ids], iterations=radius + 1)
        usable = nonmetal & near_core
        groups, _ = _glr_ndi.label(usable)
        group_sizes = _glr_np.bincount(groups.ravel())
        keep = group_sizes >= minimum_core
        keep[0] = False
        if keep.sum() >= 2:
            support[ys, xs][m] = keep[groups][m]
    return support


def _glr_clear_rail_pair(img, inside, m, y0, y1, x0, x1, *, side=False):
    h, w = m.shape
    rim = min(36, round(0.30 * h))
    if rim < 8 or w < 18:
        return m

    # Use enough of the edge to reject an item outline halfway down the pane.
    # Leave out the corners, where a keypad or nameplate can break the seam.
    inset = w // (8 if side else 6)
    middle = slice(x0 + inset, x1 - inset)
    patch = img[y0:y1, middle, :3].astype(_glr_np.float32)
    result = m.copy()
    for reverse, sample in (
        (False, slice(max(0, y0 - 9), max(0, y0 - 2))),
        (True, slice(y1 + 2, y1 + 9)),
    ):
        external = img[sample, middle, :3][~inside[sample, middle]]
        if len(external) < max(12, patch.shape[1] * 2):
            continue
        metal = _glr_np.median(external, axis=0)
        edge = patch[-rim:][::-1] if reverse else patch[:rim]
        diff = edge - metal
        delta_luma = diff @ _glr_LUMA
        delta_chroma = _glr_np.max(_glr_np.abs(diff - delta_luma[..., None]), axis=-1)
        outer_metal = ((_glr_np.abs(delta_luma) < 19) & (delta_chroma < 13)).mean(axis=1)
        rail_depth = min(rim - 2, 9)
        # Keypads can interrupt most of the centre of a side stile.
        rail_share = 0.46 if side else 0.65
        rail = _glr_np.flatnonzero(
            (outer_metal[:rail_depth] > rail_share)
            & (outer_metal[1:rail_depth + 1] > rail_share)
            & (outer_metal[2:rail_depth + 2] > rail_share)
        )
        if rail.size == 0:
            continue
        interior = (delta_luma < -16) | (delta_luma > 23) | (delta_chroma > 13)
        share = interior.mean(axis=1)
        transition = _glr_np.flatnonzero((share[:-2] > 0.58) & (share[1:-1] > 0.58) & (share[2:] > 0.58))
        transition = transition[transition >= max(5, rail[0] + 3)]
        if not transition.size:
            continue
        cutoff = int(transition[0])

        # Follow a slanted seam using a sustained step through the original
        # image. A broad rail can also contain a bright lock or dark screws.
        start, stop = max(0, cutoff - 5), min(rim - 2, cutoff + 6)
        stable = interior[:-2] & interior[1:-1] & interior[2:]
        near = stable[start:stop]
        columns = _glr_np.flatnonzero(near.any(axis=0))
        slope = 0.0
        if columns.size >= 8:
            edges = _glr_np.argmax(near[:, columns], axis=0) + start
            slope = float(_glr_np.clip(_glr_np.polyfit(columns, edges, 1)[0], -0.35, 0.35))
        cuts = cutoff + _glr_np.clip(slope * (_glr_np.arange(w) - (w - 1) / 2), -5, 5)
        side_distance = _glr_np.arange(h)[:, None]
        if reverse:
            side_distance = side_distance[::-1]
        result &= side_distance >= cuts[None, :]
    return result


def _glr_clear_metal_bands(img, inside, m, y0, y1, x0, x1):
    # A loose mask can swallow a whole side stile as well as a top or bottom
    # rail. Use the same source-image seam test in both directions.
    across = _glr_clear_rail_pair(img, inside, m, y0, y1, x0, x1)
    down = _glr_clear_rail_pair(img.swapaxes(0, 1), inside.T, m.T, x0, x1, y0, y1, side=True)
    return across & down.T


def _glr_cubby_back(rgb, luma, m):
    # A row can contain shelf material that is lighter than the back wall. Sample
    # its sides as well as the darkest interior, so the shelf itself is not an item.
    h, w = m.shape
    ys, xs = _glr_np.nonzero(m)
    values = luma[ys, xs]
    dark = values <= _glr_np.percentile(values, 25)
    sample = rgb[ys[dark], xs[dark]]
    ambient = _glr_np.median(sample, axis=0)
    back = _glr_np.tile(ambient, (h, 1))
    shelf_rows = _glr_np.zeros(h, dtype=bool)
    for y in _glr_np.unique(ys):
        row = _glr_np.flatnonzero(m[y])
        flank = max(2, min(row.size // 4, round(w * 0.13)))
        if row.size < 2 * flank:
            continue
        left = _glr_np.median(rgb[y, row[:flank]], axis=0)
        right = _glr_np.median(rgb[y, row[-flank:]], axis=0)
        # Both flanks can be covered by a wide item. Allow only a small row
        # correction unless a neutral shelf crosses the bottom of the pane.
        left_l, right_l = float(left @ _glr_LUMA), float(right @ _glr_LUMA)
        pick = left if left_l < right_l else right
        chroma_delta = (pick - pick @ _glr_LUMA) - (ambient - ambient @ _glr_LUMA)
        if _glr_np.max(_glr_np.abs(chroma_delta)) < 13:
            shelf = y >= 0.76 * h and abs(left_l - right_l) < 11 and _glr_np.max(_glr_np.abs(left - right)) < 15
            back[y] = pick if shelf else ambient + _glr_np.clip(pick - ambient, -8, 8)
            shelf_rows[y] = shelf
    smoothed = _glr_ndi.gaussian_filter1d(back, 1.5, axis=0)
    # Blurring a genuine shelf transition into darker back-wall rows makes
    # the shelf edge look like a bright object and spreads its contact shadow.
    smoothed[shelf_rows] = back[shelf_rows]
    # Require a tonal step before treating a neutral row near the base as a shelf.
    rise = back[3:] @ _glr_LUMA - back[:-3] @ _glr_LUMA
    shelf_edges = _glr_np.flatnonzero(shelf_rows[3:] & (rise >= 10)) + 3
    shelf_edge = int(shelf_edges[0]) if shelf_edges.size else None
    return smoothed, ambient, shelf_edge


def _glr_shelf_contact(item, m, shelf_edge, lx):
    h, w = m.shape
    item_bottom = h - 1 - _glr_np.argmax(item[::-1], axis=0)
    pane_bottom = h - 1 - _glr_np.argmax(m[::-1], axis=0)
    # Trace the slanted aperture floor column by column. A visible inner
    # shelf can support an item above that floor if their edges meet.
    reach = max(3, 0.045 * h)
    on_floor = pane_bottom - item_bottom <= reach
    on_shelf = (_glr_np.abs(item_bottom + 1 - shelf_edge) <= reach) if shelf_edge is not None else False
    supported = item.any(axis=0) & (on_floor | on_shelf)
    anchor = _glr_np.where(on_floor, _glr_np.minimum(item_bottom, pane_bottom - 3), item_bottom + 1)
    dy = _glr_np.arange(h, dtype=_glr_np.float32)[:, None] - anchor[None, :]
    sigma = _glr_np.where(dy < 0, max(1.5, 0.034 * h), max(1.5, 0.040 * h))
    contact = _glr_np.exp(-0.5 * (dy / sigma) ** 2) * supported
    # Slight lateral spread puts shadow onto the shelf without tracing the
    # whole cutout. Keep the darkest part directly under the item.
    soft = _glr_ndi.gaussian_filter1d(contact, max(1.0, 0.045 * w), axis=1, mode="constant")
    shift = int(round(-lx * 0.035 * w))
    if shift:
        shifted = _glr_np.zeros_like(soft)
        if shift > 0:
            shifted[:, shift:] = soft[:, :-shift]
        else:
            shifted[:, :shift] = soft[:, -shift:]
        soft = 0.8 * soft + 0.2 * shifted
    return soft


def _glr_confirm_item_contours(rgb, colour_contrast, item, distance, pane_pixels, frame_rgb):
    # A smooth empty cubby can cross the colour threshold without containing
    # an object. Require a real step at the detected silhouette, clear of the
    # pane perimeter and with more support than a screw or a horizontal rail.
    labels, _ = _glr_ndi.label(item)
    area = _glr_np.bincount(labels.ravel())
    border = item & ~_glr_ndi.binary_erosion(item, iterations=2) & (distance > 3)
    gx = _glr_np.max(_glr_ndi.maximum_filter1d(rgb, 3, axis=1) - _glr_ndi.minimum_filter1d(rgb, 3, axis=1), axis=-1)
    gy = _glr_np.max(_glr_ndi.maximum_filter1d(rgb, 3, axis=0) - _glr_ndi.minimum_filter1d(rgb, 3, axis=0), axis=-1)
    boundary_count = _glr_np.bincount(labels[border], minlength=area.size)
    x_steps = _glr_np.bincount(labels[border & (gx > 18)], minlength=area.size)
    y_steps = _glr_np.bincount(labels[border & (gy > 18)], minlength=area.size)
    hard_steps = _glr_np.bincount(labels[border & (_glr_np.maximum(gx, gy) > 46)], minlength=area.size)
    natural_outline = _glr_np.minimum(x_steps, y_steps) >= _glr_np.maximum(4, 0.075 * boundary_count)
    pasted_outline = hard_steps >= _glr_np.maximum(8, 0.15 * boundary_count)
    # An item cut off by the pane edge can have little visible contour. Use
    # coherent colour against the cubby, or colour plus a weaker two-axis edge.
    hue_pixels = _glr_np.bincount(labels[item & (colour_contrast > 18)], minlength=area.size)
    colour_boundary = hue_pixels >= _glr_np.maximum(18, 0.18 * area)
    colour_item = _glr_np.zeros(area.shape, dtype=bool)
    if frame_rgb is not None:
        # Compare chromaticity so the sunlit frame and a shaded rear panel
        # made of the same painted metal don't read as different objects.
        luma = rgb @ _glr_LUMA
        frame_luma = float(frame_rgb @ _glr_LUMA)
        tint = (rgb - luma[..., None]) / (luma[..., None] + 20)
        frame_tint = (frame_rgb - frame_luma) / (frame_luma + 20)
        material = (_glr_np.max(_glr_np.abs(tint - frame_tint), axis=-1) > 0.12) & (_glr_np.ptp(rgb, axis=-1) > 23)
        vivid_pixels = _glr_np.bincount(labels[item & material], minlength=area.size)
        weak_item_outline = (_glr_np.minimum(x_steps, y_steps) >= 4) & (_glr_np.maximum(x_steps, y_steps) >= 8)
        colour_item = (vivid_pixels >= _glr_np.maximum(20, 0.34 * area)) & weak_item_outline
    keep = (area >= max(10, round(pane_pixels * 0.018))) & (natural_outline | pasted_outline | colour_boundary | colour_item)
    keep[0] = False
    return _glr_ndi.binary_fill_holes(keep[labels])


def _glr_detach_shelf(item, luma, chroma):
    # Local contrast can join a bright neutral shelf to the object it holds.
    # Separate that strip at the foot only when it extends on both sides.
    labels, _ = _glr_ndi.label(item)
    for label, (ys, xs) in enumerate(_glr_ndi.find_objects(labels), 1):
        component = labels[ys, xs] == label
        hue = chroma[ys, xs]
        coloured = component & (hue > 18)
        if coloured.sum() < max(12, 0.25 * component.sum()):
            continue
        h, w = component.shape
        last_colour = _glr_np.flatnonzero(coloured.any(axis=1))[-1]
        floor_y = last_colour + 1
        if floor_y < h * 0.62 or not 2 <= h - floor_y <= max(4, round(h * 0.25)):
            continue
        feet = _glr_np.flatnonzero(coloured[max(0, floor_y - 3):floor_y].any(axis=0))
        left, right = feet[0], feet[-1] + 1
        if left < 3 or w - right < 3:
            continue
        strip = component[floor_y:floor_y + 2] & (hue[floor_y:floor_y + 2] < 11)
        if not (strip[:, :left].mean() >= 0.65 and strip[:, right:].mean() >= 0.65 and strip[:, left:right].mean() >= 0.65):
            continue
        lum = luma[ys, xs]
        step = lum[floor_y:floor_y + 2].mean(axis=0) - lum[max(0, floor_y - 3):floor_y].mean(axis=0)
        if min(_glr_np.median(step[:left]), _glr_np.median(step[right:])) < 9:
            continue
        pane_item = item[ys, xs]
        pane_item[floor_y:] &= ~component[floor_y:]
    return item


def _glr_aligned_shelf_contact(item, luma, m):
    h, w = m.shape
    labels, _ = _glr_ndi.label(item)
    shelf = _glr_np.zeros((h, w), dtype=_glr_np.float32)
    for label, (ys, xs) in enumerate(_glr_ndi.find_objects(labels), 1):
        component = labels[ys, xs] == label
        height, width = component.shape
        occupied = component.any(axis=0)
        bottom = ys.stop - 1 - _glr_np.argmax(component[::-1], axis=0)
        base = int(_glr_np.percentile(bottom[occupied], 80))
        tolerance = max(2, round(min(height * 0.16, w * 0.13)))
        if base < 0.50 * h:
            continue

        # A shelf edge spans several columns outside the item's silhouette.
        # Look only near the base so a remote shelf or a wall seam casts no shadow.
        spread = max(3, round(width * 0.32))
        left, right = max(0, xs.start - spread), min(w, xs.stop + spread)
        top, stop = max(2, base - 1), min(h - 2, base + tolerance + 2)
        shelf_y = base + 1
        if top < stop:
            flank = m[:, left:right] & ~item[:, left:right]
            valid = flank[top - 2:stop - 2] & flank[top + 1:stop + 1]
            step = luma[top + 1:stop + 1, left:right] - luma[top - 2:stop - 2, left:right]
            lights = ((step >= 9) & valid).sum(axis=1)
            darks = ((step <= -9) & valid).sum(axis=1)
            matches = _glr_np.maximum(lights, darks)
            supported = matches >= _glr_np.maximum(4, 0.58 * valid.sum(axis=1))
            if supported.any():
                score = _glr_np.where(supported, matches / (1.0 + 0.32 * _glr_np.abs(_glr_np.arange(top, stop) - shelf_y)), 0.0)
                shelf_y = int(top + _glr_np.argmax(score))
            elif base < 0.70 * h:
                continue
        # Project the weight-bearing part of this item onto one shelf line.
        # Tall side contours and higher item edges do not make contact.
        feet = occupied & (bottom >= base - tolerance)
        footprint = _glr_np.zeros(right - left, dtype=_glr_np.float32)
        footprint[xs.start - left:xs.stop - left] = feet
        footprint = _glr_ndi.gaussian_filter1d(footprint, max(0.9, 0.09 * width), mode="constant")
        sigma = max(1.25, min(0.04 * h, 0.08 * width))
        y_start, y_stop = max(0, shelf_y - round(2 * sigma)), min(h, shelf_y + round(4 * sigma) + 1)
        dy = _glr_np.arange(y_start, y_stop, dtype=_glr_np.float32) - shelf_y
        fade = _glr_np.exp(-0.5 * (dy / _glr_np.where(dy < 0, 0.55 * sigma, sigma)) ** 2)
        shadow = fade[:, None] * footprint
        area = shelf[y_start:y_stop, left:right]
        _glr_np.maximum(area, shadow, out=area)
    return shelf * m


def _glr_reference_light(reference_rgba, rect):
    """Fit a smooth RGB field to an empty reference aperture, without transporting its pixels."""
    ref = _glr_np.asarray(reference_rgba)
    if ref.dtype != _glr_np.uint8 or ref.ndim != 3 or ref.shape[2] != 4 or ref.shape[0] * ref.shape[1] > 4_194_304:
        raise ValueError("reference_rgba must be a bounded uint8 HxWx4 image")
    x, y, w, h = map(float, rect)
    if not (0 <= x < x + w <= 1 and 0 <= y < y + h <= 1):
        raise ValueError("reference_pane must be a normalized interior rectangle")
    rh, rw = ref.shape[:2]
    sample = ref[round(y * rh):round((y + h) * rh), round(x * rw):round((x + w) * rw)]
    if min(sample.shape[:2]) < 12:
        raise ValueError("reference_pane must cover at least 12 by 12 pixels")

    anchors = []
    for row in _glr_np.array_split(sample, 3, axis=0):
        for cell in _glr_np.array_split(row, 3, axis=1):
            opaque = cell[..., 3] >= 250
            if opaque.mean() < 0.75:
                raise ValueError("reference_pane must show an opaque photo of a cubby")
            anchors.append(_glr_np.median(cell[opaque, :3], axis=0))
    rgb = _glr_np.asarray(anchors, dtype=_glr_np.float32)
    if _glr_np.max(rgb @ _glr_LUMA) > 150:
        raise ValueError("reference_pane must stay inside a dim, empty cubby")
    u, v = _glr_np.meshgrid([-2 / 3, 0, 2 / 3], [-2 / 3, 0, 2 / 3])
    u, v = u.ravel(), v.ravel()
    design = _glr_np.stack([_glr_np.ones_like(u), u, v, u * v, u * u, v * v], axis=-1)
    fit = _glr_np.linalg.lstsq(design, rgb, rcond=None)[0].astype(_glr_np.float32)
    return fit, rgb.min(axis=0), rgb.max(axis=0), _glr_np.median(rgb, axis=0)


def _glr_match_reference_light(work, ambient, reference_light):
    # Map only the fitted tonal field in normalized pane coordinates. The source
    # still supplies texture, contours and all item colours.
    fit, floor, ceiling, median = reference_light
    h, w = work.shape[:2]
    u = _glr_np.linspace(-1, 1, w, dtype=_glr_np.float32)[None, :, None]
    v = _glr_np.linspace(-1, 1, h, dtype=_glr_np.float32)[:, None, None]
    rgb = _glr_np.clip(fit[0] + u * (fit[1] + u * fit[4]) + v * (fit[2] + v * fit[5]) + u * v * fit[3], floor, ceiling)
    shade = _glr_np.clip(((rgb - median) @ _glr_LUMA) / (float(median @ _glr_LUMA) + 24.0), -0.25, 0.25)
    # Apply the dark reference colour mainly to recesses and the broad light
    # falloff to the relit contents. This keeps bright and colourful items legible.
    dark = 0.025 / (0.025 + work @ _glr_LUMA)
    delta = rgb - ambient
    # Compress the entire RGB vector smoothly so the bound keeps both tint and falloff.
    contrast = _glr_np.max(_glr_np.abs(delta), axis=-1, keepdims=True)
    shadow_rgb = ambient + delta / (1.0 + contrast / 48.0)
    offset = _glr_linear(shadow_rgb / 255.0) - _glr_linear(ambient / 255.0)
    return _glr_np.maximum(0.0, work * (1.0 + 0.55 * shade[..., None]) + 0.85 * dark[..., None] * offset)


def _glr_transmitted_light(rgb, gain, tint, attenuation):
    y = rgb @ _glr_LUMA
    soft_rgb = rgb + (y[..., None] - rgb) * (0.20 * attenuation)
    highlight_gain = 1.0 - 0.19 * attenuation * y / (y + 0.15)
    return soft_rgb * (gain * highlight_gain)[..., None] * tint


def _glr_relight_contents(srgb, m, distance, lx, ly, depth, contact, attenuation, feather, frame_rgb, *, through_glass):
    """Relight, remove matte fringes and seat each detected object into the cubby."""
    h, w = m.shape
    rgb = srgb * 255.0
    luma = rgb @ _glr_LUMA
    back_rgb, ambient, shelf_edge = _glr_cubby_back(rgb, luma, m)
    back_luma = (back_rgb @ _glr_LUMA)[:, None]
    contrast = rgb - back_rgb[:, None, :]
    dl = luma - back_luma
    chroma = _glr_np.max(_glr_np.abs(contrast - dl[..., None]), axis=-1)
    # A dark item can stand out against a light shelf just as a bright one
    # stands out against a dark wall. Hue separates saturated items from metal.
    score = _glr_np.maximum(_glr_np.maximum(dl, -0.65 * dl), 1.28 * chroma)
    item = (score > 14) & m
    item = _glr_ndi.binary_closing(item, iterations=1, border_value=0) & m
    # Closing treats the image edge as exterior. Keep the observed silhouette
    # there when a pane is partially cropped by the photo.
    item[[0, -1], :] = (score[[0, -1], :] > 14) & m[[0, -1], :]
    item[:, [0, -1]] = (score[:, [0, -1]] > 14) & m[:, [0, -1]]
    item = _glr_confirm_item_contours(rgb, chroma, item, distance, int(m.sum()), frame_rgb) & m
    if not through_glass:
        item = _glr_detach_shelf(item, luma, chroma)
    lin = _glr_linear(srgb)
    if not item.any():
        return lin, 0, ambient

    edge_distance = _glr_ndi.distance_transform_edt(item)
    core = edge_distance > 1.5
    # Borrow clean foreground colour across a narrow contour. A light matte
    # may be clipped even when brighter than both the object and the background.
    clean = core.astype(_glr_np.float32)
    clean_weight = _glr_ndi.gaussian_filter(clean, 1.3)
    clean_rgb = _glr_ndi.gaussian_filter(lin * clean[..., None], (1.3, 1.3, 0)) / _glr_np.maximum(clean_weight[..., None], 1e-5)
    clean_luma = 255.0 * (_glr_srgb(clean_rgb) @ _glr_LUMA)
    fringe = item & ~core & (clean_weight > 0.04)
    rim_weight = _glr_np.where(fringe, _glr_np.clip((luma - clean_luma - 5.0) / 25.0, 0.0, 1.0), 0.0)
    lin_item = lin + rim_weight[..., None] * (clean_rgb - lin)

    u = _glr_np.linspace(0, 1, w, dtype=_glr_np.float32)[None, :]
    v = _glr_np.linspace(0, 1, h, dtype=_glr_np.float32)[:, None]
    top_down = 0.6 + 0.4 * max(0.0, -ly)
    away_from_light = (1 - u) if lx >= 0 else u
    # Local ambient hue is bounded so a painted interior does not recolour an item.
    tint = 1.0 + depth * _glr_np.clip((ambient - ambient @ _glr_LUMA) / 100.0, -0.12, 0.12)
    if through_glass:
        # Transmitted light covers the whole aperture. Item contours only
        # locate the narrow matte repair and shelf contact.
        falloff = 0.38 + 0.32 * top_down * v + 0.16 * abs(lx) * away_from_light
        gain = _glr_np.exp(-depth * falloff)
        lin = _glr_transmitted_light(lin, gain, tint, attenuation)
        lin_item = _glr_transmitted_light(lin_item, gain, tint, attenuation)
    else:
        edge_wrap = _glr_np.exp(-edge_distance / max(1.5, 0.07 * min(w, h)))
        shade = 0.29 + 0.59 * top_down * v + 0.20 * abs(lx) * away_from_light + 0.12 * edge_wrap
        item_y = lin_item @ _glr_LUMA
        lin_item += (item_y[..., None] - lin_item) * (0.27 * attenuation)
        lin_item *= (_glr_np.exp(-1.45 * depth * shade) * (1.0 - 0.28 * attenuation * item_y / (item_y + 0.1)))[..., None]
        lin_item *= tint

    shelf = _glr_np.zeros_like(luma)
    if contact > 0:
        shelf = _glr_shelf_contact(item, m, shelf_edge, lx)
        if not through_glass:
            shelf = _glr_np.maximum(shelf, _glr_aligned_shelf_contact(item, luma, m))
    wall = _glr_ndi.gaussian_filter(item.astype(_glr_np.float32), max(2.0, 0.10 * w))
    if through_glass:
        back = lin * _glr_np.exp(-0.14 * depth * wall - 1.45 * contact * shelf)[..., None]
        lin_item *= _glr_np.exp(-0.20 * contact * shelf)[..., None]
    else:
        back = lin * _glr_np.exp(-0.38 * depth * wall - 1.45 * contact * shelf)[..., None]
        lin_item *= _glr_np.exp(-0.50 * contact * shelf)[..., None]

    # Inner decontamination supplies the item colour. On the very outside of
    # the contour, mix against adjacent cubby pixels, never the original rim.
    outside = (m & ~item).astype(_glr_np.float32)
    softness = max(0.38, min(0.62, 0.47 + 0.14 * (feather - 0.5)))
    nearby_back = _glr_ndi.gaussian_filter(outside, 1.25)
    bg = _glr_ndi.gaussian_filter(back * outside[..., None], (1.25, 1.25, 0)) / _glr_np.maximum(nearby_back[..., None], 1e-5)
    bg = _glr_np.where((nearby_back > 0.06)[..., None], bg, back)
    # Feather inward only, so the original silhouette never grows into a rim.
    alpha = _glr_np.clip(1.0 - softness * (2.15 - edge_distance), 0.0, 1.0)
    alpha = _glr_np.where((distance <= 2) | (nearby_back <= 0.06), 1.0, alpha)
    work = _glr_np.where(item[..., None], bg + alpha[..., None] * (lin_item - bg), back)
    return work, int((shelf[m] > 0.08).sum()), ambient


def _glr_relight_legacy(srgb, m, dist_orig, dist_edge, dist_indent, lx, ly, depth_strength, contact_strength, glass_attenuation, reflection):
    ph, pw = m.shape
    lin = _glr_linear(srgb)
    # Normalized pane coordinates and border-aware interior distance from the active pane boundary.
    u = _glr_np.linspace(0.0, 1.0, pw, dtype=_glr_np.float32)[None, :]
    v = _glr_np.linspace(0.0, 1.0, ph, dtype=_glr_np.float32)[:, None]
    # Keep the outer 2 px bezel jamb free of additive reflection and channel lift so inner bezels never show a bright rim halo.
    refl_rim_t = _glr_np.clip((dist_orig - 2.0) / 3.0, 0.0, 1.0)
    refl_rim = (refl_rim_t * refl_rim_t * (3.0 - 2.0 * refl_rim_t)).astype(_glr_np.float32)

    # 1. Per-pane interior depth: top-down shading, directional inner frame jamb, and back-cavity + wall/corner AO.
    if ly <= 0.25:
        vert_depth = (1.0 - v) ** 1.45
        vert_w = max(0.45, min(1.0, -ly if ly < 0.0 else 0.65))
    else:
        vert_depth = v ** 1.45
        vert_w = min(1.0, ly)
    side_dir = max(0.0, lx) * (u ** 1.95) + max(0.0, -lx) * ((1.0 - u) ** 1.95)
    sym_side = 0.20 * ((2.0 * u - 1.0) ** 4)
    rim_px = max(3.0, 0.20 * float(min(pw, ph)))
    rim_ao = _glr_np.exp(-dist_edge / rim_px) * (0.50 + 0.50 * (1.0 - v))
    if dist_indent is not None:
        # Suppress false bezel-jamb darkening along concave keypad cutouts while keeping true straight bezels crisp.
        rim_ao = rim_ao * _glr_np.clip((dist_indent - 0.5) / 3.5, 0.25, 1.0)
    recess_att = depth_strength * (0.28 + 0.66 * vert_w * vert_depth + 0.28 * side_dir + sym_side + 0.24 * rim_ao)
    recess_gain = _glr_np.exp(-1.68 * recess_att).astype(_glr_np.float32)

    y_lin = lin[..., 0] * _glr_LUMA[0] + lin[..., 1] * _glr_LUMA[1] + lin[..., 2] * _glr_LUMA[2]
    cavity_gain, item_prob = _glr_back_cavity_depth(lin, y_lin, m, u, v, lx, ly, ph, pw, depth_strength)
    total_depth_gain = recess_gain * cavity_gain

    # Subtle cool interior ambient shift inside deeper shadow cavities; suppress blue lift inside the outer 2 px bezel jamb.
    cool_t = _glr_np.clip(1.0 - total_depth_gain, 0.0, 1.0) * 0.055
    cool_rgb = _glr_np.stack([1.0 - 0.55 * cool_t, _glr_np.ones_like(cool_t), 1.0 + 0.75 * cool_t * refl_rim], axis=-1)
    work = lin * total_depth_gain[..., None] * cool_rgb

    # 2. Contact occlusion where items meet the cubby floor and directly beneath the lowest bright objects.
    occ_cols, contact_px = 0, 0
    if contact_strength > 0.0:
        occ, occ_cols = _glr_contact_occlusion(y_lin, m, item_prob, v, lx, ph, pw)
        if occ_cols > 0:
            contact_px = int((occ > 0.08).sum())
            contact_gain = _glr_np.exp(-1.65 * contact_strength * occ).astype(_glr_np.float32)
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
    refl = _glr_bank_reflection(*reflection)
    work = work + refl * refl_rim[..., None]

    return work, occ_cols, contact_px


def glass_recess(
    image_rgba,
    pane_mask,
    light_dir="top-right",
    *,
    depth_strength=0.78,
    contact_strength=0.72,
    glass_attenuation=0.42,
    reflection_strength=None,
    seed=0,
    min_pane_px=48,
    erode_px=0,
    feather_px=0.5,
    edit_mask=None,
    mode="legacy",
    reference_rgba=None,
    reference_pane=None,
):
    """Relight items in contents mode or relight the aperture and add a shared reflection in through-glass mode.

    Reference input optionally samples one normalized empty pane (x, y, width, height).

    Returns dict: revision, pixels (uint8 HxWx4, source alpha unchanged, pixels outside
    pane_mask & edit_mask bit-exact), panes (per-pane bbox and luma stats), and
    measurements (flat numeric dict, <= 20 keys).
    """
    img = _glr_np.asarray(image_rgba)
    if mode not in ("legacy", "contents", "through-glass"):
        raise ValueError("mode must be legacy, contents or through-glass")
    contents = mode != "legacy"
    if img.dtype != _glr_np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError("glass_recess image must be uint8 HxWx4 RGBA")
    reference_light = None
    if reference_rgba is not None or reference_pane is not None:
        if not contents or reference_rgba is None or reference_pane is None:
            raise ValueError("reference_rgba and reference_pane require contents or through-glass mode and must be supplied together")
        reference_light = _glr_reference_light(reference_rgba, reference_pane)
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
    if reflection_strength is None:
        reflection_strength = 0.0 if mode == "contents" else 0.20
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

    lbl, _ = _glr_ndi.label(inside)
    slices = _glr_ndi.find_objects(lbl)
    if contents:
        inside = _glr_separate_joined_panes(img, inside, lbl, slices, min_px)
        lbl, _ = _glr_ndi.label(inside)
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
        # Erode outer 1-3 px spillover onto adjacent door frames or keypads before shading, and flag concave keypad notches.
        m, indent_edge, frame_rgb = _glr_erode_frame_keypad_fringe(img, inside, m_orig, y0, y1, x0, x1, h, w, contents)
        if contents:
            m = _glr_clear_metal_bands(img, inside, m, y0, y1, x0, x1)
            dist_clean = _glr_border_aware_dist(m, y0, y1, x0, x1, h, w)
            m = _glr_contents_support(m, dist_clean, indent_edge, min(ph, pw))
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
        dist_edge = dist_orig if m is m_orig else _glr_border_aware_dist(m, y0, y1, x0, x1, h, w)
        if contents:
            safety_px = max(1.0, min(6.0, round(0.030 * min(ph, pw))))
            # The original mask can include the outer frame even after trimming
            # a protrusion. Ease into the relight if a protected boundary also
            # cuts across something bright, so it doesn't become a second rim.
            ramp = max(3.0, min(8.0, 0.12 * min(ph, pw)))
            weight = _glr_np.clip((dist_edge - safety_px) / ramp, 0.0, 1.0)
            blend *= weight * weight * (3.0 - 2.0 * weight)
        active = m & (blend > 0.0)
        if not active.any():
            continue

        src_patch = img[sl][..., :3].astype(_glr_np.float32) / 255.0
        reflection = (x0, x1, y0, y1, bank_x0, bank_y0, bank_w, bank_h, lx, seed_i, reflection_strength)
        dist_indent = None
        if contents:
            through_glass = mode == "through-glass"
            work, contact_px, ambient = _glr_relight_contents(
                src_patch, m, dist_edge, lx, ly, depth_strength, contact_strength,
                glass_attenuation, feather_f, frame_rgb, through_glass=through_glass,
            )
            if reference_light is not None:
                work = _glr_match_reference_light(work, ambient, reference_light)
            if reflection_strength > 0.0:
                reflection_field = _glr_bank_reflection(*reflection)
                # Older contents programs can explicitly request the original, softer reflection.
                work += reflection_field if through_glass else 0.36 * reflection_field * (1.0 - work)
            contact_panes += int(contact_px > 0 and contact_strength > 0)
            contact_px_total += contact_px if contact_strength > 0 else 0
        else:
            if indent_edge.any():
                dist_indent = _glr_ndi.distance_transform_edt(~indent_edge).astype(_glr_np.float32)
            work, occ_cols, contact_px = _glr_relight_legacy(
                src_patch, m, dist_orig, dist_edge, dist_indent, lx, ly,
                depth_strength, contact_strength, glass_attenuation,
                reflection,
            )
            contact_panes += int(occ_cols > 0)
            contact_px_total += contact_px

        # 5. Smooth inward edge feathering strictly inside active pane support without double-retreating from the bezel.
        if feather_f > 0.0:
            t_edge = _glr_np.clip(dist_edge / (feather_f + 0.5), 0.0, 1.0)
            edge_feather = (t_edge * t_edge * (3.0 - 2.0 * t_edge)).astype(_glr_np.float32)
        else:
            edge_feather = _glr_np.ones((ph, pw), dtype=_glr_np.float32)
        if dist_indent is not None:
            t_ind = _glr_np.clip(dist_indent / max(feather_f + 0.5, 3.0), 0.0, 1.0)
            indent_feather = (t_ind * t_ind * (3.0 - 2.0 * t_ind)).astype(_glr_np.float32)
            edge_feather = _glr_np.minimum(edge_feather, indent_feather)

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
