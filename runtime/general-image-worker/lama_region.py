"""Apply one local LaMa prediction to an explicitly selected source region."""
from __future__ import annotations

import numpy as np

MAX_SIDE = 512
CONTEXT = 32


def crop_axis(first: int, last: int, length: int) -> slice:
    start, end = max(0, first - CONTEXT), min(length, last + CONTEXT)
    if end - start > MAX_SIDE:
        raise ValueError("The region and its context must fit in a 512-pixel crop")
    size = min(length, MAX_SIDE, max(128, end - start))
    start = min(max(0, start - (size - (end - start)) // 2), length - size)
    return slice(start, start + size)


def inpaint_region(image_rgba, mask, predict):
    if image_rgba.ndim != 3 or image_rgba.shape[2] != 4 or image_rgba.dtype != np.uint8:
        raise ValueError("LaMa requires uint8 RGBA")
    if mask.shape != image_rgba.shape[:2] or mask.dtype != np.bool_:
        raise ValueError("LaMa requires a source-grid boolean mask")
    ys, xs = np.flatnonzero(mask.any(axis=1)), np.flatnonzero(mask.any(axis=0))
    if not ys.size:
        raise ValueError("LaMa requires a nonempty region")
    crop = crop_axis(ys[0], ys[-1] + 1, mask.shape[0]), crop_axis(xs[0], xs[-1] + 1, mask.shape[1])
    window = image_rgba[crop]
    write = mask[crop]
    unknown = write | (window[..., 3] == 0)
    if unknown.all():
        raise ValueError("LaMa requires visible context outside the region")
    h, w = write.shape
    pad = ((0, max(128, (h + 7) // 8 * 8) - h), (0, max(128, (w + 7) // 8 * 8) - w))
    # Reflect the mask alongside RGB so pixels in the hole cannot reappear as padding.
    rgb = np.pad(window[..., :3], (*pad, (0, 0)), mode="reflect")
    unknown = np.pad(unknown, pad, mode="reflect")
    reconstructed = predict(rgb, unknown)
    if reconstructed.shape != rgb.shape or reconstructed.dtype != np.uint8:
        raise ValueError("LaMa returned invalid crop pixels")
    result = image_rgba.copy()
    result[crop][..., :3][write] = reconstructed[:h, :w][write]
    return {
        "pixels": result,
        "measurements": {"inpaintPixels": int(write.sum()), "inpaintCropWidth": w, "inpaintCropHeight": h},
    }


def bind_inpaint_region(source, permission_mask):
    from lama_model import predict

    used = False

    def inpaint_local_region(image_rgba, mask=None):
        nonlocal used
        if used:
            raise ValueError("One LaMa call per experiment")
        if image_rgba.shape != source.shape:
            raise ValueError("LaMa requires the current source grid")
        if mask is None:
            if permission_mask is None:
                raise ValueError("LaMa requires an explicit region mask")
            mask = permission_mask[..., 3] > 0
        elif not isinstance(mask, np.ndarray) or mask.shape != source.shape[:2] or mask.dtype != np.bool_:
            raise ValueError("LaMa requires a source-grid boolean mask")
        elif permission_mask is not None:
            mask = mask & (permission_mask[..., 3] > 0)
        def infer(rgb, unknown):
            nonlocal used
            used = True
            return predict(rgb, unknown)
        return inpaint_region(image_rgba, mask, infer)

    return inpaint_local_region
