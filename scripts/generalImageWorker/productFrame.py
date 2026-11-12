"""measure_product_frame and fit_product_to_frame: marketplace framing as numbers and as one deterministic step.

measure_product_frame reports where a subject sits in the frame (bounding box, the share of the frame its longest side
fills, centre offset) and how white the background is, so "fills 85 percent, centred, pure white" is checked instead of
judged by eye. fit_product_to_frame rescales the subject to a target fill, centres it on a flat background in linear
light and returns the same measurements for the result. Both keep the source canvas size and the source alpha channel.
"""
import numpy as _pf_np
from scipy import ndimage as _pf_ndi

PRODUCT_FRAME_REVISION = "product-frame-v2"
_pf_MAX_PIXELS = 4_194_304
_pf_MAX_ENLARGEMENT = 4.0


def _pf_inputs(image_rgba, subject_mask):
    image = _pf_np.asarray(image_rgba)
    if image.dtype != _pf_np.uint8 or image.ndim != 3 or image.shape[2] != 4:
        raise ValueError("image_rgba must be a uint8 HxWx4 array")
    height, width = image.shape[:2]
    if height < 2 or width < 2 or height * width > _pf_MAX_PIXELS:
        raise ValueError("image_rgba must hold between 4 and 4,194,304 pixels")
    mask = _pf_np.asarray(subject_mask)
    if mask.shape != (height, width):
        raise ValueError("subject_mask must be HxW on the image grid")
    alpha = mask.astype(_pf_np.float32)
    if mask.dtype == _pf_np.uint8:
        alpha /= 255.0
    alpha = _pf_np.clip(_pf_np.nan_to_num(alpha), 0.0, 1.0)
    if not (alpha > 0.5).any():
        raise ValueError("subject_mask is empty")
    return image, alpha, height, width


def _pf_measure(image, alpha, white_tolerance):
    height, width = alpha.shape
    solid = alpha > 0.5
    rows = _pf_np.flatnonzero(solid.any(axis=1))
    cols = _pf_np.flatnonzero(solid.any(axis=0))
    x0, x1, y0, y1 = int(cols[0]), int(cols[-1]) + 1, int(rows[0]), int(rows[-1]) + 1
    # Background is everything at least two pixels away from any subject coverage, so soft edges are not counted as off-white.
    background = ~_pf_ndi.binary_dilation(alpha > 0.02, iterations=2)
    rgb = image[..., :3]
    if background.any():
        values = rgb[background]
        white = float((values.min(axis=1) >= 255 - white_tolerance).mean())
        darkest = int(values.min())
    else:
        white, darkest = 1.0, 255
    return {
        "bboxX0": x0, "bboxY0": y0, "bboxX1": x1, "bboxY1": y1,
        "fillLongest": round(max((x1 - x0) / width, (y1 - y0) / height), 6),
        "fillArea": round(float(solid.mean()), 6),
        "centreOffsetX": round(((x0 + x1) / 2.0 - width / 2.0) / width, 6),
        "centreOffsetY": round(((y0 + y1) / 2.0 - height / 2.0) / height, 6),
        "backgroundWhiteFraction": round(white, 6),
        "backgroundDarkestChannel": darkest,
        "touchesFrame": int(x0 == 0 or y0 == 0 or x1 == width or y1 == height),
    }


def measure_product_frame(image_rgba, subject_mask, *, white_tolerance=0):
    """Framing and background numbers for one subject. white_tolerance (0-32) is how far below 255 a background channel may sit."""
    if not isinstance(white_tolerance, int) or isinstance(white_tolerance, bool) or not 0 <= white_tolerance <= 32:
        raise ValueError("white_tolerance must be an integer from 0 to 32")
    image, alpha, _, _ = _pf_inputs(image_rgba, subject_mask)
    return {"revision": PRODUCT_FRAME_REVISION, "measurements": _pf_measure(image, alpha, white_tolerance)}


def _pf_linear(values):
    v = values.astype(_pf_np.float32) / _pf_np.float32(255.0)
    return _pf_np.where(v <= 0.04045, v / _pf_np.float32(12.92), ((v + _pf_np.float32(0.055)) / _pf_np.float32(1.055)) ** _pf_np.float32(2.4)).astype(_pf_np.float32)


def _pf_srgb8(values):
    v = _pf_np.clip(values, 0.0, 1.0)
    return _pf_np.rint(_pf_np.where(v <= 0.0031308, v * 12.92, 1.055 * v ** (1.0 / 2.4) - 0.055) * 255.0).astype(_pf_np.uint8)


def fit_product_to_frame(image_rgba, subject_mask, *, fill=0.875, background=(255, 255, 255), feather_px=1.0, edge_inset_px=1):
    """Rescales the subject so its longest side fills `fill` of the frame, centred on a flat background.

    fill is 0.3-0.98 (0.875 targets an 85 percent rule with margin). feather_px (0-4) softens the mask edge before the
    resample. edge_inset_px (0-4, default 1) first pulls the mask in by that many pixels: the outermost pixels of a
    segmentation mask are part old background, and on a new background they show as a fringe. Enlarging more than 4x is refused: the subject is too small to hold up. The result is source-sized with the
    source alpha channel; the returned measurements describe the result.
    """
    image, alpha, height, width = _pf_inputs(image_rgba, subject_mask)
    if not isinstance(fill, (int, float)) or isinstance(fill, bool) or not 0.3 <= fill <= 0.98:
        raise ValueError("fill must be between 0.3 and 0.98")
    if not isinstance(feather_px, (int, float)) or isinstance(feather_px, bool) or not 0.0 <= feather_px <= 4.0:
        raise ValueError("feather_px must be between 0 and 4")
    if isinstance(edge_inset_px, bool) or not isinstance(edge_inset_px, int) or not 0 <= edge_inset_px <= 4:
        raise ValueError("edge_inset_px must be an integer from 0 to 4")
    colour = _pf_np.asarray(background)
    if colour.shape != (3,) or not _pf_np.all((colour >= 0) & (colour <= 255)):
        raise ValueError("background must be three sRGB values from 0 to 255")
    before = _pf_measure(image, alpha, 0)
    if edge_inset_px > 0:
        inset = _pf_ndi.binary_erosion(alpha > 0.5, iterations=edge_inset_px)
        # A subject too thin to survive the inset keeps its mask rather than vanishing.
        if inset.any():
            alpha = _pf_np.where(inset, alpha, 0.0).astype(_pf_np.float32)
            before = dict(before, **{key: value for key, value in _pf_measure(image, alpha, 0).items() if key.startswith("bbox")})
    x0, y0, x1, y1 = before["bboxX0"], before["bboxY0"], before["bboxX1"], before["bboxY1"]
    scale = fill / max((x1 - x0) / width, (y1 - y0) / height)
    if scale > _pf_MAX_ENLARGEMENT:
        raise ValueError("the subject would be enlarged more than 4x")
    # The feather never grows coverage past the mask, so no background pixel is carried along as subject.
    soft = _pf_np.minimum(_pf_ndi.gaussian_filter(alpha, feather_px), _pf_np.maximum(alpha, 0.0)) if feather_px > 0 else alpha
    pad = 2
    cy0, cy1, cx0, cx1 = max(0, y0 - pad), min(height, y1 + pad), max(0, x0 - pad), min(width, x1 + pad)
    crop_alpha = soft[cy0:cy1, cx0:cx1]
    crop_rgb = _pf_np.empty(crop_alpha.shape + (3,), _pf_np.float32)
    for channel in range(3):
        crop_rgb[..., channel] = _pf_linear(image[cy0:cy1, cx0:cx1, channel]) * crop_alpha
    if scale < 1.0:
        # Pre-blur at the Nyquist width of the reduction so thin detail does not alias.
        sigma = 0.5 / scale - 0.5
        crop_alpha = _pf_ndi.gaussian_filter(crop_alpha, sigma)
        for channel in range(3):
            crop_rgb[..., channel] = _pf_ndi.gaussian_filter(crop_rgb[..., channel], sigma)
    out_h = max(1, int(round(crop_alpha.shape[0] * scale)))
    out_w = max(1, int(round(crop_alpha.shape[1] * scale)))
    zoom = (out_h / crop_alpha.shape[0], out_w / crop_alpha.shape[1])
    placed_alpha = _pf_np.clip(_pf_ndi.zoom(crop_alpha, zoom, order=1, mode="nearest", grid_mode=True), 0.0, 1.0)
    out_h, out_w = placed_alpha.shape
    # One channel at a time keeps the peak well inside the sandbox's 512 MiB at 4 megapixels.
    placed_rgb = _pf_np.empty((out_h, out_w, 3), _pf_np.float32)
    for channel in range(3):
        placed_rgb[..., channel] = _pf_np.clip(_pf_ndi.zoom(crop_rgb[..., channel], zoom, order=1, mode="nearest", grid_mode=True), 0.0, 1.0)
    del crop_rgb, crop_alpha
    # The subject's own box is centred, not the padded crop, so the result is centred to the pixel.
    box_w, box_h = (x1 - x0) * scale, (y1 - y0) * scale
    left = int(round((width - box_w) / 2.0 - (x0 - cx0) * scale))
    top = int(round((height - box_h) / 2.0 - (y0 - cy0) * scale))
    canvas_rgb = _pf_np.broadcast_to(_pf_linear(colour.astype(_pf_np.uint8)), (height, width, 3)).copy()
    canvas_alpha = _pf_np.zeros((height, width), _pf_np.float32)
    sy0, sx0 = max(0, -top), max(0, -left)
    dy0, dx0 = max(0, top), max(0, left)
    span_h, span_w = min(out_h - sy0, height - dy0), min(out_w - sx0, width - dx0)
    if span_h > 0 and span_w > 0:
        a = placed_alpha[sy0:sy0 + span_h, sx0:sx0 + span_w]
        region = canvas_rgb[dy0:dy0 + span_h, dx0:dx0 + span_w]
        canvas_rgb[dy0:dy0 + span_h, dx0:dx0 + span_w] = placed_rgb[sy0:sy0 + span_h, sx0:sx0 + span_w] + region * (1.0 - a[..., None])
        canvas_alpha[dy0:dy0 + span_h, dx0:dx0 + span_w] = a
    del placed_rgb
    pixels = _pf_np.empty_like(image)
    for channel in range(3):
        pixels[..., channel] = _pf_srgb8(canvas_rgb[..., channel])
    del canvas_rgb
    pixels[..., 3] = image[..., 3]
    measurements = _pf_measure(pixels, canvas_alpha, 0)
    measurements["scale"] = round(float(scale), 6)
    measurements["fillLongestBefore"] = before["fillLongest"]
    measurements["edgeInsetPx"] = edge_inset_px
    return {"revision": PRODUCT_FRAME_REVISION, "pixels": pixels, "subject_alpha": canvas_alpha, "measurements": measurements}
