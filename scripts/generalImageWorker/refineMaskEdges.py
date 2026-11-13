"""refine_mask_edges: move a segmentation mask's edge onto the photo's own edge, inside a thin band, nowhere else.

A guided filter (He, Sun and Tang 2013) of the binary mask against the photo's sRGB luma fits, in every small window,
alpha as a linear function of luma, so where the window holds a real edge the fitted alpha switches where the photo
switches. Where the photo is flat the plain filter falls back to a local average of the mask, which rounds corners and
erases thin parts; the fit is therefore mixed into the mask by the window's own edge evidence, var / (var + _rme_GATE),
so an edge-free stretch keeps the mask as it was. Only pixels within radius_px of the mask boundary take the result:
everything further away is the input mask exactly, so the helper can never add coverage beyond the band. Computation is confined to the band's bounding box
in float32, so a 4.19 MP call stays inside the sandbox's memory.
"""
import numpy as _rme_np
from scipy import ndimage as _rme_ndi

REFINE_MASK_EDGES_REVISION = "refine-mask-edges-v1"
_rme_MAX_PIXELS = 4_194_304
# Regularisation of the fit and the edge-evidence gate, in squared luma units (0-1 sRGB luma); both are measured on
# product and street photos in .codex/gia-rough-edges.md (Evidence). A larger gate keeps more thin low-contrast parts
# and follows fewer photo edges.
_rme_EPS = 1e-3
_rme_GATE = 3e-4
_rme_SETTLE = 0.05
_rme_LUMA = _rme_np.array([0.2126, 0.7152, 0.0722], _rme_np.float32)


def _rme_box(field, radius):
    return _rme_ndi.uniform_filter(field, size=2 * radius + 1, mode="reflect")


def refine_mask_edges(image_rgba, mask, *, radius_px=3):
    """Returns a float32 HxW alpha in [0, 1] whose edge follows the photo within radius_px (1-8) of the mask boundary.

    mask: HxW bool, float [0,1] or uint8 0-255 on the image grid; >= 0.5 is inside. Outside the band the result equals
    the mask (as 0/1 for bool and uint8 input, its own values for float input).
    """
    image = _rme_np.asarray(image_rgba)
    if image.dtype != _rme_np.uint8 or image.ndim != 3 or image.shape[2] != 4:
        raise ValueError("image_rgba must be a uint8 HxWx4 array")
    height, width = image.shape[:2]
    if height * width > _rme_MAX_PIXELS:
        raise ValueError("image_rgba must hold at most 4,194,304 pixels")
    if isinstance(radius_px, bool) or not isinstance(radius_px, int) or not 1 <= radius_px <= 8:
        raise ValueError("radius_px must be an integer from 1 to 8")
    raw = _rme_np.asarray(mask)
    if raw.shape != (height, width):
        raise ValueError("mask must be HxW on the image grid")
    if raw.dtype == _rme_np.bool_:
        alpha = raw.astype(_rme_np.float32)
    elif raw.dtype == _rme_np.uint8:
        alpha = raw.astype(_rme_np.float32) / _rme_np.float32(255.0)
    else:
        alpha = raw.astype(_rme_np.float32)
        if not _rme_np.isfinite(alpha).all():
            raise ValueError("mask must be finite")
        alpha = _rme_np.clip(alpha, 0.0, 1.0)
    inside = alpha >= 0.5
    edge = inside ^ _rme_ndi.binary_erosion(inside, border_value=1)
    edge |= ~inside & _rme_ndi.binary_dilation(inside)
    if not edge.any():
        return alpha
    # A window two pixels wider than the band lets an edge up to two pixels off the mask pull the boundary onto it.
    window = radius_px + 2
    # The band and every window that reaches into it lie inside this box.
    ys, xs = _rme_np.nonzero(edge)
    pad = 2 * window + 2
    y0, y1 = max(0, int(ys.min()) - pad), min(height, int(ys.max()) + pad + 1)
    x0, x1 = max(0, int(xs.min()) - pad), min(width, int(xs.max()) + pad + 1)
    del ys, xs
    near = _rme_ndi.distance_transform_edt(~edge[y0:y1, x0:x1]) <= radius_px - 0.5
    lut = (_rme_np.arange(256, dtype=_rme_np.float32) / _rme_np.float32(255.0))
    guide = lut[image[y0:y1, x0:x1, 0]] * _rme_LUMA[0]
    guide += lut[image[y0:y1, x0:x1, 1]] * _rme_LUMA[1]
    guide += lut[image[y0:y1, x0:x1, 2]] * _rme_LUMA[2]
    source = inside[y0:y1, x0:x1].astype(_rme_np.float32)
    mean_i = _rme_box(guide, window)
    mean_p = _rme_box(source, window)
    cov = _rme_box(guide * source, window) - mean_i * mean_p
    var = _rme_box(guide * guide, window) - mean_i * mean_i
    var = _rme_np.maximum(var, 0.0)
    a = cov / (var + _rme_np.float32(_rme_EPS))
    b = mean_p - a * mean_i
    evidence = _rme_box(var, window)
    evidence /= evidence + _rme_np.float32(_rme_GATE)
    del cov, var, mean_i, mean_p
    fitted = _rme_box(a, window) * guide + _rme_box(b, window)
    del a, b, guide
    fitted -= source
    fitted *= evidence
    # A change smaller than _rme_SETTLE is the fit's regularisation tail, not an edge: it would tint the scene beside
    # an edge the mask already follows.
    fitted[_rme_np.abs(fitted) < _rme_SETTLE] = 0.0
    fitted += source
    del evidence, source
    crop = alpha[y0:y1, x0:x1]
    crop[near] = _rme_np.clip(fitted[near], 0.0, 1.0)
    return alpha
