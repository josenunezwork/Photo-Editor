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
from scipy import ndimage, signal, sparse
from scipy.sparse.linalg import spsolve

DONOR_INPAINT_REVISION = "donor-inpaint-v1"

_MAX_SEARCH_PIXELS = 4_194_304
_MIN_RING_PIXELS = 24
_TOP_CANDIDATES = 20
_MIN_CANDIDATE_SEPARATION = 10
_SUBPIXEL_STEP = 0.25
_MAX_CONSENSUS_DONORS = 3
_CONSENSUS_SCORE_RATIO = 1.12
_MAX_ACCEPT_RING_MAE = 18.0
_MAX_ACCEPT_RING_GRAD = 12.0


def _fft_correlate(image: np.ndarray, kernel: np.ndarray) -> np.ndarray:
    """Computes valid-mode 2D cross-correlation sum_{u,v} image[y+u, x+v] * kernel[u, v]."""
    return signal.fftconvolve(image, kernel[::-1, ::-1], mode="valid")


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

    # Estimate smooth linear illumination offset from clean unmasked ring pixels.
    ry, rx = np.nonzero(ring_crop & ~mask_crop)
    if ry.size >= 8:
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
        # Boundary neighbor -> Dirichlet condition from target - donor.
        bnd_mask = ~is_interior
        if boundary_valid is not None:
            bnd_mask &= boundary_valid[ny_v, nx_v]
        if np.any(bnd_mask):
            bnd_src = src_i[bnd_mask]
            by_v = ny_v[bnd_mask]
            bx_v = nx_v[bnd_mask]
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

    out = target_crop.copy()
    for c in range(3):
        delta_c = spsolve(mat, rhs[:, c])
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


def _seam_weights(gx, gy, dist_out, ys, xs, mask_ys, mask_xs):
    """Weight the edges entering and leaving the hole at the same phase and polarity."""
    near = (dist_out[ys, xs] >= 3) & (dist_out[ys, xs] <= 14)
    h, w = dist_out.shape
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
    is_bg = np.max(np.abs(rgb_f - bg_med[None, None, :]), axis=2) <= 12.0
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
    sh, sw = luma_s.shape
    ctx = ndimage.binary_erosion(ctx_s, iterations=2)
    ctx[:2, :] = False
    ctx[-2:, :] = False
    ctx[:, :2] = False
    ctx[:, -2:] = False
    if int(ctx.sum()) < 200:
        return []

    sm = ndimage.gaussian_filter(luma_s.astype(np.float32), sigma=1.1)
    gx = ndimage.sobel(sm, axis=1) / 8.0
    gy = ndimage.sobel(sm, axis=0) / 8.0
    mag = np.hypot(gx, gy)
    nz = mag[ctx & (mag >= 4.0)]
    if nz.size < 50:
        return []
    thr = min(13.0, max(5.0, float(np.percentile(nz, 55))))

    # Smooth the structure-tensor orientation slightly so 1-px raster staircasing on shallow
    # perspective slopes does not split long straight rails into 0-degree horizontal stubs.
    sm_ang = ndimage.gaussian_filter(luma_s.astype(np.float32), sigma=1.8)
    ang = np.arctan2(ndimage.sobel(sm_ang, axis=0), ndimage.sobel(sm_ang, axis=1)) % np.pi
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

    ry_grid, rx_grid = np.mgrid[0:rh_c, 0:rw_c]
    x_src, y_src, w_src = _project_pts(h_inv, rx_grid.astype(np.float64) + umin, ry_grid.astype(np.float64) + vmin)
    in_b = w_src > 0.25
    xs_f = np.where(in_b, x_src / np.where(in_b, w_src, 1.0), -10.0)
    ys_f = np.where(in_b, y_src / np.where(in_b, w_src, 1.0), -10.0)
    in_b &= (ys_f >= 0.0) & (ys_f <= h - 1.0) & (xs_f >= 0.0) & (xs_f <= w - 1.0)

    rect_rgba = np.zeros((rh_c, rw_c, 4), dtype=np.uint8)
    ys_clip = np.clip(ys_f, 0.0, h - 1.0)
    xs_clip = np.clip(xs_f, 0.0, w - 1.0)
    for c in range(3):
        ch = ndimage.map_coordinates(feature_rgb[..., c], [ys_clip, xs_clip], order=1, mode="nearest")
        rect_rgba[..., c] = np.where(in_b, np.clip(np.rint(ch), 0, 255), 0).astype(np.uint8)
    y0i = np.floor(ys_clip).astype(np.int32)
    x0i = np.floor(xs_clip).astype(np.int32)
    y1i = np.minimum(h - 1, y0i + 1)
    x1i = np.minimum(w - 1, x0i + 1)
    all_op = in_b & opaque[y0i, x0i] & opaque[y0i, x1i] & opaque[y1i, x0i] & opaque[y1i, x1i]
    rect_rgba[..., 3] = np.where(all_op, 255, 0).astype(np.uint8)
    rect_mask = in_b & (mask_bool[y0i, x0i] | mask_bool[y0i, x1i] | mask_bool[y1i, x0i] | mask_bool[y1i, x1i])
    rect_excl = None
    if excluded is not None:
        rect_excl = in_b & (excluded[y0i, x0i] | excluded[y0i, x1i] | excluded[y1i, x0i] | excluded[y1i, x1i])

    rect_res = donor_inpaint(
        rect_rgba, rect_mask, require_verified=False, donor_exclusion=rect_excl, enable_rectification=False
    )
    rm = rect_res["measurements"]
    if rm["donorApplied"] != 1:
        return None
    dv0, du0 = float(rm["donorShiftY"]), float(rm["donorShiftX"])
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
    for da_step, d_step in ((8e-5, 1.0), (3e-5, 0.5), (1.2e-5, 0.25)):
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
        for _, _, _, pdv, pdu in use_peers:
            c_vals, c_use, _, _ = _sample_homography_shift(
                rgb_f, invalid_bool, best_h, best_h_inv, crop_ys.ravel(), crop_xs.ravel(), pdv, pdu
            )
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
    s_gx: np.ndarray,
    s_gy: np.ndarray,
    surr_stats: tuple[float, float, float, float, float, float],
    ys_m: np.ndarray,
    xs_m: np.ndarray,
    dy: float,
    dx: float,
    rgb_mae: float,
) -> tuple[float, float]:
    """Penalizes a donor patch whose interior introduces foreign edges or loses surround texture."""
    if rgb_mae <= 1.5 or ys_m.size < 32:
        return 0.0, 0.0
    h, w = s_gx.shape
    sy = np.clip(np.rint(ys_m + dy).astype(np.int32), 0, h - 1)
    sx = np.clip(np.rint(xs_m + dx).astype(np.int32), 0, w - 1)
    igx = s_gx[sy, sx]
    igy = s_gy[sy, sx]
    p95_gx, p99_gx, mean_gx, p95_gy, p99_gy, mean_gy = surr_stats
    ex_gx = max(0.0, float(np.percentile(igx, 95)) - max(p95_gx * 1.45, p95_gx + 4.0))
    ex_gy = max(0.0, float(np.percentile(igy, 95)) - max(p95_gy * 1.45, p95_gy + 4.0))
    tail_gx = max(0.0, float(np.percentile(igx, 99)) - max(p99_gx * 1.55, p99_gx + 8.0))
    tail_gy = max(0.0, float(np.percentile(igy, 99)) - max(p99_gy * 1.55, p99_gy + 8.0))
    foreign = 2.0 * (ex_gx + ex_gy) + 0.6 * (tail_gx + tail_gy)
    surr_tex = mean_gx + mean_gy
    int_tex = float(igx.mean() + igy.mean())
    deficit = 12.0 * (0.65 - int_tex / surr_tex) if (surr_tex >= 8.0 and int_tex < 0.65 * surr_tex) else 0.0
    return foreign, deficit


def _try_anisotropic_continuation(
    rgba: np.ndarray,
    rgb_f: np.ndarray,
    luma: np.ndarray,
    s_gx: np.ndarray,
    s_gy: np.ndarray,
    surr_stats: tuple[float, float, float, float, float, float],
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
    p95_gx, _, mean_gx, p95_gy, _, mean_gy = surr_stats
    if mean_gx >= 6.0 and mean_gx >= 3.5 * max(mean_gy, 0.5):
        transposed = False
        along_p95 = p95_gy
    elif mean_gy >= 6.0 and mean_gy >= 3.5 * max(mean_gx, 0.5):
        transposed = True
        along_p95 = p95_gx
    else:
        return None

    m_v = mask_bool.T if transposed else mask_bool
    inv_v = invalid_bool.T if transposed else invalid_bool
    rgb_v = np.transpose(rgb_f, (1, 0, 2)) if transposed else rgb_f
    luma_v = luma.T if transposed else luma
    salong_v = (s_gx.T if transposed else s_gy)
    vh, vw = m_v.shape
    vy0, vy1 = (mx0, mx1) if transposed else (my0, my1)
    vx0, vx1 = (my0, my1) if transposed else (mx0, mx1)
    span_w = vx1 - vx0
    if span_w < 12 or vy1 - vy0 < 8:
        return None

    along_cap = max(10.0, 2.8 * along_p95)
    max_strip = 8
    top_strips: list[list[int]] = []
    bot_strips: list[list[int]] = []
    col_bounds: list[tuple[int, int]] = []
    p_top = np.zeros(span_w, dtype=np.float64)
    p_bot = np.zeros(span_w, dtype=np.float64)
    both_ok = 0

    for ci, x in enumerate(range(vx0, vx1)):
        col_ys = np.flatnonzero(m_v[vy0:vy1, x])
        if col_ys.size == 0:
            top_strips.append([])
            bot_strips.append([])
            col_bounds.append((-1, -1))
            continue
        c0 = vy0 + int(col_ys[0])
        c1 = vy0 + int(col_ys[-1])
        col_bounds.append((c0, c1))
        ts: list[int] = []
        for k in range(2, 2 + max_strip):
            yy = c0 - k
            if yy < 0 or inv_v[yy, x] or salong_v[yy, x] > along_cap:
                break
            ts.append(yy)
        bs: list[int] = []
        for k in range(2, 2 + max_strip):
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
    if active_cols < 12 or both_ok < int(0.90 * active_cols):
        return None
    if any(c0 >= 0 and not ts and not bs for (c0, _), ts, bs in zip(col_bounds, top_strips, bot_strips)):
        return None

    # Verify zero-lag phase lock across the hole (rejects slanted perspective or non-continuing edges).
    valid_c = np.array([len(ts) >= 2 and len(bs) >= 2 for ts, bs in zip(top_strips, bot_strips)], dtype=bool)
    hp_top = p_top - ndimage.uniform_filter1d(p_top, size=9, mode="nearest")
    hp_bot = p_bot - ndimage.uniform_filter1d(p_bot, size=9, mode="nearest")
    hp_top = np.where(valid_c, hp_top, 0.0)
    hp_bot = np.where(valid_c, hp_bot, 0.0)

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

    h, w = mask_bool.shape
    pad_crop = max(4, min(14, inner_rw))
    cy0, cy1 = max(0, my0 - pad_crop), min(h, my1 + pad_crop)
    cx0, cx1 = max(0, mx0 - pad_crop), min(w, mx1 + pad_crop)
    mask_crop = mask_bool[cy0:cy1, cx0:cx1]
    ring_crop = inner_ring[cy0:cy1, cx0:cx1]
    target_crop = rgb_f[cy0:cy1, cx0:cx1].astype(np.float64)
    excluded_crop = None if excluded is None else excluded[cy0:cy1, cx0:cx1]
    donor_full = rgb_v.astype(np.float64).copy()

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
                donor_full[y, x] = (1.0 - t) * sv_t + t * sv_b
            elif ts:
                donor_full[y, x] = rgb_v[_mirror(ts, y - c0), x].astype(np.float64)
            else:
                donor_full[y, x] = rgb_v[_mirror(bs, c1 - y), x].astype(np.float64)

    donor_oriented = np.transpose(donor_full, (1, 0, 2)) if transposed else donor_full
    donor_crop = donor_oriented[cy0:cy1, cx0:cx1]
    boundary_valid = (~excluded_crop | mask_crop) if excluded_crop is not None else None
    along_crop = (s_gx if transposed else s_gy)[cy0:cy1, cx0:cx1]
    clean_illum_ring = ring_crop & (along_crop <= along_cap)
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

    output = rgba.copy()
    if not np.any(mask_bool):
        return {
            "pixels": output,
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

    dist_out = ndimage.distance_transform_edt(~mask_bool)
    # Exclude a 1-px guard immediately touching the mark so antialias/halo never biases donor matching.
    ring_full = (dist_out > 1.0) & (dist_out <= float(rw)) & visible
    if int(ring_full.sum()) < _MIN_RING_PIXELS:
        ring_full = (dist_out > 0.0) & (dist_out <= float(max(rw, 16))) & visible
    ring_ys, ring_xs = np.nonzero(ring_full)
    # Inner boundary ring (1..16 px) for tight phase verification and illumination plane fitting.
    inner_rw = min(rw, 16)
    inner_ring = (dist_out > 1.0) & (dist_out <= float(inner_rw)) & visible
    if int(inner_ring.sum()) < _MIN_RING_PIXELS:
        inner_ring = ring_full
    if ring_ys.size < 8:
        return {
            "pixels": output,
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
    # High-pass structure captures sharp vents/louvers/grain invariant to slow lighting gradients.
    sigma_hp = float(max(3.5, min(8.0, min(mh, mw) * 0.18)))
    low_f = np.stack([ndimage.gaussian_filter(feature_rgb[..., c], sigma=sigma_hp) for c in range(3)], axis=-1)
    high_f = feature_rgb - low_f

    luma = 0.2126 * feature_rgb[..., 0] + 0.7152 * feature_rgb[..., 1] + 0.0722 * feature_rgb[..., 2]
    gx_f = (ndimage.sobel(luma, axis=1) / 8.0).astype(np.float32)
    gy_f = (ndimage.sobel(luma, axis=0) / 8.0).astype(np.float32)

    # Build template masks on the padded bounding box [ty0:ty1, tx0:tx1].
    w_ring = ring_full[ty0:ty1, tx0:tx1].astype(np.float32)
    # Emphasize pixels closer to the mask boundary (inverse distance weighting) so adjacent pattern phase dominates.
    ring_dist_t = dist_out[ty0:ty1, tx0:tx1].astype(np.float32)
    w_ring = np.where(w_ring > 0.0, 1.0 / (1.0 + 0.12 * ring_dist_t), 0.0).astype(np.float32)
    w_sum = float(w_ring.sum())
    if w_sum <= 1e-6:
        return {
            "pixels": output,
            "measurements": {
                "donorApplied": 0,
                "donorShiftX": 0.0,
                "donorShiftY": 0.0,
                "donorRingMae": 255.0,
                "donorRingGradMae": 255.0,
                "donorConfidence": 0.0,
            },
        }

    # Pad image by `pad_s` on each side so masks close to crop edges still search shifts up to +-pad_s
    # (essential for periodic causal propagation when a mark spans most of a tight crop).
    pad_s = max(12, min(28, min(h, w) // 3))
    valid_img = np.pad(
        (~invalid_bool).astype(np.float64),
        ((pad_s, pad_s), (pad_s, pad_s)),
        mode="constant",
        constant_values=0.0,
    )
    # Valid weight sum at each shift placement (py, px) where shift is dy = py - (ty0 + pad_s), dx = px - (tx0 + pad_s).
    valid_w = _fft_correlate(valid_img, w_ring.astype(np.float64))
    min_valid_w = 0.25 * w_sum

    ssd = np.zeros_like(valid_w, dtype=np.float64)
    for feat, weight in ((high_f, 1.0), (low_f, 0.18)):
        for c in range(3):
            raw_c = feat[..., c].astype(np.float64)
            tpl_c = raw_c[ty0:ty1, tx0:tx1]
            img_c = np.pad(raw_c, ((pad_s, pad_s), (pad_s, pad_s)), mode="constant", constant_values=0.0) * valid_img
            wt = w_ring * tpl_c
            wt2 = w_ring * (tpl_c * tpl_c)
            term1 = _fft_correlate(img_c * img_c, w_ring)
            term2 = -2.0 * _fft_correlate(img_c, wt)
            term3 = _fft_correlate(valid_img, wt2)
            ssd += weight * np.maximum(0.0, term1 + term2 + term3)

    for raw_g in (gx_f, gy_f):
        g64 = raw_g.astype(np.float64)
        tpl_g = g64[ty0:ty1, tx0:tx1]
        img_g = np.pad(g64, ((pad_s, pad_s), (pad_s, pad_s)), mode="constant", constant_values=0.0) * valid_img
        ssd += 0.45 * np.maximum(
            0.0,
            _fft_correlate(img_g * img_g, w_ring)
            - 2.0 * _fft_correlate(img_g, w_ring * tpl_g)
            + _fft_correlate(valid_img, w_ring * (tpl_g * tpl_g)),
        )
    score_map = np.sqrt(np.maximum(0.0, ssd / np.maximum(1e-6, 3.0 * valid_w)))

    # Strict clean-donor validity: shifted mask footprint must sit entirely in-bounds and have ZERO overlap
    # with the target, transparency, or independently grounded marks.
    invalid_padded = np.pad(
        invalid_bool.astype(np.float32),
        ((pad_s, pad_s), (pad_s, pad_s)),
        mode="constant",
        constant_values=1.0,
    )
    mask_tpl = mask_bool[ty0:ty1, tx0:tx1].astype(np.float32)
    mask_overlap = _fft_correlate(invalid_padded, mask_tpl)

    origin_y = ty0 + pad_s
    origin_x = tx0 + pad_s
    valid_single = (mask_overlap < 0.25) & (valid_w >= min_valid_w)
    if 0 <= origin_y < valid_single.shape[0] and 0 <= origin_x < valid_single.shape[1]:
        valid_single[origin_y, origin_x] = False

    ring_rgb = rgb_f[ring_ys, ring_xs].astype(np.float64)
    ring_gx = gx_f[ring_ys, ring_xs].astype(np.float64)
    ring_gy = gy_f[ring_ys, ring_xs].astype(np.float64)
    def evaluate(dy, dx, weights=None):
        return _evaluate_shift_ring(rgb_f, gx_f, gy_f, ring_ys, ring_xs, ring_rgb, ring_gx, ring_gy,
                                    dy, dx, invalid_bool, weights, clean_taps=clean_taps)

    seam = _seam_weights(gx_f, gy_f, dist_out, ring_ys, ring_xs, ys_m, xs_m) if subpixel else None
    min_sep = max(_MIN_CANDIDATE_SEPARATION, min(mh, mw) // 4)

    s_gx = ndimage.uniform_filter(np.abs(gx_f), size=3)
    s_gy = ndimage.uniform_filter(np.abs(gy_f), size=3)
    clean_ring = (dist_out > 2.5) & (dist_out <= float(rw)) & visible
    if int(clean_ring.sum()) < _MIN_RING_PIXELS:
        clean_ring = ring_full
    surr_stats = (
        float(np.percentile(s_gx[clean_ring], 95)),
        float(np.percentile(s_gx[clean_ring], 99)),
        float(s_gx[clean_ring].mean()),
        float(np.percentile(s_gy[clean_ring], 95)),
        float(np.percentile(s_gy[clean_ring], 99)),
        float(s_gy[clean_ring].mean()),
    )

    # Step 1: Try exact single-shift clean donor candidates across distinct spatial basins.
    candidates = _find_top_shifts(score_map, valid_single, _TOP_CANDIDATES, min_sep)
    evaluated_cands: list[tuple[float, float, float, float, float, float, float]] = []

    for iy, ix, _ in candidates:
        dy0 = float(iy - origin_y)
        dx0 = float(ix - origin_x)
        m0 = evaluate(dy0, dx0)
        if m0[0] < 1e8:
            f_pen, d_pen = _donor_interior_penalty(s_gx, s_gy, surr_stats, ys_m, xs_m, dy0, dx0, m0[1])
            evaluated_cands.append((m0[0] + f_pen + d_pen, m0[0], m0[1], m0[2], dy0, dx0, f_pen))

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
            f_pen, d_pen = _donor_interior_penalty(s_gx, s_gy, surr_stats, ys_m, xs_m, r_dy, r_dx, r_m[1])
            refined_donors.append((r_m[0] + f_pen + d_pen, r_m[0], r_m[1], r_m[2], r_dy, r_dx, f_pen))
        refined_donors.sort(key=lambda item: item[0])

    # Step 2: Build padded crop around mask for harmonic illumination transfer.
    pad_crop = max(4, min(14, inner_rw))
    cy0, cy1 = max(0, my0 - pad_crop), min(h, my1 + pad_crop)
    cx0, cx1 = max(0, mx0 - pad_crop), min(w, mx1 + pad_crop)
    mask_crop = mask_bool[cy0:cy1, cx0:cx1]
    ring_crop = inner_ring[cy0:cy1, cx0:cx1]
    target_crop = rgb_f[cy0:cy1, cx0:cx1].astype(np.float64)
    excluded_crop = None if excluded is None else excluded[cy0:cy1, cx0:cx1]

    if refined_donors:
        best_rank_sc, best_sc, rgb_mae, grad_mae, dy_star, dx_star, best_foreign = refined_donors[0]
        # On strongly 1D-ribbed/slatted surfaces without an exact single-shift copy, direct
        # phase-locked continuation avoids perspective drift, softening, and copying nearby fixtures.
        if require_verified and (rgb_mae > 3.0 or best_foreign > 1.0):
            aniso_res = _try_anisotropic_continuation(
                rgba, rgb_f, luma, s_gx, s_gy, surr_stats, mask_bool, invalid_bool, excluded,
                inner_ring, my0, my1, mx0, mx1, inner_rw,
            )
            if aniso_res is not None:
                return aniso_res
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
        crop_ys, crop_xs = np.mgrid[cy0:cy1, cx0:cx1]
        shifts = [(dy, dx) for _, _, _, _, dy, dx, _ in peers] if len(peers) >= 3 else [(dy_star, dx_star)]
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

        used_consensus = 1
        if len(peers) >= 3:
            aligned_stack = []
            for d_dy, d_dx in shifts:
                d_crop = sample_crop(d_dy, d_dx)
                if np.any(ring_crop_bool):
                    off = np.clip(np.median(target_crop[ring_crop_bool] - d_crop[ring_crop_bool], axis=0), -42.0, 42.0)
                    d_crop = np.clip(d_crop + off[None, None, :], 0.0, 255.0)
                aligned_stack.append(d_crop)
            med_crop = np.median(np.stack(aligned_stack, axis=0), axis=0)
            single_crop = aligned_stack[0]
            # Keep the sharpest single clean peer if median averaging attenuates high-frequency detail.
            if float(np.std(med_crop[mask_crop])) < 0.90 * float(np.std(single_crop[mask_crop])):
                donor_crop = sample_crop(dy_star, dx_star)
            else:
                donor_crop = med_crop
                used_consensus = len(peers)
        else:
            donor_crop = sample_crop(dy_star, dx_star)

        accepted = rgb_mae <= _MAX_ACCEPT_RING_MAE and grad_mae <= _MAX_ACCEPT_RING_GRAD and best_foreign < 6.0
        if enable_rectification and require_verified and (not accepted or rgb_mae > 4.5 or grad_mae > 4.0):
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
        if accepted or not require_verified:
            blended_crop = _harmonic_illumination_transfer(
                target_crop, donor_crop, mask_crop, ring_crop, preserve_edges=align_seam,
                boundary_valid=clean_crop,
            )
            patched_u8 = np.clip(np.rint(blended_crop), 0, 255).astype(np.uint8)
            output[cy0:cy1, cx0:cx1, :3][mask_crop] = patched_u8[mask_crop]
            _donor_exposed_surface(rgba[cy0:cy1, cx0:cx1], mask_crop, output[cy0:cy1, cx0:cx1], excluded_crop)
        applied = 1 if (accepted or not require_verified) else 0
        return {
            "pixels": output,
            "measurements": {
                "donorApplied": applied,
                "donorVerified": 1 if accepted else 0,
                "donorConsensusCount": used_consensus,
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
    valid_periodic = (dist_shift >= 4.0) & (valid_w >= min_valid_w)
    p_cands = _find_top_shifts(score_map, valid_periodic, _TOP_CANDIDATES, _MIN_CANDIDATE_SEPARATION)
    best_p_shift: tuple[int, int] | None = None
    best_p_metrics = (1e9, 1e9, 1e9)
    for iy, ix, _ in p_cands:
        dy_p = iy - origin_y
        dx_p = ix - origin_x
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
        if ring_verified or not require_verified:
            mask_indices = ys_m * w + xs_m
            forward = _periodic_origins(invalid_bool, mask_indices, ys_m, xs_m, dy_p, dx_p, excluded)
            backward = _periodic_origins(invalid_bool, mask_indices, ys_m, xs_m, -dy_p, -dx_p, excluded)
            verified = ring_verified and _periodic_phase_agrees(rgb_f, invalid_bool, forward, backward, dy_p, dx_p)
            if verified or (not require_verified and np.all((forward >= 0) | (backward >= 0))):
                # Keep the nearest original seed, preferring the forward ray on equal distances.
                use_forward = (forward >= 0) & ((backward < 0) | (
                    np.abs(forward - mask_indices) <= np.abs(backward - mask_indices)))
                origins = np.where(use_forward, forward, backward)
                applied = True
        if enable_rectification and require_verified and (not verified or rgb_mae > 4.5 or grad_mae > 4.0):
            base_score = (rgb_mae + 0.70 * grad_mae) if verified else 1e9
            base_inner = _inner_ring_mae(rgb_f, invalid_bool, inner_ring, float(dy_p), float(dx_p), clean_taps) if verified else 1e9
            rect = _try_rectified_donor(
                rgba, rgb_f, feature_rgb, gx_f, gy_f, mask_bool, visible, invalid_bool, excluded,
                ring_ys, ring_xs, ring_rgb, ring_gx, ring_gy, inner_ring,
                my0, my1, mx0, mx1, inner_rw, verified, base_score, base_inner,
            )
            if rect is not None:
                return rect
        if applied:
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
        "pixels": output,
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
