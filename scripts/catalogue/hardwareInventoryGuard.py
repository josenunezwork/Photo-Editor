"""Periodic door-lattice and donor-clone hardware inventory guard for catalogue cohorts."""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import numpy as np
from scipy import ndimage as ndi

from cohortHardwareRecovery import (
    HardwareIsland,
    PhotoOpacityFit,
    _ensure_bool_mask,
    _ensure_rgba,
    _ink_chroma_unit,
    _nearest_clean_substrate,
    _linear_to_srgb,
    _rgb_gradients,
    _srgb_to_linear,
    compute_ink_nullspace_gradient,
    detect_through_ink_hardware_islands,
    recover_through_ink_hardware,
    safe_development_path,
)

__all__ = [
    "DuplicateHardwareMatch",
    "HardwareInventoryReport",
    "PeriodicLattice",
    "audit_hardware_inventory",
    "detect_clean_hardware_centroids",
    "detect_duplicated_donor_hardware",
    "fit_periodic_hardware_lattice",
    "repair_hardware_inventory",
    "safe_development_path",
]


@dataclass(frozen=True)
class PeriodicLattice:
    fitted: bool
    origin: tuple[float, float]
    dx_col: float
    dy_row: float
    residual_px: float
    matched_detections: int
    expected_sites: tuple[tuple[float, float], ...]
    missing_sites: tuple[tuple[float, float], ...]
    extra_sites: tuple[tuple[float, float], ...]


@dataclass(frozen=True)
class DuplicateHardwareMatch:
    bbox: tuple[int, int, int, int]
    mask: np.ndarray
    donor_bbox: tuple[int, int, int, int]
    offset: tuple[int, int]
    ncc: float
    source_energy: float
    draft_energy: float
    area: int


@dataclass(frozen=True)
class HardwareInventoryReport:
    admitted: bool
    opacity_fit: PhotoOpacityFit
    lattice: PeriodicLattice
    erased_islands: tuple[HardwareIsland, ...]
    intact_islands: tuple[HardwareIsland, ...]
    duplicated_matches: tuple[DuplicateHardwareMatch, ...]
    stats: dict


def _luma(rgba: np.ndarray) -> np.ndarray:
    rgb = rgba[..., :3].astype(np.float32)
    return 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]


def _detect_luma_centroids(
    luma: np.ndarray,
    allowed: np.ndarray,
    *,
    min_area: int = 16,
    max_area: int = 2400,
) -> tuple[tuple[float, float], ...]:
    if not np.any(allowed):
        return ()
    local_bg = ndi.gaussian_filter(luma, sigma=6.0)
    contrast = np.abs(luma - local_bg)
    sigma = max(3.0, float(np.percentile(contrast[allowed], 60)))
    peaks = allowed & (contrast >= max(16.0, 4.5 * sigma))
    closed = ndi.binary_closing(peaks, structure=np.ones((3, 3), dtype=bool)) & allowed
    labelled, count = ndi.label(closed)
    centroids: list[tuple[float, float]] = []
    for label_id, box in enumerate(ndi.find_objects(labelled, count), 1):
        ys, xs = np.where(labelled[box] == label_id)
        area = int(ys.size)
        if not (min_area <= area <= max_area):
            continue
        h = int(ys.max() - ys.min()) + 1
        w = int(xs.max() - xs.min()) + 1
        if max(w, h) > 85 or max(w / max(h, 1), h / max(w, 1)) > 5.0:
            continue
        centroids.append((float(xs.mean()) + box[1].start, float(ys.mean()) + box[0].start))
    centroids.sort(key=lambda pt: (round(pt[1], 1), round(pt[0], 1)))
    return tuple(centroids)


def detect_clean_hardware_centroids(
    image_rgba: np.ndarray,
    excluded_mask: np.ndarray | None = None,
    *,
    min_area: int = 16,
    max_area: int = 2400,
) -> tuple[tuple[float, float], ...]:
    """Detect compact high-contrast hardware features (locks, rivets, number plates) outside excluded_mask."""
    img = _ensure_rgba(image_rgba, "image_rgba")
    shape = img.shape[:2]
    excl = _ensure_bool_mask(excluded_mask, shape, False)
    allowed = ~excl & (img[..., 3] == 255)
    return _detect_luma_centroids(_luma(img), allowed, min_area=min_area, max_area=max_area)


def _fundamental_pitch(diffs: np.ndarray, min_pitch: float = 14.0, tol: float = 4.0) -> float:
    valid = diffs[diffs >= min_pitch]
    if valid.size == 0:
        return 0.0
    valid = np.sort(valid)
    best_pitch = 0.0
    best_score = -1.0
    # Try candidate fundamental pitches from smallest cluster upward; prefer pitch explaining most diffs as integer multiples.
    visited: list[float] = []
    for cand in valid:
        if any(abs(cand - prev) <= tol for prev in visited):
            continue
        cluster = valid[np.abs(valid - cand) <= tol]
        pitch = float(np.median(cluster))
        visited.append(pitch)
        ratios = valid / pitch
        nearest = np.maximum(1.0, np.rint(ratios))
        err = np.abs(valid - nearest * pitch)
        inliers = int(np.count_nonzero(err <= tol))
        # Favor fundamental spacing over 2x/3x harmonics by rewarding direct step-1 matches.
        direct = int(np.count_nonzero(np.abs(valid - pitch) <= tol))
        score = inliers + 0.5 * direct - 0.002 * pitch
        if score > best_score and direct >= 1:
            best_score = score
            best_pitch = pitch
    return best_pitch


def fit_periodic_hardware_lattice(
    centroids: tuple[tuple[float, float], ...] | list[tuple[float, float]],
    *,
    authorized_mask: np.ndarray | None = None,
    candidate_centroids: tuple[tuple[float, float], ...] | list[tuple[float, float]] = (),
    max_residual_px: float = 3.0,
    min_detections: int = 3,
) -> PeriodicLattice:
    """
    Fit a regular 1D or 2D door-grid lattice (origin, dx_col, dy_row) to clean hardware detections.
    Activates strictly when >= min_detections (3) fit with residual < max_residual_px (3.0 px).
    """
    empty = PeriodicLattice(
        fitted=False, origin=(0.0, 0.0), dx_col=0.0, dy_row=0.0,
        residual_px=float("inf"), matched_detections=0,
        expected_sites=(), missing_sites=(), extra_sites=(),
    )
    pts = np.asarray(centroids, dtype=np.float64)
    if pts.ndim != 2 or pts.shape[0] < min_detections or pts.shape[1] != 2:
        return empty

    n = pts.shape[0]
    dx_list: list[float] = []
    dy_list: list[float] = []
    for i in range(n):
        for j in range(i + 1, n):
            dx = abs(float(pts[j, 0] - pts[i, 0]))
            dy = abs(float(pts[j, 1] - pts[i, 1]))
            if dy <= 6.0 and dx >= 20.0:
                dx_list.append(dx)
            if dx <= 6.0 and dy >= 20.0:
                dy_list.append(dy)

    dx_col = _fundamental_pitch(np.asarray(dx_list, dtype=np.float64), min_pitch=20.0) if dx_list else 0.0
    dy_row = _fundamental_pitch(np.asarray(dy_list, dtype=np.float64), min_pitch=20.0) if dy_list else 0.0
    if dx_col <= 0.0 and dy_row <= 0.0:
        return empty

    # Evaluate each point as anchor origin to robustly assign integer (col, row) coordinates.
    best: tuple[int, float, tuple[float, float], np.ndarray, np.ndarray, np.ndarray] | None = None
    for idx in range(n):
        ox0, oy0 = float(pts[idx, 0]), float(pts[idx, 1])
        cols = np.rint((pts[:, 0] - ox0) / dx_col) if dx_col > 0.0 else np.zeros(n)
        rows = np.rint((pts[:, 1] - oy0) / dy_row) if dy_row > 0.0 else np.zeros(n)
        ox = float(np.median(pts[:, 0] - cols * dx_col))
        oy = float(np.median(pts[:, 1] - rows * dy_row))
        pred_x = ox + cols * dx_col
        pred_y = oy + rows * dy_row
        dists = np.hypot(pts[:, 0] - pred_x, pts[:, 1] - pred_y)
        inliers = dists <= max_residual_px
        count = int(np.count_nonzero(inliers))
        if count < min_detections:
            continue
        # Refine origin on inliers.
        ox = float(np.mean(pts[inliers, 0] - cols[inliers] * dx_col))
        oy = float(np.mean(pts[inliers, 1] - rows[inliers] * dy_row))
        dists = np.hypot(pts[:, 0] - (ox + cols * dx_col), pts[:, 1] - (oy + rows * dy_row))
        inliers = dists <= max_residual_px
        count = int(np.count_nonzero(inliers))
        rms = float(np.sqrt(np.mean(dists[inliers] ** 2))) if count else float("inf")
        if best is None or count > best[0] or (count == best[0] and rms < best[1]):
            best = (count, rms, (ox, oy), cols, rows, inliers)

    if best is None:
        return empty
    matched, rms, (ox, oy), cols, rows, inliers = best
    if matched < min_detections or rms >= max_residual_px or (matched / n) < 0.60:
        return empty

    c_min, c_max = int(cols[inliers].min()), int(cols[inliers].max())
    r_min, r_max = int(rows[inliers].min()), int(rows[inliers].max())
    expected_sites: list[tuple[float, float]] = []
    missing_sites: list[tuple[float, float]] = []
    all_observed = np.vstack([pts, np.asarray(candidate_centroids, dtype=np.float64)]) if candidate_centroids else pts
    match_tol = max(6.0, 2.5 * max_residual_px)

    auth = None if authorized_mask is None else _ensure_bool_mask(authorized_mask, authorized_mask.shape, True)
    for r in range(r_min, r_max + 1):
        for c in range(c_min, c_max + 1):
            sx = ox + c * dx_col
            sy = oy + r * dy_row
            expected_sites.append((sx, sy))
            if auth is not None:
                iy, ix = int(round(sy)), int(round(sx))
                if not (0 <= iy < auth.shape[0] and 0 <= ix < auth.shape[1] and auth[iy, ix]):
                    continue
            nearest = float(np.min(np.hypot(all_observed[:, 0] - sx, all_observed[:, 1] - sy)))
            if nearest > match_tol:
                missing_sites.append((sx, sy))

    extra_sites: list[tuple[float, float]] = []
    for cx, cy in candidate_centroids:
        nearest_expected = min((np.hypot(cx - sx, cy - sy) for sx, sy in expected_sites), default=float("inf"))
        if nearest_expected > match_tol:
            extra_sites.append((float(cx), float(cy)))

    return PeriodicLattice(
        fitted=True,
        origin=(ox, oy),
        dx_col=dx_col,
        dy_row=dy_row,
        residual_px=rms,
        matched_detections=matched,
        expected_sites=tuple(expected_sites),
        missing_sites=tuple(missing_sites),
        extra_sites=tuple(extra_sites),
    )


def _fft_zncc_best_match(
    image: np.ndarray,
    template: np.ndarray,
    exclude_bbox: tuple[int, int, int, int],
    image_fft=None,
) -> tuple[float, tuple[int, int, int, int]]:
    """Compute exact 2D zero-mean normalized cross-correlation excluding self-overlap."""
    img = image.astype(np.float64)
    tpl = template.astype(np.float64)
    h, w = img.shape
    th, tw = tpl.shape
    if th < 3 or tw < 3 or th >= h or tw >= w:
        return 0.0, exclude_bbox

    tpl_zero = tpl - tpl.mean()
    tpl_energy = float(np.sum(tpl_zero * tpl_zero))
    if tpl_energy < 1e-4 or float(tpl.std()) < 5.0:
        return 0.0, exclude_bbox

    out_h = h - th + 1
    out_w = w - tw + 1
    fft_h = 1 << int(np.ceil(np.log2(h + th)))
    fft_w = 1 << int(np.ceil(np.log2(w + tw)))
    # Cross-correlation = convolution with flipped template.
    spectrum = image_fft((fft_h, fft_w), False) if image_fft else np.fft.rfft2(img, s=(fft_h, fft_w))
    corr_full = np.fft.irfft2(
        spectrum * np.fft.rfft2(tpl_zero[::-1, ::-1], s=(fft_h, fft_w)),
        s=(fft_h, fft_w),
    )
    corr = corr_full[th - 1 : th - 1 + out_h, tw - 1 : tw - 1 + out_w]

    # Exact sliding window sum and squared sum via 2D integral images.
    p_sum = np.pad(img, ((1, 0), (1, 0))).cumsum(axis=0).cumsum(axis=1)
    p_sq = np.pad(img * img, ((1, 0), (1, 0))).cumsum(axis=0).cumsum(axis=1)
    win_sum = p_sum[th:, tw:] - p_sum[:-th, tw:] - p_sum[th:, :-tw] + p_sum[:-th, :-tw]
    win_sq = p_sq[th:, tw:] - p_sq[:-th, tw:] - p_sq[th:, :-tw] + p_sq[:-th, :-tw]
    area = float(th * tw)
    win_var = np.maximum(win_sq - (win_sum * win_sum) / area, 0.0)
    denom = np.sqrt(win_var * tpl_energy)
    # Match the template contrast floor on the donor side. Normalizing a near-flat
    # panel amplifies roundoff and sensor noise into a false hardware match.
    ncc_map = np.divide(corr, denom, out=np.zeros_like(corr), where=win_var >= 25.0 * area)
    np.clip(ncc_map, -1.0, 1.0, out=ncc_map)

    ex0, ey0, ex1, ey1 = exclude_bbox
    margin_x = max(6, tw // 2)
    margin_y = max(6, th // 2)
    y_lo = max(0, ey0 - margin_y)
    y_hi = min(out_h, ey1 + margin_y - th + 1)
    x_lo = max(0, ex0 - margin_x)
    x_hi = min(out_w, ex1 + margin_x - tw + 1)
    if y_lo < y_hi and x_lo < x_hi:
        ncc_map[y_lo:y_hi, x_lo:x_hi] = -1.0

    flat_idx = int(np.argmax(ncc_map))
    best_y, best_x = divmod(flat_idx, out_w)
    best_ncc = float(ncc_map[best_y, best_x])
    return best_ncc, (best_x, best_y, best_x + tw, best_y + th)


def _fft_masked_zncc_best_match(
    image: np.ndarray,
    template: np.ndarray,
    weight_mask: np.ndarray,
    exclude_bbox: tuple[int, int, int, int],
    image_fft=None,
) -> tuple[float, tuple[int, int, int, int]]:
    """Compute exact 2D masked zero-mean normalized cross-correlation excluding self-overlap."""
    img = image.astype(np.float64)
    tpl = template.astype(np.float64)
    w_mask = weight_mask.astype(np.float64)
    h, w = img.shape
    th, tw = tpl.shape
    w_sum = float(w_mask.sum())
    if th < 3 or tw < 3 or th >= h or tw >= w or w_sum < 12.0:
        return 0.0, exclude_bbox

    tpl_mean = float(np.sum(w_mask * tpl) / w_sum)
    tpl_zero = w_mask * (tpl - tpl_mean)
    tpl_energy = float(np.sum(tpl_zero * tpl_zero))
    if tpl_energy < 1e-4 or float(np.sqrt(tpl_energy / w_sum)) < 5.0:
        return 0.0, exclude_bbox

    out_h = h - th + 1
    out_w = w - tw + 1
    fft_h = 1 << int(np.ceil(np.log2(h + th)))
    fft_w = 1 << int(np.ceil(np.log2(w + tw)))
    f_img = image_fft((fft_h, fft_w), False) if image_fft else np.fft.rfft2(img, s=(fft_h, fft_w))
    f_img_sq = image_fft((fft_h, fft_w), True) if image_fft else np.fft.rfft2(img * img, s=(fft_h, fft_w))
    f_w = np.fft.rfft2(w_mask[::-1, ::-1], s=(fft_h, fft_w))

    corr_full = np.fft.irfft2(f_img * np.fft.rfft2(tpl_zero[::-1, ::-1], s=(fft_h, fft_w)), s=(fft_h, fft_w))
    s1_full = np.fft.irfft2(f_img * f_w, s=(fft_h, fft_w))
    s2_full = np.fft.irfft2(f_img_sq * f_w, s=(fft_h, fft_w))

    corr = corr_full[th - 1 : th - 1 + out_h, tw - 1 : tw - 1 + out_w]
    s1 = s1_full[th - 1 : th - 1 + out_h, tw - 1 : tw - 1 + out_w]
    s2 = s2_full[th - 1 : th - 1 + out_h, tw - 1 : tw - 1 + out_w]
    win_var = np.maximum(s2 - (s1 * s1) / w_sum, 0.0)
    denom = np.sqrt(win_var * tpl_energy)
    ncc_map = np.divide(corr, denom, out=np.zeros_like(corr), where=win_var >= 25.0 * w_sum)
    np.clip(ncc_map, -1.0, 1.0, out=ncc_map)

    ex0, ey0, ex1, ey1 = exclude_bbox
    margin_x = max(6, tw // 2)
    margin_y = max(6, th // 2)
    y_lo = max(0, ey0 - margin_y)
    y_hi = min(out_h, ey1 + margin_y - th + 1)
    x_lo = max(0, ex0 - margin_x)
    x_hi = min(out_w, ex1 + margin_x - tw + 1)
    if y_lo < y_hi and x_lo < x_hi:
        ncc_map[y_lo:y_hi, x_lo:x_hi] = -1.0

    flat_idx = int(np.argmax(ncc_map))
    best_y, best_x = divmod(flat_idx, out_w)
    best_ncc = float(ncc_map[best_y, best_x])
    return best_ncc, (best_x, best_y, best_x + tw, best_y + th)


def detect_duplicated_donor_hardware(
    source_rgba: np.ndarray,
    draft_rgba: np.ndarray,
    authorized_mask: np.ndarray,
    *,
    ink_rgb: tuple[float, float, float] | np.ndarray,
    glyph_cover: np.ndarray | None = None,
    overlay_mask: np.ndarray | None = None,
    cohort_opacity: float = 0.64,
    shadow_cover: np.ndarray | None = None,
    shadow_rgb: tuple[float, float, float] = (0.0, 0.0, 0.0),
    protected_mask: np.ndarray | None = None,
    ncc_threshold: float = 0.78,
    inverted_rgb: np.ndarray | None = None,
    nullspace_snr: np.ndarray | None = None,
    unsupported_centroids: list[tuple[float, float]] | None = None,
    whole_context: dict | None = None,
) -> tuple[DuplicateHardwareMatch, ...]:
    """
    Detect donor-cloned hardware stamps (e.g., duplicate 2P plate) introduced inside
    authorized_mask that had absent source structure and match an existing plate with NCC >= ncc_threshold.
    """
    src = _ensure_rgba(source_rgba, "source_rgba")
    drf = _ensure_rgba(draft_rgba, "draft_rgba")
    shape = src.shape[:2]
    auth = _ensure_bool_mask(authorized_mask, shape, True)
    prot = _ensure_bool_mask(protected_mask, shape, False)
    writable = auth & ~prot & (src[..., 3] == 255) & (drf[..., 3] == 255)
    if not np.any(writable):
        return ()

    if inverted_rgb is None:
        _, inverted_rgb, _ = detect_through_ink_hardware_islands(
            src, drf, auth, ink_rgb=ink_rgb, glyph_cover=glyph_cover,
            overlay_mask=overlay_mask, cohort_opacity=cohort_opacity,
            shadow_cover=shadow_cover, shadow_rgb=shadow_rgb, protected_mask=prot,
        )

    gx_inv, gy_inv = _rgb_gradients(inverted_rgb)
    gx_drf, gy_drf = _rgb_gradients(drf[..., :3])
    g_inv = np.sqrt(np.sum(gx_inv * gx_inv + gy_inv * gy_inv, axis=-1))
    g_drf = np.sqrt(np.sum(gx_drf * gx_drf + gy_drf * gy_drf, axis=-1))
    gx_del = gx_drf - gx_inv
    gy_del = gy_drf - gy_inv
    g_delta = np.sqrt(np.sum(gx_del * gx_del + gy_del * gy_del, axis=-1))
    drf_more_than_inv = np.sum((gx_drf + gx_inv) * gx_del + (gy_drf + gy_inv) * gy_del, axis=-1) > 0.0
    diff_rgb = np.mean(np.abs(drf[..., :3].astype(np.float32) - inverted_rgb), axis=-1)

    sigma_grad = max(2.2, float(np.percentile(g_drf[writable], 25)))
    introduced = (
        writable
        & (g_drf >= max(11.0, 3.0 * sigma_grad))
        & (g_delta >= max(11.0, 2.8 * sigma_grad))
        & (diff_rgb >= 10.0)
        & drf_more_than_inv
    )
    if int(introduced.sum()) < 8:
        return ()

    closed = ndi.binary_closing(introduced, structure=np.ones((5, 5), dtype=bool)) & writable
    labelled, count = ndi.label(closed)

    luma_drf = _luma(drf)
    luma_inv = 0.299 * inverted_rgb[..., 0] + 0.587 * inverted_rgb[..., 1] + 0.114 * inverted_rgb[..., 2]
    delta_luma = luma_drf - luma_inv
    hp_drf = luma_drf - ndi.gaussian_filter(luma_drf, sigma=5.0)
    image_planes = (luma_drf, hp_drf, ndi.sobel(luma_drf, axis=1) / 4.0, ndi.sobel(luma_drf, axis=0) / 4.0)

    @lru_cache(maxsize=6)
    def spectrum(index, grid, square):
        image = image_planes[index].astype(np.float64)
        return np.fft.rfft2(image * image if square else image, s=grid)

    ctx_planes = None
    ctx_spectrum = None
    if whole_context is not None:
        ctx_luma = whole_context["drf_luma"].astype(np.float32)
        ctx_hp = ctx_luma - ndi.gaussian_filter(ctx_luma, sigma=5.0)
        ctx_planes = (ctx_luma, ctx_hp)

        @lru_cache(maxsize=4)
        def _ctx_spec(index, grid, square):
            image = ctx_planes[index].astype(np.float64)
            return np.fft.rfft2(image * image if square else image, s=grid)

        ctx_spectrum = _ctx_spec

    h, w = shape
    matches: list[DuplicateHardwareMatch] = []

    for label_id, region in enumerate(ndi.find_objects(labelled, count), 1):
        if np.count_nonzero(labelled[region] == label_id) < 12:
            continue
        comp = labelled == label_id
        tight = ndi.binary_dilation(comp, iterations=1) & writable & ((diff_rgb >= 4.0) | comp)
        ys, xs = np.where(tight)
        if ys.size < 12:
            continue
        y0, y1 = int(ys.min()), int(ys.max()) + 1
        x0, x1 = int(xs.min()), int(xs.max()) + 1
        if (y1 - y0) < 4 or (x1 - x0) < 4:
            continue

        src_e = float(np.mean(g_inv[tight]))
        drf_e = float(np.mean(g_drf[tight]))
        del_e = float(np.mean(g_delta[tight]))
        dot_g = float(np.sum(gx_inv[tight] * gx_drf[tight] + gy_inv[tight] * gy_drf[tight]))
        dir_drf = dot_g / max(float(np.sum(gx_drf[tight] ** 2 + gy_drf[tight] ** 2)), 1e-6)
        # Existing source rails and hardware edges can shift slightly or sharpen by a few percent;
        # require genuinely introduced structure that is not already aligned with the unmixed source.
        if del_e < 12.0 or drf_e <= 1.12 * src_e or dir_drf >= 0.65:
            continue

        height, width = y1 - y0, x1 - x0
        compact = max(height, width) <= 85 and max(height / width, width / height) <= 8
        if nullspace_snr is not None and not compact:
            # Long connected rails and enclosure silhouettes are not hardware stamps.
            continue

        py0, py1 = max(0, y0 - 1), min(h, y1 + 1)
        px0, px1 = max(0, x0 - 1), min(w, x1 + 1)
        box = (px0, py0, px1, py1)
        def fft_for(index):
            return lambda grid, square: spectrum(index, grid, square)

        ncc_luma, donor_luma = _fft_zncc_best_match(luma_drf, luma_drf[py0:py1, px0:px1], box, fft_for(0))
        ncc_hp, donor_hp = _fft_zncc_best_match(hp_drf, hp_drf[py0:py1, px0:px1], box, fft_for(1))
        # Correlate the background-free introduced stamp delta masked strictly to stroke pixels + 1 px rim.
        delta_crop = delta_luma[py0:py1, px0:px1]
        active_strokes = np.abs(delta_crop) >= 8.0
        stroke_w = ndi.binary_dilation(active_strokes, iterations=1).astype(np.float64)
        ncc_masked_hp, donor_masked_hp = _fft_masked_zncc_best_match(hp_drf, delta_crop, stroke_w, box, fft_for(1))
        ncc_masked_luma, donor_masked_luma = _fft_masked_zncc_best_match(luma_drf, delta_crop, stroke_w, box, fft_for(0))
        # Also correlate template gradient magnitude (invariant to smooth background shading differences).
        gx_d = ndi.sobel(delta_crop, axis=1) / 4.0
        gy_d = ndi.sobel(delta_crop, axis=0) / 4.0
        ncc_gx, donor_gx = _fft_masked_zncc_best_match(
            image_planes[2], gx_d, stroke_w, box, fft_for(2),
        )
        ncc_gy, donor_gy = _fft_masked_zncc_best_match(
            image_planes[3], gy_d, stroke_w, box, fft_for(3),
        )
        ncc_grad = 0.5 * (ncc_gx + ncc_gy) if donor_gx == donor_gy else min(ncc_gx, ncc_gy)
        best_ncc, donor_bbox = max(
            (
                (ncc_luma, donor_luma),
                (ncc_hp, donor_hp),
                (ncc_masked_hp, donor_masked_hp),
                (ncc_masked_luma, donor_masked_luma),
                (ncc_grad, donor_gx),
            ),
            key=lambda item: item[0],
        )

        if best_ncc < ncc_threshold and whole_context is not None and ctx_planes is not None and ctx_spectrum is not None:
            # Search the downsampled whole-image context so donor stamps copied from outside a
            # high-resolution ROI are still caught within bounded FFT memory.
            ctx_h, ctx_w = ctx_planes[0].shape
            sx = ctx_w / float(whole_context["full_width"])
            sy = ctx_h / float(whole_context["full_height"])
            roi_sx = whole_context["roi_width"] / float(w)
            roi_sy = whole_context["roi_height"] / float(h)
            cx0 = max(0, int(np.floor((whole_context["roi_x"] + px0 * roi_sx) * sx)))
            cy0 = max(0, int(np.floor((whole_context["roi_y"] + py0 * roi_sy) * sy)))
            cx1 = min(ctx_w, int(np.ceil((whole_context["roi_x"] + px1 * roi_sx) * sx)))
            cy1 = min(ctx_h, int(np.ceil((whole_context["roi_y"] + py1 * roi_sy) * sy)))
            if (cy1 - cy0) >= 3 and (cx1 - cx0) >= 3:
                cbox = (cx0, cy0, cx1, cy1)
                def ctx_fft_for(index):
                    return lambda grid, square: ctx_spectrum(index, grid, square)
                cncc_luma, cdonor_luma = _fft_zncc_best_match(ctx_planes[0], ctx_planes[0][cy0:cy1, cx0:cx1], cbox, ctx_fft_for(0))
                cncc_hp, cdonor_hp = _fft_zncc_best_match(ctx_planes[1], ctx_planes[1][cy0:cy1, cx0:cx1], cbox, ctx_fft_for(1))
                ctx_best, ctx_donor = max(((cncc_luma, cdonor_luma), (cncc_hp, cdonor_hp)), key=lambda item: item[0])
                if ctx_best > best_ncc:
                    best_ncc = ctx_best
                    donor_bbox = (
                        int(round((ctx_donor[0] / sx - whole_context["roi_x"]) / roi_sx)),
                        int(round((ctx_donor[1] / sy - whole_context["roi_y"]) / roi_sy)),
                        int(round((ctx_donor[2] / sx - whole_context["roi_x"]) / roi_sx)),
                        int(round((ctx_donor[3] / sy - whole_context["roi_y"]) / roi_sy)),
                    )

        if best_ncc >= ncc_threshold:
            offset = (px0 - donor_bbox[0], py0 - donor_bbox[1])
            matches.append(DuplicateHardwareMatch(
                bbox=(x0, y0, x1, y1),
                mask=tight,
                donor_bbox=donor_bbox,
                offset=offset,
                ncc=best_ncc,
                source_energy=src_e,
                draft_energy=drf_e,
                area=int(ys.size),
            ))
        elif nullspace_snr is not None and unsupported_centroids is not None:
            snr_samples = nullspace_snr[tight & introduced]
            flat_source = snr_samples.size > 0 and float(np.percentile(snr_samples, 90)) < 2.0
            # Detect compact 2D hardware invented in place of faint source features (e.g. a handle over rivets).
            luma_crop = luma_drf[y0:y1, x0:x1]
            lx = ndi.sobel(luma_crop, axis=1) / 4.0
            ly = ndi.sobel(luma_crop, axis=0) / 4.0
            local_mask = tight[y0:y1, x0:x1]
            jxx = float(np.sum(lx[local_mask] ** 2))
            jyy = float(np.sum(ly[local_mask] ** 2))
            jxy = float(np.sum(lx[local_mask] * ly[local_mask]))
            tr = jxx + jyy
            disc = float(np.sqrt(max(0.0, (jxx - jyy) ** 2 + 4.0 * jxy * jxy)))
            isotropy = 0.5 * (tr - disc) / max(0.5 * (tr + disc), 1e-6)
            replaced_with_2d = (
                drf_e >= 1.8 * src_e
                and dir_drf < 0.25
                and float(np.mean(diff_rgb[tight])) >= 20.0
                and isotropy >= 0.20
            )
            if flat_source or replaced_with_2d:
                unsupported_centroids.append((float(xs.mean()), float(ys.mean())))

    return tuple(matches)


def audit_hardware_inventory(
    source_rgba: np.ndarray,
    draft_rgba: np.ndarray,
    authorized_mask: np.ndarray,
    *,
    ink_rgb: tuple[float, float, float] | np.ndarray,
    glyph_cover: np.ndarray | None = None,
    overlay_mask: np.ndarray | None = None,
    cohort_opacity: float = 0.64,
    shadow_cover: np.ndarray | None = None,
    shadow_rgb: tuple[float, float, float] = (0.0, 0.0, 0.0),
    protected_mask: np.ndarray | None = None,
    clean_centroids: tuple[tuple[float, float], ...] | list[tuple[float, float]] | None = None,
    ncc_threshold: float = 0.78,
    snr_threshold: float = 4.5,
    minimum_edge_retention: float | None = None,
    whole_context: dict | None = None,
) -> HardwareInventoryReport:
    """Audit a candidate draft for erased hardware, duplicated donor plates, and lattice mismatches."""
    src = _ensure_rgba(source_rgba, "source_rgba")
    drf = _ensure_rgba(draft_rgba, "draft_rgba")
    shape = src.shape[:2]
    auth = _ensure_bool_mask(authorized_mask, shape, True)
    prot = _ensure_bool_mask(protected_mask, shape, False)

    opacity_fit, inverted, islands = detect_through_ink_hardware_islands(
        src, drf, auth, ink_rgb=ink_rgb, glyph_cover=glyph_cover,
        overlay_mask=overlay_mask, cohort_opacity=cohort_opacity,
        shadow_cover=shadow_cover, shadow_rgb=shadow_rgb,
        protected_mask=prot, snr_threshold=snr_threshold,
    )
    unsupported: list[tuple[float, float]] = []
    snr = None
    overlay_rim = np.zeros(shape, dtype=bool)
    sigma_non_rim = 2.2
    null_grad = None
    writable = auth & ~prot & (src[..., 3] == 255) & (drf[..., 3] == 255)
    if minimum_edge_retention is not None and np.any(writable):
        alpha, cover = opacity_fit.alpha_map, opacity_fit.cover_map
        bg = _nearest_clean_substrate(src[..., :3], (alpha > 0.02) | (cover > 0.02) | prot | (src[..., 3] != 255))
        null_grad = compute_ink_nullspace_gradient(src, np.asarray(ink_rgb), alpha_map=alpha, cover_map=cover, local_bg_rgb=bg)
        snr = null_grad / max(2.2, float(np.percentile(null_grad[writable], 25)))
        # Glyph-to-shadow rims carry steep ink/shadow transitions and 4:2:0 chroma ringing that do not
        # represent underlying hardware. Tie erased-island SNR to the photo's non-rim noise floor.
        u_ink = _ink_chroma_unit(np.asarray(ink_rgb, dtype=np.float32))
        if u_ink is not None:
            src_chroma = np.tensordot(src[..., :3].astype(np.float32), u_ink, axes=([-1], [0]))
            g_chroma = np.hypot(ndi.sobel(src_chroma, axis=1) / 4.0, ndi.sobel(src_chroma, axis=0) / 4.0)
        else:
            g_chroma = np.zeros(shape, dtype=np.float32)
        g_cover = np.hypot(ndi.sobel(cover, axis=1) / 4.0, ndi.sobel(cover, axis=0) / 4.0)
        overlay_rim = ndi.binary_dilation((g_chroma > 10.0) | (g_cover > 0.06), iterations=2)
        non_rim_w = writable & ~overlay_rim
        if int(non_rim_w.sum()) >= 64:
            sigma_non_rim = max(2.2, float(np.percentile(null_grad[non_rim_w], 50)))
        else:
            sigma_non_rim = max(2.2, float(np.percentile(null_grad[writable], 25)))

    def loses_hardware(island):
        if minimum_edge_retention is None:
            return island.erased
        if not island.erased:
            return False
        if island.energy_ratio >= minimum_edge_retention or island.directional_alignment >= 0.45:
            return False
        if null_grad is None:
            return island.snr >= snr_threshold
        non_rim = island.mask & ~overlay_rim
        if int(non_rim.sum()) < 8:
            return False
        return float(np.percentile(null_grad[non_rim], 90)) / sigma_non_rim >= snr_threshold

    erased = tuple(island for island in islands if loses_hardware(island))
    intact = tuple(island for island in islands if not loses_hardware(island))
    duplicated = detect_duplicated_donor_hardware(
        src, drf, auth, ink_rgb=ink_rgb, glyph_cover=glyph_cover,
        overlay_mask=overlay_mask, cohort_opacity=cohort_opacity,
        shadow_cover=shadow_cover, shadow_rgb=shadow_rgb,
        protected_mask=prot, ncc_threshold=ncc_threshold,
        inverted_rgb=inverted, nullspace_snr=snr, unsupported_centroids=unsupported,
        whole_context=whole_context,
    )

    if clean_centroids is not None:
        clean_pts = tuple(clean_centroids)
    elif whole_context is not None:
        ctx_src_luma = whole_context["src_luma"].astype(np.float32)
        ctx_allowed = ~whole_context["excluded"]
        ctx_pts = _detect_luma_centroids(ctx_src_luma, ctx_allowed)
        ctx_h, ctx_w = ctx_src_luma.shape
        sx = ctx_w / float(whole_context["full_width"])
        sy = ctx_h / float(whole_context["full_height"])
        roi_sx = whole_context["roi_width"] / float(shape[1])
        roi_sy = whole_context["roi_height"] / float(shape[0])
        clean_pts = tuple(
            ((cx / sx - whole_context["roi_x"]) / roi_sx, (cy / sy - whole_context["roi_y"]) / roi_sy)
            for cx, cy in ctx_pts
        )
    else:
        clean_pts = detect_clean_hardware_centroids(src, excluded_mask=auth | prot)
    cand_pts = [island.centroid for island in intact] + [
        (0.5 * (m.bbox[0] + m.bbox[2]), 0.5 * (m.bbox[1] + m.bbox[3])) for m in duplicated
    ]
    lattice = fit_periodic_hardware_lattice(
        clean_pts, authorized_mask=auth, candidate_centroids=cand_pts,
    )

    lattice_missing = len(lattice.missing_sites) if lattice.fitted else 0
    hallucinated = sum(
        not any(np.hypot(x - sx, y - sy) <= 7.5 for sx, sy in lattice.expected_sites)
        for x, y in unsupported
    )
    min_retention = min((island.energy_ratio for island in islands if island.snr >= snr_threshold), default=1.0)
    admitted = not (erased or duplicated or lattice_missing or hallucinated)
    triggered = 0 if admitted else 1
    return HardwareInventoryReport(
        admitted=admitted,
        opacity_fit=opacity_fit,
        lattice=lattice,
        erased_islands=erased,
        intact_islands=intact,
        duplicated_matches=duplicated,
        stats={
            "reached": 1,
            "triggered": triggered,
            "latticeFitted": int(lattice.fitted),
            "latticeMissing": lattice_missing,
            "erasedCount": len(erased),
            "duplicatedCount": len(duplicated),
            "hallucinatedCount": hallucinated,
            "minEdgeRetention": min_retention,
            "adversarialRejected": 0 if admitted else 1,
        },
    )


def repair_hardware_inventory(
    source_rgba: np.ndarray,
    draft_rgba: np.ndarray,
    authorized_mask: np.ndarray,
    *,
    ink_rgb: tuple[float, float, float] | np.ndarray,
    glyph_cover: np.ndarray | None = None,
    overlay_mask: np.ndarray | None = None,
    cohort_opacity: float = 0.64,
    shadow_cover: np.ndarray | None = None,
    shadow_rgb: tuple[float, float, float] = (0.0, 0.0, 0.0),
    protected_mask: np.ndarray | None = None,
    clean_centroids: tuple[tuple[float, float], ...] | list[tuple[float, float]] | None = None,
    ncc_threshold: float = 0.78,
    snr_threshold: float = 4.5,
) -> tuple[np.ndarray, HardwareInventoryReport, HardwareInventoryReport]:
    """
    Restore erased hardware islands and strip confirmed duplicated donor plates strictly
    inside authorized_mask & ~protected_mask. Returns byte-identical draft_rgba when admitted.
    """
    src = _ensure_rgba(source_rgba, "source_rgba")
    drf = _ensure_rgba(draft_rgba, "draft_rgba")
    shape = src.shape[:2]
    auth = _ensure_bool_mask(authorized_mask, shape, True)
    prot = _ensure_bool_mask(protected_mask, shape, False)
    writable = auth & ~prot & (src[..., 3] == 255) & (drf[..., 3] == 255)

    before = audit_hardware_inventory(
        src, drf, auth, ink_rgb=ink_rgb, glyph_cover=glyph_cover,
        overlay_mask=overlay_mask, cohort_opacity=cohort_opacity,
        shadow_cover=shadow_cover, shadow_rgb=shadow_rgb,
        protected_mask=prot, clean_centroids=clean_centroids,
        ncc_threshold=ncc_threshold, snr_threshold=snr_threshold,
    )
    if before.admitted:
        return drf.copy(), before, before

    recovered = recover_through_ink_hardware(
        src, drf, auth, ink_rgb=ink_rgb, glyph_cover=glyph_cover,
        overlay_mask=overlay_mask, cohort_opacity=cohort_opacity,
        shadow_cover=shadow_cover, shadow_rgb=shadow_rgb,
        protected_mask=prot, snr_threshold=snr_threshold,
    )
    out = recovered.recovered_rgba.copy()

    # Strip every confirmed duplicated donor stamp using the verified unmixed source substrate.
    if before.duplicated_matches:
        dup_mask = np.zeros(shape, dtype=bool)
        for match in before.duplicated_matches:
            dup_mask |= match.mask & writable
        collar = ndi.binary_dilation(dup_mask, iterations=1) & ~dup_mask & writable
        inv_u8 = np.rint(recovered.inverted_rgb).clip(0, 255).astype(np.uint8)
        out[dup_mask, :3] = inv_u8[dup_mask]
        if np.any(collar):
            inv_lin = _srgb_to_linear(recovered.inverted_rgb[collar])
            cur_lin = _srgb_to_linear(out[collar, :3].astype(np.float32))
            out[collar, :3] = _linear_to_srgb(0.5 * inv_lin + 0.5 * cur_lin)

    changed = np.any(out[..., :3] != drf[..., :3], axis=-1)
    if np.any(changed & ~auth) or np.any(changed & prot) or np.any(out[..., 3] != drf[..., 3]):
        raise AssertionError("Hardware inventory repair violated write-scope invariants.")

    after = audit_hardware_inventory(
        src, out, auth, ink_rgb=ink_rgb, glyph_cover=glyph_cover,
        overlay_mask=overlay_mask, cohort_opacity=cohort_opacity,
        shadow_cover=shadow_cover, shadow_rgb=shadow_rgb,
        protected_mask=prot, clean_centroids=clean_centroids,
        ncc_threshold=ncc_threshold, snr_threshold=snr_threshold,
    )
    return out, before, after
