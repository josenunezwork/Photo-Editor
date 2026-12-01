"""donor_inpaint: same-photo translational donor patching with harmonic illumination transfer.

Reconstructs occluded periodic or repeated surfaces (perforated grilles, stamped louvers,
ribbed panels, tiled walls, slatted doors, brushed textures) by locating an intact clean
donor patch elsewhere in the same photo via FFT-accelerated masked structure matching,
refining sub-pixel phase alignment, and transferring smooth illumination across the mask
via a screened harmonic solve so seams stay continuous without blurring high-frequency detail.
"""
from __future__ import annotations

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


def donor_inpaint(
    source: np.ndarray,
    mask: np.ndarray,
    *,
    ring_width: int | None = None,
    subpixel: bool = True,
    require_verified: bool = True,
    donor_exclusion: np.ndarray | None = None,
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

    # Step 1: Try exact single-shift clean donor candidates across distinct spatial basins.
    candidates = _find_top_shifts(score_map, valid_single, _TOP_CANDIDATES, min_sep)
    evaluated_cands: list[tuple[float, float, float, float, float]] = []  # (score, rgb_mae, grad_mae, dy, dx)

    for iy, ix, _ in candidates:
        dy0 = float(iy - origin_y)
        dx0 = float(ix - origin_x)
        m0 = evaluate(dy0, dx0)
        if m0[0] < 1e8:
            evaluated_cands.append((m0[0], m0[1], m0[2], dy0, dx0))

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
    refined_donors: list[tuple[float, float, float, float, float]] = []
    if evaluated_cands:
        top_score = evaluated_cands[0][0]
        for sc, rm, gm, dy0, dx0 in evaluated_cands[:6]:
            if sc > top_score * _CONSENSUS_SCORE_RATIO and len(refined_donors) >= 1:
                break
            r_dy, r_dx, r_m = _refine_one(dy0, dx0, (sc, rm, gm))
            refined_donors.append((r_m[0], r_m[1], r_m[2], r_dy, r_dx))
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
        best_sc, rgb_mae, grad_mae, dy_star, dx_star = refined_donors[0]
        # Keep only consensus peers within _CONSENSUS_SCORE_RATIO of the best donor.
        peers = [
            d for d in refined_donors
            if d[0] <= best_sc * _CONSENSUS_SCORE_RATIO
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
        shifts = [(dy, dx) for _, _, _, dy, dx in peers] if len(peers) >= 3 else [(dy_star, dx_star)]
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

        accepted = rgb_mae <= _MAX_ACCEPT_RING_MAE and grad_mae <= _MAX_ACCEPT_RING_GRAD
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
                "donorConsensusCount": len(peers) if len(peers) >= 3 else 1,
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
