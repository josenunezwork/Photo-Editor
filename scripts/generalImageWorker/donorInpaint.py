"""donor_inpaint: same-photo translational donor patching with harmonic illumination transfer.

Reconstructs occluded periodic or repeated surfaces (perforated grilles, stamped louvers,
ribbed panels, tiled walls, slatted doors, brushed textures) by locating an intact clean
donor patch elsewhere in the same photo via FFT-accelerated masked structure matching,
refining sub-pixel phase alignment, and transferring smooth illumination across the mask
via a screened harmonic solve so seams stay continuous without blurring high-frequency detail.
"""
from __future__ import annotations

import math
import numpy as np
from scipy import fft, ndimage, sparse
from scipy.sparse.linalg import splu

DONOR_INPAINT_REVISION = "donor-inpaint-v1"

_MAX_SEARCH_PIXELS = 4_194_304
_MAX_FULLRES_FFT_PIXELS = 1_200_000
_MAX_RECT_SEARCH_PIXELS = 1_200_000
_MIN_RING_PIXELS = 24
_TOP_CANDIDATES = 20
_MIN_CANDIDATE_SEPARATION = 10
_SUBPIXEL_STEP = 0.25
_MAX_CONSENSUS_DONORS = 3
_CONSENSUS_SCORE_RATIO = 1.12
_MAX_ACCEPT_RING_MAE = 18.0
_MAX_ACCEPT_RING_GRAD = 12.0
_SINGLE_DONOR_FIXTURE_MIN_MAE = 8.5


def _fft_correlate_f32(
    image: np.ndarray | None,
    kernel: np.ndarray | None,
    fshape: tuple[int, int],
    out_shape: tuple[int, int],
    kh: int,
    kw: int,
    *,
    img_fft: np.ndarray | None = None,
    ker_fft: np.ndarray | None = None,
) -> np.ndarray:
    """Computes valid-mode 2D cross-correlation in float32/complex64 to bound peak worker memory."""
    a_fft = img_fft if img_fft is not None else fft.rfftn(image, s=fshape)
    b_fft = ker_fft if ker_fft is not None else fft.rfftn(kernel[::-1, ::-1], s=fshape)
    if img_fft is None:
        a_fft *= b_fft
        prod = a_fft
        if ker_fft is None:
            del b_fft
    elif ker_fft is None:
        b_fft *= a_fft
        prod = b_fft
    else:
        prod = a_fft * b_fft
    full = fft.irfftn(prod, s=fshape, overwrite_x=True)
    del prod
    # Copy the valid slice so the padded FFT output buffer is released immediately.
    return full[kh - 1 : kh - 1 + out_shape[0], kw - 1 : kw - 1 + out_shape[1]].copy()


def _accumulate_channel_ssd(
    raw_c: np.ndarray,
    ty0: int,
    ty1: int,
    tx0: int,
    tx1: int,
    pad_s: int,
    valid_img: np.ndarray,
    valid_fft: np.ndarray,
    w_ring: np.ndarray,
    w_ring_fft: np.ndarray,
    fshape: tuple[int, int],
    out_shape: tuple[int, int],
    weight: float,
    ssd: np.ndarray,
) -> None:
    """Accumulates one channel's weighted masked SSD into `ssd` without holding simultaneous term maps."""
    tpl_c = raw_c[ty0:ty1, tx0:tx1]
    # Mean-centering preserves exact SSD while preventing float32 cancellation on bright channels.
    mu = np.float32(np.mean(tpl_c))
    t0 = tpl_c - mu
    h, w = raw_c.shape
    img_c = np.zeros_like(valid_img)
    img_c[pad_s : pad_s + h, pad_s : pad_s + w] = raw_c - mu
    img_c *= valid_img
    th, tw = w_ring.shape
    # Evaluate the linear cross-term before squaring `img_c` in-place to avoid an extra full-frame buffer.
    chan = _fft_correlate_f32(img_c, w_ring * t0, fshape, out_shape, th, tw)
    chan *= np.float32(-2.0)
    np.square(img_c, out=img_c)
    chan += _fft_correlate_f32(img_c, None, fshape, out_shape, th, tw, ker_fft=w_ring_fft)
    del img_c
    chan += _fft_correlate_f32(None, w_ring * (t0 * t0), fshape, out_shape, th, tw, img_fft=valid_fft)
    np.maximum(chan, np.float32(0.0), out=chan)
    if weight != 1.0:
        chan *= np.float32(weight)
    ssd += chan


def _sample_shifted_rgb(rgb_f: np.ndarray, ys: np.ndarray, xs: np.ndarray, dy: float, dx: float,
                        *, exact_bounds: bool = False) -> np.ndarray:
    """Bilinearly samples rgb_f at (ys + dy, xs + dx) clamped to image bounds."""
    h, w, _ = rgb_f.shape
    edge = 1.0 if exact_bounds else 1.0001
    sy = np.clip(ys.astype(np.float64) + dy, 0.0, h - edge)
    sx = np.clip(xs.astype(np.float64) + dx, 0.0, w - edge)
    y0 = np.floor(sy).astype(np.int32)
    x0 = np.floor(sx).astype(np.int32)
    y1 = np.minimum(h - 1, y0 + 1)
    x1 = np.minimum(w - 1, x0 + 1)
    ty = (sy - y0)[:, None]
    tx = (sx - x0)[:, None]
    v00 = rgb_f[y0, x0]
    v10 = rgb_f[y0, x1]
    v01 = rgb_f[y1, x0]
    v11 = rgb_f[y1, x1]
    return (v00 * (1.0 - tx) + v10 * tx) * (1.0 - ty) + (v01 * (1.0 - tx) + v11 * tx) * ty


def _clean_donor_taps(invalid, ys, xs, dy, dx):
    """Bilinear evidence requires every nonzero tap to be in bounds and visible."""
    h, w = invalid.shape
    y, x = ys + dy, xs + dx
    clean = (y >= 0) & (x >= 0) & (y <= h - 1) & (x <= w - 1)
    inside = np.flatnonzero(clean)
    y0, y1 = np.floor(y[inside]).astype(int), np.ceil(y[inside]).astype(int)
    x0, x1 = np.floor(x[inside]).astype(int), np.ceil(x[inside]).astype(int)
    clean[inside] = ~(invalid[y0, x0] | invalid[y0, x1] | invalid[y1, x0] | invalid[y1, x1])
    return clean


def _fit_illumination_plane(
    ys: np.ndarray,
    xs: np.ndarray,
    diffs: np.ndarray,
    target_ys: np.ndarray,
    target_xs: np.ndarray,
) -> np.ndarray:
    """Fits a bounded linear illumination plane (c0 + cy*y + cx*x) per channel to ring offsets."""
    med = np.median(diffs, axis=0)
    if ys.size < 16:
        return np.broadcast_to(med, (target_ys.size, 3)).copy()
    # Robustly trim outlier ring pixels (e.g. a seam or shadow edge) before plane fitting.
    dev = np.max(np.abs(diffs - med[None, :]), axis=1)
    mad = float(np.median(dev))
    inliers = dev <= max(10.0, 2.8 * mad)
    if int(inliers.sum()) < 16:
        inliers = np.ones(ys.size, dtype=bool)
    cy = ys[inliers].astype(np.float64)
    cx = xs[inliers].astype(np.float64)
    my, mx = float(cy.mean()), float(cx.mean())
    sy = max(1.0, float(cy.std()))
    sx = max(1.0, float(cx.std()))
    design = np.column_stack([np.ones_like(cx), (cx - mx) / sx, (cy - my) / sy])
    # Weak ridge regularization on slopes prevents extreme extrapolation across wide masks.
    ata = design.T @ design + np.diag([0.0, 2.0, 2.0])
    out = np.empty((target_ys.size, 3), dtype=np.float64)
    tx = (target_xs.astype(np.float64) - mx) / sx
    ty = (target_ys.astype(np.float64) - my) / sy
    lo = np.percentile(diffs[inliers], 5, axis=0) - 8.0
    hi = np.percentile(diffs[inliers], 95, axis=0) + 8.0
    for c in range(3):
        coef = np.linalg.solve(ata, design.T @ diffs[inliers, c])
        pred = coef[0] + coef[1] * tx + coef[2] * ty
        out[:, c] = np.clip(pred, lo[c], hi[c])
    return out


def _mask_object_references(target_crop: np.ndarray, mask_crop: np.ndarray) -> list[np.ndarray]:
    """Extracts up to three median RGB references from the rim, collar and interior of the removed object."""
    eroded1 = ndimage.binary_erosion(mask_crop)
    eroded4 = ndimage.binary_erosion(mask_crop, iterations=4)
    refs: list[np.ndarray] = []
    for region in (mask_crop & ~eroded1, eroded1 & ~eroded4, eroded4):
        if np.any(region):
            refs.append(np.median(target_crop[region], axis=0))
    return refs


def _is_rim_residue(pts_rgb: np.ndarray, bg_rgb: np.ndarray, obj_refs: list[np.ndarray]) -> np.ndarray:
    """Identifies exterior pixels whose residual projects toward the removed object along chroma or RGB axes."""
    n = pts_rgb.shape[0]
    flagged = np.zeros(n, dtype=bool)
    if n == 0 or not obj_refs:
        return flagged
    dp = pts_rgb - bg_rgb
    p_sq = np.sum(dp * dp, axis=1)
    c_dp = dp - dp.mean(axis=1, keepdims=True)
    cp_sq = np.sum(c_dp * c_dp, axis=1)
    for obj_ref in obj_refs:
        v = obj_ref[None, :] - bg_rgb
        v_sq = np.sum(v * v, axis=1)
        dot = np.sum(dp * v, axis=1)
        active = (v_sq >= 576.0) & (dot > 0.0) & (p_sq >= 49.0)
        if not np.any(active):
            continue
        v_norm = np.sqrt(np.maximum(v_sq, 1e-12))
        s = dot / v_norm
        t = s / v_norm
        perp = np.sqrt(np.maximum(0.0, p_sq - s * s))
        c_v = v - v.mean(axis=1, keepdims=True)
        cv_sq = np.sum(c_v * c_v, axis=1)
        cv_norm = np.sqrt(np.maximum(cv_sq, 1e-12))
        c_dot = np.sum(c_dp * c_v, axis=1)
        sc = c_dot / cv_norm
        tc = sc / cv_norm
        c_perp = np.sqrt(np.maximum(0.0, cp_sq - sc * sc))
        chroma_hit = (cv_sq >= 400.0) & (tc >= 0.16) & (sc >= 7.0) & (c_perp <= np.maximum(10.0, sc * 0.75))
        rgb_hit = ((cv_sq < 256.0) | (c_dot >= 0.0)) & (t >= 0.18) & (s >= 9.0) & (perp <= np.maximum(12.0, s * 0.85))
        flagged |= active & (chroma_hit | rgb_hit)
    return flagged


def _harmonic_illumination_transfer(
    target_crop: np.ndarray,
    donor_crop: np.ndarray,
    mask_crop: np.ndarray,
    ring_crop: np.ndarray,
    *,
    preserve_edges: bool = False,
    boundary_valid: np.ndarray | None = None,
) -> np.ndarray:
    """Solves a screened harmonic illumination offset inside `mask_crop` so donor structure
    stays razor-sharp while matching the target's local shading and seam boundary."""
    h, w = mask_crop.shape
    my, mx = np.nonzero(mask_crop)
    n_mask = my.size
    if n_mask == 0:
        return target_crop.copy()

    obj_refs = _mask_object_references(target_crop, mask_crop)
    dist_out = ndimage.distance_transform_edt(~mask_crop)
    ring_ext = ring_crop & ~mask_crop
    valid_ext = ring_ext if boundary_valid is None else (ring_ext & boundary_valid)
    outer_ring = valid_ext & (dist_out > 2.0)

    # Estimate smooth linear illumination offset from clean unmasked ring pixels, excluding rim residue.
    ry, rx = np.nonzero(ring_ext)
    if ry.size >= 8:
        seed_y, seed_x = np.nonzero(outer_ring) if int(outer_ring.sum()) >= 8 else (ry, rx)
        init_med = np.median(target_crop[seed_y, seed_x] - donor_crop[seed_y, seed_x], axis=0)
        near_ring = dist_out[ry, rx] <= 4.0
        if np.any(near_ring) and obj_refs:
            nry, nrx = ry[near_ring], rx[near_ring]
            near_res = _is_rim_residue(target_crop[nry, nrx], donor_crop[nry, nrx] + init_med[None, :], obj_refs)
            if np.any(near_res):
                keep = np.ones(ry.size, dtype=bool)
                keep[np.flatnonzero(near_ring)[near_res]] = False
                if int(keep.sum()) >= 8:
                    ry, rx = ry[keep], rx[keep]
        ring_diffs = target_crop[ry, rx] - donor_crop[ry, rx]
        plane_offset = _fit_illumination_plane(ry, rx, ring_diffs, my, mx)
        med_offset = np.median(ring_diffs, axis=0)
    else:
        med_offset = np.zeros(3, dtype=np.float64)
        plane_offset = np.zeros((n_mask, 3), dtype=np.float64)

    # For very large masks (> 90k px) fall back to plane + 2-px boundary feather to stay fast.
    if n_mask > 90_000:
        out = target_crop.copy()
        out[my, mx] = np.clip(donor_crop[my, mx] + plane_offset, 0.0, 255.0)
        return out

    idx_map = np.full((h, w), -1, dtype=np.int32)
    idx_map[my, mx] = np.arange(n_mask, dtype=np.int32)

    # Screening weight pulls interior gently toward the smooth illumination plane while
    # Dirichlet boundary conditions match the exact 1-px outer perimeter (clamped against bleed).
    lam = 0.02
    rows: list[int] = []
    cols: list[int] = []
    vals: list[float] = []
    rhs = plane_offset * lam
    diag = np.full(n_mask, lam, dtype=np.float64)

    # Bound per-pixel Dirichlet boundary jump relative to the ring median so any 1-px mark
    # halo outside the mask cannot inject colour streaks into the interior.
    bound_lo = med_offset - 22.0
    bound_hi = med_offset + 22.0

    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        ny = my + dy
        nx = mx + dx
        in_bounds = (ny >= 0) & (ny < h) & (nx >= 0) & (nx < w)
        src_i = np.flatnonzero(in_bounds)
        if src_i.size == 0:
            continue
        ny_v = ny[src_i]
        nx_v = nx[src_i]
        nbr = idx_map[ny_v, nx_v]
        is_interior = nbr >= 0
        # Interior neighbor -> Laplacian coupling.
        int_src = src_i[is_interior]
        int_nbr = nbr[is_interior]
        diag[int_src] += 1.0
        rows.append(int_src)
        cols.append(int_nbr)
        vals.append(np.full(int_src.size, -1.0, dtype=np.float64))
        # Boundary neighbor -> Dirichlet condition from clean exterior target - donor (skipping rim residue).
        bnd_mask = ~is_interior
        if boundary_valid is not None:
            bnd_mask &= boundary_valid[ny_v, nx_v]
        if np.any(bnd_mask):
            bnd_src = src_i[bnd_mask]
            by_v = ny_v[bnd_mask].copy()
            bx_v = nx_v[bnd_mask].copy()
            keep_bnd = np.ones(bnd_src.size, dtype=bool)
            if obj_refs:
                res = _is_rim_residue(target_crop[by_v, bx_v], donor_crop[by_v, bx_v] + med_offset[None, :], obj_refs)
                if np.any(res):
                    unresolved = np.flatnonzero(res)
                    keep_bnd[unresolved] = False
                    for step in range(2, 6):
                        if unresolved.size == 0:
                            break
                        sy = my[bnd_src[unresolved]] + step * dy
                        sx = mx[bnd_src[unresolved]] + step * dx
                        ok = (sy >= 0) & (sy < h) & (sx >= 0) & (sx < w)
                        ok_i = np.flatnonzero(ok)
                        if ok_i.size == 0:
                            break
                        sy_ok, sx_ok = sy[ok_i], sx[ok_i]
                        ext_ok = ~mask_crop[sy_ok, sx_ok]
                        if boundary_valid is not None:
                            ext_ok &= boundary_valid[sy_ok, sx_ok]
                        cand_i = ok_i[ext_ok]
                        if cand_i.size == 0:
                            continue
                        cy_c, cx_c = sy[cand_i], sx[cand_i]
                        clean = ~_is_rim_residue(
                            target_crop[cy_c, cx_c], donor_crop[cy_c, cx_c] + med_offset[None, :], obj_refs
                        )
                        if np.any(clean):
                            hit = cand_i[clean]
                            slot = unresolved[hit]
                            by_v[slot] = sy[hit]
                            bx_v[slot] = sx[hit]
                            keep_bnd[slot] = True
                            rem = np.ones(unresolved.size, dtype=bool)
                            rem[hit] = False
                            unresolved = unresolved[rem]
            if not np.any(keep_bnd):
                continue
            bnd_src = bnd_src[keep_bnd]
            by_v = by_v[keep_bnd]
            bx_v = bx_v[keep_bnd]
            diff = target_crop[by_v, bx_v] - donor_crop[by_v, bx_v]
            if preserve_edges:
                # A dark groove at the boundary is geometry, not a shadow to spread across the patch.
                darkening = np.maximum(med_offset - 8.0, bound_lo)
                diff = np.where(diff < darkening, darkening, diff)
            diff = np.clip(diff, bound_lo[None, :], bound_hi[None, :])
            diag[bnd_src] += 1.0
            rhs[bnd_src] += diff

    all_rows = np.concatenate([np.arange(n_mask, dtype=np.int32), *rows])
    all_cols = np.concatenate([np.arange(n_mask, dtype=np.int32), *cols])
    all_vals = np.concatenate([diag, *vals])
    mat = sparse.csc_matrix((all_vals, (all_rows, all_cols)), shape=(n_mask, n_mask))
    del all_rows, all_cols, all_vals, rows, cols, vals, idx_map, diag
    lu = splu(mat)
    del mat

    out = target_crop.copy()
    for c in range(3):
        delta_c = lu.solve(rhs[:, c])
        out[my, mx, c] = np.clip(donor_crop[my, mx, c] + delta_c, 0.0, 255.0)
    return out


def _evaluate_shift_ring(
    rgb_f: np.ndarray,
    gx_f: np.ndarray,
    gy_f: np.ndarray,
    ring_ys: np.ndarray,
    ring_xs: np.ndarray,
    ring_rgb: np.ndarray,
    ring_gx: np.ndarray,
    ring_gy: np.ndarray,
    dy: float,
    dx: float,
    invalid_mask: np.ndarray,
    seam_weights: np.ndarray | None = None,
    *,
    clean_taps: bool = False,
) -> tuple[float, float, float]:
    """Evaluates illumination-compensated ring RGB MAE and signed gradient MAE for a candidate shift."""
    h, w = invalid_mask.shape
    sy = np.rint(ring_ys + dy).astype(np.int32)
    sx = np.rint(ring_xs + dx).astype(np.int32)
    valid = (sy >= 0) & (sy < h) & (sx >= 0) & (sx < w)
    if not np.any(valid):
        return 1e9, 1e9, 1e9
    valid_idx = np.flatnonzero(valid)
    valid_clean = ~invalid_mask[sy[valid_idx], sx[valid_idx]]
    use = valid_idx[valid_clean]
    if clean_taps:
        use = use[_clean_donor_taps(invalid_mask, ring_ys[use], ring_xs[use], dy, dx)]
    if use.size < max(12, ring_ys.size // 4):
        return 1e9, 1e9, 1e9

    donor_rgb = _sample_shifted_rgb(rgb_f, ring_ys[use], ring_xs[use], dy, dx, exact_bounds=clean_taps)
    diffs = ring_rgb[use] - donor_rgb
    med_off = np.clip(np.median(diffs, axis=0), -42.0, 42.0)
    rgb_mae = float(np.mean(np.abs(diffs - med_off[None, :])))

    # Signed (gx, gy) alignment locks exact ridge/groove polarity instead of allowing half-period phase slips.
    dgx = np.abs(ring_gx[use] - gx_f[sy[use], sx[use]])
    dgy = np.abs(ring_gy[use] - gy_f[sy[use], sx[use]])
    grad_mae = float(np.mean(dgx + dgy)) * 0.5
    offset_penalty = 0.08 * float(np.mean(np.abs(med_off)))
    score = rgb_mae + 0.70 * grad_mae + offset_penalty
    if seam_weights is not None:
        # Interpolate signed gradients at the same fractional offset as the donor RGB.
        sy_f = ring_ys[use] + dy
        sx_f = ring_xs[use] + dx
        donor_gx = ndimage.map_coordinates(gx_f, [sy_f, sx_f], order=1, mode="nearest")
        donor_gy = ndimage.map_coordinates(gy_f, [sy_f, sx_f], order=1, mode="nearest")
        weights = seam_weights[use]
        error = (np.abs(ring_gx[use] - donor_gx) + np.abs(ring_gy[use] - donor_gy)
                 + np.abs(diffs - med_off).mean(axis=1))
        # Missing donor perimeter cannot be used to hide a structural mismatch.
        score += 0.8 * float(weights @ error + 40 * (seam_weights.sum() - weights.sum())) / seam_weights.sum()
    return score, rgb_mae, grad_mae


def _crossing_edge_strength(gradient, across, along, mask_across, mask_along, near, extent):
    first = np.full(extent, np.iinfo(np.int32).max)
    last = np.full(extent, -1)
    np.minimum.at(first, mask_across, mask_along)
    np.maximum.at(last, mask_across, mask_along)
    crosses = last[across] >= 0
    before = near & crosses & (along < first[across])
    after = near & crosses & (along > last[across])

    def mean_side(side):
        count = np.bincount(across[side], minlength=extent)
        total = np.bincount(across[side], weights=gradient[side], minlength=extent)
        return np.where(count >= 3, total / np.maximum(count, 1), 0)

    leading = mean_side(before)[across]
    trailing = mean_side(after)[across]
    strength = np.minimum(np.abs(leading), np.abs(trailing))
    return np.where((leading * trailing > 0) & (before | after), strength, 0.0)


def _seam_weights(gx, gy, ring_dist, ys, xs, mask_ys, mask_xs):
    """Weight the edges entering and leaving the hole at the same phase and polarity."""
    near = (ring_dist >= 3) & (ring_dist <= 14)
    h, w = gx.shape
    vertical = _crossing_edge_strength(gx[ys, xs], xs, ys, mask_xs, mask_ys, near, w)
    horizontal = _crossing_edge_strength(gy[ys, xs], ys, xs, mask_ys, mask_xs, near, h)
    strength = np.maximum(vertical, horizontal)
    edges = near & (strength >= 20)
    # Dense edge fields are handled by the ordinary periodic matcher.
    if not 8 <= np.count_nonzero(edges) <= 0.24 * np.count_nonzero(near):
        return None
    normal_x = float(vertical[edges].sum())
    normal_y = float(horizontal[edges].sum())
    if max(normal_x, normal_y) < 1.5 * min(normal_x, normal_y):
        return None
    return np.where(edges, strength, 0.0).astype(np.float64), normal_x > normal_y


def _has_solid_opaque_mark(rgba: np.ndarray, mask: np.ndarray) -> bool:
    """Check that the eroded matte fits inside one solid chromatic imprint."""
    interior = ndimage.binary_erosion(mask)
    opaque = rgba[..., 3] >= 240
    if not interior.any() or not opaque[interior].all():
        return False
    rgb = rgba[..., :3]
    colors, counts = np.unique(rgb[interior], axis=0, return_counts=True)
    winner = int(counts.argmax())
    pigment = colors[winner]
    # The dominant pigment provides evidence of an opaque mark in a photo with hidden structure.
    if counts[winner] * 2 <= counts.sum() or int(pigment.max()) - int(pigment.min()) < 24:
        return False
    # A one-pixel matte boundary can be soft. Enclosed lettering can interrupt the pigment.
    support = mask & opaque & np.all(rgb == pigment, axis=2)
    return bool(ndimage.binary_fill_holes(support)[interior].all())


def _donor_seam_conflicts_with_detail(rgb, invalid, ys, xs, near, seam_weights, normal_x, base, refined, clean_taps):
    """Keep the original phase when the seam shift damages a different visible edge."""
    y_next = np.minimum(ys + (not normal_x), rgb.shape[0] - 1)
    x_next = np.minimum(xs + normal_x, rgb.shape[1] - 1)
    visible = rgb[ys, xs]
    strong_step = np.max(np.abs(visible - rgb[y_next, x_next]), axis=1) >= 40
    use = near & (seam_weights == 0) & strong_step & ~invalid[y_next, x_next]
    for dy, dx in (base, refined):
        use &= _clean_donor_taps(invalid, ys, xs, dy, dx)
    if np.count_nonzero(use) < 8:
        return False
    errors = []
    for dy, dx in (base, refined):
        delta = visible[use] - _sample_shifted_rgb(rgb, ys[use], xs[use], dy, dx, exact_bounds=clean_taps)
        errors.append(float(np.mean(np.abs(delta - np.median(delta, axis=0)))))
    return errors[0] <= _MAX_ACCEPT_RING_MAE and errors[1] - errors[0] > _MAX_ACCEPT_RING_MAE


def _donor_exposed_surface(rgba, mask, output, excluded=None):
    """Keep visible paint that is connected to an exactly matching, dominant exterior colour."""
    border = ndimage.binary_dilation(mask) & ~mask & (rgba[..., 3] == 255)
    if excluded is not None:
        border &= ~excluded
    rgb = rgba[..., :3]
    colours, counts = np.unique(rgb[border], axis=0, return_counts=True)
    if not counts.size:
        return
    winner = int(counts.argmax())
    if counts[winner] < 12 or counts[winner] * 4 < counts.sum() * 3:
        return
    same = (rgba[..., 3] == 255) & np.all(rgb == colours[winner], axis=2)
    if excluded is not None:
        same &= ~excluded
    if not (same & mask).any():
        return
    clean = ndimage.binary_propagation(same & border, mask=same & (mask | border)) & mask
    hidden_writes = np.count_nonzero(np.any(output[clean, :3] != rgb[clean], axis=1))
    output[clean, :3] = rgb[clean]
    return hidden_writes


def _find_top_shifts(
    score_map: np.ndarray,
    valid_map: np.ndarray,
    top_k: int,
    min_sep: int,
) -> list[tuple[int, int, float]]:
    """Extracts up to `top_k` spatially separated local minima from `score_map`."""
    masked = np.where(valid_map, score_map, np.inf)
    if not np.any(np.isfinite(masked)):
        return []
    found: list[tuple[int, int, float]] = []
    work = masked.copy()
    sh, sw = work.shape
    for _ in range(top_k):
        flat_idx = int(np.argmin(work))
        best_val = float(work.ravel()[flat_idx])
        if not np.isfinite(best_val):
            break
        iy, ix = divmod(flat_idx, sw)
        found.append((iy, ix, best_val))
        y0, y1 = max(0, iy - min_sep), min(sh, iy + min_sep + 1)
        x0, x1 = max(0, ix - min_sep), min(sw, ix + min_sep + 1)
        work[y0:y1, x0:x1] = np.inf
    return found


def _periodic_origins(invalid, mask_indices, ys, xs, dy, dx, excluded):
    """Follow each mask ray to its first original sample, or -1 if the ray is blocked."""
    h, w = invalid.shape
    next_y, next_x = ys + dy, xs + dx
    inside = (next_y >= 0) & (next_y < h) & (next_x >= 0) & (next_x < w)
    if excluded is not None:
        # An excluded pixel can be in the write mask but cannot relay a donor ray.
        use = np.flatnonzero(inside)
        inside[use] &= ~excluded[next_y[use], next_x[use]]
    links = np.arange(h * w + 1, dtype=np.int32)
    links[:-1][invalid.ravel()] = -1
    links[-1] = -1
    links[mask_indices] = np.where(inside, next_y * w + next_x, -1)
    # Double the number of hops per pass. Original samples and blocked rays are fixed points.
    while True:
        previous = links[mask_indices]
        following = links[previous]
        if np.array_equal(following, previous):
            return following
        links[mask_indices] = following


def _periodic_phase_agrees(rgb, invalid, forward, backward, dy, dx):
    """Require independent, source-only support for the phase on each side of the hole."""
    if np.any(forward < 0) or np.any(backward < 0):
        return False
    h, w = invalid.shape
    flat = rgb.reshape(-1, 3)
    blocked = invalid.ravel()

    def agrees(first, second):
        delta = flat[first] - flat[second]
        delta -= np.clip(np.median(delta, axis=0), -42.0, 42.0)
        # A mean over the ring can bury a small fastener whose phase disagrees across the fill.
        return bool(np.all(np.abs(delta).mean(axis=1) <= _MAX_ACCEPT_RING_MAE))

    if not agrees(forward, backward):
        return False
    for origins, step in ((forward, 1), (backward, -1)):
        anchors = np.unique(origins)
        minimum = max(_MIN_RING_PIXELS, (anchors.size + 3) // 4)
        for period in range(2):
            y, x = np.divmod(anchors, w)
            y, x = y + step * dy, x + step * dx
            inside = (y >= 0) & (y < h) & (x >= 0) & (x < w)
            use = np.flatnonzero(inside)
            shifted = y[use] * w + x[use]
            original = ~blocked[shifted]
            if np.count_nonzero(original) < minimum:
                if period == 0:
                    return False
                break
            shifted = shifted[original]
            if not agrees(anchors[use[original]], shifted):
                return False
            anchors = shifted
    return True


def _connected_plane_context(rgb_f: np.ndarray, valid: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Restrict line detection to the foreground plane connected to `mask` on uniform studio backdrops."""
    border = np.concatenate([rgb_f[0, :], rgb_f[-1, :], rgb_f[:, 0], rgb_f[:, -1]], axis=0)
    bg_med = np.median(border, axis=0)
    is_bg = np.abs(rgb_f[..., 0] - bg_med[0]) <= 12.0
    is_bg &= np.abs(rgb_f[..., 1] - bg_med[1]) <= 12.0
    is_bg &= np.abs(rgb_f[..., 2] - bg_med[2]) <= 12.0
    if float(is_bg.mean()) < 0.18:
        return valid
    fg = ~is_bg | mask
    seed = ndimage.binary_dilation(mask, iterations=4)
    conn = ndimage.binary_propagation(seed & fg, mask=ndimage.binary_dilation(fg, iterations=2))
    ctx = valid & ndimage.binary_dilation(conn, iterations=6)
    return ctx if int(ctx.sum()) >= 400 else valid


def _detect_context_line_segments(
    rgb_f: np.ndarray, valid: np.ndarray, mask: np.ndarray, mask_cy: float, mask_cx: float
) -> list[tuple[np.ndarray, float, float, float, float, float, float, float]]:
    """Extract straight line segments inside `valid` via gradient-orientation connected components."""
    h, w = mask.shape
    ctx_full = _connected_plane_context(rgb_f, valid, mask)
    luma = 0.2126 * rgb_f[..., 0] + 0.7152 * rgb_f[..., 1] + 0.0722 * rgb_f[..., 2]
    scale = 1.0
    if max(h, w) > 1280:
        scale = 2.0
        luma_s = ndimage.zoom(luma, 0.5, order=1)
        ctx_s = ctx_full[::2, ::2][:luma_s.shape[0], :luma_s.shape[1]]
    else:
        luma_s = luma
        ctx_s = ctx_full
    del luma, ctx_full
    sh, sw = luma_s.shape
    ctx = ndimage.binary_erosion(ctx_s, iterations=2)
    del ctx_s
    ctx[:2, :] = False
    ctx[-2:, :] = False
    ctx[:, :2] = False
    ctx[:, -2:] = False
    if int(ctx.sum()) < 200:
        return []

    sm = ndimage.gaussian_filter(luma_s.astype(np.float32), sigma=1.1)
    gx = ndimage.sobel(sm, axis=1) / 8.0
    gy = ndimage.sobel(sm, axis=0) / 8.0
    del sm
    mag = np.hypot(gx, gy)
    del gx, gy
    nz = mag[ctx & (mag >= 4.0)]
    if nz.size < 50:
        return []
    thr = min(13.0, max(5.0, float(np.percentile(nz, 55))))

    # Smooth the structure-tensor orientation slightly so 1-px raster staircasing on shallow
    # perspective slopes does not split long straight rails into 0-degree horizontal stubs.
    sm_ang = ndimage.gaussian_filter(luma_s.astype(np.float32), sigma=1.8)
    del luma_s
    ang = np.arctan2(ndimage.sobel(sm_ang, axis=0), ndimage.sobel(sm_ang, axis=1)) % np.pi
    del sm_ang
    strong = ctx & (mag >= thr)
    q = (np.rint(ang * (4.0 / np.pi)).astype(np.int32)) % 4
    nms = np.zeros_like(strong)
    m_pad = np.pad(mag, 1, mode="edge")
    for d, (dy, dx) in enumerate(((0, 1), (1, 1), (1, 0), (1, -1))):
        sel = strong & (q == d)
        if not np.any(sel):
            continue
        p1 = m_pad[1 + dy:1 + dy + sh, 1 + dx:1 + dx + sw]
        p2 = m_pad[1 - dy:1 - dy + sh, 1 - dx:1 - dx + sw]
        nms |= sel & (mag >= p1) & (mag >= p2)

    tang = (ang + 0.5 * np.pi) % np.pi
    n_bins = 8
    bin_w = np.pi / n_bins
    struct8 = np.ones((3, 3), dtype=bool)
    segments: list[tuple[np.ndarray, float, float, float, float, float, float, float]] = []
    min_len = max(12.0, 18.0 / scale)
    diag = math.hypot(h, w)

    for offset in (0.0, 0.5 * bin_w):
        b_idx = np.floor(((tang + offset) % np.pi) / bin_w).astype(np.int32)
        for b in range(n_bins):
            bm = nms & (b_idx == b)
            if int(bm.sum()) < 10:
                continue
            lbl, count = ndimage.label(bm, structure=struct8)
            if count == 0:
                continue
            sizes = np.bincount(lbl.ravel())
            big = np.flatnonzero(sizes[1:] >= 10) + 1
            if big.size == 0:
                continue
            ys_all, xs_all = np.nonzero(bm)
            l_all = lbl[ys_all, xs_all]
            order = np.argsort(l_all)
            l_sorted = l_all[order]
            ys_s = ys_all[order]
            xs_s = xs_all[order]
            starts = np.searchsorted(l_sorted, big, side="left")
            ends = np.searchsorted(l_sorted, big, side="right")
            for st, en in zip(starts, ends):
                ys_c = ys_s[st:en].astype(np.float64)
                xs_c = xs_s[st:en].astype(np.float64)
                ws_c = mag[ys_s[st:en], xs_s[st:en]].astype(np.float64)
                wsum = ws_c.sum()
                mx = float((xs_c * ws_c).sum() / wsum)
                my = float((ys_c * ws_c).sum() / wsum)
                dx = xs_c - mx
                dy = ys_c - my
                cxx = float((ws_c * dx * dx).sum() / wsum)
                cyy = float((ws_c * dy * dy).sum() / wsum)
                cxy = float((ws_c * dx * dy).sum() / wsum)
                tr = cxx + cyy
                det_term = math.sqrt(max(0.0, (cxx - cyy) ** 2 + 4.0 * cxy * cxy))
                lam1 = 0.5 * (tr + det_term)
                lam2 = max(0.0, 0.5 * (tr - det_term))
                if lam1 < 9.0 or lam2 > 1.8 or lam1 / max(lam2, 0.08) < 36.0:
                    continue
                if abs(cxy) > 1e-9 or cxx >= cyy:
                    ux, uy = lam1 - cyy, cxy
                else:
                    ux, uy = cxy, lam1 - cxx
                un = math.hypot(ux, uy)
                if un < 1e-9:
                    continue
                ux /= un
                uy /= un
                if ux < 0 or (abs(ux) < 1e-9 and uy < 0):
                    ux, uy = -ux, -uy
                proj = dx * ux + dy * uy
                pmin, pmax = float(proj.min()), float(proj.max())
                length = pmax - pmin
                if length < min_len:
                    continue
                perp = np.abs(-dx * uy + dy * ux)
                if float(np.percentile(perp, 90)) > max(1.4, 0.025 * length):
                    continue
                fx = mx * scale - mask_cx
                fy = my * scale - mask_cy
                flen = length * scale
                e1x = (mx + pmin * ux) * scale - mask_cx
                e1y = (my + pmin * uy) * scale - mask_cy
                nx, ny = -uy, ux
                line = np.array([nx, ny, -(nx * fx + ny * fy)], dtype=np.float64)
                phi = math.atan2(uy, ux) % math.pi
                # Superlinear length weight lets long structural rails outweigh short staircased slats.
                weight = (flen ** 1.5) * math.exp(-math.hypot(fx, fy) / (0.60 * diag))
                segments.append((line, fx, fy, e1x, e1y, flen, weight, phi))
    return segments


def _vp_endpoint_errors(vp: np.ndarray, mids: np.ndarray, e1s: np.ndarray) -> np.ndarray:
    """Perpendicular distance from each segment endpoint to the ray joining its midpoint and `vp`."""
    rx = mids[:, 1] * vp[2] - vp[1]
    ry = vp[0] - mids[:, 0] * vp[2]
    rz = mids[:, 0] * vp[1] - mids[:, 1] * vp[0]
    rn = np.hypot(rx, ry)
    bad = rn < 1e-9
    d = np.abs(rx * e1s[:, 0] + ry * e1s[:, 1] + rz) / np.where(bad, 1.0, rn)
    return np.where(bad, 1e6, d)


def _estimate_family_vp(segs: list, scale_norm: float):
    """Estimate one family's vanishing point, snapping parallel families to infinity."""
    if len(segs) < 3:
        return None
    lines = np.array([s[0] for s in segs], dtype=np.float64)
    mids = np.array([(s[1], s[2]) for s in segs], dtype=np.float64)
    e1s = np.array([(s[3], s[4]) for s in segs], dtype=np.float64)
    weights = np.array([s[6] for s in segs], dtype=np.float64)
    phis = np.array([s[7] for s in segs], dtype=np.float64)

    c2 = float((weights * np.cos(2.0 * phis)).sum())
    s2 = float((weights * np.sin(2.0 * phis)).sum())
    phi_med = (0.5 * math.atan2(s2, c2)) % math.pi
    # Include both top-weight segments and angular extremes so opposite sides of a perspective fan pair up.
    by_weight = np.argsort(weights)[::-1]
    rel_ang = ((phis - phi_med + 0.5 * np.pi) % np.pi) - 0.5 * np.pi
    by_ang = np.argsort(rel_ang)
    pool = np.unique(np.concatenate([by_weight[:36], by_ang[:8], by_ang[-8:]]))
    top_idx = pool[:52]
    tau = 1.0

    best_inf_vp = np.array([math.cos(phi_med), math.sin(phi_med), 0.0], dtype=np.float64)
    d_inf = _vp_endpoint_errors(best_inf_vp, mids, e1s)
    best_inf_score = float((weights * np.maximum(0.0, 1.0 - (d_inf / tau) ** 2)).sum())
    for idx in by_weight[:12]:
        vp = np.array([math.cos(phis[idx]), math.sin(phis[idx]), 0.0], dtype=np.float64)
        d = _vp_endpoint_errors(vp, mids, e1s)
        sc = float((weights * np.maximum(0.0, 1.0 - (d / tau) ** 2)).sum())
        if sc > best_inf_score:
            best_inf_score = sc
            best_inf_vp = vp

    best_fin_score = -1.0
    best_fin_vp = None
    nt = top_idx.size
    for a in range(nt):
        la = lines[top_idx[a]]
        for b in range(a + 1, nt):
            vp = np.cross(la, lines[top_idx[b]])
            if abs(vp[2]) < 1e-9:
                continue
            vx, vy = vp[0] / vp[2], vp[1] / vp[2]
            dist = math.hypot(vx, vy)
            if dist < 0.35 * scale_norm or dist > 20.0 * scale_norm:
                continue
            vp_n = np.array([vx, vy, 1.0], dtype=np.float64)
            d = _vp_endpoint_errors(vp_n, mids, e1s)
            sc = float((weights * np.maximum(0.0, 1.0 - (d / tau) ** 2)).sum())
            if sc > best_fin_score:
                best_fin_score = sc
                best_fin_vp = vp_n

    if best_fin_vp is not None:
        d = _vp_endpoint_errors(best_fin_vp, mids, e1s)
        inl = d <= tau * 1.2
        if int(inl.sum()) >= 3:
            diff_a = ((phis[inl] - phi_med + 0.5 * np.pi) % np.pi) - 0.5 * np.pi
            fan_deg = float(np.degrees(np.percentile(diff_a, 92) - np.percentile(diff_a, 8)))
            l_norm = lines[inl].copy()
            l_norm[:, 2] /= scale_norm
            _, _, vt = np.linalg.svd(np.sqrt(weights[inl])[:, None] * l_norm, full_matrices=False)
            vp_ref = vt[-1]
            if abs(vp_ref[2]) > 1e-8:
                vp_ref = np.array([vp_ref[0] * scale_norm / vp_ref[2], vp_ref[1] * scale_norm / vp_ref[2], 1.0])
                sc_ref = float((weights * np.maximum(0.0, 1.0 - (_vp_endpoint_errors(vp_ref, mids, e1s) / tau) ** 2)).sum())
                if sc_ref >= best_fin_score:
                    best_fin_vp = vp_ref
                    best_fin_score = sc_ref
            dist_fin = math.hypot(best_fin_vp[0], best_fin_vp[1])
            if (best_fin_score > best_inf_score * 1.10 and fan_deg >= 1.2
                    and 0.35 * scale_norm <= dist_fin <= 18.0 * scale_norm):
                return best_fin_vp, True

    return best_inf_vp, False


def _build_rect_homography(A: np.ndarray, a: float, b: float, cx: float, cy: float) -> tuple[np.ndarray, np.ndarray]:
    """Compose centered affine alignment `A` and projective horizon `(a, b, 1)` into pixel-space `(H, H^-1)`."""
    t_neg = np.array([[1.0, 0.0, -cx], [0.0, 1.0, -cy], [0.0, 0.0, 1.0]], dtype=np.float64)
    h_c = np.array([[A[0, 0], A[0, 1], 0.0], [A[1, 0], A[1, 1], 0.0], [a, b, 1.0]], dtype=np.float64)
    h_rect = h_c @ t_neg
    return h_rect, np.linalg.inv(h_rect)


def _estimate_local_rectification(rgb_f: np.ndarray, valid: np.ndarray, mask: np.ndarray) -> dict | None:
    """Estimate local 2-vanishing-point planar rectification homography from dominant context line segments."""
    h, w = mask.shape
    if min(h, w) < 64:
        return None
    ys_m, xs_m = np.nonzero(mask)
    cy, cx = float(ys_m.mean()), float(xs_m.mean())
    segs = _detect_context_line_segments(rgb_f, valid, mask, cy, cx)
    if len(segs) < 6:
        return None
    phis = np.array([s[7] for s in segs], dtype=np.float64)
    ws = np.array([s[6] for s in segs], dtype=np.float64)
    bins = 36
    hist = np.zeros(bins, dtype=np.float64)
    for phi, wt in zip(phis, ws):
        bi = int(math.floor(phi / np.pi * bins)) % bins
        for off in (-1, 0, 1):
            hist[(bi + off) % bins] += wt * (1.0 if off == 0 else 0.5)
    b1 = int(np.argmax(hist))
    phi1 = (b1 + 0.5) * np.pi / bins
    hist2 = hist.copy()
    for b in range(bins):
        ang_b = (b + 0.5) * np.pi / bins
        if abs(((ang_b - phi1 + 0.5 * np.pi) % np.pi) - 0.5 * np.pi) < math.radians(40.0):
            hist2[b] = 0.0
    if float(hist2.max()) <= 0.0:
        return None
    phi2 = (int(np.argmax(hist2)) + 0.5) * np.pi / bins

    def ang_dist(p: float, q: float) -> float:
        return abs(((p - q + 0.5 * np.pi) % np.pi) - 0.5 * np.pi)

    f1 = [s for s in segs if ang_dist(s[7], phi1) <= math.radians(32.0)]
    f2 = [s for s in segs if ang_dist(s[7], phi2) <= math.radians(32.0)]
    scale_norm = float(max(h, w))
    r1 = _estimate_family_vp(f1, scale_norm)
    r2 = _estimate_family_vp(f2, scale_norm)
    if r1 is None or r2 is None:
        return None
    vp1, fin1 = r1
    vp2, fin2 = r2
    if not (fin1 or fin2):
        return None
    if abs(vp1[0]) < abs(vp1[1]) and abs(vp2[0]) >= abs(vp2[1]):
        vp1, vp2 = vp2, vp1
        fin1, fin2 = fin2, fin1

    l_inf = np.cross(vp1, vp2)
    if abs(l_inf[2]) < 1e-9:
        return None
    a = float(l_inf[0] / l_inf[2])
    b = float(l_inf[1] / l_inf[2])
    if math.hypot(a, b) * scale_norm < 0.04:
        return None

    h_p = np.array([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [a, b, 1.0]], dtype=np.float64)
    d1 = (h_p @ vp1)[:2]
    d2 = (h_p @ vp2)[:2]
    n1, n2 = float(np.linalg.norm(d1)), float(np.linalg.norm(d2))
    if n1 < 1e-9 or n2 < 1e-9:
        return None
    e1, e2 = d1 / n1, d2 / n2
    if e1[0] < 0:
        e1 = -e1
    if e2[1] < 0:
        e2 = -e2
    if abs(float(e1[0] * e2[1] - e1[1] * e2[0])) < 0.35:
        return None
    A = np.linalg.inv(np.column_stack([e1, e2]))
    if np.linalg.det(A) < 0:
        A[1, :] *= -1.0
    h_rect, h_inv = _build_rect_homography(A, a, b, cx, cy)
    return {"H_rect": h_rect, "H_inv": h_inv, "A": A, "a": a, "b": b, "cx": cx, "cy": cy, "fin1": fin1, "fin2": fin2}


def _project_pts(H: np.ndarray, xs: np.ndarray, ys: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    u = H[0, 0] * xs + H[0, 1] * ys + H[0, 2]
    v = H[1, 0] * xs + H[1, 1] * ys + H[1, 2]
    w = H[2, 0] * xs + H[2, 1] * ys + H[2, 2]
    return u, v, w


def _sample_homography_shift(
    rgb_f: np.ndarray,
    invalid: np.ndarray,
    H: np.ndarray,
    H_inv: np.ndarray,
    ys: np.ndarray,
    xs: np.ndarray,
    dv: float,
    du: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Sample original `rgb_f` at `H^-1(H(x, y) + (du, dv))`, rejecting any tap touching `invalid`."""
    h, w = invalid.shape
    u, v, denom = _project_pts(H, xs.astype(np.float64), ys.astype(np.float64))
    ok = denom > 0.25
    u_s = np.where(ok, u / np.where(ok, denom, 1.0) + du, 0.0)
    v_s = np.where(ok, v / np.where(ok, denom, 1.0) + dv, 0.0)
    x2, y2, d2 = _project_pts(H_inv, u_s, v_s)
    ok &= d2 > 0.25
    sx = np.where(ok, x2 / np.where(ok, d2, 1.0), -10.0)
    sy = np.where(ok, y2 / np.where(ok, d2, 1.0), -10.0)
    ok &= (sy >= 0.0) & (sy <= h - 1.0) & (sx >= 0.0) & (sx <= w - 1.0)
    idx = np.flatnonzero(ok)
    if idx.size == 0:
        return np.zeros((0, 3), dtype=np.float64), np.zeros(0, dtype=np.int64), sy, sx
    y0 = np.floor(sy[idx]).astype(np.int32)
    x0 = np.floor(sx[idx]).astype(np.int32)
    y1 = np.minimum(h - 1, y0 + 1)
    x1 = np.minimum(w - 1, x0 + 1)
    # Require all four bilinear taps to be visible and outside mask/exclusion so zero excluded bytes leak.
    clean = ~(invalid[y0, x0] | invalid[y0, x1] | invalid[y1, x0] | invalid[y1, x1])
    use = idx[clean]
    if use.size == 0:
        return np.zeros((0, 3), dtype=np.float64), use, sy, sx
    uy0 = np.floor(sy[use]).astype(np.int32)
    ux0 = np.floor(sx[use]).astype(np.int32)
    uy1 = np.minimum(h - 1, uy0 + 1)
    ux1 = np.minimum(w - 1, ux0 + 1)
    ty = (sy[use] - uy0)[:, None]
    tx = (sx[use] - ux0)[:, None]
    vals = ((rgb_f[uy0, ux0] * (1.0 - tx) + rgb_f[uy0, ux1] * tx) * (1.0 - ty)
            + (rgb_f[uy1, ux0] * (1.0 - tx) + rgb_f[uy1, ux1] * tx) * ty)
    return vals.astype(np.float64), use, sy, sx


def _rectified_periodic_sample(
    rgb_f: np.ndarray,
    invalid: np.ndarray,
    H: np.ndarray,
    H_inv: np.ndarray,
    ys: np.ndarray,
    xs: np.ndarray,
    dv: float,
    du: float,
    excluded: np.ndarray | None,
) -> tuple[np.ndarray | None, bool]:
    """Trace bidirectional rectified-plane periodic rays and verify source-only phase agreement."""
    h, w = invalid.shape
    n = ys.size
    u0, v0, d0 = _project_pts(H, xs.astype(np.float64), ys.astype(np.float64))
    if np.any(d0 <= 0.25):
        return None, False
    u0 /= d0
    v0 /= d0

    def trace(sign: float):
        found_rgb = np.zeros((n, 3), dtype=np.float64)
        hops = np.full(n, 999, dtype=np.int32)
        pending = np.arange(n, dtype=np.int32)
        for k in range(1, 20):
            if pending.size == 0:
                break
            uk = u0[pending] + sign * k * du
            vk = v0[pending] + sign * k * dv
            xk, yk, dk = _project_pts(H_inv, uk, vk)
            ok = dk > 0.25
            sx = np.where(ok, xk / np.where(ok, dk, 1.0), -10.0)
            sy = np.where(ok, yk / np.where(ok, dk, 1.0), -10.0)
            ok &= (sy >= 0.0) & (sy <= h - 1.0) & (sx >= 0.0) & (sx <= w - 1.0)
            # Rays that leave bounds or hit an excluded relay stop permanently.
            y0 = np.clip(np.floor(sy).astype(np.int32), 0, h - 1)
            x0 = np.clip(np.floor(sx).astype(np.int32), 0, w - 1)
            y1 = np.minimum(h - 1, y0 + 1)
            x1 = np.minimum(w - 1, x0 + 1)
            hit_excl = np.zeros(pending.size, dtype=bool)
            if excluded is not None:
                hit_excl = ok & (excluded[y0, x0] | excluded[y0, x1] | excluded[y1, x0] | excluded[y1, x1])
            clean = ok & ~(invalid[y0, x0] | invalid[y0, x1] | invalid[y1, x0] | invalid[y1, x1])
            if np.any(clean):
                ci = np.flatnonzero(clean)
                ty = (sy[ci] - y0[ci])[:, None]
                tx = (sx[ci] - x0[ci])[:, None]
                vals = ((rgb_f[y0[ci], x0[ci]] * (1.0 - tx) + rgb_f[y0[ci], x1[ci]] * tx) * (1.0 - ty)
                        + (rgb_f[y1[ci], x0[ci]] * (1.0 - tx) + rgb_f[y1[ci], x1[ci]] * tx) * ty)
                found_rgb[pending[ci]] = vals
                hops[pending[ci]] = k
            still = ok & ~clean & ~hit_excl
            pending = pending[still]
        return found_rgb, hops

    fwd_rgb, fwd_h = trace(1.0)
    bwd_rgb, bwd_h = trace(-1.0)
    if np.any(fwd_h >= 999) or np.any(bwd_h >= 999):
        return None, False
    delta = fwd_rgb - bwd_rgb
    delta -= np.clip(np.median(delta, axis=0), -42.0, 42.0)
    if not bool(np.all(np.abs(delta).mean(axis=1) <= _MAX_ACCEPT_RING_MAE)):
        return None, False
    use_fwd = fwd_h <= bwd_h
    return np.where(use_fwd[:, None], fwd_rgb, bwd_rgb), True


def _warp_rectified_context(
    feature_rgb: np.ndarray,
    opaque: np.ndarray,
    mask_bool: np.ndarray,
    excluded: np.ndarray | None,
    h_inv: np.ndarray,
    umin: float,
    vmin: float,
    rw_c: int,
    rh_c: int,
    inv_scale: float = 1.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray | None]:
    """Warp planar context into fronto-parallel coordinates in bounded row strips to keep peak memory small."""
    h, w = mask_bool.shape
    rect_rgba = np.zeros((rh_c, rw_c, 4), dtype=np.uint8)
    rect_mask = np.zeros((rh_c, rw_c), dtype=bool)
    rect_excl = np.zeros((rh_c, rw_c), dtype=bool) if excluded is not None else None
    xs_row = np.arange(rw_c, dtype=np.float64) * inv_scale + umin
    strip = 128
    for r0 in range(0, rh_c, strip):
        r1 = min(rh_c, r0 + strip)
        ys_col = np.arange(r0, r1, dtype=np.float64)[:, None] * inv_scale + vmin
        rx_b = np.broadcast_to(xs_row[None, :], (r1 - r0, rw_c))
        ry_b = np.broadcast_to(ys_col, (r1 - r0, rw_c))
        x_src, y_src, w_src = _project_pts(h_inv, rx_b, ry_b)
        in_b = w_src > 0.25
        xs_f = np.where(in_b, x_src / np.where(in_b, w_src, 1.0), -10.0)
        ys_f = np.where(in_b, y_src / np.where(in_b, w_src, 1.0), -10.0)
        in_b &= (ys_f >= 0.0) & (ys_f <= h - 1.0) & (xs_f >= 0.0) & (xs_f <= w - 1.0)
        ys_clip = np.clip(ys_f, 0.0, h - 1.0)
        xs_clip = np.clip(xs_f, 0.0, w - 1.0)
        for c in range(3):
            ch = ndimage.map_coordinates(feature_rgb[..., c], [ys_clip, xs_clip], order=1, mode="nearest")
            rect_rgba[r0:r1, :, c] = np.where(in_b, np.clip(np.rint(ch), 0, 255), 0).astype(np.uint8)
        y0i = np.floor(ys_clip).astype(np.int32)
        x0i = np.floor(xs_clip).astype(np.int32)
        y1i = np.minimum(h - 1, y0i + 1)
        x1i = np.minimum(w - 1, x0i + 1)
        all_op = in_b & opaque[y0i, x0i] & opaque[y0i, x1i] & opaque[y1i, x0i] & opaque[y1i, x1i]
        rect_rgba[r0:r1, :, 3] = np.where(all_op, 255, 0).astype(np.uint8)
        rect_mask[r0:r1] = in_b & (
            mask_bool[y0i, x0i] | mask_bool[y0i, x1i] | mask_bool[y1i, x0i] | mask_bool[y1i, x1i]
        )
        if rect_excl is not None and excluded is not None:
            rect_excl[r0:r1] = in_b & (
                excluded[y0i, x0i] | excluded[y0i, x1i] | excluded[y1i, x0i] | excluded[y1i, x1i]
            )
    return rect_rgba, rect_mask, rect_excl


def _try_rectified_donor(
    rgba: np.ndarray,
    rgb_f: np.ndarray,
    feature_rgb: np.ndarray,
    gx_f: np.ndarray,
    gy_f: np.ndarray,
    mask_bool: np.ndarray,
    visible: np.ndarray,
    invalid_bool: np.ndarray,
    excluded: np.ndarray | None,
    ring_ys: np.ndarray,
    ring_xs: np.ndarray,
    ring_rgb: np.ndarray,
    ring_gx: np.ndarray,
    ring_gy: np.ndarray,
    inner_ring: np.ndarray,
    my0: int,
    my1: int,
    mx0: int,
    mx1: int,
    inner_rw: int,
    base_verified: bool,
    base_score: float,
    base_inner_mae: float,
) -> dict | None:
    """Warp planar context to fronto-parallel space via 2-VP `H_rect`, synthesize, and self-verify in original space."""
    h, w = mask_bool.shape
    opaque = rgba[..., 3] >= 240
    est = _estimate_local_rectification(feature_rgb, visible & ~mask_bool, mask_bool)
    if est is None:
        return None
    h_rect, h_inv = est["H_rect"], est["H_inv"]
    A_base, a0, b0, cx, cy = est["A"], est["a"], est["b"], est["cx"], est["cy"]
    mh, mw = my1 - my0, mx1 - mx0

    gy, gx = np.mgrid[0:h:8, 0:w:8]
    u_g, v_g, w_g = _project_pts(h_rect, gx.ravel().astype(np.float64), gy.ravel().astype(np.float64))
    good_g = (w_g >= 0.45) & (w_g <= 2.4)
    if not np.any(good_g):
        return None
    ug = u_g[good_g] / w_g[good_g]
    vg = v_g[good_g] / w_g[good_g]
    u_rad = max(420.0, min(750.0, 6.0 * mw))
    v_rad = max(320.0, min(620.0, 5.5 * mh))
    umin, umax = max(float(ug.min()), -u_rad), min(float(ug.max()), u_rad)
    vmin, vmax = max(float(vg.min()), -v_rad), min(float(vg.max()), v_rad)
    rw_c = int(math.ceil(umax - umin)) + 1
    rh_c = int(math.ceil(vmax - vmin)) + 1
    if rw_c < mw + 24 or rh_c < mh + 24 or rw_c * rh_c > 1_800_000:
        return None
    # Bound rectified search canvas so large perspective projections stay well inside the 512 MiB worker cap;
    # full-resolution shift polish on the original image recovers sub-pixel accuracy afterward.
    rect_scale = 1.0
    sw_c, sh_c = rw_c, rh_c
    if rw_c * rh_c > _MAX_RECT_SEARCH_PIXELS:
        rect_scale = math.sqrt(_MAX_RECT_SEARCH_PIXELS / float(rw_c * rh_c))
        sw_c = max(24, int(round(rw_c * rect_scale)))
        sh_c = max(24, int(round(rh_c * rect_scale)))

    rect_rgba, rect_mask, rect_excl = _warp_rectified_context(
        feature_rgb, opaque, mask_bool, excluded, h_inv, umin, vmin, sw_c, sh_c, inv_scale=1.0 / rect_scale
    )
    rect_res = donor_inpaint(
        rect_rgba, rect_mask, require_verified=False, donor_exclusion=rect_excl,
        enable_rectification=False, _shift_only=True,
    )
    del rect_rgba, rect_mask, rect_excl
    rm = rect_res["measurements"]
    if rm["donorApplied"] != 1:
        return None
    dv0, du0 = float(rm["donorShiftY"]) / rect_scale, float(rm["donorShiftX"]) / rect_scale
    if abs(dv0) < 2.0 and abs(du0) < 2.0:
        return None
    is_periodic = int(rm.get("donorPeriodic", 0)) == 1

    ys_m, xs_m = np.nonzero(mask_bool)
    ring_is_inner = inner_ring[ring_ys, ring_xs]

    def eval_h_shift(h_mat: np.ndarray, h_imat: np.ndarray, cdv: float, cdu: float, *, require_full_mask: bool = True):
        if require_full_mask:
            _, m_use, _, _ = _sample_homography_shift(rgb_f, invalid_bool, h_mat, h_imat, ys_m, xs_m, cdv, cdu)
            if m_use.size != ys_m.size:
                return 1e9, 1e9, 1e9, 1e9
        d_rgb, r_use, sy, sx = _sample_homography_shift(rgb_f, invalid_bool, h_mat, h_imat, ring_ys, ring_xs, cdv, cdu)
        if r_use.size < max(12, ring_ys.size // 4):
            return 1e9, 1e9, 1e9, 1e9
        diffs = ring_rgb[r_use] - d_rgb
        med_off = np.clip(np.median(diffs, axis=0), -42.0, 42.0)
        abs_d = np.abs(diffs - med_off[None, :])
        rgb_mae = float(np.mean(abs_d))
        in_sel = ring_is_inner[r_use]
        inner_mae = float(np.mean(abs_d[in_sel])) if np.any(in_sel) else rgb_mae
        dgx = ndimage.map_coordinates(gx_f, [sy[r_use], sx[r_use]], order=1, mode="nearest")
        dgy = ndimage.map_coordinates(gy_f, [sy[r_use], sx[r_use]], order=1, mode="nearest")
        grad_mae = float(np.mean(np.abs(ring_gx[r_use] - dgx) + np.abs(ring_gy[r_use] - dgy))) * 0.5
        sc = rgb_mae + 0.70 * grad_mae + 0.08 * float(np.mean(np.abs(med_off)))
        return sc, rgb_mae, grad_mae, inner_mae

    best_a, best_b = a0, b0
    best_h, best_h_inv = h_rect, h_inv
    best_dv, best_du = dv0, du0
    best_m = eval_h_shift(best_h, best_h_inv, best_dv, best_du, require_full_mask=not is_periodic)
    if best_m[0] >= 1e8:
        return None

    # Jointly polish rectified shift and vanishing-line slope directly on original exterior-ring pixels.
    polish_steps = (
        ((8e-5, 2.0), (8e-5, 1.0), (3e-5, 0.5), (1.2e-5, 0.25))
        if rect_scale < 1.0
        else ((8e-5, 1.0), (3e-5, 0.5), (1.2e-5, 0.25))
    )
    for da_step, d_step in polish_steps:
        for _ in range(2):
            improved = False
            for sdv in (-d_step, 0.0, d_step):
                for sdu in (-d_step, 0.0, d_step):
                    if sdv == 0.0 and sdu == 0.0:
                        continue
                    ms = eval_h_shift(best_h, best_h_inv, best_dv + sdv, best_du + sdu, require_full_mask=not is_periodic)
                    if ms[0] + 0.25 * ms[3] < best_m[0] + 0.25 * best_m[3] - 1e-4:
                        best_m, best_dv, best_du, improved = ms, best_dv + sdv, best_du + sdu, True
            for axis, cur, orig, fin in ((0, best_a, a0, est["fin1"]), (1, best_b, b0, est["fin2"])):
                if not fin or abs(orig) <= 1e-6:
                    continue
                for sda in (-da_step, da_step):
                    cand = cur + sda
                    if abs(cand - orig) > max(2.2e-4, 0.85 * abs(orig)):
                        continue
                    ca = cand if axis == 0 else best_a
                    cb = cand if axis == 1 else best_b
                    ch, ch_inv = _build_rect_homography(A_base, ca, cb, cx, cy)
                    ms = eval_h_shift(ch, ch_inv, best_dv, best_du, require_full_mask=not is_periodic)
                    if ms[0] + 0.25 * ms[3] < best_m[0] + 0.25 * best_m[3] - 1e-4:
                        best_m, best_a, best_b, best_h, best_h_inv, improved = ms, ca, cb, ch, ch_inv, True
            if not improved:
                break

    sc, rgb_mae, grad_mae, inner_mae = best_m
    if rgb_mae > _MAX_ACCEPT_RING_MAE or grad_mae > _MAX_ACCEPT_RING_GRAD:
        return None
    if base_verified and not (sc < base_score * 0.94 and inner_mae <= base_inner_mae * 1.05):
        return None

    pad_crop = max(4, min(14, inner_rw))
    cy0, cy1 = max(0, my0 - pad_crop), min(h, my1 + pad_crop)
    cx0, cx1 = max(0, mx0 - pad_crop), min(w, mx1 + pad_crop)
    mask_crop = mask_bool[cy0:cy1, cx0:cx1]
    ring_crop = inner_ring[cy0:cy1, cx0:cx1]
    target_crop = rgb_f[cy0:cy1, cx0:cx1].astype(np.float64)
    excluded_crop = None if excluded is None else excluded[cy0:cy1, cx0:cx1]
    clean_crop = (~excluded_crop | mask_crop) if excluded_crop is not None else np.ones(mask_crop.shape, dtype=bool)

    if is_periodic:
        filled_mask_rgb, phase_ok = _rectified_periodic_sample(
            rgb_f, invalid_bool, best_h, best_h_inv, ys_m, xs_m, best_dv, best_du, excluded
        )
        if not phase_ok or filled_mask_rgb is None:
            return None
        donor_crop = target_crop.copy()
        donor_crop[mask_crop] = filled_mask_rgb
        n_consensus = 1
        boundary_valid = visible[cy0:cy1, cx0:cx1] if excluded is not None else None
        ring_crop_c = ring_crop & (visible[cy0:cy1, cx0:cx1] if excluded is not None else True)
    else:
        peers = [(sc, rgb_mae, grad_mae, best_dv, best_du)]
        for mult in (-2, -1, 2, 3):
            cdv, cdu = best_dv * mult, best_du * mult
            ms = eval_h_shift(best_h, best_h_inv, cdv, cdu)
            if ms[0] < sc * 1.18:
                pdv, pdu, pm = cdv, cdu, ms
                for sdv in (-0.5, 0.0, 0.5):
                    for sdu in (-0.5, 0.0, 0.5):
                        if sdv == 0.0 and sdu == 0.0:
                            continue
                        m2 = eval_h_shift(best_h, best_h_inv, pdv + sdv, pdu + sdu)
                        if m2[0] < pm[0]:
                            pm, pdv, pdu = m2, pdv + sdv, pdu + sdu
                if pm[0] <= sc * _CONSENSUS_SCORE_RATIO:
                    peers.append((pm[0], pm[1], pm[2], pdv, pdu))
        peers.sort(key=lambda item: item[0])
        use_peers = peers[:_MAX_CONSENSUS_DONORS] if len(peers) >= 3 else [peers[0]]
        n_consensus = len(use_peers)
        crop_ys, crop_xs = np.mgrid[cy0:cy1, cx0:cx1]
        stack = []
        first_coords = None
        for _, _, _, pdv, pdu in use_peers:
            c_vals, c_use, c_sy, c_sx = _sample_homography_shift(
                rgb_f, invalid_bool, best_h, best_h_inv, crop_ys.ravel(), crop_xs.ravel(), pdv, pdu
            )
            if n_consensus < 3:
                first_coords = (c_sy.reshape(mask_crop.shape), c_sx.reshape(mask_crop.shape))
            d_crop = target_crop.copy().reshape(-1, 3)
            d_crop[c_use] = c_vals
            c_ok = np.zeros(mask_crop.size, dtype=bool)
            c_ok[c_use] = True
            clean_crop &= c_ok.reshape(mask_crop.shape)
            stack.append(d_crop.reshape(target_crop.shape))
        ring_crop_c = ring_crop & clean_crop
        ring_crop_bool = ring_crop_c & ~mask_crop
        if len(stack) >= 3:
            aligned = []
            for d_crop in stack:
                if np.any(ring_crop_bool):
                    off = np.clip(np.median(target_crop[ring_crop_bool] - d_crop[ring_crop_bool], axis=0), -42.0, 42.0)
                    d_crop = np.clip(d_crop + off[None, None, :], 0.0, 255.0)
                aligned.append(d_crop)
            donor_crop = np.median(np.stack(aligned, axis=0), axis=0)
        else:
            donor_crop = stack[0]
        if n_consensus < 3 and rgb_mae > _SINGLE_DONOR_FIXTURE_MIN_MAE and first_coords is not None:
            coords = [np.clip(first_coords[0], 0.0, h - 1.0), np.clip(first_coords[1], 0.0, w - 1.0)]
            if _donor_crop_fixture_violation(
                donor_crop, ndimage.map_coordinates(gx_f, coords, order=1, mode="nearest"),
                ndimage.map_coordinates(gy_f, coords, order=1, mode="nearest"),
                gx_f[cy0:cy1, cx0:cx1], gy_f[cy0:cy1, cx0:cx1], mask_crop, ring_crop_bool,
            ):
                return None
        boundary_valid = clean_crop

    blended_crop = _harmonic_illumination_transfer(
        target_crop, donor_crop, mask_crop, ring_crop_c, boundary_valid=boundary_valid
    )
    out = rgba.copy()
    out[cy0:cy1, cx0:cx1, :3][mask_crop] = np.clip(np.rint(blended_crop), 0, 255).astype(np.uint8)[mask_crop]
    _donor_exposed_surface(rgba[cy0:cy1, cx0:cx1], mask_crop, out[cy0:cy1, cx0:cx1], excluded_crop)
    confidence = float(np.clip(1.0 - (rgb_mae / 28.0 + grad_mae / 22.0) * 0.5, 0.0, 1.0))
    return {
        "pixels": out,
        "measurements": {
            "donorApplied": 1,
            "donorVerified": 1,
            "donorRectified": 1,
            "donorPeriodic": int(is_periodic),
            "donorConsensusCount": n_consensus,
            "donorShiftX": round(float(best_du), 3),
            "donorShiftY": round(float(best_dv), 3),
            "donorRingMae": round(float(rgb_mae), 3),
            "donorRingGradMae": round(float(grad_mae), 3),
            "donorConfidence": round(confidence, 4),
        },
    }


def _donor_interior_penalty(
    gx_f: np.ndarray,
    gy_f: np.ndarray,
    quiet_axis: tuple[bool, float] | None,
    ys_m: np.ndarray,
    xs_m: np.ndarray,
    dy: float,
    dx: float,
    rgb_mae: float,
) -> float:
    """Penalizes copying a foreign cross-axis fixture (slot, lock, bar) onto a quiet-axis ribbed surface."""
    if quiet_axis is None or rgb_mae <= 6.0 or ys_m.size < 32:
        return 0.0
    transposed, q_p75 = quiet_axis
    raw_q = gx_f if transposed else gy_f
    h, w = raw_q.shape
    sy = np.clip(np.rint(ys_m + dy).astype(np.int32), 0, h - 1)
    sx = np.clip(np.rint(xs_m + dx).astype(np.int32), 0, w - 1)
    y0, y1 = max(0, int(sy.min()) - 2), min(h, int(sy.max()) + 3)
    x0, x1 = max(0, int(sx.min()) - 2), min(w, int(sx.max()) + 3)
    sq = ndimage.uniform_filter(np.abs(raw_q[y0:y1, x0:x1]), size=3)
    iq = sq[sy - y0, sx - x0]
    ex_q = max(0.0, float(np.percentile(iq, 95)) - max(q_p75 * 3.0, q_p75 + 6.0))
    tail_q = max(0.0, float(np.percentile(iq, 99)) - max(q_p75 * 4.0, q_p75 + 10.0))
    return 2.5 * ex_q + 0.7 * tail_q


def _donor_crop_fixture_violation(
    donor_crop: np.ndarray,
    dgx_crop: np.ndarray,
    dgy_crop: np.ndarray,
    tgx_crop: np.ndarray,
    tgy_crop: np.ndarray,
    mask_crop: np.ndarray,
    ring_crop: np.ndarray,
) -> bool:
    """Reject compact donor detail without matching edge continuation at the target boundary."""
    my, mx = np.nonzero(mask_crop)
    ry, rx = np.nonzero(ring_crop & ~mask_crop)
    if my.size < 12 or ry.size < 8:
        return False
    plane = _fit_illumination_plane(ry, rx, donor_crop[ry, rx], my, mx)
    deviation = np.zeros(mask_crop.shape, dtype=np.float64)
    deviation[my, mx] = np.max(np.abs(donor_crop[my, mx] - plane), axis=1)
    mgx = ndimage.uniform_filter(np.abs(dgx_crop), size=3)
    mgy = ndimage.uniform_filter(np.abs(dgy_crop), size=3)
    islands = mask_crop & (deviation >= 28.0) & (mgx >= 8.0) & (mgy >= 8.0)
    near_ring = ring_crop & ~mask_crop & ndimage.binary_dilation(mask_crop, iterations=3)
    ring_match = near_ring & (
        ((tgx_crop * dgx_crop > 0.0) & (np.abs(tgx_crop) >= 8.0) & (np.abs(dgx_crop) >= 8.0))
        | ((tgy_crop * dgy_crop > 0.0) & (np.abs(tgy_crop) >= 8.0) & (np.abs(dgy_crop) >= 8.0))
    )
    touch_edge = ndimage.binary_dilation(ring_match, iterations=3) & mask_crop
    labels, count = ndimage.label(islands, structure=np.ones((3, 3), dtype=bool))
    for component in range(1, count + 1):
        cm = labels == component
        if int(cm.sum()) < 12:
            continue
        touching = cm & touch_edge
        if np.any(touching):
            cy, cx = np.nonzero(cm)
            ty, tx = np.nonzero(touching)
            y_mid = 0.5 * (float(cy.min()) + float(cy.max()))
            x_mid = 0.5 * (float(cx.min()) + float(cx.max()))
            two_y = ty.min() < y_mid - 1.0 and ty.max() > y_mid + 1.0 and cy.max() - cy.min() >= 4
            two_x = tx.min() < x_mid - 1.0 and tx.max() > x_mid + 1.0 and cx.max() - cx.min() >= 4
            # Boundary contact belongs to this component, not other hardware in the same row or column.
            if two_y or two_x:
                continue
        return True
    return False


def _single_donor_fixture_violation(
    rgb_f: np.ndarray,
    gx_f: np.ndarray,
    gy_f: np.ndarray,
    mask_bool: np.ndarray,
    inner_ring: np.ndarray,
    ys_m: np.ndarray,
    xs_m: np.ndarray,
    dy: float,
    dx: float,
) -> bool:
    ry, rx = np.nonzero(inner_ring)
    if ys_m.size < 12 or ry.size < 8:
        return False
    h, w = mask_bool.shape
    y0, y1 = max(0, min(int(ys_m.min()) - 3, int(ry.min()))), min(h, max(int(ys_m.max()) + 4, int(ry.max()) + 1))
    x0, x1 = max(0, min(int(xs_m.min()) - 3, int(rx.min()))), min(w, max(int(xs_m.max()) + 4, int(rx.max()) + 1))
    yy, xx = np.mgrid[y0:y1, x0:x1]
    sy, sx = yy + dy, xx + dx
    valid = (sy >= 0.0) & (sy <= h - 1.0) & (sx >= 0.0) & (sx <= w - 1.0)
    coords = [np.clip(sy, 0.0, h - 1.0), np.clip(sx, 0.0, w - 1.0)]
    donor = _sample_shifted_rgb(rgb_f, yy.ravel(), xx.ravel(), dy, dx).reshape(y1 - y0, x1 - x0, 3)
    return _donor_crop_fixture_violation(
        donor, ndimage.map_coordinates(gx_f, coords, order=1, mode="nearest"),
        ndimage.map_coordinates(gy_f, coords, order=1, mode="nearest"),
        gx_f[y0:y1, x0:x1], gy_f[y0:y1, x0:x1], mask_bool[y0:y1, x0:x1],
        inner_ring[y0:y1, x0:x1] & valid,
    )


def _try_anisotropic_continuation(
    rgba: np.ndarray,
    rgb_f: np.ndarray,
    feature_rgb: np.ndarray,
    gx_f: np.ndarray,
    gy_f: np.ndarray,
    quiet_axis: tuple[bool, float] | None,
    mask_bool: np.ndarray,
    invalid_bool: np.ndarray,
    excluded: np.ndarray | None,
    inner_ring: np.ndarray,
    my0: int,
    my1: int,
    mx0: int,
    mx1: int,
    inner_rw: int,
) -> dict | None:
    """Continues phase-locked 1D ribbed/fluted/slatted surfaces directly from both clean flanks."""
    if quiet_axis is None:
        return None
    transposed, along_p75 = quiet_axis
    h, w = mask_bool.shape
    pad_crop = max(14, inner_rw)
    cy0, cy1 = max(0, my0 - pad_crop), min(h, my1 + pad_crop)
    cx0, cx1 = max(0, mx0 - pad_crop), min(w, mx1 + pad_crop)
    mask_crop = mask_bool[cy0:cy1, cx0:cx1]
    inv_crop = invalid_bool[cy0:cy1, cx0:cx1]
    rgb_crop = rgb_f[cy0:cy1, cx0:cx1]
    f_crop = feature_rgb[cy0:cy1, cx0:cx1]
    luma_crop = 0.2126 * f_crop[..., 0] + 0.7152 * f_crop[..., 1] + 0.0722 * f_crop[..., 2]
    salong_crop = ndimage.uniform_filter(np.abs((gx_f if transposed else gy_f)[cy0:cy1, cx0:cx1]), size=3)

    m_v = mask_crop.T if transposed else mask_crop
    inv_v = inv_crop.T if transposed else inv_crop
    rgb_v = np.transpose(rgb_crop, (1, 0, 2)) if transposed else rgb_crop
    luma_v = luma_crop.T if transposed else luma_crop
    salong_v = salong_crop.T if transposed else salong_crop
    vh, vw = m_v.shape
    vy0, vy1 = (mx0 - cx0, mx1 - cx0) if transposed else (my0 - cy0, my1 - cy0)
    vx0, vx1 = (my0 - cy0, my1 - cy0) if transposed else (mx0 - cx0, mx1 - cx0)
    span_w = vx1 - vx0
    if span_w < 12 or vy1 - vy0 < 8:
        return None

    along_cap = max(10.0, 3.0 * along_p75)
    max_strip = 8
    top_strips: list[list[int]] = []
    bot_strips: list[list[int]] = []
    col_bounds: list[tuple[int, int]] = []
    p_top = np.zeros(span_w, dtype=np.float64)
    p_bot = np.zeros(span_w, dtype=np.float64)
    both_ok = 0
    split_cols = 0

    for ci, x in enumerate(range(vx0, vx1)):
        col_ys = np.flatnonzero(m_v[vy0:vy1, x])
        if col_ys.size == 0:
            top_strips.append([])
            bot_strips.append([])
            col_bounds.append((-1, -1))
            continue
        c0 = vy0 + int(col_ys[0])
        c1 = vy0 + int(col_ys[-1])
        if c1 - c0 + 1 > col_ys.size + 2:
            split_cols += 1
        col_bounds.append((c0, c1))
        ts: list[int] = []
        for k in range(3, 3 + max_strip):
            yy = c0 - k
            if yy < 0 or inv_v[yy, x] or salong_v[yy, x] > along_cap:
                break
            ts.append(yy)
        bs: list[int] = []
        for k in range(3, 3 + max_strip):
            yy = c1 + k
            if yy >= vh or inv_v[yy, x] or salong_v[yy, x] > along_cap:
                break
            bs.append(yy)
        top_strips.append(ts)
        bot_strips.append(bs)
        if len(ts) >= 2 and len(bs) >= 2:
            p_top[ci] = float(luma_v[ts, x].mean())
            p_bot[ci] = float(luma_v[bs, x].mean())
            both_ok += 1

    active_cols = sum(1 for c0, _ in col_bounds if c0 >= 0)
    if active_cols < 12 or both_ok < int(0.90 * active_cols) or split_cols > int(0.15 * active_cols):
        return None
    if any(c0 >= 0 and not ts and not bs for (c0, _), ts, bs in zip(col_bounds, top_strips, bot_strips)):
        return None

    # Verify clean flank illumination agreement and zero-lag phase lock across the hole
    # (rejects shadow-stained flanks, slanted perspective, and non-continuing edges).
    valid_c = np.array([len(ts) >= 2 and len(bs) >= 2 for ts, bs in zip(top_strips, bot_strips)], dtype=bool)
    v_w = np.maximum(1e-6, ndimage.uniform_filter1d(valid_c.astype(np.float64), size=9, mode="nearest"))
    lp_top = ndimage.uniform_filter1d(np.where(valid_c, p_top, 0.0), size=9, mode="nearest") / v_w
    lp_bot = ndimage.uniform_filter1d(np.where(valid_c, p_bot, 0.0), size=9, mode="nearest") / v_w
    if float(np.percentile(np.abs(lp_top[valid_c] - lp_bot[valid_c]), 95)) > 18.0:
        return None
    hp_top = np.where(valid_c, p_top - lp_top, 0.0)
    hp_bot = np.where(valid_c, p_bot - lp_bot, 0.0)

    def _ncc(lag: int) -> float:
        a = hp_top[lag:] if lag > 0 else (hp_top[:lag] if lag < 0 else hp_top)
        b = hp_bot[:-lag] if lag > 0 else (hp_bot[-lag:] if lag < 0 else hp_bot)
        na = float(np.linalg.norm(a))
        nb = float(np.linalg.norm(b))
        return float(np.dot(a, b) / (na * nb)) if na > 1e-6 and nb > 1e-6 else 0.0

    c0_ncc = _ncc(0)
    best_other = max(_ncc(-2), _ncc(-1), _ncc(1), _ncc(2))
    if c0_ncc < 0.72 or c0_ncc < best_other - 0.04:
        return None

    ring_crop = inner_ring[cy0:cy1, cx0:cx1]
    target_crop = rgb_crop.astype(np.float64)
    excluded_crop = None if excluded is None else excluded[cy0:cy1, cx0:cx1]
    donor_v = rgb_v.astype(np.float64).copy()

    def _mirror(seq: list[int], idx: int) -> int:
        n_s = len(seq)
        if n_s == 1:
            return seq[0]
        p = idx % (2 * n_s - 2)
        return seq[p if p < n_s else 2 * n_s - 2 - p]

    for ci, x in enumerate(range(vx0, vx1)):
        c0, c1 = col_bounds[ci]
        if c0 < 0:
            continue
        ts, bs = top_strips[ci], bot_strips[ci]
        span = max(1.0, float(c1 - c0 + 1))
        for y in range(c0, c1 + 1):
            if not m_v[y, x]:
                continue
            t = (y - c0 + 0.5) / span
            if ts and bs:
                sv_t = rgb_v[_mirror(ts, y - c0), x].astype(np.float64)
                sv_b = rgb_v[_mirror(bs, c1 - y), x].astype(np.float64)
                donor_v[y, x] = (1.0 - t) * sv_t + t * sv_b
            elif ts:
                donor_v[y, x] = rgb_v[_mirror(ts, y - c0), x].astype(np.float64)
            else:
                donor_v[y, x] = rgb_v[_mirror(bs, c1 - y), x].astype(np.float64)

    donor_crop = np.transpose(donor_v, (1, 0, 2)) if transposed else donor_v
    boundary_valid = (~excluded_crop | mask_crop) if excluded_crop is not None else None
    clean_illum_ring = ring_crop & (salong_crop <= along_cap)
    if int((clean_illum_ring & ~mask_crop).sum()) >= 16:
        ring_crop = clean_illum_ring
    ring_crop_c = ring_crop & boundary_valid if boundary_valid is not None else ring_crop
    blended_crop = _harmonic_illumination_transfer(
        target_crop, donor_crop, mask_crop, ring_crop_c, boundary_valid=boundary_valid
    )
    out = rgba.copy()
    out[cy0:cy1, cx0:cx1, :3][mask_crop] = np.clip(np.rint(blended_crop), 0, 255).astype(np.uint8)[mask_crop]
    _donor_exposed_surface(rgba[cy0:cy1, cx0:cx1], mask_crop, out[cy0:cy1, cx0:cx1], excluded_crop)
    return {
        "pixels": out,
        "measurements": {
            "donorApplied": 1,
            "donorVerified": 1,
            "donorAnisotropic": 1,
            "donorConsensusCount": 1,
            "donorShiftX": 0.0,
            "donorShiftY": 0.0,
            "donorRingMae": round(float(max(0.0, (1.0 - c0_ncc) * 20.0)), 3),
            "donorRingGradMae": 0.0,
            "donorConfidence": round(float(np.clip(c0_ncc, 0.0, 1.0)), 4),
        },
    }


def _inner_ring_mae(
    rgb_f: np.ndarray, invalid_bool: np.ndarray, inner_ring: np.ndarray, dy: float, dx: float, clean_taps: bool
) -> float:
    """Measure illumination-compensated RGB MAE on the immediate 1..16 px collar."""
    ys, xs = np.nonzero(inner_ring)
    if ys.size < 8:
        return 1e9
    h, w = invalid_bool.shape
    sy = np.rint(ys + dy).astype(np.int32)
    sx = np.rint(xs + dx).astype(np.int32)
    valid = (sy >= 0) & (sy < h) & (sx >= 0) & (sx < w)
    idx = np.flatnonzero(valid)
    idx = idx[~invalid_bool[sy[idx], sx[idx]]]
    if clean_taps:
        idx = idx[_clean_donor_taps(invalid_bool, ys[idx], xs[idx], dy, dx)]
    if idx.size < 8:
        return 1e9
    diffs = rgb_f[ys[idx], xs[idx]].astype(np.float64) - _sample_shifted_rgb(
        rgb_f, ys[idx], xs[idx], dy, dx, exact_bounds=clean_taps
    )
    med = np.clip(np.median(diffs, axis=0), -42.0, 42.0)
    return float(np.mean(np.abs(diffs - med[None, :])))


def donor_inpaint(
    source: np.ndarray,
    mask: np.ndarray,
    *,
    ring_width: int | None = None,
    subpixel: bool = True,
    require_verified: bool = True,
    donor_exclusion: np.ndarray | None = None,
    enable_rectification: bool = True,
    _shift_only: bool = False,
) -> dict:
    """Reconstructs `mask` inside `source` (HxWx4 uint8 RGBA) using an intact same-photo donor patch.

    `donor_exclusion` removes read support independently of the destination mask.
    Never writes outside `mask` and never alters the alpha channel.
    """
    rgba = np.asarray(source, dtype=np.uint8)
    if rgba.ndim != 3 or rgba.shape[2] != 4:
        raise ValueError("source must be an HxWx4 uint8 RGBA array")
    h, w, _ = rgba.shape
    if h * w > _MAX_SEARCH_PIXELS:
        raise ValueError(f"source exceeds donor_inpaint pixel limit ({_MAX_SEARCH_PIXELS})")
    m = np.asarray(mask)
    if m.shape != (h, w):
        raise ValueError("mask must be HxW matching source")
    mask_bool = m >= 128 if m.dtype == np.uint8 else m.astype(bool)
    mask_bool &= rgba[..., 3] >= 240
    excluded = None if donor_exclusion is None else np.asarray(donor_exclusion, dtype=bool)
    if excluded is not None and excluded.shape != (h, w):
        raise ValueError("donor exclusion must be HxW matching source")
    if excluded is not None and not excluded.any():
        excluded = None
    clean_taps = excluded is not None
    opaque = rgba[..., 3] >= 240
    visible = opaque if excluded is None else opaque & ~excluded
    invalid_bool = mask_bool | ~visible

    def _unchanged_pixels() -> np.ndarray | None:
        return None if _shift_only else rgba.copy()

    if not np.any(mask_bool):
        return {
            "pixels": _unchanged_pixels(),
            "measurements": {
                "donorApplied": 0,
                "donorShiftX": 0.0,
                "donorShiftY": 0.0,
                "donorRingMae": 0.0,
                "donorRingGradMae": 0.0,
                "donorConfidence": 0.0,
            },
        }

    ys_m, xs_m = np.nonzero(mask_bool)
    my0, my1 = int(ys_m.min()), int(ys_m.max()) + 1
    mx0, mx1 = int(xs_m.min()), int(xs_m.max()) + 1
    mh, mw = my1 - my0, mx1 - mx0

    # Use a wider structural context ring (up to 48 px) so matching locks onto the enclosing
    # repeating unit (same door/bay/louver column) instead of a narrow local paint strip,
    # while still keeping a generous shift margin on tight crops.
    rw = ring_width if ring_width is not None else max(16, min(48, int(round(max(mh, mw) * 0.75))))
    rw = max(8, min(rw, max(8, min(h - mh, w - mw) // 2 + 12)))
    ty0, ty1 = max(0, my0 - rw), min(h, my1 + rw)
    tx0, tx1 = max(0, mx0 - rw), min(w, mx1 + rw)
    th, tw = ty1 - ty0, tx1 - tx0

    dt_roi = ndimage.distance_transform_edt(~mask_bool[ty0:ty1, tx0:tx1]).astype(np.float32)
    vis_roi = visible[ty0:ty1, tx0:tx1]
    # Exclude a 1-px guard immediately touching the mark so antialias/halo never biases donor matching.
    ring_roi = (dt_roi > 1.0) & (dt_roi <= float(rw)) & vis_roi
    if int(ring_roi.sum()) < _MIN_RING_PIXELS:
        # Fallback widen up to 16 px stays within [ty0:ty1, tx0:tx1] when rw >= 16, else recompute on widened ROI.
        rw_fb = max(rw, 16)
        if rw_fb > rw:
            ty0, ty1 = max(0, my0 - rw_fb), min(h, my1 + rw_fb)
            tx0, tx1 = max(0, mx0 - rw_fb), min(w, mx1 + rw_fb)
            th, tw = ty1 - ty0, tx1 - tx0
            dt_roi = ndimage.distance_transform_edt(~mask_bool[ty0:ty1, tx0:tx1]).astype(np.float32)
            vis_roi = visible[ty0:ty1, tx0:tx1]
        ring_roi = (dt_roi > 0.0) & (dt_roi <= float(rw_fb)) & vis_roi
    ry_loc, rx_loc = np.nonzero(ring_roi)
    ring_ys, ring_xs = ry_loc + ty0, rx_loc + tx0
    # Inner boundary ring (1..16 px) for tight phase verification and illumination plane fitting.
    inner_rw = min(rw, 16)
    inner_roi = (dt_roi > 1.0) & (dt_roi <= float(inner_rw)) & vis_roi
    if int(inner_roi.sum()) < _MIN_RING_PIXELS:
        inner_roi = ring_roi
    inner_ring = np.zeros((h, w), dtype=bool)
    inner_ring[ty0:ty1, tx0:tx1] = inner_roi
    if ring_ys.size < 8:
        return {
            "pixels": _unchanged_pixels(),
            "measurements": {
                "donorApplied": 0,
                "donorShiftX": 0.0,
                "donorShiftY": 0.0,
                "donorRingMae": 255.0,
                "donorRingGradMae": 255.0,
                "donorConfidence": 0.0,
            },
        }

    rgb_f = rgba[..., :3].astype(np.float32)
    feature_rgb = rgb_f
    if excluded is not None:
        # Gaussian and Sobel supports extend beyond their centre pixels.
        nearest = ndimage.distance_transform_edt(invalid_bool, return_distances=False, return_indices=True)
        feature_rgb = rgb_f.copy()
        feature_rgb[excluded] = rgb_f[nearest[0][excluded], nearest[1][excluded]]
        del nearest
    # High-pass structure captures sharp vents/louvers/grain invariant to slow lighting gradients.
    sigma_hp = float(max(3.5, min(8.0, min(mh, mw) * 0.18)))

    luma = 0.2126 * feature_rgb[..., 0] + 0.7152 * feature_rgb[..., 1] + 0.0722 * feature_rgb[..., 2]
    gx_f = (ndimage.sobel(luma, axis=1) / 8.0).astype(np.float32)
    gy_f = (ndimage.sobel(luma, axis=0) / 8.0).astype(np.float32)
    del luma

    # Build template masks on the padded bounding box [ty0:ty1, tx0:tx1].
    # Emphasize pixels closer to the mask boundary (inverse distance weighting) so adjacent pattern phase dominates.
    w_ring = np.where(ring_roi, 1.0 / (1.0 + 0.12 * dt_roi), 0.0).astype(np.float32)
    w_sum = float(w_ring.sum())
    if w_sum <= 1e-6:
        return {
            "pixels": _unchanged_pixels(),
            "measurements": {
                "donorApplied": 0,
                "donorShiftX": 0.0,
                "donorShiftY": 0.0,
                "donorRingMae": 255.0,
                "donorRingGradMae": 255.0,
                "donorConfidence": 0.0,
            },
        }

    ring_dist = dt_roi[ry_loc, rx_loc]
    seam = _seam_weights(gx_f, gy_f, ring_dist, ring_ys, ring_xs, ys_m, xs_m) if subpixel else None
    quiet_axis: tuple[bool, float] | None = None
    if ys_m.size >= 400 and float(ys_m.size) >= 0.55 * float(mh * mw):
        clean_roi = (dt_roi > 2.5) & (dt_roi <= float(rw)) & vis_roi
        if int(clean_roi.sum()) < _MIN_RING_PIXELS:
            clean_roi = ring_roi
        sgx_roi = ndimage.uniform_filter(np.abs(gx_f[ty0:ty1, tx0:tx1]), size=3)
        sgy_roi = ndimage.uniform_filter(np.abs(gy_f[ty0:ty1, tx0:tx1]), size=3)
        mean_gx, mean_gy = float(sgx_roi[clean_roi].mean()), float(sgy_roi[clean_roi].mean())
        p75_gx, p75_gy = float(np.percentile(sgx_roi[clean_roi], 75)), float(np.percentile(sgy_roi[clean_roi], 75))
        if mean_gx >= 6.0 and mean_gx >= 3.5 * max(mean_gy, 0.5) and p75_gy <= 5.0:
            quiet_axis = (False, p75_gy)
        elif mean_gy >= 6.0 and mean_gy >= 3.5 * max(mean_gx, 0.5) and p75_gx <= 5.0:
            quiet_axis = (True, p75_gx)
        del clean_roi, sgx_roi, sgy_roi
    del dt_roi, ring_roi, inner_roi, ry_loc, rx_loc, ring_dist

    # For large (>1 MP) frames, run the coarse FFT shift proposal at 2x downsample (4x less FFT memory)
    # and refine each candidate's full-resolution 3x3 integer neighborhood directly on full-res pixels.
    fft_stride = 2 if (h * w > _MAX_FULLRES_FFT_PIXELS and min(h, w) >= 128 and min(th, tw) >= 8) else 1
    if fft_stride == 2:
        hs, ws = h // 2, w // 2
        s_rgb = feature_rgb[: 2 * hs, : 2 * ws].reshape(hs, 2, ws, 2, 3).mean(axis=(1, 3))
        s_luma = 0.2126 * s_rgb[..., 0] + 0.7152 * s_rgb[..., 1] + 0.0722 * s_rgb[..., 2]
        s_gx = (ndimage.sobel(s_luma, axis=1) / 8.0).astype(np.float32)
        s_gy = (ndimage.sobel(s_luma, axis=0) / 8.0).astype(np.float32)
        del s_luma
        s_inv = invalid_bool[: 2 * hs, : 2 * ws].reshape(hs, 2, ws, 2).any(axis=(1, 3))
        s_mask = mask_bool[: 2 * hs, : 2 * ws].reshape(hs, 2, ws, 2).any(axis=(1, 3))
        s_ty0, s_tx0 = ty0 // 2, tx0 // 2
        s_ty1 = min(hs, (ty1 + 1) // 2)
        s_tx1 = min(ws, (tx1 + 1) // 2)
        s_th, s_tw = s_ty1 - s_ty0, s_tx1 - s_tx0
        w_full = np.zeros((2 * hs, 2 * ws), dtype=np.float32)
        wy1, wx1 = min(ty1, 2 * hs), min(tx1, 2 * ws)
        w_full[ty0:wy1, tx0:wx1] = w_ring[: wy1 - ty0, : wx1 - tx0]
        s_w_ring = w_full[2 * s_ty0 : 2 * s_ty1, 2 * s_tx0 : 2 * s_tx1].reshape(s_th, 2, s_tw, 2).mean(axis=(1, 3))
        del w_full
        s_w_sum = float(s_w_ring.sum())
        s_sigma = max(1.75, sigma_hp * 0.5)
    else:
        hs, ws = h, w
        s_rgb, s_gx, s_gy = feature_rgb, gx_f, gy_f
        s_inv, s_mask = invalid_bool, mask_bool
        s_ty0, s_ty1, s_tx0, s_tx1 = ty0, ty1, tx0, tx1
        s_th, s_tw = th, tw
        s_w_ring, s_w_sum, s_sigma = w_ring, w_sum, sigma_hp
    del w_ring

    # Pad image by `pad_s` on each side so masks close to crop edges still search shifts up to +-pad_s
    # (essential for periodic causal propagation when a mark spans most of a tight crop).
    pad_s = max(12 // fft_stride, min(28 // fft_stride, min(hs, ws) // 3))
    ph, pw = hs + 2 * pad_s, ws + 2 * pad_s
    out_shape = (ph - s_th + 1, pw - s_tw + 1)
    fshape = (fft.next_fast_len(ph + s_th - 1, True), fft.next_fast_len(pw + s_tw - 1, True))
    valid_img = np.zeros((ph, pw), dtype=np.float32)
    valid_img[pad_s : pad_s + hs, pad_s : pad_s + ws] = (~s_inv).astype(np.float32)
    valid_fft = fft.rfftn(valid_img, s=fshape)
    w_ring_fft = fft.rfftn(s_w_ring[::-1, ::-1], s=fshape)
    # Valid weight sum at each shift placement (py, px) where shift is dy = py - (ty0 + pad_s), dx = px - (tx0 + pad_s).
    valid_w = _fft_correlate_f32(None, None, fshape, out_shape, s_th, s_tw, img_fft=valid_fft, ker_fft=w_ring_fft)
    min_valid_w = np.float32(0.25 * s_w_sum)

    ssd = np.zeros(out_shape, dtype=np.float32)
    for c in range(3):
        buf_c = ndimage.gaussian_filter(s_rgb[..., c], sigma=s_sigma)
        _accumulate_channel_ssd(
            buf_c, s_ty0, s_ty1, s_tx0, s_tx1, pad_s, valid_img, valid_fft, s_w_ring, w_ring_fft, fshape, out_shape, 0.18, ssd
        )
        np.subtract(s_rgb[..., c], buf_c, out=buf_c)
        _accumulate_channel_ssd(
            buf_c, s_ty0, s_ty1, s_tx0, s_tx1, pad_s, valid_img, valid_fft, s_w_ring, w_ring_fft, fshape, out_shape, 1.0, ssd
        )
        del buf_c
    for raw_g in (s_gx, s_gy):
        _accumulate_channel_ssd(
            raw_g, s_ty0, s_ty1, s_tx0, s_tx1, pad_s, valid_img, valid_fft, s_w_ring, w_ring_fft, fshape, out_shape, 0.45, ssd
        )
    del valid_img, valid_fft, w_ring_fft, s_w_ring
    if fft_stride == 2:
        del s_rgb, s_gx, s_gy

    score_map = ssd
    score_map /= np.maximum(np.float32(1e-6), np.float32(3.0) * valid_w)
    np.maximum(score_map, np.float32(0.0), out=score_map)
    np.sqrt(score_map, out=score_map)

    # Strict clean-donor validity: shifted mask footprint must sit entirely in-bounds and have ZERO overlap
    # with the target, transparency, or independently grounded marks.
    invalid_padded = np.ones((ph, pw), dtype=np.float32)
    invalid_padded[pad_s : pad_s + hs, pad_s : pad_s + ws] = s_inv.astype(np.float32)
    mask_tpl = s_mask[s_ty0:s_ty1, s_tx0:s_tx1].astype(np.float32)
    mask_overlap = _fft_correlate_f32(invalid_padded, mask_tpl, fshape, out_shape, s_th, s_tw)
    del invalid_padded, mask_tpl
    if fft_stride == 2:
        del s_inv, s_mask

    origin_y = s_ty0 + pad_s
    origin_x = s_tx0 + pad_s
    valid_single = (mask_overlap < 0.25) & (valid_w >= min_valid_w)
    del mask_overlap
    if 0 <= origin_y < valid_single.shape[0] and 0 <= origin_x < valid_single.shape[1]:
        valid_single[origin_y, origin_x] = False

    ring_rgb = rgb_f[ring_ys, ring_xs].astype(np.float64)
    ring_gx = gx_f[ring_ys, ring_xs].astype(np.float64)
    ring_gy = gy_f[ring_ys, ring_xs].astype(np.float64)
    def evaluate(dy, dx, weights=None):
        return _evaluate_shift_ring(rgb_f, gx_f, gy_f, ring_ys, ring_xs, ring_rgb, ring_gx, ring_gy,
                                    dy, dx, invalid_bool, weights, clean_taps=clean_taps)

    min_sep = max(_MIN_CANDIDATE_SEPARATION, min(mh, mw) // 4) // fft_stride

    # Step 1: Try exact single-shift clean donor candidates across distinct spatial basins.
    candidates = _find_top_shifts(score_map, valid_single, _TOP_CANDIDATES, max(1, min_sep))
    del valid_single
    evaluated_cands: list[tuple[float, float, float, float, float, float, float]] = []

    for iy, ix, _ in candidates:
        dy0 = float((iy - origin_y) * fft_stride)
        dx0 = float((ix - origin_x) * fft_stride)
        if fft_stride == 1:
            m0 = evaluate(dy0, dx0)
            if m0[0] < 1e8:
                f_pen = _donor_interior_penalty(gx_f, gy_f, quiet_axis, ys_m, xs_m, dy0, dx0, m0[1])
                evaluated_cands.append((m0[0] + f_pen, m0[0], m0[1], m0[2], dy0, dx0, f_pen))
        else:
            best_loc = (1e9, 1e9, 1e9, 1e9, dy0, dx0, 0.0)
            for oy in (-1.0, 0.0, 1.0):
                for ox in (-1.0, 0.0, 1.0):
                    cdy, cdx = dy0 + oy, dx0 + ox
                    if cdy == 0.0 and cdx == 0.0:
                        continue
                    if not _clean_donor_taps(invalid_bool, ys_m, xs_m, cdy, cdx).all():
                        continue
                    mc = evaluate(cdy, cdx)
                    if mc[0] < 1e8:
                        f_pen = _donor_interior_penalty(gx_f, gy_f, quiet_axis, ys_m, xs_m, cdy, cdx, mc[1])
                        if mc[0] + f_pen < best_loc[0]:
                            best_loc = (mc[0] + f_pen, mc[0], mc[1], mc[2], cdy, cdx, f_pen)
            if best_loc[0] < 1e8:
                evaluated_cands.append(best_loc)

    evaluated_cands.sort(key=lambda item: item[0])

    def _refine_one(base_dy: float, base_dx: float, base_metrics: tuple[float, float, float],
                    weights: np.ndarray | None = None, normal_x: bool | None = None) -> tuple[float, float, tuple[float, float, float]]:
        b_dy, b_dx, b_m = base_dy, base_dx, base_metrics
        if not subpixel:
            return b_dy, b_dx, b_m
        offsets = (-0.75, -0.5, -0.25, 0.0, 0.25, 0.5, 0.75)
        for sdy in (0.0,) if normal_x is True else offsets:
            for sdx in (0.0,) if normal_x is False else offsets:
                if sdy == 0.0 and sdx == 0.0:
                    continue
                cand_dy = base_dy + sdy
                cand_dx = base_dx + sdx
                if not _clean_donor_taps(invalid_bool, ys_m, xs_m, cand_dy, cand_dx).all():
                    continue
                ms = evaluate(cand_dy, cand_dx, weights)
                if ms[0] < b_m[0]:
                    b_m = ms
                    b_dy = cand_dy
                    b_dx = cand_dx
        return b_dy, b_dx, b_m

    # Refine the top matching distinct donors (up to _MAX_CONSENSUS_DONORS) so repeating multi-bay
    # surfaces can take a robust illumination-aligned median that rejects per-bay numbers/scratches.
    refined_donors: list[tuple[float, float, float, float, float, float, float]] = []
    if evaluated_cands:
        top_score = evaluated_cands[0][0]
        for rank_sc, sc, rm, gm, dy0, dx0, _ in evaluated_cands[:6]:
            if rank_sc > top_score * _CONSENSUS_SCORE_RATIO and len(refined_donors) >= 1:
                break
            r_dy, r_dx, r_m = _refine_one(dy0, dx0, (sc, rm, gm))
            f_pen = _donor_interior_penalty(gx_f, gy_f, quiet_axis, ys_m, xs_m, r_dy, r_dx, r_m[1])
            refined_donors.append((r_m[0] + f_pen, r_m[0], r_m[1], r_m[2], r_dy, r_dx, f_pen))
        refined_donors.sort(key=lambda item: item[0])

    # Step 2: Build padded crop bounds around mask for harmonic illumination transfer.
    pad_crop = max(4, min(14, inner_rw))
    cy0, cy1 = max(0, my0 - pad_crop), min(h, my1 + pad_crop)
    cx0, cx1 = max(0, mx0 - pad_crop), min(w, mx1 + pad_crop)
    mask_crop = mask_bool[cy0:cy1, cx0:cx1]
    ring_crop = inner_ring[cy0:cy1, cx0:cx1]
    excluded_crop = None if excluded is None else excluded[cy0:cy1, cx0:cx1]

    if refined_donors:
        # Release search maps before any recursive rectification or crop synthesis.
        del score_map, valid_w, ssd
        best_rank_sc, best_sc, rgb_mae, grad_mae, dy_star, dx_star, best_foreign = refined_donors[0]
        raw_top_foreign = min(evaluated_cands, key=lambda c: c[1])[6]
        # On strongly 1D-ribbed/slatted surfaces where the single-shift donor hits a foreign fixture
        # or fails verification, direct phase-locked continuation preserves crisp ribbing without copying fixtures.
        if (
            not _shift_only
            and require_verified
            and (best_foreign > 1.0 or raw_top_foreign > 1.0 or rgb_mae > _MAX_ACCEPT_RING_MAE or grad_mae > _MAX_ACCEPT_RING_GRAD)
        ):
            aniso_res = _try_anisotropic_continuation(
                rgba, rgb_f, feature_rgb, gx_f, gy_f, quiet_axis, mask_bool, invalid_bool, excluded,
                inner_ring, my0, my1, mx0, mx1, inner_rw,
            )
            if aniso_res is not None:
                return aniso_res
        # On a strongly 1D-ribbed surface re-ranked away from a fixture, avoid fractional bilinear
        # blurring across the sharp rib axis when an integer rib shift keeps ring fidelity.
        if quiet_axis is not None and raw_top_foreign > 1.0:
            s_dy = round(dy_star) if quiet_axis[0] else dy_star
            s_dx = dx_star if quiet_axis[0] else round(dx_star)
            if (s_dy != dy_star or s_dx != dx_star) and _clean_donor_taps(invalid_bool, ys_m, xs_m, s_dy, s_dx).all():
                snap_m = evaluate(s_dy, s_dx)
                if snap_m[0] <= best_sc * 1.08 and snap_m[1] <= _MAX_ACCEPT_RING_MAE and snap_m[2] <= _MAX_ACCEPT_RING_GRAD:
                    best_sc, rgb_mae, grad_mae = snap_m
                    dy_star, dx_star = s_dy, s_dx
        # Keep only clean consensus peers within _CONSENSUS_SCORE_RATIO of the best donor.
        peers = [
            d for d in refined_donors
            if d[0] <= best_rank_sc * _CONSENSUS_SCORE_RATIO and d[6] <= 1.0
        ][:_MAX_CONSENSUS_DONORS]
        align_seam = False
        if seam is not None and len(peers) < 3 and _has_solid_opaque_mark(rgba[cy0:cy1, cx0:cx1], mask_crop):
            # Keep the selected repeated object. A stronger seam alone cannot substitute different hardware.
            seam_weights, normal_x = seam
            m = evaluate(dy_star, dx_star, seam_weights)
            dy_seam, dx_seam, (_, seam_mae, seam_grad) = _refine_one(dy_star, dx_star, m, seam_weights, normal_x)
            if seam_mae <= _MAX_ACCEPT_RING_MAE and seam_grad <= _MAX_ACCEPT_RING_GRAD:
                unchanged = dy_seam == dy_star and dx_seam == dx_star
                if unchanged or not _donor_seam_conflicts_with_detail(
                        rgb_f, invalid_bool, ring_ys, ring_xs, inner_ring[ring_ys, ring_xs], seam_weights, normal_x,
                        (dy_star, dx_star), (dy_seam, dx_seam), clean_taps):
                    dy_star, dx_star, rgb_mae, grad_mae = dy_seam, dx_seam, seam_mae, seam_grad
                    align_seam = True
        confidence = float(np.clip(1.0 - (rgb_mae / 28.0 + grad_mae / 22.0) * 0.5, 0.0, 1.0))
        accepted = rgb_mae <= _MAX_ACCEPT_RING_MAE and grad_mae <= _MAX_ACCEPT_RING_GRAD and best_foreign < 6.0
        if not _shift_only and enable_rectification and require_verified and (not accepted or rgb_mae > 4.5 or grad_mae > 4.0):
            base_score = (rgb_mae + 0.70 * grad_mae) if accepted else 1e9
            base_inner = _inner_ring_mae(rgb_f, invalid_bool, inner_ring, dy_star, dx_star, clean_taps) if accepted else 1e9
            if not accepted or base_inner > 3.5:
                rect = _try_rectified_donor(
                    rgba, rgb_f, feature_rgb, gx_f, gy_f, mask_bool, visible, invalid_bool, excluded,
                    ring_ys, ring_xs, ring_rgb, ring_gx, ring_gy, inner_ring,
                    my0, my1, mx0, mx1, inner_rw, accepted, base_score, base_inner,
                )
                if rect is not None:
                    return rect
        fixture_violation = (
            not _shift_only and len(peers) < 3 and rgb_mae > _SINGLE_DONOR_FIXTURE_MIN_MAE
            and (accepted or not require_verified)
            and _single_donor_fixture_violation(
                rgb_f, gx_f, gy_f, mask_bool, inner_ring, ys_m, xs_m, dy_star, dx_star
            )
        )
        if fixture_violation:
            accepted = False
        applied = 1 if (accepted or not require_verified) and not fixture_violation else 0
        shifts = [(dy, dx) for _, _, _, _, dy, dx, _ in peers] if len(peers) >= 3 else [(dy_star, dx_star)]
        output = _unchanged_pixels()
        if not _shift_only and applied:
            target_crop = rgb_f[cy0:cy1, cx0:cx1].astype(np.float64)
            crop_ys, crop_xs = np.mgrid[cy0:cy1, cx0:cx1]
            clean_crop = None
            if excluded_crop is not None:
                clean_crop = ~excluded_crop | mask_crop
                for dy, dx in shifts:
                    clean_crop &= _clean_donor_taps(invalid_bool, crop_ys.ravel(), crop_xs.ravel(), dy, dx).reshape(mask_crop.shape)
                ring_crop = ring_crop & clean_crop
            ring_crop_bool = ring_crop & ~mask_crop

            def sample_crop(dy, dx):
                if clean_crop is None:
                    return _sample_shifted_rgb(rgb_f, crop_ys.ravel(), crop_xs.ravel(), dy, dx).reshape(target_crop.shape)
                result = target_crop.copy()
                result[clean_crop] = _sample_shifted_rgb(rgb_f, crop_ys[clean_crop], crop_xs[clean_crop], dy, dx, exact_bounds=True)
                return result

            if len(peers) >= 3:
                aligned_stack = []
                for d_dy, d_dx in shifts:
                    d_crop = sample_crop(d_dy, d_dx)
                    if np.any(ring_crop_bool):
                        off = np.clip(np.median(target_crop[ring_crop_bool] - d_crop[ring_crop_bool], axis=0), -42.0, 42.0)
                        d_crop = np.clip(d_crop + off[None, None, :], 0.0, 255.0)
                    aligned_stack.append(d_crop)
                donor_crop = np.median(np.stack(aligned_stack, axis=0), axis=0)
            else:
                donor_crop = sample_crop(dy_star, dx_star)
            blended_crop = _harmonic_illumination_transfer(
                target_crop, donor_crop, mask_crop, ring_crop, preserve_edges=align_seam,
                boundary_valid=clean_crop,
            )
            patched_u8 = np.clip(np.rint(blended_crop), 0, 255).astype(np.uint8)
            output[cy0:cy1, cx0:cx1, :3][mask_crop] = patched_u8[mask_crop]
            _donor_exposed_surface(rgba[cy0:cy1, cx0:cx1], mask_crop, output[cy0:cy1, cx0:cx1], excluded_crop)
        return {
            "pixels": output,
            "measurements": {
                "donorApplied": applied,
                "donorVerified": 1 if accepted else 0,
                "donorConsensusCount": len(shifts),
                "donorShiftX": round(float(dx_star), 3),
                "donorShiftY": round(float(dy_star), 3),
                "donorRingMae": round(float(rgb_mae), 3),
                "donorRingGradMae": round(float(grad_mae), 3),
                "donorConfidence": round(confidence, 4),
            },
        }

    # Causal periodic propagation fallback when mask is too large for a single disjoint shift.
    sh, sw = score_map.shape
    py_grid, px_grid = np.mgrid[0:sh, 0:sw]
    dist_shift = np.hypot(py_grid - origin_y, px_grid - origin_x)
    del py_grid, px_grid
    valid_periodic = (dist_shift >= 4.0 / fft_stride) & (valid_w >= min_valid_w)
    del dist_shift, valid_w
    p_cands = _find_top_shifts(score_map, valid_periodic, _TOP_CANDIDATES, max(1, _MIN_CANDIDATE_SEPARATION // fft_stride))
    del score_map, valid_periodic, ssd
    best_p_shift: tuple[int, int] | None = None
    best_p_metrics = (1e9, 1e9, 1e9)
    for iy, ix, _ in p_cands:
        dy_b = (iy - origin_y) * fft_stride
        dx_b = (ix - origin_x) * fft_stride
        offsets_p = (0,) if fft_stride == 1 else (-1, 0, 1)
        for oy in offsets_p:
            for ox in offsets_p:
                dy_p, dx_p = dy_b + oy, dx_b + ox
                if math.hypot(dy_p, dx_p) < 4.0:
                    continue
                mp = evaluate(float(dy_p), float(dx_p))
                if mp[0] < best_p_metrics[0]:
                    best_p_metrics = mp
                    best_p_shift = (dy_p, dx_p)

    if best_p_shift is not None:
        dy_p, dx_p = best_p_shift
        rgb_mae, grad_mae = best_p_metrics[1:]
        ring_verified = rgb_mae <= _MAX_ACCEPT_RING_MAE and grad_mae <= _MAX_ACCEPT_RING_GRAD
        verified = False
        applied = False
        origins = None
        if ring_verified or not require_verified:
            mask_indices = ys_m * w + xs_m
            forward = _periodic_origins(invalid_bool, mask_indices, ys_m, xs_m, dy_p, dx_p, excluded)
            backward = _periodic_origins(invalid_bool, mask_indices, ys_m, xs_m, -dy_p, -dx_p, excluded)
            verified = ring_verified and _periodic_phase_agrees(rgb_f, invalid_bool, forward, backward, dy_p, dx_p)
            if verified or (not require_verified and np.all((forward >= 0) | (backward >= 0))):
                if not _shift_only:
                    # Keep the nearest original seed, preferring the forward ray on equal distances.
                    use_forward = (forward >= 0) & ((backward < 0) | (
                        np.abs(forward - mask_indices) <= np.abs(backward - mask_indices)))
                    origins = np.where(use_forward, forward, backward)
                applied = True
        if not _shift_only and enable_rectification and require_verified and (not verified or rgb_mae > 4.5 or grad_mae > 4.0):
            base_score = (rgb_mae + 0.70 * grad_mae) if verified else 1e9
            base_inner = _inner_ring_mae(rgb_f, invalid_bool, inner_ring, float(dy_p), float(dx_p), clean_taps) if verified else 1e9
            rect = _try_rectified_donor(
                rgba, rgb_f, feature_rgb, gx_f, gy_f, mask_bool, visible, invalid_bool, excluded,
                ring_ys, ring_xs, ring_rgb, ring_gx, ring_gy, inner_ring,
                my0, my1, mx0, mx1, inner_rw, verified, base_score, base_inner,
            )
            if rect is not None:
                return rect
        output = _unchanged_pixels()
        if not _shift_only and applied and origins is not None:
            target_crop = rgb_f[cy0:cy1, cx0:cx1].astype(np.float64)
            donor_crop = target_crop.copy()
            donor_crop[mask_crop] = rgb_f.reshape(-1, 3)[origins]
            blended_crop = _harmonic_illumination_transfer(
                target_crop, donor_crop, mask_crop, ring_crop,
                boundary_valid=visible[cy0:cy1, cx0:cx1] if clean_taps else None,
            )
            patched_u8 = np.clip(np.rint(blended_crop), 0, 255).astype(np.uint8)
            output[cy0:cy1, cx0:cx1, :3][mask_crop] = patched_u8[mask_crop]
            _donor_exposed_surface(rgba[cy0:cy1, cx0:cx1], mask_crop, output[cy0:cy1, cx0:cx1], excluded_crop)
        confidence = float(np.clip(1.0 - (rgb_mae / 28.0 + grad_mae / 22.0) * 0.5, 0.0, 1.0))
        return {
            "pixels": output,
            "measurements": {
                "donorApplied": int(applied),
                "donorVerified": int(verified),
                "donorPeriodic": 1,
                "donorPhaseChecked": int(ring_verified),
                "donorShiftX": float(dx_p),
                "donorShiftY": float(dy_p),
                "donorRingMae": round(float(rgb_mae), 3),
                "donorRingGradMae": round(float(grad_mae), 3),
                "donorConfidence": round(confidence, 4) if verified else 0.0,
            },
        }

    return {
        "pixels": _unchanged_pixels(),
        "measurements": {
            "donorApplied": 0,
            "donorVerified": 0,
            "donorPeriodic": 1,
            "donorPhaseChecked": 0,
            "donorShiftX": 0.0,
            "donorShiftY": 0.0,
            "donorRingMae": 255.0,
            "donorRingGradMae": 255.0,
            "donorConfidence": 0.0,
        },
    }


def _edit_donor(images, context, *, require_verified=True):
    """Worker sandbox entry point matching the standard (images, context) contract."""
    source = images[context["sourceAssetId"]]
    packed = images["mask"]
    res = donor_inpaint(source, packed[..., 3] != 0, require_verified=require_verified,
                        donor_exclusion=packed[..., 0] != 0)
    summary = (
        "Reconstructed masked region from an aligned same-photo donor patch."
        if res["measurements"]["donorApplied"] == 1
        else "No verified same-photo donor patch was available for the masked region."
    )
    return {"pixels": res["pixels"], "summary": summary, "measurements": res["measurements"]}


edit = _edit_donor
