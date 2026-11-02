"""Bounded numerical matting; callers retain permission and composition checks.

Inputs are normalized RGB in the caller's declared color domain. Internal matte
alpha is distinct from document alpha. See README.matting.md for confinement.
"""
from __future__ import annotations

import os
from pathlib import Path
import shutil

import numpy as np

REVISION = "pymatting-cf-ml-v1"
MAX_EDGE = 256
MAX_UNKNOWN = 8192


def matte_foreground(image_rgb: np.ndarray, trimap: np.ndarray) -> dict:
    """Estimate alpha and foreground without altering inputs or granting support."""
    if not isinstance(image_rgb, np.ndarray) or not isinstance(trimap, np.ndarray):
        raise ValueError("matting inputs must be arrays")
    if image_rgb.dtype not in (np.dtype('float32'), np.dtype('float64')) or trimap.dtype not in (np.dtype('float32'), np.dtype('float64')):
        raise ValueError("matting inputs must be float32 or float64")
    if image_rgb.ndim != 3 or image_rgb.shape[2] != 3 or trimap.shape != image_rgb.shape[:2]:
        raise ValueError("matting dimensions are invalid")
    h, w = trimap.shape
    if not 3 <= h <= MAX_EDGE or not 3 <= w <= MAX_EDGE:
        raise ValueError("matting crop exceeds bounds")
    image = np.array(image_rgb, dtype=np.float64, order='C', copy=True)
    tri = np.array(trimap, dtype=np.float64, order='C', copy=True)
    try:
        if not np.isfinite(image).all() or np.any(image < 0) or np.any(image > 1):
            raise ValueError("matting RGB must be finite normalized values")
        if not np.isfinite(tri).all() or not np.isin(tri, (0.0, 0.5, 1.0)).all():
            raise ValueError("trimap must contain only 0, 0.5 and 1")
        unknown = tri == 0.5
        count = int(np.count_nonzero(unknown))
        if count < 1 or count > MAX_UNKNOWN or not np.any(tri == 0) or not np.any(tri == 1):
            raise ValueError("trimap needs foreground, background and bounded unknown anchors")
        cache = Path('/tmp/gimpshop-numba-cache')
        if os.environ.get('NUMBA_CACHE_DIR') != str(cache):
            raise ValueError("matting cache configuration is invalid")
        if not cache.exists():
            seed = Path('/opt/gimpshop/numba-cache-seed')
            files = list(seed.rglob('*'))
            if not seed.is_dir() or sum(p.stat().st_size for p in files if p.is_file()) > 16 * 1024 * 1024:
                raise ValueError("matting cache seed is unavailable or oversized")
            shutil.copytree(seed, cache)
        from pymatting import estimate_alpha_cf, estimate_foreground_ml
        alpha = estimate_alpha_cf(image, tri, laplacian_kwargs={'epsilon': 1e-7, 'radius': 1}, cg_kwargs={'maxiter': 500, 'rtol': 1e-7})
        foreground = estimate_foreground_ml(image, alpha, n_small_iterations=10, n_big_iterations=2)
        if alpha.shape != tri.shape or foreground.shape != image.shape or not np.isfinite(alpha).all() or not np.isfinite(foreground).all():
            raise ValueError("matting solver returned invalid output")
        if np.any(alpha < 0) or np.any(alpha > 1) or np.any(foreground < 0) or np.any(foreground > 1):
            raise ValueError("matting solver returned values outside range")
        foreground = np.array(foreground, dtype=np.float64, order='C', copy=True)
        alpha[tri == 0] = 0
        alpha[tri == 1] = 1
        foreground[tri == 1] = image[tri == 1]
        return {'revision': REVISION, 'alpha': alpha, 'foreground': foreground, 'unknownPixels': count}
    finally:
        image.fill(0)
        tri.fill(0)
