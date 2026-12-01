# Remove inherited matte halos along a pasted subject's edge in one call.
# Shipped by the host runner as an experiment prelude (no toolkit image rebuild):
# it runs inside the qualified toolkit image beside matte_foreground and uses
# only NumPy/SciPy from that image. Only pixels in a band around the subject
# boundary may change; interior, exterior and document alpha are kept. The band
# width is measured per contour segment from color profiles across the edge, so
# an uneven fringe gets an uneven band, and the halo left afterwards is reported.
# A hard (binary) mask's pixel-stepped outline is smoothed into an anti-aliased
# curve, and mask specks are dropped, so pasted cut-outs lose stair-stepped rims.
# A wide band is admitted only where its halo color matches the subject's thin matte
# rim (or a verified uniform pale matte rim), band pixels far from local structure
# colors are kept, and segments the pass did not improve are restored and reported.
import time as _dfr_time
import warnings as _dfr_warn
import numpy as _dfr_np
from scipy import ndimage as _dfr_ndi

DEFRINGE_REVISION = "defringe-subject-edges-v6"
_dfr_TENT = _dfr_np.array([0.25, 0.5, 0.25], dtype=_dfr_np.float32)
_dfr_SEG = 16  # contour segment cell, px
_dfr_IN, _dfr_OUT = 22, 16  # profile depth sampled inside / outside the boundary
_dfr_MAX_IN, _dfr_MAX_OUT = 16, 12  # auto band clamps
_dfr_RESIDUAL = 24.0  # segment halo energy still worth a second pass
_dfr_LUMA = _dfr_np.array([0.2126, 0.7152, 0.0722])
_dfr_SMOOTH = 2.0  # auto outline smoothing sigma for hard masks, px
_dfr_HARD = 0.15  # matted rim this close to the binary mask is a hard edge
_dfr_THIN = 3  # halos up to this wide define the subject's matte color, px
_dfr_MATTE_DIST = 40.0  # wider halos farther than this from the matte are structure, 8-bit sRGB
_dfr_KEEP = (16.0, 32.0)  # band pixel distance to the fg/bg/matte triangle: replaced .. kept
_dfr_PAD = 12  # image-edit box padding, px
_dfr_CL_MAX_RIM = 5  # max inward rim depth for 2-side colour-line unmixing, px
_dfr_CHROMA_MAX_RIM = 4  # max inward rim depth for 4:2:0 JPEG chroma-bleed pullback, px
_dfr_CL_SEP_MIN = 0.0025  # minimum linear-RGB squared separation ||F - B||^2
_dfr_CHROMA_SEP_MIN = 0.0025  # minimum linear zero-luma chroma squared separation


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


def _dfr_two_centres(colors, first):
    """k=2 means over thin-halo colors, seeded with the median and the farthest color."""
    c = _dfr_np.stack([first, colors[_dfr_np.argmax(_dfr_np.linalg.norm(colors - first, axis=1))]])
    for _ in range(8):
        lab = _dfr_np.argmin(_dfr_np.linalg.norm(colors[:, None] - c[None], axis=-1), 1)
        c = _dfr_np.stack([colors[lab == k].mean(0) if (lab == k).any() else c[k] for k in (0, 1)])
    return c


def _dfr_triangle_distance(p, a, b, c):
    """Per-row distance from points p to the triangles (a, b, c); all Nx3."""
    def seg(u, v):
        uv = v - u
        t = _dfr_np.clip(((p - u) * uv).sum(-1) / _dfr_np.maximum((uv * uv).sum(-1), 1e-9), 0, 1)
        return _dfr_np.linalg.norm(p - (u + t[:, None] * uv), axis=-1)
    edges = _dfr_np.minimum(_dfr_np.minimum(seg(a, b), seg(b, c)), seg(c, a))
    n = _dfr_np.cross(b - a, c - a)
    nn = (n * n).sum(-1)
    off = ((p - a) * n).sum(-1) / _dfr_np.maximum(nn, 1e-9)
    q = p - off[:, None] * n
    inside = nn > 1.0
    for u, v in ((a, b), (b, c), (c, a)):
        inside &= (_dfr_np.cross(v - u, q - u) * n).sum(-1) >= 0
    return _dfr_np.where(inside, _dfr_np.abs(off) * _dfr_np.sqrt(nn), edges)


def _dfr_merge_boxes(boxes, pad, w, h, limit):
    """Pad source-pixel boxes, union overlapping ones (first box keeps its rank), keep `limit`."""
    out = [[max(0, x0 - pad), max(0, y0 - pad), min(w, x1 + pad), min(h, y1 + pad)] for x0, y0, x1, y1 in boxes]
    merged = True
    while merged:
        merged, kept = False, []
        for b in out:
            for i, o in enumerate(kept):
                if b[0] < o[2] and o[0] < b[2] and b[1] < o[3] and o[1] < b[3]:
                    kept[i] = [min(b[0], o[0]), min(b[1], o[1]), max(b[2], o[2]), max(b[3], o[3])]
                    merged = True
                    break
            else:
                kept.append(b)
        out = kept
    return out[:limit]


def _dfr_color_line_unmix(lin_crop, cin, d_in, d_out, callow, ccontact, segfull, alpha_prior, has_soft):
    """Joint linear-RGB 2-side colour-line unmixing (alpha_hat, F_hat) across the 2..5 px rim.

    Detects per-segment contiguous rim spill depth (1..5 px) along the local 2-side (F, B)
    colour line while rejecting smooth curved interior shading gradients, samples clean
    foreground immediately behind each segment's measured spill depth, solves regularized
    straight foreground F_hat, and recomposes at true coverage alpha_prior.
    """
    h, w = cin.shape
    rim_probe = cin & (d_in <= _dfr_CL_MAX_RIM + 4.5) & ~ccontact
    rim_aa = (~cin) & (alpha_prior > 0.02) & (d_out <= 2.25) & callow & ~ccontact if has_soft else _dfr_np.zeros((h, w), bool)
    counters = {"reached": 0, "triggered": 0, "colorLineUnmixed": 0, "adversarialRejected": 0}
    alpha_hat = alpha_prior.astype(_dfr_np.float32, copy=True)
    if not (rim_probe & callow).any() and not rim_aa.any():
        return lin_crop, alpha_hat, counters

    # Coarse clean anchors (d_in > 5.5, d_out > 2.0) locate per-segment contiguous spill depth.
    coarse_fg = cin & (d_in > _dfr_CL_MAX_RIM + 0.5)
    if int(coarse_fg.sum()) < 16:
        coarse_fg = cin & (d_in > 2.5)
    known_bg = (~cin) & (d_out > 2.0)
    if int(known_bg.sum()) < 16:
        known_bg = ~cin
    if not coarse_fg.any() or not known_bg.any():
        return lin_crop, alpha_hat, counters

    b_ref_full = _dfr_push_pull(lin_crop, known_bg)
    f_coarse_full = _dfr_push_pull(lin_crop, coarse_fg)

    # Measure per-segment radial colour-line projection t(s, d) for d = 1..9 px inside.
    probe_m = rim_probe & (segfull >= 0)
    py, px = _dfr_np.nonzero(probe_m)
    p_seg = segfull[py, px]
    nseg = int(p_seg.max()) + 1 if p_seg.size else 1
    max_probe_d = _dfr_CL_MAX_RIM + 4  # d = 1..9 (6..9 is clean interior beyond the 5 px rim)
    p_depth = _dfr_np.clip(_dfr_np.ceil(d_in[py, px] - 1e-6).astype(_dfr_np.int64), 1, max_probe_d)
    p_obs = lin_crop[py, px].astype(_dfr_np.float64)
    p_f = f_coarse_full[py, px].astype(_dfr_np.float64)
    p_b = b_ref_full[py, px].astype(_dfr_np.float64)
    p_axis = p_f - p_b
    p_sep = (p_axis * p_axis).sum(-1)
    p_safe = _dfr_np.maximum(p_sep, 1e-9)
    p_a_raw = ((p_obs - p_b) * p_axis).sum(-1) / p_safe
    p_a_obs = _dfr_np.clip(p_a_raw, 0.0, 1.0)
    p_err = (p_obs - p_b) - p_a_obs[:, None] * p_axis
    p_perp = (p_err * p_err).sum(-1)
    p_on = (p_sep >= _dfr_CL_SEP_MIN) & (p_a_raw >= -0.08) & (p_a_raw <= 1.08) & (p_perp <= _dfr_np.minimum(0.005, p_sep * 0.08))
    p_at = alpha_prior[py, px].astype(_dfr_np.float64) if has_soft else _dfr_np.ones(py.size, dtype=_dfr_np.float64)
    p_valid = p_on & (p_at >= 0.08)
    p_spill = _dfr_np.where(p_valid, _dfr_np.clip(p_a_obs / _dfr_np.maximum(p_at, 0.08), 0.12, 1.0), 1.0)

    pkey = p_seg * (max_probe_d + 1) + p_depth
    t_sum = _dfr_np.bincount(pkey, weights=_dfr_np.where(p_valid, p_spill, 0.0), minlength=nseg * (max_probe_d + 1))
    t_cnt = _dfr_np.bincount(pkey, weights=p_valid.astype(_dfr_np.float64), minlength=nseg * (max_probe_d + 1))
    t_prof = _dfr_np.where(t_cnt >= 1, t_sum / _dfr_np.maximum(t_cnt, 1.0), 1.0).reshape(nseg, max_probe_d + 1)
    t_ok = (t_cnt >= 1).reshape(nseg, max_probe_d + 1)

    # Determine contiguous spill depth (0..5 px) per segment while rejecting smooth curved shading ramps.
    active_depth = _dfr_np.zeros(nseg, dtype=_dfr_np.int64)
    for s in range(nseg):
        # Estimate clean interior baseline and radial slope strictly beyond the 5 px rim (d = 6..9).
        clean_ds = [d for d in range(_dfr_CL_MAX_RIM + 1, max_probe_d + 1) if t_ok[s, d]]
        if len(clean_ds) >= 3:
            xs = _dfr_np.array(clean_ds, dtype=_dfr_np.float64)
            ys = _dfr_np.array([t_prof[s, d] for d in clean_ds], dtype=_dfr_np.float64)
            slope, intercept = (float(v) for v in _dfr_np.polyfit(xs, ys, 1))
            base_d, base_t = float(xs[0]), float(ys[0])
        elif clean_ds:
            slope, base_d, base_t = 0.0, float(clean_ds[0]), float(t_prof[s, clean_ds[0]])
        else:
            slope, base_d, base_t = 0.0, float(_dfr_CL_MAX_RIM + 1), 1.0
        ramp_step = max(0.0, slope)
        steep_ramp = ramp_step >= 0.03
        for k in range(1, _dfr_CL_MAX_RIM + 1):
            if not t_ok[s, k]:
                if k > 1:
                    break
                continue
            expected_t = max(0.0, min(1.0, base_t - ramp_step * max(0.0, base_d - k) * 1.35))
            drop = expected_t - t_prof[s, k]
            if t_prof[s, k] < 0.94 and (drop >= (0.09 if steep_ramp else 0.06) or (not steep_ramp and k == 1 and t_prof[s, k] < 0.92)):
                active_depth[s] = k
            elif k > 1:
                break

    # Build per-pixel active depth map and sample clean foreground right behind each segment's spill rim.
    depth_map = _dfr_np.where(segfull >= 0, active_depth[_dfr_np.maximum(segfull, 0)], 0)
    rim_in = cin & (d_in <= _dfr_np.maximum(depth_map, 1) + 1e-6) & (depth_map > 0) & callow & ~ccontact
    candidate = rim_in | rim_aa
    if not candidate.any():
        counters["reached"] = int((cin & (d_in <= _dfr_CL_MAX_RIM + 1e-6) & callow & ~ccontact).sum())
        counters["adversarialRejected"] = int((~p_on & (p_sep >= _dfr_CL_SEP_MIN)).sum())
        return lin_crop, alpha_hat, counters
    counters["reached"] = int(candidate.sum())

    # Tight clean foreground strictly past every neighboring segment's measured spill depth
    # so push-pull never leaks a neighbor's fringe into f_ref.
    depth_guard = _dfr_ndi.maximum_filter(depth_map, size=9)
    tight_fg = cin & (d_in > _dfr_np.maximum(depth_guard, 1) + 1e-6)
    if int(tight_fg.sum()) < 16:
        tight_fg = coarse_fg
    f_ref_full = _dfr_push_pull(lin_crop, tight_fg)

    obs = lin_crop[candidate].astype(_dfr_np.float64)
    f_ref = f_ref_full[candidate].astype(_dfr_np.float64)
    b_ref = b_ref_full[candidate].astype(_dfr_np.float64)
    a_mask = alpha_prior[candidate].astype(_dfr_np.float64)
    in_c = cin[candidate]
    a_target = a_mask if has_soft else _dfr_np.where(in_c, 1.0, 0.0)

    axis = f_ref - b_ref
    sep = (axis * axis).sum(-1)
    safe_sep = _dfr_np.maximum(sep, 1e-9)
    diff = obs - b_ref
    a_raw = (diff * axis).sum(-1) / safe_sep
    a_obs = _dfr_np.clip(a_raw, 0.0, 1.0)
    err = diff - a_obs[:, None] * axis
    perp_sq = (err * err).sum(-1)

    on_line = (
        (sep >= _dfr_CL_SEP_MIN)
        & (a_raw >= -0.08)
        & (a_raw <= 1.08)
        & (perp_sq <= _dfr_np.minimum(0.005, sep * 0.08))
    )
    counters["adversarialRejected"] = int((~on_line & (sep >= _dfr_CL_SEP_MIN)).sum())

    valid_a = on_line & (a_target >= 0.08)
    spill_px = _dfr_np.ones_like(a_obs)
    spill_px[valid_a] = _dfr_np.clip(a_obs[valid_a] / _dfr_np.maximum(a_target[valid_a], 0.08), 0.12, 1.0)

    seg_c = _dfr_np.maximum(segfull[candidate], 0)
    d_bin = _dfr_np.where(in_c, _dfr_np.clip(_dfr_np.ceil(d_in[candidate] - 1e-6).astype(_dfr_np.int64), 1, _dfr_CL_MAX_RIM), 0)
    nbins = _dfr_CL_MAX_RIM + 1
    bkey = seg_c * nbins + d_bin
    s_sum = _dfr_np.bincount(bkey, weights=_dfr_np.where(valid_a, spill_px, 0.0), minlength=nseg * nbins)
    s_cnt = _dfr_np.bincount(bkey, weights=valid_a.astype(_dfr_np.float64), minlength=nseg * nbins)
    s_bin = _dfr_np.where(s_cnt >= 3, s_sum / _dfr_np.maximum(s_cnt, 1.0), 1.0)
    spill_est = _dfr_np.where(
        s_cnt[bkey] >= 3,
        _dfr_np.clip(0.65 * s_bin[bkey] + 0.35 * spill_px, 0.12, 1.0),
        spill_px,
    )
    trigger = valid_a & (spill_est < 0.95) & (spill_px < 0.96)
    if not trigger.any():
        return lin_crop, alpha_hat, counters

    # Jointly solve F_hat along the exact linear 2-side colour-line projection (a_obs) with
    # Wiener-bounded residual gain (<= 1) so bright-rim 8-bit quantization never blows up dark fg.
    a_eff = _dfr_np.clip(a_obs, 0.08, 1.0)
    resid = obs - a_eff[:, None] * f_ref - (1.0 - a_eff[:, None]) * b_ref
    gain = (a_eff * a_eff) / (a_eff * a_eff + 1.5 * (1.0 - a_eff) ** 2)
    f_hat = _dfr_np.clip(f_ref + gain[:, None] * resid, 0.0, 1.0)
    recomp = _dfr_np.clip(a_target[:, None] * f_hat + (1.0 - a_target[:, None]) * b_ref, 0.0, 1.0)

    ideal = a_target[:, None] * f_ref + (1.0 - a_target[:, None]) * b_ref
    dist_before = ((obs - ideal) ** 2).sum(-1)
    dist_after = ((recomp - ideal) ** 2).sum(-1)
    accept = trigger & (dist_after < dist_before)

    out_lin = lin_crop.copy()
    if accept.any():
        cy, cx = _dfr_np.nonzero(candidate)
        ay, ax = cy[accept], cx[accept]
        out_lin[ay, ax] = recomp[accept].astype(_dfr_np.float32)
        alpha_hat[ay, ax] = a_obs[accept].astype(_dfr_np.float32)
        counters["triggered"] = int(trigger.sum())
        counters["colorLineUnmixed"] = int(accept.sum())
    return out_lin, alpha_hat, counters


def _dfr_chroma_bleed_pullback(lin_crop, cin, d_in, d_out, callow, ccontact, alpha_prior, has_soft):
    """Pull back 2..4 px baked 4:2:0 JPEG chroma bleed inward while keeping linear luminance intact."""
    rim = cin & (d_in <= _dfr_CHROMA_MAX_RIM + 0.25) & callow & ~ccontact
    counters = {"reached": 0, "chromaPulledBack": 0, "adversarialRejected": 0}
    if not rim.any():
        return lin_crop, counters
    counters["reached"] = int(rim.sum())

    known_fg = cin & (d_in > _dfr_CL_MAX_RIM + 0.5)
    if int(known_fg.sum()) < 16:
        known_fg = cin & (d_in > 2.5)
    known_bg = (~cin) & (d_out > 2.0)
    if int(known_bg.sum()) < 16:
        known_bg = ~cin
    if not known_fg.any() or not known_bg.any():
        return lin_crop, counters

    f_ref = _dfr_push_pull(lin_crop, known_fg)[rim].astype(_dfr_np.float64)
    b_ref = _dfr_push_pull(lin_crop, known_bg)[rim].astype(_dfr_np.float64)
    obs = lin_crop[rim].astype(_dfr_np.float64)
    a_target = alpha_prior[rim].astype(_dfr_np.float64) if has_soft else _dfr_np.ones(obs.shape[0], dtype=_dfr_np.float64)

    y_f = f_ref @ _dfr_LUMA
    y_b = b_ref @ _dfr_LUMA
    y_i = obs @ _dfr_LUMA
    c_f = f_ref - y_f[:, None]
    c_b = b_ref - y_b[:, None]
    c_i = obs - y_i[:, None]

    # DC points from background chroma to foreground chroma and has zero luminance component.
    dc = c_f - c_b
    c_sep = (dc * dc).sum(-1)
    safe_c = _dfr_np.maximum(c_sep, 1e-9)
    # beta measures fraction of background chroma present inside the foreground pixel.
    beta = ((c_i - c_f) * (-dc)).sum(-1) / safe_c
    c_err = (c_i - c_f) - _dfr_np.clip(beta, 0.0, 1.0)[:, None] * (-dc)
    c_perp = _dfr_np.linalg.norm(c_err, axis=-1)

    luma_sep = _dfr_np.abs(y_f - y_b)
    luma_spill = _dfr_np.where(luma_sep >= 0.04, _dfr_np.abs(y_i - y_f) / _dfr_np.maximum(luma_sep, 0.08), 0.0)
    # Subtract any legitimate background fraction from anti-aliasing so only excess 4:2:0 bleed is pulled back.
    expected_bg = _dfr_np.clip(1.0 - a_target, 0.0, 1.0)
    beta_excess = beta - expected_bg

    has_contrast = c_sep >= _dfr_CHROMA_SEP_MIN
    on_chroma_line = c_perp <= _dfr_np.minimum(0.035, 0.35 * _dfr_np.sqrt(safe_c))
    # Hallmarks of 4:2:0 chroma subsampling: chroma spills strictly further inward than luma.
    wider_than_luma = (beta > luma_spill + 0.12) | (luma_sep < 0.05)
    trigger = has_contrast & on_chroma_line & wider_than_luma & (beta_excess >= 0.08) & (beta <= 0.90)
    counters["adversarialRejected"] = int((has_contrast & (~on_chroma_line | ~wider_than_luma)).sum())
    if not trigger.any():
        return lin_crop, counters

    pull = _dfr_np.clip(beta_excess[trigger], 0.0, 0.85)[:, None]
    pulled = _dfr_np.clip(obs[trigger] + pull * dc[trigger], 0.0, 1.0)
    out_lin = lin_crop.copy()
    ry, rx = _dfr_np.nonzero(rim)
    out_lin[ry[trigger], rx[trigger]] = pulled.astype(_dfr_np.float32)
    counters["chromaPulledBack"] = int(trigger.sum())
    return out_lin, counters


def defringe_subject_edges(image_rgba, subject_mask, *, band_px="auto", outer_px=None, alpha_source="matting",
                           edit_mask=None, attached_mask=None, edge_softness=1.0, matting_seconds=14.0,
                           smooth_outline="auto", speckle_px=48, hole_px=2048,
                           color_line_unmix=True, chroma_pullback=True):
    """Recompose the subject boundary from clean foreground and scene colors.

    image_rgba: uint8 straight-alpha sRGB HxWx4 (the current composite).
    subject_mask: HxW bool, or float in [0,1] (e.g. SAM mask or a layer alpha);
      values >= 0.5 are the subject. It only locates the boundary.
    band_px: "auto" (default) measures the halo per 16px contour segment from
      color profiles across the edge: bins paler or darker than both the clean
      subject and the scene color, contiguous from the rim. The band is that
      width + 1, smoothed along the contour, never narrower than the segment's
      own halo, at most half a thin part, 1..16 px inside. A halo wider than 3 px
      whose color is > 40 sRGB units from the matte color (median halo color of
      the 1..3 px segments, when >= 5 exist) is structure (a finger, held object,
      hair, tubing): its band in and out is capped at 4 px. Band pixels farther
      than 16..32 sRGB units from the local subject/scene/matte triangle are
      blended back to the original (keptStructurePixels). An int 1..16 forces
      one width everywhere (no matte cap).
    outer_px: scene pixels outside the boundary that may change; default "auto"
      with band_px="auto" (0..12, widened only where the inside rim halo
      straddles the boundary in the same pale/dark direction), else 1; an int
      0..16 forces it.
    alpha_source: "matting" (closed-form matte_foreground per <=256px tile on the
      rim within 1.5+1.5*edge_softness px of the boundary, for hair and soft
      edges; falls back to mask coverage per tile) or "mask"
      (anti-aliased mask coverage only; crisp product edges).
    edit_mask: optional HxW bool; pixels outside it never change.
    attached_mask: optional HxW bool of held or touching objects (e.g. a SAM
      region of a clipboard or cup); the outline within 2 px of it is a contact,
      not a paste edge: it is not measured and its pixels never change.
    smooth_outline: "auto" (default) smooths a hard (binary) mask's pixel-stepped
      outline with a 2px Gaussian of its signed distance and recomposes the
      pixels the smooth curve moves or mixes (<= 3px from the outline) as an
      anti-aliased edge; off for an already soft float mask. A float 0..4 forces
      the sigma (0 = off). On matted tiles whose image edge is itself hard (the
      matte follows the binary mask) and on step corners the smooth curve
      moves, the smooth curve replaces the matte (matting re-traces steps).
    speckle_px: mask islands and enclosed holes smaller than this many pixels
      are dropped (islands repainted as scene, holes as subject); 0 keeps them.
    hole_px: enclosed mask holes up to this size are filled where the boundary
      is located (not flipped; edit_mask unchanged), so their contours are not
      edges (holeContoursIgnored); larger gaps (arm-torso) keep theirs; 0 keeps all.
    A haloed segment whose energy stays >= 0.8x (from >= 24) or whose pale halo turns
    dark (biasAfter < -3) is restored (feathered into its neighbors; stepped and
    flipped pixels stay) and the halo is measured again on the returned pixels.
    Returns dict: revision, uint8 RGBA pixels (source-sized), bandPixels,
    changedPixels, mattedTiles, fallbackTiles, hardTiles, steppedPixels,
    speckleFlipped, outlineShiftPxMax, residualBefore, residualAfter,
    maxChannelDelta, haloEnergyBefore/After (contour-weighted mean over segments
    of halo color distance above the local noise threshold summed over depth,
    8-bit units x px; same references both times), haloBiasBefore/
    After (signed luma of the halo; + pale, - dark), matteRGB (matte color
    centers, 8-bit sRGB; empty without >= 5 thin segments), offMatteSegments,
    keptStructurePixels, contactEdgePixels, revertedSegments,
    outerHaloBlockedPx/Segments (outer band pixels edit_mask forbade),
    holeContoursIgnored,
    segments and residualSegments (dicts with source-pixel bbox [x0, y0, x1, y1],
    haloInPx, haloOutPx, bandInPx, bandOutPx, energyBefore, energyAfter, bias,
    biasAfter, offMatte, reverted; residual = energyAfter >= 24, worst first),
    residualBoxes (<= 4 normalized [x0, y0, x1, y1] of the worst segments:
    reverted, then off-matte halos > 6 px, then residual energy), imageEditBoxes
    (the same padded 12 px and merged, <= 4, normalized; for a mask-bounded
    image edit) and measurements (flat numbers, <= 25 keys, ready to return;
    worst1/worst2 are the first two residualBoxes in source pixels).
    Interior/exterior bytes and all alpha bytes are unchanged.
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
    contact = _dfr_np.zeros((h, w), bool)
    if attached_mask is not None:
        attached = _dfr_np.asarray(attached_mask).astype(bool)
        if attached.shape != (h, w):
            raise ValueError("attached_mask must be HxW on the image grid")
        contact = _dfr_ndi.binary_dilation(attached, iterations=2)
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
    hole_cap = int(hole_px)
    if not 0 <= hole_cap <= 65536:
        raise ValueError("hole_px must be 0..65536")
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
    flipped = (inside != original) & allowed & ~contact
    # A fragmented mask's small hole contours are not paste edges; nothing is flipped.
    holes_ignored = 0
    if hole_cap > 0:
        lab, _ = _dfr_ndi.label(_dfr_ndi.binary_fill_holes(inside) & ~inside)
        small = _dfr_np.bincount(lab.ravel()) <= hole_cap
        small[0] = False
        holes_ignored = int(small.sum())
        inside = inside | small[lab]

    reach = _dfr_IN + 2
    edge = inside ^ _dfr_ndi.binary_erosion(inside, iterations=1, border_value=1)
    contact_edge = int((edge & contact).sum())
    edge &= ~contact  # a held object's contact is not a paste edge
    if not edge.any():
        raise ValueError("attached_mask covers every edge pixel")
    near = _dfr_ndi.binary_dilation(edge, iterations=reach) | flipped
    ys, xs = _dfr_np.nonzero(near)
    pad = 48
    y0, y1 = max(0, ys.min() - pad), min(h, ys.max() + pad + 1)
    x0, x1 = max(0, xs.min() - pad), min(w, xs.max() + pad + 1)
    crop = img[y0:y1, x0:x1]
    cin = inside[y0:y1, x0:x1]
    callow = allowed[y0:y1, x0:x1]
    ccontact = contact[y0:y1, x0:x1]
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
    if ccontact.any():  # pixels nearer the contact than any paste edge join no segment
        to_edge, nearest = _dfr_ndi.distance_transform_edt(~cedge, return_indices=True)
        zone &= ~ccontact & (to_edge <= _dfr_np.where(cin, d_in, d_out) + 1.5)
        del to_edge
    else:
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
    # Matte color: thin (1..3 px) halos are the paste matte; a wider "halo" of another
    # color is structure along the edge (a finger on a clipboard, hair, tubing).
    hcol = _dfr_np.full((nseg, 3), _dfr_np.nan)
    peak = hcol.copy()  # strongest halo bin: the purest matte sample of a segment
    for s in _dfr_np.nonzero(measured & hits.any(1))[0]:
        hcol[s] = P[s][hits[s]].mean(0)
        peak[s] = P[s, strength[s].argmax()]
    halo = _dfr_np.maximum(halo_in, halo_out)
    colored = _dfr_np.isfinite(hcol).all(1)
    thin = colored & (halo >= 1) & (halo <= _dfr_THIN)
    wide = colored & (halo > _dfr_THIN)
    centres = mattes = _dfr_np.zeros((0, 3))
    off_matte = _dfr_np.zeros(nseg, bool)
    nearest_centre = _dfr_np.zeros(nseg, int)
    if thin.sum() >= 5 and thin.sum() >= 0.25 * max(1, int(measured.sum())):
        filled = _dfr_np.where(colored[:, None], hcol, 0.0)
        for k in (1, 2):
            centres = _dfr_np.median(hcol[thin], 0)[None] if k == 1 else _dfr_two_centres(hcol[thin], centres[0])
            dist = _dfr_np.linalg.norm(filled[:, None] - centres[None], axis=-1)
            nearest_centre = dist.argmin(1)
            off_matte = wide & ((dist.min(1) > _dfr_MATTE_DIST) | (sign < 0))
            if off_matte.sum() <= 0.7 * wide.sum():
                break
        mattes = _dfr_np.stack([_dfr_np.median(peak[thin & (nearest_centre == k)], 0) if (thin & (nearest_centre == k)).any()
                                else centres[k] for k in range(len(centres))])
    else:
        # Verified uniform pale matte rim (e.g. uniform 5 px white rim): >=5 wide pale segments covering >=60% of contour
        # with tight colour spread (<=25 sRGB); otherwise wide jumps are interior structure (hair, boots, skin).
        pw = wide & (sign > 0)
        mc = _dfr_np.median(hcol[pw], 0) if pw.sum() >= 5 and pw.sum() >= 0.6 * max(1, int(measured.sum())) else None
        if mc is not None and float(_dfr_np.median(_dfr_np.linalg.norm(hcol[pw] - mc, axis=1))) <= 25.0:
            centres = mc[None]
            dist = _dfr_np.linalg.norm(_dfr_np.where(colored[:, None], hcol, 0.0)[:, None] - centres[None], axis=-1)
            nearest_centre = dist.argmin(1)
            off_matte = wide & ((dist.min(1) > _dfr_MATTE_DIST) | (sign < 0))
            mattes = _dfr_np.median(peak[pw], 0)[None]
        else:
            off_matte = wide.copy()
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

    cap = _dfr_THIN + 1.0 if len(mattes) else 2.0  # without a confirmed matte rim, stay within the 2 px true edge
    own_in = _dfr_np.where(halo_in > 0, halo_in + 1, 1).astype(float)
    own_out = _dfr_np.where(halo_out > 0, halo_out + 1, 0).astype(float)
    auto_in_hi = _dfr_MAX_IN if len(mattes) else 2
    auto_out_hi = _dfr_MAX_OUT if len(mattes) else 2
    w_in = widths(auto_in, _dfr_np.where(off_matte, _dfr_np.minimum(own_in, cap), own_in), 1, auto_in_hi, band_px, 2.0, deep_in, _dfr_IN)
    w_out = widths(auto_out, _dfr_np.where(off_matte, _dfr_np.minimum(own_out, cap), own_out), 0, auto_out_hi, outer_px, 0.0, deep_out, _dfr_OUT)
    if auto_in:
        w_in = _dfr_np.where(off_matte[eseg], _dfr_np.minimum(w_in, cap), w_in)
    if auto_out:
        w_out = _dfr_np.where(off_matte[eseg], _dfr_np.minimum(w_out, cap), w_out)
    win_map = _dfr_np.zeros(cin.shape, _dfr_np.float32)
    wout_map = win_map.copy()
    win_map[ey, ex], wout_map[ey, ex] = w_in, w_out
    geom = _dfr_np.zeros(cin.shape, bool)
    geom[zy, zx] = _dfr_np.where(zin, d_in[zy, zx] <= win_map[ny, nx], d_out[zy, zx] <= wout_map[ny, nx])
    cflip = flipped[y0:y1, x0:x1]
    geom |= cflip
    blocked = geom & ~cin & ~callow  # outer halo band that edit_mask forbids
    segfull = _dfr_np.full(cin.shape, -1, _dfr_np.int64)
    segfull[zy, zx] = zseg
    blocked_segments = len(_dfr_np.unique(segfull[blocked & (segfull >= 0)]))
    signed = _dfr_np.where(cin, d_in - 0.5, 0.5 - d_out)
    softness = max(float(edge_softness), 0.25)
    smooth = _dfr_ndi.gaussian_filter(signed, sigma) if sigma > 0 else signed
    # Pixels a smoothed outline moves or mixes outside the halo band: recomposed too,
    # against their own color as the clean side (a straight edge stays untouched).
    shift = _dfr_np.abs(_dfr_np.clip(0.5 + smooth / softness, 0, 1) - _dfr_np.clip(0.5 + signed / softness, 0, 1))
    corner = (_dfr_np.abs(signed) <= 3.0) & (shift > 0.04) if sigma > 0 else _dfr_np.zeros(cin.shape, bool)
    stepped = corner & ~geom & callow & ~ccontact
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

    before_rgb = crop[..., :3][band]
    exempt = (stepped | cflip)[band]
    # Structure gate, in 8-bit sRGB: a band pixel far from the triangle of local
    # subject, local scene and matte color is real structure and is blended back.
    # Thin segments answer to their own strongest halo color, wide ones to the
    # nearest matte, halo-free ones to the matte (or the median halo color).
    bseg = _dfr_np.maximum(segfull[band], 0)
    f8, b8 = _dfr_srgb(fg) * 255.0, _dfr_srgb(bg) * 255.0
    if len(mattes):
        vertex = peak.copy()
        vertex = _dfr_np.where((colored & ~thin)[:, None], mattes[nearest_centre], vertex)
        if colored.any():
            vertex[~colored] = mattes[0]
        m8 = vertex[bseg]
        m8 = _dfr_np.where(_dfr_np.isfinite(m8), 2.0 * m8 - (f8 + b8) / 2, (f8 + b8) / 2)
    else:
        # Without a confirmed matte rim, do not use edge interior peaks (hair/boots) as a matte vertex.
        m8 = (f8 + b8) / 2
    d = _dfr_triangle_distance(before_rgb.astype(_dfr_np.float64), f8, b8, m8)
    lo, hi = _dfr_KEEP
    t = _dfr_np.clip((d - lo) / (hi - lo), 0.0, 1.0)
    keep_map = _dfr_np.zeros(cin.shape, _dfr_np.float32)
    keep_map[band] = _dfr_np.where(exempt, 0.0, t * t * (3.0 - 2.0 * t))
    support = _dfr_ndi.gaussian_filter(band.astype(_dfr_np.float32), 1.5)
    keep = _dfr_np.clip(_dfr_ndi.gaussian_filter(keep_map, 1.5) / _dfr_np.maximum(support, 1e-6), 0.0, 1.0)[band]
    keep[exempt] = 0.0
    kept_structure = int((keep > 0.5).sum())
    if color_line_unmix and auto_in:
        # Segments without an out-of-range matte halo stay intact here so 2-side linear colour-line
        # unmixing can preserve foreground texture instead of overwriting the rim with push-pull fg.
        no_out_of_range = (halo[bseg] == 0) & ~exempt
        keep = _dfr_np.where(no_out_of_range, 1.0, keep)
    del keep_map, support, m8, d, t

    def compose(hold):
        """Band pixels mixed back toward the original by `hold` (1 = original bytes)."""
        out = _dfr_np.rint(_dfr_srgb(recomposed * (1.0 - hold[:, None]) + band_lin * hold[:, None]) * 255.0)
        out = _dfr_np.where(hold[:, None] >= 1.0 - 1e-6, before_rgb, out).astype(_dfr_np.uint8)
        res = img.copy()
        res[y0:y1, x0:x1][..., :3][band] = out
        return out, res

    def remeasure(res):
        """Same segments, references and thresholds on the result: what halo is left."""
        P2, _ = _dfr_profiles(res[y0:y1, x0:x1][zy, zx, :3].astype(_dfr_np.float64), key, nseg * nb)
        P2 = P2.reshape(nseg, nb, 3)
        strength2, luma2, _ = _dfr_strength(P2, ok, F, B, tau, sign)
        strength2[:, O:] = _dfr_strength(P2, ok, F, B, tau, _dfr_np.zeros(nseg))[0][:, O:]
        strength2[sign == 0, :O] = 0.0
        return _dfr_energy(strength2), _dfr_np.where(nhit > 0, (luma2 * hits).sum(1) / _dfr_np.maximum(nhit, 1), 0.0)

    nhit = hits.sum(1)
    bias = _dfr_np.where(nhit > 0, (luma * hits).sum(1) / _dfr_np.maximum(nhit, 1), 0.0)
    perm = _dfr_np.bincount(zseg[band[zy, zx]], minlength=nseg) > 0
    report = measured & perm
    out_rgb, result = compose(keep)
    energy_after, bias_after = remeasure(result)
    # Self-revert: a segment the pass did not improve (or turned a pale halo dark) gets
    # its original pixels back, feathered into its neighbors. The energy ratio speaks
    # only for a measured on-matte halo: off-matte structure is kept on purpose, and a
    # halo-free segment's energy is detail beyond its band.
    reverted = report & (((energy_before >= _dfr_RESIDUAL) & (energy_after >= 0.8 * energy_before) & (halo > 0) & ~off_matte)
                         | ((bias > 0) & (bias_after < -3.0)))
    if reverted.any():
        own = _dfr_np.isin(segfull, _dfr_np.nonzero(reverted)[0]).astype(_dfr_np.float32)
        restore = _dfr_np.maximum(own, _dfr_np.minimum(_dfr_ndi.gaussian_filter(own, 2.0) * 2.0, 1.0))[band]
        restore[exempt] = 0.0
        out_rgb, result = compose(1.0 - (1.0 - keep) * (1.0 - restore))
        energy_after, bias_after = remeasure(result)
    cl_counters = {"reached": 0, "triggered": 0, "colorLineUnmixed": 0, "chromaPulledBack": 0, "adversarialRejected": 0}
    alpha_hat_crop = alpha.astype(_dfr_np.float32, copy=True)
    if color_line_unmix or chroma_pullback:
        protected_seg = _dfr_np.zeros(cin.shape, bool)
        skip_segs = reverted | off_matte
        if skip_segs.any():
            protected_seg = _dfr_np.isin(segfull, _dfr_np.nonzero(skip_segs)[0])
        cl_allow = callow & ~protected_seg
        post_lin = _dfr_linear(result[y0:y1, x0:x1, :3].astype(_dfr_np.float32) / _dfr_np.float32(255.0))
        lin_cur = post_lin
        # Pull back baked 4:2:0 JPEG chroma bleed first (where chroma bleeds further inward than luma)
        # so 2-side colour-line unmixing never mistakes pure chroma bleed for a luma+chroma mixture.
        if chroma_pullback:
            lin_cur, c_ch = _dfr_chroma_bleed_pullback(
                lin_cur, cin, d_in, d_out, cl_allow, ccontact, alpha, soft is not None,
            )
            cl_counters["reached"] += c_ch["reached"]
            cl_counters["chromaPulledBack"] += c_ch["chromaPulledBack"]
            cl_counters["adversarialRejected"] += c_ch["adversarialRejected"]
        if color_line_unmix:
            lin_cur, alpha_hat_crop, c_cl = _dfr_color_line_unmix(
                lin_cur, cin, d_in, d_out, cl_allow, ccontact, segfull, alpha, soft is not None,
            )
            cl_counters["reached"] += c_cl["reached"]
            cl_counters["triggered"] += c_cl["triggered"]
            cl_counters["colorLineUnmixed"] += c_cl["colorLineUnmixed"]
            cl_counters["adversarialRejected"] += c_cl["adversarialRejected"]
        if cl_counters["colorLineUnmixed"] or cl_counters["chromaPulledBack"]:
            updated = _dfr_np.clip(_dfr_np.rint(_dfr_srgb(lin_cur) * 255.0), 0, 255).astype(_dfr_np.uint8)
            mod = _dfr_np.any(lin_cur != post_lin, axis=-1) & cl_allow & ~ccontact
            result[y0:y1, x0:x1, :3][mod] = updated[mod]
            out_rgb = result[y0:y1, x0:x1, :3][band]
            energy_after, bias_after = remeasure(result)
    del d_in, d_out
    after_lin = _dfr_linear(out_rgb.astype(_dfr_np.float64) / 255.0)
    full_delta = _dfr_np.abs(result[y0:y1, x0:x1, :3].astype(_dfr_np.int16) - crop[..., :3].astype(_dfr_np.int16)).max(-1)
    changed_total = int((full_delta > 0).sum())
    max_delta_total = int(full_delta.max()) if full_delta.size else 0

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
        segments.append({
            "bbox": [int(max(0, x0 + lo_x[s] - grow)), int(max(0, y0 + lo_y[s] - grow)),
                     int(min(w, x0 + hi_x[s] + grow + 1)), int(min(h, y0 + hi_y[s] + grow + 1))],
            "haloInPx": int(halo_in[s]), "haloOutPx": int(halo_out[s]),
            "bandInPx": int(b_in[s]), "bandOutPx": int(b_out[s]),
            "energyBefore": round(float(energy_before[s]), 2), "energyAfter": round(float(energy_after[s]), 2),
            "bias": round(float(bias[s]), 2), "biasAfter": round(float(bias_after[s]), 2),
            "offMatte": bool(off_matte[s]), "reverted": bool(reverted[s]),
            "_weight": float(count[s]), "_hit": bool(nhit[s] > 0)})
    residual_segments = sorted((g for g in segments if g["energyAfter"] >= _dfr_RESIDUAL),
                               key=lambda g: -g["energyAfter"])
    # The boxes to hand to a bounded image edit: what the pass gave back, wide
    # off-matte structure it would not touch, then the largest residual halo.
    worst = []
    for rows in (sorted((g for g in segments if g["reverted"]), key=lambda g: -g["energyAfter"]),
                 sorted((g for g in segments if g["offMatte"] and max(g["haloInPx"], g["haloOutPx"]) > 6),
                        key=lambda g: -g["energyAfter"]),
                 residual_segments):
        worst += [g for g in rows if all(g is not k for k in worst)]

    def norm(box):
        return [round(box[0] / w, 4), round(box[1] / h, 4), round(box[2] / w, 4), round(box[3] / h, 4)]

    def mean(field, rows):
        wsum = sum(g["_weight"] for g in rows)
        return round(sum(g[field] * g["_weight"] for g in rows) / wsum, 2) if wsum else 0.0

    biased = [g for g in segments if g["_hit"]]
    halo_bias = (mean("bias", biased), mean("biasAfter", biased))
    widths_in = sorted(g["haloInPx"] for g in segments)
    flat = {"changedPixels": changed_total,
            "haloEnergyBefore": mean("energyBefore", segments), "haloEnergyAfter": mean("energyAfter", segments),
            "haloSegments": len(segments), "residualSegmentCount": len(residual_segments),
            "haloInPxMax": widths_in[-1] if widths_in else 0,
            "haloOutPxMax": max((g["haloOutPx"] for g in segments), default=0),
            "bandInPxMax": int(band_px if not auto_in else max((g["bandInPx"] for g in segments), default=0)),
            "steppedPixels": int(stepped.sum()), "offMatteSegments": int(off_matte.sum()),
            "keptStructurePixels": kept_structure, "contactEdgePixels": contact_edge,
            "revertedSegments": int(reverted.sum()), "outerHaloBlockedPx": int(blocked.sum()),
            "outerHaloBlockedSegments": blocked_segments, "holeContoursIgnored": holes_ignored}
    for i, g in enumerate(worst[:2], 1):
        for name, value in zip(("X0", "Y0", "X1", "Y1"), g["bbox"]):
            flat[f"worst{i}{name}"] = value
    if worst:
        flat["worst1Energy"] = worst[0]["energyAfter"]
    for g in segments:
        del g["_weight"], g["_hit"]
    return {
        "revision": DEFRINGE_REVISION,
        "pixels": result,
        "bandMode": "auto" if auto_in or auto_out else "fixed",
        "bandPixels": int(band.sum()),
        "changedPixels": changed_total,
        "mattedTiles": matted,
        "fallbackTiles": fallback,
        "hardTiles": hard,
        "steppedPixels": int(stepped.sum()),
        "speckleFlipped": int(flipped.sum()),
        "outlineSmoothPx": sigma,
        "outlineShiftPxMax": round(outline_shift, 2),
        "residualBefore": residual(band_lin),
        "residualAfter": residual(after_lin),
        "maxChannelDelta": max_delta_total,
        "haloEnergyBefore": flat["haloEnergyBefore"],
        "haloEnergyAfter": flat["haloEnergyAfter"],
        "haloBiasBefore": halo_bias[0],
        "haloBiasAfter": halo_bias[1],
        "matteRGB": [[round(float(v), 1) for v in c] for c in mattes],
        "offMatteSegments": int(off_matte.sum()),
        "keptStructurePixels": kept_structure,
        "contactEdgePixels": contact_edge,
        "revertedSegments": int(reverted.sum()),
        "outerHaloBlockedPx": int(blocked.sum()),
        "outerHaloBlockedSegments": blocked_segments,
        "holeContoursIgnored": holes_ignored,
        "colorLineCounters": cl_counters,
        "segments": segments,
        "residualSegments": residual_segments[:8],
        "residualBoxes": [norm(g["bbox"]) for g in worst[:4]],
        "imageEditBoxes": [norm(b) for b in _dfr_merge_boxes([g["bbox"] for g in worst[:6]], _dfr_PAD, w, h, 4)],
        "measurements": flat,
    }
