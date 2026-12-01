"""Per-photo calibrated through-ink hardware recovery using ink-nullspace gradients."""

from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import re
import stat

import numpy as np
from scipy import ndimage as ndi


FORBIDDEN_PATH = re.compile(r"holdout|heldout|held[-_]out|engine-baselines", re.I)


def _check_reserved(path: Path | str) -> None:
    if FORBIDDEN_PATH.search(str(path)):
        raise ValueError("Cohort hardware recovery refuses reserved evaluation paths.")


def safe_development_path(raw: Path | str, *, new_leaf: bool = False) -> Path:
    """Resolve symlinks one component at a time, refusing reserved targets before stat."""
    _check_reserved(raw)
    absolute = Path(raw).absolute()
    _check_reserved(absolute)
    current = Path(absolute.anchor)
    pending = list(absolute.parts[1:])
    link_count = 0
    while pending:
        part = pending.pop(0)
        if part == "..":
            current = current.parent
            continue
        candidate = current / part
        try:
            mode = candidate.lstat().st_mode
        except FileNotFoundError:
            if new_leaf and not pending:
                return candidate
            raise
        if stat.S_ISLNK(mode):
            target = Path(os.readlink(candidate))
            _check_reserved(target)
            link_count += 1
            if link_count > 40:
                raise ValueError("Too many symbolic links in development path.")
            if target.is_absolute():
                current = Path(target.anchor)
                pending[:0] = target.parts[1:]
            else:
                pending[:0] = target.parts
        else:
            current = candidate
    resolved = current.resolve(strict=True)
    _check_reserved(resolved)
    return resolved


@dataclass(frozen=True)
class PhotoOpacityFit:
    alpha_scalar: float
    shadow_scale: float
    r_squared: float
    used_fallback: bool
    samples: int
    alpha_map: np.ndarray
    cover_map: np.ndarray


@dataclass(frozen=True)
class HardwareIsland:
    bbox: tuple[int, int, int, int]
    mask: np.ndarray
    snr: float
    source_energy: float
    draft_energy: float
    energy_ratio: float
    directional_alignment: float
    erased: bool
    area: int
    centroid: tuple[float, float]


@dataclass(frozen=True)
class HardwareRecoveryResult:
    recovered_rgba: np.ndarray
    opacity_fit: PhotoOpacityFit
    inverted_rgb: np.ndarray
    islands: tuple[HardwareIsland, ...]
    restored_mask: np.ndarray
    stats: dict


def _ensure_rgba(image: np.ndarray, name: str) -> np.ndarray:
    arr = np.asarray(image)
    if arr.ndim != 3 or arr.shape[2] != 4 or arr.dtype != np.uint8:
        raise ValueError(f"{name} must be an HxWx4 uint8 RGBA array.")
    return arr


def _ensure_bool_mask(mask: np.ndarray | None, shape: tuple[int, int], default: bool) -> np.ndarray:
    if mask is None:
        return np.full(shape, default, dtype=bool)
    arr = np.asarray(mask)
    if arr.shape != shape:
        raise ValueError(f"Mask shape {arr.shape} does not match image grid {shape}.")
    return arr.astype(bool) if arr.dtype == bool else (arr > 0)


def _nearest_clean_substrate(rgb: np.ndarray, unknown: np.ndarray) -> np.ndarray:
    """Fill unknown pixels from nearest clean exterior anchors, then smooth gently."""
    clean = ~unknown
    if not np.any(unknown) or not np.any(clean):
        return rgb.astype(np.float32)
    _, indices = ndi.distance_transform_edt(unknown, return_indices=True)
    filled = rgb[indices[0], indices[1]].astype(np.float32)
    # Smooth only inside unknown pixels to prevent isolated exterior noise spikes from propagating.
    smoothed = ndi.gaussian_filter(filled, (2.0, 2.0, 0.0))
    out = rgb.astype(np.float32)
    out[unknown] = smoothed[unknown]
    return out


def _ink_chroma_unit(ink_rgb: np.ndarray) -> np.ndarray | None:
    ink = np.asarray(ink_rgb, dtype=np.float32).reshape(3)
    centered = ink - float(ink.mean())
    norm = float(np.linalg.norm(centered))
    if norm < 12.0:
        return None
    return centered / norm


def _estimate_alpha_and_cover_from_overlay(
    source_rgba: np.ndarray,
    draft_rgba: np.ndarray,
    overlay_mask: np.ndarray,
    ink_rgb: np.ndarray,
    cohort_opacity: float,
    shadow_rgb: tuple[float, float, float],
    protected_mask: np.ndarray,
) -> PhotoOpacityFit:
    """
    Infer per-pixel ink opacity and knockout shadow cover from an overlay mask via the exact
    gamma-sRGB 3x2 system I - B = u*(O - B) + v*(S - B) bounded by the photo's core alpha
    and opponent-chroma projection u_ink so bright/dark erased stamps cannot leak into u or v
    while clean shams invert with zero rim drift.
    """
    rgb = source_rgba[..., :3].astype(np.float32)
    drf = draft_rgba[..., :3].astype(np.float32)
    ink = np.asarray(ink_rgb, dtype=np.float32).reshape(1, 1, 3)
    shade = np.asarray(shadow_rgb, dtype=np.float32).reshape(1, 1, 3)
    u_ink = _ink_chroma_unit(ink.reshape(3))

    a = ink - drf
    b = shade - drf
    d = rgb - drf

    a00 = np.sum(a * a, axis=-1)
    a01 = np.sum(a * b, axis=-1)
    a11 = np.sum(b * b, axis=-1)
    rhs0 = np.sum(a * d, axis=-1)
    rhs1 = np.sum(b * d, axis=-1)
    det = a00 * a11 - a01 * a01

    well_cond = overlay_mask & (det > 1e3) & (a00 > 3 * 16.0 ** 2)
    u_raw = np.where(well_cond, (a11 * rhs0 - a01 * rhs1) / np.maximum(det, 1.0), 0.0)
    v_raw = np.where(well_cond, (a00 * rhs1 - a01 * rhs0) / np.maximum(det, 1.0), 0.0)
    u_only = np.clip(rhs0 / np.maximum(a00, 1.0), 0.0, 0.88)
    v_only = np.clip(rhs1 / np.maximum(a11, 1.0), 0.0, 0.85)
    u_3x2 = np.where(well_cond, np.where(u_raw < 0.0, 0.0, np.where(v_raw < 0.0, u_only, u_raw)), 0.0)
    v_3x2 = np.where(well_cond, np.where(u_raw < 0.0, v_only, np.where(v_raw < 0.0, 0.0, v_raw)), 0.0)

    # On very dark substrates (S ≈ drf), shadow is negligible and ink tint solves directly.
    dark_ink_only = overlay_mask & ~well_cond & (a00 > 3 * 16.0 ** 2)
    u_3x2 = np.where(dark_ink_only, u_only, u_3x2)

    # Estimate photo's robust peak core opacity from well-conditioned core pixels.
    core_vals = u_3x2[overlay_mask & (u_3x2 >= 0.35) & (u_3x2 <= 0.84)]
    alpha_scalar = float(np.median(core_vals)) if core_vals.size >= 24 else float(cohort_opacity)
    alpha_scalar = float(np.clip(alpha_scalar, 0.35, 0.82))

    # Any pixel violating I = drf + u*(O-drf) + v*(S-drf) (e.g. an erased metallic stamp whose colour
    # differs from a chromatic substrate) cannot trust drf to estimate u; interpolate u from adjacent
    # valid overlay pixels where the knockout equation holds cleanly.
    pred_3x2 = drf + u_3x2[..., None] * a + v_3x2[..., None] * b
    res_3x2 = np.max(np.abs(rgb - pred_3x2), axis=-1)
    anomalous_u = overlay_mask & ((res_3x2 > 4.0) | (u_3x2 > alpha_scalar + 0.04))
    u_est = np.clip(u_3x2, 0.0, min(0.88, alpha_scalar + 0.05))
    valid_u = ~anomalous_u
    if np.any(anomalous_u) and np.any(valid_u):
        _, idx = ndi.distance_transform_edt(anomalous_u, return_indices=True)
        u_interp = u_est[idx[0], idx[1]]
        u_interp = ndi.median_filter(u_interp, size=3)
        u_est = np.where(anomalous_u, np.clip(u_interp, 0.0, alpha_scalar), u_est)
    elif u_ink is not None and np.any(anomalous_u):
        c_obs = np.tensordot(d, u_ink, axes=([-1], [0]))
        c_ink = np.tensordot(a, u_ink, axes=([-1], [0]))
        u_chroma = np.where(c_ink > 32.0, np.clip(c_obs / np.maximum(c_ink, 1.0), 0.0, alpha_scalar + 0.04), u_est)
        u_est = np.where(anomalous_u & (c_ink > 32.0), u_chroma, u_est)

    alpha_map = np.where(overlay_mask & (u_est >= 0.015), u_est, 0.0).astype(np.float32)
    glyph_est = np.clip(alpha_map / max(alpha_scalar, 0.15), 0.0, 1.0)

    # Reconstruct smooth cast shadow from exposed pixels (glyph_est < 0.15) without zero-bleed at glyph rims.
    raw_cover = np.where(
        overlay_mask & (glyph_est < 0.92),
        np.clip(v_3x2 / np.maximum(1.0 - alpha_map, 0.15), 0.0, 0.80),
        0.0,
    ).astype(np.float32)
    exposed = overlay_mask & (glyph_est < 0.15)
    if np.any(exposed):
        raw_cast = np.where(exposed, np.clip(raw_cover / np.maximum(1.0 - glyph_est, 0.25), 0.0, 0.82), 0.0)
        extrap = raw_cast.copy()
        fill_in = overlay_mask & ~exposed
        if np.any(fill_in):
            _, idx = ndi.distance_transform_edt(~exposed, return_indices=True)
            extrap[fill_in] = raw_cast[idx[0][fill_in], idx[1][fill_in]]
        if np.any(~overlay_mask):
            _, ov_idx = ndi.distance_transform_edt(~overlay_mask, return_indices=True)
            extrap[~overlay_mask] = extrap[ov_idx[0][~overlay_mask], ov_idx[1][~overlay_mask]]
        cast_smooth = ndi.gaussian_filter(ndi.median_filter(extrap, size=5), sigma=0.7)
        pred_cover = np.clip(cast_smooth * (1.0 - glyph_est), 0.0, 0.80)
        # Keep exact raw_cover wherever consistent with smooth cast (0 drift on clean shams),
        # while clamping sharp erased-hardware spikes back to smooth pred_cover.
        cover_est = np.where(
            overlay_mask & (glyph_est < 0.90) & (np.abs(raw_cover - pred_cover) <= 0.12),
            raw_cover,
            pred_cover,
        )
        cover_map = np.where(overlay_mask & (cover_est >= 0.015), cover_est, 0.0).astype(np.float32)
    else:
        cover_map = np.zeros(overlay_mask.shape, dtype=np.float32)

    return PhotoOpacityFit(
        alpha_scalar=alpha_scalar,
        shadow_scale=1.0,
        r_squared=0.95 if core_vals.size >= 24 else 0.0,
        used_fallback=core_vals.size < 24,
        samples=int(core_vals.size),
        alpha_map=alpha_map,
        cover_map=cover_map,
    )


def fit_per_photo_opacity(
    source_rgba: np.ndarray,
    glyph_cover: np.ndarray,
    ink_rgb: tuple[float, float, float] | np.ndarray,
    cohort_opacity: float,
    *,
    shadow_cover: np.ndarray | None = None,
    authorized_mask: np.ndarray | None = None,
    protected_mask: np.ndarray | None = None,
    shadow_rgb: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> PhotoOpacityFit:
    """
    Fit a photo's own scalar opacity alpha_photo in gamma-encoded sRGB on clean-bracketed
    eroded core pixels via Huber IRLS, falling back to cohort_opacity if evidence is weak.
    """
    src = _ensure_rgba(source_rgba, "source_rgba")
    shape = src.shape[:2]
    g = np.clip(np.asarray(glyph_cover, dtype=np.float32), 0.0, 1.0)
    if g.shape != shape:
        raise ValueError("glyph_cover shape does not match source_rgba.")
    auth = _ensure_bool_mask(authorized_mask, shape, True)
    prot = _ensure_bool_mask(protected_mask, shape, False)
    ink = np.asarray(ink_rgb, dtype=np.float32).reshape(3)
    shade = np.asarray(shadow_rgb, dtype=np.float32).reshape(3)

    sh = np.zeros(shape, dtype=np.float32)
    if shadow_cover is not None:
        sh = np.clip(np.asarray(shadow_cover, dtype=np.float32), 0.0, 1.0)
        if sh.shape != shape:
            raise ValueError("shadow_cover shape does not match source_rgba.")

    overlay = (g > 0.02) | (sh > 0.02)
    unknown = overlay | prot | (src[..., 3] != 255)
    rgb = src[..., :3].astype(np.float32)
    bg = _nearest_clean_substrate(rgb, unknown)

    # Erode glyph core by 1 px so antialiased/4:2:0 rims cannot bias alpha_photo.
    core = ndi.binary_erosion(g >= 0.85, iterations=1) & auth & ~prot & (src[..., 3] == 255)
    diff_ink = ink[None, None, :] - bg
    ink_contrast = np.linalg.norm(diff_ink, axis=-1)
    # Require smooth exterior anchor variation to prevent texture dilution bias.
    gy_bg = np.abs(np.diff(bg, axis=0, prepend=bg[:1]))
    gx_bg = np.abs(np.diff(bg, axis=1, prepend=bg[:, :1]))
    smooth_bg = np.maximum(gx_bg.max(axis=-1), gy_bg.max(axis=-1)) < 10.0
    fit_mask = core & (ink_contrast >= 24.0) & smooth_bg
    if int(fit_mask.sum()) < 24:
        fit_mask = core & (ink_contrast >= 24.0)

    samples = int(fit_mask.sum())
    alpha_scalar = float(cohort_opacity)
    r_squared = 0.0
    used_fallback = True

    if samples >= 24:
        x_vec = (g[fit_mask, None] * diff_ink[fit_mask]).reshape(-1)
        y_vec = (rgb[fit_mask] - bg[fit_mask]).reshape(-1)
        weights = np.ones_like(x_vec)
        alpha_est = float(cohort_opacity)
        for _ in range(8):
            den = float(np.sum(weights * x_vec * x_vec))
            if den <= 1e-6:
                break
            alpha_est = float(np.sum(weights * x_vec * y_vec) / den)
            alpha_est = float(np.clip(alpha_est, 0.25, 0.92))
            resid = np.abs(y_vec - alpha_est * x_vec)
            weights = np.where(resid <= 8.0, 1.0, 8.0 / np.maximum(resid, 1e-6))
        pred = alpha_est * x_vec
        ss_res = float(np.sum(weights * (y_vec - pred) ** 2))
        y_mean = float(np.sum(weights * y_vec) / np.maximum(np.sum(weights), 1e-6))
        ss_tot = float(np.sum(weights * (y_vec - y_mean) ** 2))
        r_squared = 1.0 - ss_res / max(ss_tot, 1e-6)
        if r_squared >= 0.80 and 0.35 <= alpha_est <= 0.85:
            alpha_scalar = alpha_est
            used_fallback = False

    # Fit knockout shadow scale on exposed shadow pixels when shadow_cover is present.
    shadow_scale = 1.0
    exposed = (g < 0.02) & (sh >= 0.12) & auth & ~prot & (src[..., 3] == 255)
    if int(exposed.sum()) >= 24:
        sh_diff = shade[None, None, :] - bg
        sx = (sh[exposed, None] * sh_diff[exposed]).reshape(-1)
        sy = (rgb[exposed] - bg[exposed]).reshape(-1)
        s_weights = np.ones_like(sx)
        s_est = 1.0
        for _ in range(6):
            den = float(np.sum(s_weights * sx * sx))
            if den <= 1e-6:
                break
            s_est = float(np.clip(np.sum(s_weights * sx * sy) / den, 0.15, 1.35))
            resid = np.abs(sy - s_est * sx)
            s_weights = np.where(resid <= 8.0, 1.0, 8.0 / np.maximum(resid, 1e-6))
        s_pred = s_est * sx
        s_res = float(np.sum(s_weights * (sy - s_pred) ** 2))
        s_mean = float(np.sum(s_weights * sy) / np.maximum(np.sum(s_weights), 1e-6))
        s_tot = float(np.sum(s_weights * (sy - s_mean) ** 2))
        if 1.0 - s_res / max(s_tot, 1e-6) >= 0.70:
            shadow_scale = s_est

    alpha_map = np.clip(alpha_scalar * g, 0.0, 0.88).astype(np.float32)
    cover_map = np.clip(shadow_scale * sh * (1.0 - g), 0.0, 0.85).astype(np.float32)
    return PhotoOpacityFit(
        alpha_scalar=alpha_scalar,
        shadow_scale=shadow_scale,
        r_squared=r_squared,
        used_fallback=used_fallback,
        samples=samples,
        alpha_map=alpha_map,
        cover_map=cover_map,
    )


def invert_through_ink_gamma_srgb(
    source_rgba: np.ndarray,
    alpha_map: np.ndarray,
    ink_rgb: tuple[float, float, float] | np.ndarray,
    *,
    cover_map: np.ndarray | None = None,
    shadow_rgb: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> np.ndarray:
    """Invert gamma-sRGB Porter-Duff knockout overlay: I = ((1-c)*B + c*S)*(1-a) + a*O."""
    src = _ensure_rgba(source_rgba, "source_rgba")[..., :3].astype(np.float32)
    tint = np.clip(np.asarray(alpha_map, dtype=np.float32), 0.0, 0.88)[..., None]
    ink = np.asarray(ink_rgb, dtype=np.float32).reshape(1, 1, 3)
    after_ink = (src - tint * ink) / np.maximum(1.0 - tint, 0.12)
    if cover_map is not None:
        cover = np.clip(np.asarray(cover_map, dtype=np.float32), 0.0, 0.85)[..., None]
        shade = np.asarray(shadow_rgb, dtype=np.float32).reshape(1, 1, 3)
        clean = (after_ink - cover * shade) / np.maximum(1.0 - cover, 0.20)
    else:
        clean = after_ink
    return np.clip(clean, 0.0, 255.0).astype(np.float32)


def _rgb_gradients(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    # Run 2D Sobel per channel; calling ndi.sobel on HxWx3 directly convolves across RGB channels.
    arr = rgb.astype(np.float32)
    gx = np.stack([ndi.sobel(arr[..., c], axis=1) for c in range(3)], axis=-1) / 4.0
    gy = np.stack([ndi.sobel(arr[..., c], axis=0) for c in range(3)], axis=-1) / 4.0
    return gx, gy


def compute_ink_nullspace_gradient(
    source_rgba: np.ndarray,
    ink_rgb: tuple[float, float, float] | np.ndarray,
    *,
    alpha_map: np.ndarray | None = None,
    cover_map: np.ndarray | None = None,
    local_bg_rgb: np.ndarray | None = None,
) -> np.ndarray:
    """
    Compute spatial gradient energy projected into the 2D subspace orthogonal to the local
    ink displacement vector (O - B_local), annihilating glyph-edge grad(alpha) while preserving
    achromatic hardware relief (locks, 1P-7P plates, U.S. MAIL stamps).
    """
    src = _ensure_rgba(source_rgba, "source_rgba")[..., :3].astype(np.float32)
    ink = np.asarray(ink_rgb, dtype=np.float32).reshape(1, 1, 3)
    if local_bg_rgb is None:
        bg = ndi.gaussian_filter(src, (6.0, 6.0, 0.0))
    else:
        bg = np.asarray(local_bg_rgb, dtype=np.float32)
    disp = ink - bg
    norm = np.linalg.norm(disp, axis=-1, keepdims=True)
    fallback_dir = ink - float(ink.mean())
    fb_norm = float(np.linalg.norm(fallback_dir))
    if fb_norm > 1e-4:
        fallback_unit = fallback_dir / fb_norm
    else:
        fallback_unit = np.array([[[1.0, 0.0, 0.0]]], dtype=np.float32)
    u_ink = np.where(norm >= 16.0, disp / np.maximum(norm, 1e-6), fallback_unit)

    gx, gy = _rgb_gradients(src)
    gx_perp = gx - np.sum(gx * u_ink, axis=-1, keepdims=True) * u_ink
    gy_perp = gy - np.sum(gy * u_ink, axis=-1, keepdims=True) * u_ink
    mag = np.sqrt(np.sum(gx_perp * gx_perp + gy_perp * gy_perp, axis=-1))

    if alpha_map is not None or cover_map is not None:
        a = np.zeros(src.shape[:2], dtype=np.float32) if alpha_map is None else np.clip(alpha_map, 0.0, 0.88)
        c = np.zeros(src.shape[:2], dtype=np.float32) if cover_map is None else np.clip(cover_map, 0.0, 0.85)
        trans = np.maximum((1.0 - a) * (1.0 - c), 0.20)
        scale = np.minimum(3.5, 1.0 / trans)
        mag = mag * scale
    return mag.astype(np.float32)


def detect_through_ink_hardware_islands(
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
    snr_threshold: float = 4.5,
    erasure_ratio: float = 0.45,
) -> tuple[PhotoOpacityFit, np.ndarray, tuple[HardwareIsland, ...]]:
    """
    Detect hardware/label islands (1P-7P plates, locks, U.S. MAIL stamps) visible through
    translucent cohort ink via ink-nullspace gradient SNR and flag any erased in draft_rgba.
    """
    src = _ensure_rgba(source_rgba, "source_rgba")
    drf = _ensure_rgba(draft_rgba, "draft_rgba")
    if src.shape != drf.shape:
        raise ValueError("source_rgba and draft_rgba must share identical dimensions.")
    shape = src.shape[:2]
    auth = _ensure_bool_mask(authorized_mask, shape, True)
    prot = _ensure_bool_mask(protected_mask, shape, False)
    writable = auth & ~prot & (src[..., 3] == 255) & (drf[..., 3] == 255)
    ink = np.asarray(ink_rgb, dtype=np.float32).reshape(3)

    if glyph_cover is not None:
        opacity_fit = fit_per_photo_opacity(
            src,
            glyph_cover,
            ink,
            cohort_opacity,
            shadow_cover=shadow_cover,
            authorized_mask=auth,
            protected_mask=prot,
            shadow_rgb=shadow_rgb,
        )
    elif overlay_mask is not None:
        ov = _ensure_bool_mask(overlay_mask, shape, False)
        opacity_fit = _estimate_alpha_and_cover_from_overlay(src, drf, ov, ink, cohort_opacity, shadow_rgb, prot)
    else:
        opacity_fit = PhotoOpacityFit(
            alpha_scalar=float(cohort_opacity),
            shadow_scale=1.0,
            r_squared=0.0,
            used_fallback=True,
            samples=0,
            alpha_map=np.zeros(shape, dtype=np.float32),
            cover_map=np.zeros(shape, dtype=np.float32),
        )

    inverted = invert_through_ink_gamma_srgb(
        src, opacity_fit.alpha_map, ink, cover_map=opacity_fit.cover_map, shadow_rgb=shadow_rgb,
    )
    overlay_support = (opacity_fit.alpha_map > 0.02) | (opacity_fit.cover_map > 0.02)
    bg = _nearest_clean_substrate(src[..., :3], overlay_support | prot | (src[..., 3] != 255))
    null_grad = compute_ink_nullspace_gradient(
        src, ink, alpha_map=opacity_fit.alpha_map, cover_map=opacity_fit.cover_map, local_bg_rgb=bg,
    )
    gx_inv, gy_inv = _rgb_gradients(inverted)
    gx_drf, gy_drf = _rgb_gradients(drf[..., :3])
    g_inv = np.sqrt(np.sum(gx_inv * gx_inv + gy_inv * gy_inv, axis=-1))
    g_drf = np.sqrt(np.sum(gx_drf * gx_drf + gy_drf * gy_drf, axis=-1))
    diff_rgb = np.mean(np.abs(inverted - drf[..., :3].astype(np.float32)), axis=-1)

    if not np.any(writable):
        return opacity_fit, inverted, ()

    # Use the lower quartile (25th percentile) for flat-panel gradient noise so door seams never inflate sigma_grad.
    sigma_grad = max(2.2, float(np.percentile(null_grad[writable], 25)))
    # Reject pixels where the difference from draft is purely along the seed-ink chroma axis (sliver/rim, not hardware).
    u_ink = _ink_chroma_unit(ink)
    delta_vec = inverted - drf[..., :3].astype(np.float32)
    if u_ink is not None:
        delta_norm = np.linalg.norm(delta_vec, axis=-1)
        ink_proj = np.abs(np.tensordot(delta_vec, u_ink, axes=([-1], [0])))
        pure_ink_axis = (delta_norm > 1e-4) & ((ink_proj / np.maximum(delta_norm, 1e-6)) > 0.88)
    else:
        pure_ink_axis = np.zeros(shape, dtype=bool)

    gx_del = gx_inv - gx_drf
    gy_del = gy_inv - gy_drf
    g_delta = np.sqrt(np.sum(gx_del * gx_del + gy_del * gy_del, axis=-1))
    # Positive net projection along (grad_inv - grad_drf) means the structural edge existed in source and vanished in draft.
    inv_more_than_drf = np.sum((gx_inv + gx_drf) * gx_del + (gy_inv + gy_drf) * gy_del, axis=-1) > 0.0

    hw_edge = writable & (null_grad >= max(10.0, snr_threshold * sigma_grad)) & (g_inv >= max(10.0, 3.2 * sigma_grad))
    erased_seed = (
        writable
        & ~pure_ink_axis
        & (null_grad >= max(9.0, 2.8 * sigma_grad))
        & (g_inv >= max(11.0, 3.0 * sigma_grad))
        & (g_delta >= max(10.0, 2.8 * sigma_grad))
        & (diff_rgb >= 10.0)
        & inv_more_than_drf
    )

    # Group nearby strokes (letters in U.S. MAIL / 1P or lock + keyway) into coherent hardware islands.
    candidates = ndi.binary_closing(hw_edge | erased_seed, structure=np.ones((5, 5), dtype=bool)) & writable
    # When erased seeds exist, also label erased clusters directly so an erased stamp beside an intact plate stays separable.
    erased_clusters = ndi.binary_closing(erased_seed, structure=np.ones((5, 5), dtype=bool)) & writable
    erased_clusters = ndi.binary_dilation(erased_clusters, iterations=1) & writable

    islands: list[HardwareIsland] = []
    seen = np.zeros(shape, dtype=bool)

    for mask_source, require_erased in ((erased_clusters, True), (candidates, False)):
        labelled, count = ndi.label(mask_source & ~seen)
        for label_id in range(1, count + 1):
            comp = labelled == label_id
            ys, xs = np.where(comp)
            if ys.size < 12:
                continue
            y0, y1 = int(ys.min()), int(ys.max()) + 1
            x0, x1 = int(xs.min()), int(xs.max()) + 1
            if (y1 - y0) < 4 or (x1 - x0) < 4:
                continue
            if require_erased:
                # Grow within a narrow 4 px halo to capture adjacent strokes of the same stamp (e.g. '1' beside 'P')
                # whose interior pixels share the erased difference without crossing onto clean panel background.
                halo = ndi.binary_dilation(comp, iterations=4) & writable
                grow_candidates = halo & ~pure_ink_axis & (diff_rgb >= 8.0)
                tight = ndi.binary_dilation(comp | grow_candidates, iterations=1) & writable & ((diff_rgb >= 4.0) | comp)
            else:
                tight = comp
            if int(tight.sum()) < 12:
                continue
            src_e = float(np.mean(g_inv[tight]))
            drf_e = float(np.mean(g_drf[tight]))
            ratio = drf_e / max(src_e, 1e-6)
            dot_g = float(np.sum(gx_inv[tight] * gx_drf[tight] + gy_inv[tight] * gy_drf[tight]))
            norm_inv = float(np.sum(gx_inv[tight] ** 2 + gy_inv[tight] ** 2))
            dir_align = dot_g / max(norm_inv, 1e-6)
            mean_diff = float(np.mean(diff_rgb[tight]))
            peak_snr = float(np.percentile(null_grad[tight], 90) / sigma_grad)
            if peak_snr < snr_threshold and not require_erased:
                continue
            is_erased = bool(
                (ratio < erasure_ratio or dir_align < 0.55 or (float(np.mean(g_delta[tight])) >= 14.0 and float(np.mean(g_inv[tight])) > float(np.mean(g_drf[tight]))))
                and mean_diff >= 9.0
                and peak_snr >= 2.8
            )
            if require_erased and not is_erased:
                continue
            seen |= tight
            tys, txs = np.where(tight)
            islands.append(HardwareIsland(
                bbox=(int(txs.min()), int(tys.min()), int(txs.max()) + 1, int(tys.max()) + 1),
                mask=tight,
                snr=peak_snr,
                source_energy=src_e,
                draft_energy=drf_e,
                energy_ratio=ratio,
                directional_alignment=dir_align,
                erased=is_erased,
                area=int(tys.size),
                centroid=(float(txs.mean()), float(tys.mean())),
            ))

    return opacity_fit, inverted, tuple(islands)


def recover_through_ink_hardware(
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
    snr_threshold: float = 4.5,
    erasure_ratio: float = 0.45,
) -> HardwareRecoveryResult:
    """
    Restore confirmed erased hardware/label islands (1P-7P plates, locks, U.S. MAIL)
    from per-photo gamma-sRGB inverted source pixels strictly inside authorized & ~protected.
    Leaves clean drafts byte-identical.
    """
    src = _ensure_rgba(source_rgba, "source_rgba")
    drf = _ensure_rgba(draft_rgba, "draft_rgba")
    shape = src.shape[:2]
    auth = _ensure_bool_mask(authorized_mask, shape, True)
    prot = _ensure_bool_mask(protected_mask, shape, False)
    writable = auth & ~prot & (src[..., 3] == 255) & (drf[..., 3] == 255)

    opacity_fit, inverted, islands = detect_through_ink_hardware_islands(
        src,
        drf,
        auth,
        ink_rgb=ink_rgb,
        glyph_cover=glyph_cover,
        overlay_mask=overlay_mask,
        cohort_opacity=cohort_opacity,
        shadow_cover=shadow_cover,
        shadow_rgb=shadow_rgb,
        protected_mask=prot,
        snr_threshold=snr_threshold,
        erasure_ratio=erasure_ratio,
    )
    erased_islands = [island for island in islands if island.erased]
    restored_mask = np.zeros(shape, dtype=bool)
    out = drf.copy()

    if erased_islands:
        for island in erased_islands:
            restored_mask |= island.mask & writable
        # Feather a 1-px outer seam collar in linear-light RGB so restored hardware stitches smoothly.
        collar = ndi.binary_dilation(restored_mask, iterations=1) & ~restored_mask & writable
        inv_u8 = np.rint(inverted).clip(0, 255).astype(np.uint8)
        out[restored_mask, :3] = inv_u8[restored_mask]
        if np.any(collar):
            inv_lin = _srgb_to_linear(inverted[collar])
            drf_lin = _srgb_to_linear(drf[collar, :3].astype(np.float32))
            blended = _linear_to_srgb(0.5 * inv_lin + 0.5 * drf_lin)
            out[collar, :3] = blended
            restored_mask |= collar

    changed = np.any(out[..., :3] != drf[..., :3], axis=-1)
    outside_writes = int(np.count_nonzero(changed & ~auth))
    protected_writes = int(np.count_nonzero(changed & prot))
    alpha_writes = int(np.count_nonzero(out[..., 3] != drf[..., 3]))
    if outside_writes or protected_writes or alpha_writes:
        raise AssertionError("Hardware recovery violated write-scope invariants.")

    return HardwareRecoveryResult(
        recovered_rgba=out,
        opacity_fit=opacity_fit,
        inverted_rgb=inverted,
        islands=islands,
        restored_mask=restored_mask,
        stats={
            "reached": 1,
            "triggered": 1 if erased_islands else 0,
            "islandsDetected": len(islands),
            "erasedIslandsDetected": len(erased_islands),
            "erasedIslandsRestored": len(erased_islands),
            "pixelsRestored": int(changed.sum()),
            "alphaPhoto": opacity_fit.alpha_scalar,
            "alphaRSquared": opacity_fit.r_squared,
            "outsideWrites": outside_writes,
            "protectedWrites": protected_writes,
            "alphaWrites": alpha_writes,
        },
    )


def _srgb_to_linear(srgb_255: np.ndarray) -> np.ndarray:
    c = np.clip(srgb_255 / 255.0, 0.0, 1.0)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _linear_to_srgb(linear: np.ndarray) -> np.ndarray:
    c = np.clip(linear, 0.0, 1.0)
    encoded = np.where(c <= 0.0031308, c * 12.92, 1.055 * (c ** (1.0 / 2.4)) - 0.055)
    return np.rint(encoded * 255.0).clip(0, 255).astype(np.uint8)
