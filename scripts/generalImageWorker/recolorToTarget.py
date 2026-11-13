"""recolor_to_target: move a masked region's colour to a stated sRGB swatch and report how close it landed.

Shading is treated as what it physically is, a multiplier on the surface colour: every pixel becomes the target colour
scaled by that pixel's luminance relative to the region's median luminance. A pixel at the median becomes the swatch
exactly, darker and brighter pixels stay darker and brighter by the same ratio, and nothing is pushed out of gamut unless
the surface is brighter than the swatch can be. Nothing beyond the mask's refined edge and its surface-coloured rim changes, the alpha channel is the source's, and
the result carries CIEDE2000 distances to the target before and after, so "matches the swatch" is a number.

Details that are not the surface's own colour (white labels, dark lettering, chrome fittings) are left as they are: a
pixel is recoloured in proportion to how much of the surface's own saturation it has, which shading does not change, so
neutral details stay and shaded or highlighted surface is still recoloured. A pattern of several strong hues is still a job for an image edit, not this helper.

Details the caller names (protect_mask) are never recoloured, and their edge is unmixed: a pixel there is read as a mix of
the local surface colour and the detail's own edge colour, in linear light, and only its surface share is recoloured, so
the soft border a detail had in the photo keeps neither a rim of the old colour nor a cut-out step.
"""
import numpy as _rct_np
from scipy import ndimage as _rct_ndi

RECOLOR_TO_TARGET_REVISION = "recolor-to-target-v6"
_rct_MAX_PIXELS = 4_194_304
_rct_MIN_PIXELS = 16
_rct_SAMPLE = 200_000
_rct_BLOCK = 262_144
_rct_BAND_BLOCK = 65_536
# How saturated a pixel is as a fraction of the surface's own saturation (0 neutral, 1 the surface's median). Below the
# first value a pixel is a neutral detail on the surface, above the second it is the surface. Measured on a real product
# photo, shade and highlights spread the surface from about 0.5 to 2, while labels, numerals and locks sit under 0.3
# (under 2% of the object). A surface closer to neutral than _rct_MIN_SURFACE has no colour to tell details by.
_rct_DETAIL_BELOW, _rct_SURFACE_ABOVE, _rct_MIN_SURFACE = 0.2, 0.45, 0.05
# A pixel just outside the mask joins it only when it is plainly the surface's colour: at least this share of its saturation
# and this close to its hue (chromaticity distance off the neutral-to-surface axis).
_rct_GROW_SATURATION, _rct_GROW_HUE = 0.6, 0.04
# Kept-detail edges: how far outside a protect mask's edge pixels are unmixed (8-connected), the radius of the windows that
# set the local surface and kept colours, and when two colours are too close to unmix or a pixel is not a mix of them.
# Measured in .codex/gia-rough-edges.md (Lane 3).
_rct_BAND_OUT, _rct_SURFACE_RADIUS, _rct_KEPT_RADIUS = 2, 4, 2
_rct_MIN_APART, _rct_MAX_RESIDUAL, _rct_MAX_STRAY, _rct_MIN_COVER, _rct_NOISE = 0.05, 0.35, 0.1, 0.05, 2.0
_rct_WHITE = _rct_np.array([0.95047, 1.0, 1.08883], _rct_np.float64)
_rct_TO_XYZ = _rct_np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]], _rct_np.float64)


_rct_LUMA = _rct_np.array([0.2126729, 0.7151522, 0.0721750], _rct_np.float64)


def _rct_linear(rgb8):
    v = _rct_np.asarray(rgb8, _rct_np.float64) / 255.0
    return _rct_np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def _rct_encode(linear):
    return _rct_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * _rct_np.maximum(linear, 0.0) ** (1.0 / 2.4) - 0.055)


def _rct_lab(rgb8):
    linear = _rct_linear(rgb8)
    xyz = linear @ _rct_TO_XYZ.T / _rct_WHITE
    f = _rct_np.where(xyz > 216.0 / 24389.0, _rct_np.cbrt(xyz), (24389.0 / 27.0 * xyz + 16.0) / 116.0)
    return _rct_np.stack([116.0 * f[..., 1] - 16.0, 500.0 * (f[..., 0] - f[..., 1]), 200.0 * (f[..., 1] - f[..., 2])], axis=-1)


def _rct_de2000(lab1, lab2):
    l1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    l2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]
    c_bar = (_rct_np.hypot(a1, b1) + _rct_np.hypot(a2, b2)) / 2.0
    g = 0.5 * (1.0 - _rct_np.sqrt(c_bar ** 7 / (c_bar ** 7 + 25.0 ** 7)))
    a1p, a2p = (1.0 + g) * a1, (1.0 + g) * a2
    c1p, c2p = _rct_np.hypot(a1p, b1), _rct_np.hypot(a2p, b2)
    h1p = _rct_np.degrees(_rct_np.arctan2(b1, a1p)) % 360.0
    h2p = _rct_np.degrees(_rct_np.arctan2(b2, a2p)) % 360.0
    dl, dc = l2 - l1, c2p - c1p
    dh = h2p - h1p
    dh = _rct_np.where(dh > 180.0, dh - 360.0, _rct_np.where(dh < -180.0, dh + 360.0, dh))
    dh = _rct_np.where(c1p * c2p == 0.0, 0.0, dh)
    dH = 2.0 * _rct_np.sqrt(c1p * c2p) * _rct_np.sin(_rct_np.radians(dh) / 2.0)
    l_bar, cp_bar = (l1 + l2) / 2.0, (c1p + c2p) / 2.0
    h_sum = h1p + h2p
    h_bar = _rct_np.where(c1p * c2p == 0.0, h_sum, _rct_np.where(_rct_np.abs(h1p - h2p) <= 180.0, h_sum / 2.0, _rct_np.where(h_sum < 360.0, (h_sum + 360.0) / 2.0, (h_sum - 360.0) / 2.0)))
    t = 1.0 - 0.17 * _rct_np.cos(_rct_np.radians(h_bar - 30.0)) + 0.24 * _rct_np.cos(_rct_np.radians(2.0 * h_bar)) + 0.32 * _rct_np.cos(_rct_np.radians(3.0 * h_bar + 6.0)) - 0.20 * _rct_np.cos(_rct_np.radians(4.0 * h_bar - 63.0))
    sl = 1.0 + 0.015 * (l_bar - 50.0) ** 2 / _rct_np.sqrt(20.0 + (l_bar - 50.0) ** 2)
    sc, sh = 1.0 + 0.045 * cp_bar, 1.0 + 0.015 * cp_bar * t
    rt = -2.0 * _rct_np.sqrt(cp_bar ** 7 / (cp_bar ** 7 + 25.0 ** 7)) * _rct_np.sin(_rct_np.radians(60.0 * _rct_np.exp(-((h_bar - 275.0) / 25.0) ** 2)))
    return _rct_np.sqrt((dl / sl) ** 2 + (dc / sc) ** 2 + (dH / sh) ** 2 + rt * (dc / sc) * (dH / sh))


def _rct_chromaticity(linear):
    return linear / _rct_np.maximum(linear.sum(axis=-1, keepdims=True), 1e-6)


def _rct_protect(protect_mask, shape):
    """The union of up to four keep masks as a float32 HxW field in [0, 1]."""
    masks = list(protect_mask) if isinstance(protect_mask, (list, tuple)) else [protect_mask]
    if not 1 <= len(masks) <= 4:
        raise ValueError("protect_mask must be one HxW mask or a list of 1 to 4")
    keep = _rct_np.zeros(shape, _rct_np.float32)
    for raw in masks:
        mask = _rct_np.asarray(raw)
        if mask.shape != shape:
            raise ValueError("protect_mask must be HxW on the image grid")
        if mask.dtype == _rct_np.bool_:
            value = mask.astype(_rct_np.float32)
        elif mask.dtype == _rct_np.uint8:
            value = mask.astype(_rct_np.float32) / _rct_np.float32(255.0)
        elif mask.dtype.kind == "f":
            value = mask.astype(_rct_np.float32)
            if not _rct_np.isfinite(value).all() or float(value.min()) < 0.0 or float(value.max()) > 1.0:
                raise ValueError("a float protect_mask must hold values from 0 to 1")
        else:
            raise ValueError("protect_mask must be bool, uint8 or float")
        _rct_np.maximum(keep, value, out=keep)
    return keep


def _rct_local_stats(rgb_crop, select, radius, ys, xs, spread=False):
    """At each (ys, xs): the mean linear colour of the selected pixels in the (2*radius+1)^2 window around it, the share
    of the window they fill and, with spread=True, their per-channel variance. One float32 channel at a time, so a
    4.19 MP crop stays well inside the sandbox's memory."""
    size = 2 * radius + 1
    lut = _rct_linear(_rct_np.arange(256)).astype(_rct_np.float32)
    floor = _rct_ndi.uniform_filter(select.astype(_rct_np.float32), size=size, mode="constant")
    cover = floor[ys, xs]
    _rct_np.maximum(floor, _rct_np.float32(1e-6), out=floor)
    mean = _rct_np.empty((ys.size, 3), _rct_np.float32)
    variance = _rct_np.empty((ys.size, 3), _rct_np.float32) if spread else None
    for c in range(3):
        channel = _rct_np.where(select, lut[rgb_crop[..., c]], _rct_np.float32(0.0))
        mean[:, c] = (_rct_ndi.uniform_filter(channel, size=size, mode="constant") / floor)[ys, xs]
        if spread:
            channel *= channel
            square = (_rct_ndi.uniform_filter(channel, size=size, mode="constant") / floor)[ys, xs]
            variance[:, c] = _rct_np.maximum(square - mean[:, c] * mean[:, c], 0.0)
        del channel
    return mean, cover, variance


def _rct_protect_band(kept, region, visible):
    """Where a kept detail meets the recoloured region: the band to unmix and the pure pixels either side, in a crop."""
    ring_out = _rct_BAND_OUT + _rct_SURFACE_RADIUS + 2
    if region is None or not kept.any() or not region.any():
        return None
    ys, xs = _rct_np.nonzero(kept)
    height, width = kept.shape
    y0, y1 = max(0, int(ys.min()) - ring_out), min(height, int(ys.max()) + ring_out + 1)
    x0, x1 = max(0, int(xs.min()) - ring_out), min(width, int(xs.max()) + ring_out + 1)
    del ys, xs
    square = _rct_np.ones((3, 3), bool)
    k, r, v = kept[y0:y1, x0:x1], region[y0:y1, x0:x1], visible[y0:y1, x0:x1]
    near_kept = _rct_ndi.binary_dilation(k, structure=square, iterations=_rct_BAND_OUT)
    inner = _rct_ndi.binary_erosion(k, structure=square, border_value=1)
    # The band is the kept detail's outermost row and the pixels within _rct_BAND_OUT outside it, next to the region.
    band = (near_kept & ~inner) & _rct_ndi.binary_dilation(r, structure=square, iterations=_rct_BAND_OUT + 1) & v
    if not band.any():
        return None
    from_surface = r & v & ~near_kept & _rct_ndi.binary_dilation(k, structure=square, iterations=ring_out - 1)
    # The kept detail's own colour is read on its outermost row and on the row inside it, separately: the outer row may
    # itself be mixed with the surface, the inner one may already be the detail's face rather than its border.
    from_kept = (k & v & ~inner, inner & v & ~_rct_ndi.binary_erosion(inner, structure=square, border_value=1))
    return y0, y1, x0, x1, band, from_surface, from_kept


def recolor_to_target(image_rgba, edit_mask, target_srgb, *, match_lightness=True, strength=1.0, feather_px=1.0, keep_details=True, grow_px=2,
                      refine_edges=True, protect_mask=None):
    """Recolours the masked region to target_srgb (three values 0-255), keeping its shading as a luminance ratio.

    match_lightness=False keeps each pixel's own luminance and takes only the swatch's hue and chroma. strength (0-1)
    scales the change. keep_details=False recolours every masked pixel, including labels, lettering and fittings.
    grow_px (0-6, default 2) lets the mask reach that many pixels further, and fills holes in it, but only into pixels that are
    plainly the surface's own colour: a segmentation mask usually stops a pixel or two short of the edge and would leave a rim
    of the old colour. grow_px=0 with refine_edges=False changes nothing outside edit_mask.
    feather_px (0-4) softens the inner edge of the mask; the weight never exceeds the mask, so outside pixels are untouched.
    refine_edges (default True) first moves a hard mask's edge onto the photo's own edge within 3 px (refine_mask_edges,
    shipped with this helper); grow and feather then work from that edge. A soft mask is used as given, and
    refine_edges=False reproduces recolor-to-target-v4 exactly.
    protect_mask: one HxW mask, or a list of up to 4 (bool, uint8 0-255 or float 0-1), of details to keep (a label, piping,
    legs, handles). A pixel at >= 0.5 is never recoloured by the mask, its growth or its feather; within 2 px outside a protect
    edge, and on its outermost pixel row, a pixel that is a mix of the surface and the detail is recoloured in proportion
    to its surface share and the detail's colour is left as it was. protect_mask=None is recolor-to-target-v5 exactly.
    """
    image = _rct_np.asarray(image_rgba)
    if image.dtype != _rct_np.uint8 or image.ndim != 3 or image.shape[2] != 4:
        raise ValueError("image_rgba must be a uint8 HxWx4 array")
    height, width = image.shape[:2]
    if height * width > _rct_MAX_PIXELS:
        raise ValueError("image_rgba must hold at most 4,194,304 pixels")
    mask = _rct_np.asarray(edit_mask)
    if mask.shape != (height, width):
        raise ValueError("edit_mask must be HxW on the image grid")
    weight = mask.astype(_rct_np.float32)
    if mask.dtype == _rct_np.uint8:
        weight /= 255.0
    weight = _rct_np.clip(_rct_np.nan_to_num(weight), 0.0, 1.0)
    target = _rct_np.asarray(target_srgb, _rct_np.float64)
    if target.shape != (3,) or not _rct_np.all((target >= 0) & (target <= 255)):
        raise ValueError("target_srgb must be three sRGB values from 0 to 255")
    if isinstance(strength, bool) or not isinstance(strength, (int, float)) or not 0.0 <= strength <= 1.0:
        raise ValueError("strength must be between 0 and 1")
    if isinstance(grow_px, bool) or not isinstance(grow_px, int) or not 0 <= grow_px <= 6:
        raise ValueError("grow_px must be an integer from 0 to 6")
    if not isinstance(keep_details, bool):
        raise ValueError("keep_details must be True or False")
    if isinstance(feather_px, bool) or not isinstance(feather_px, (int, float)) or not 0.0 <= feather_px <= 4.0:
        raise ValueError("feather_px must be between 0 and 4")
    if not isinstance(refine_edges, bool):
        raise ValueError("refine_edges must be True or False")
    keep = None if protect_mask is None else _rct_protect(protect_mask, (height, width))
    kept = None if keep is None else keep >= 0.5
    # Only a hard mask has a stepped edge to move; a soft mask's own ramp is kept.
    refined = refine_edges and bool(_rct_np.isin(weight, (0.0, 1.0)).all())
    given = weight > 0.5
    if refined:
        weight = refine_mask_edges(image, weight, radius_px=3)
    # Fully transparent source pixels carry no colour to measure or move.
    inside = (weight > 0.5) & (image[..., 3] > 0)
    if kept is not None:
        inside &= ~kept
    count = int(inside.sum())
    if count < _rct_MIN_PIXELS:
        raise ValueError("edit_mask must cover at least 16 visible pixels")
    # Statistics come from an even sample of the region and pixels are converted in blocks, so a 4-megapixel mask stays well
    # inside the sandbox's memory.
    inside_index = _rct_np.flatnonzero(inside.ravel())
    sample = inside_index[:: max(1, inside_index.size // _rct_SAMPLE)]
    flat_rgb = image[..., :3].reshape(-1, 3)
    goal = _rct_lab(target)
    target_linear = _rct_linear(target)
    target_luminance = float(target_linear @ _rct_LUMA)
    sample_linear = _rct_linear(flat_rgb[sample])
    surface_chroma = _rct_np.median(_rct_chromaticity(sample_linear), axis=0)
    # A near-neutral surface has no colour of its own to tell details by, so everything in the mask is the surface.
    axis = surface_chroma - 1.0 / 3.0
    protect = keep_details and float(_rct_np.linalg.norm(axis)) >= _rct_MIN_SURFACE

    def surface_share(linear):
        if not protect:
            return _rct_np.ones(linear.shape[0])
        saturation = (_rct_chromaticity(linear) - 1.0 / 3.0) @ axis / float(axis @ axis)
        t = _rct_np.clip((saturation - _rct_DETAIL_BELOW) / (_rct_SURFACE_ABOVE - _rct_DETAIL_BELOW), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)

    # The mask reaches into neighbouring pixels and holes that carry the surface's colour, never into anything else.
    grown = 0
    if grow_px > 0 and float(_rct_np.linalg.norm(axis)) >= _rct_MIN_SURFACE:
        solid = inside
        # A refined edge pixel inside the mask but short of full weight may join too, so the rim reaches 1 wherever it is surface.
        open_ = (weight < 1.0) if refined else ~solid
        if kept is not None:
            open_ = open_ & ~kept
        reach = (_rct_ndi.binary_dilation(solid, structure=_rct_np.ones((3, 3), bool), iterations=grow_px) | _rct_ndi.binary_fill_holes(solid)) & open_ & (image[..., 3] > 0)
        candidates = _rct_np.flatnonzero(reach.ravel())
        if candidates.size:
            offset = _rct_chromaticity(_rct_linear(flat_rgb[candidates])) - 1.0 / 3.0
            saturation = offset @ axis / float(axis @ axis)
            off_axis = _rct_np.linalg.norm(offset - saturation[..., None] * axis, axis=-1)
            joined = candidates[(saturation >= _rct_GROW_SATURATION) & (off_axis <= _rct_GROW_HUE)]
            weight.ravel()[joined] = 1.0
            # Counted against the caller's mask: a refined edge pixel lifted to full weight was already the caller's.
            grown = int((~given.ravel()[joined]).sum())
    region = None if kept is None else (weight >= 0.5) & ~kept
    # The feather softens the edge of the final mask, after it has grown, and never reaches past it.
    if feather_px > 0:
        weight = _rct_np.minimum(_rct_ndi.gaussian_filter(weight, feather_px), weight)
    weight = _rct_np.where(image[..., 3] > 0, weight, 0.0) * float(strength)
    band = None
    if kept is not None:
        # A kept pixel is never recoloured by the mask, its growth or its feather; the mixed pixels along a kept
        # detail's edge are unmixed below instead.
        weight *= 1.0 - keep
        del keep
        band = _rct_protect_band(kept, region, image[..., 3] > 0)
        if band is not None:
            crop = weight[band[0]:band[1], band[2]:band[3]]
            band_weight = crop[band[4]].astype(_rct_np.float64)
            # A mixed edge pixel takes the strongest weight the mask has next to it (its strength and feather), so it
            # follows the surface beside it, also where the mask stopped short of the detail.
            band_reach = _rct_ndi.maximum_filter(crop, size=2 * _rct_BAND_OUT + 3)[band[4]].astype(_rct_np.float64)
            crop[band[4]] = 0.0
    # The surface's own pixels set the anchor and the measurements; a label or fitting is not part of "the colour".
    surface = surface_share(sample_linear) > 0.5
    if int(surface.sum()) < _rct_MIN_PIXELS:
        surface = _rct_np.ones(sample.size, bool)
    surface_sample = sample[surface]
    median = _rct_np.median(_rct_lab(flat_rgb[surface_sample]), axis=0)
    median_luminance = float(_rct_np.median(sample_linear[surface] @ _rct_LUMA))
    # With lightness matched, the region's median luminance lands on the swatch; otherwise each pixel keeps its own
    # luminance and takes only the swatch's hue and chroma.
    anchor = median_luminance if match_lightness else target_luminance
    if anchor <= 1e-6:
        raise ValueError("the region or the target is too dark to carry a colour")
    pixels = image.copy()
    out_rgb = pixels[..., :3].reshape(-1, 3)
    flat_weight = weight.ravel()
    active_index = _rct_np.flatnonzero(flat_weight > 0)
    clipped_count = 0
    for start in range(0, active_index.size, _rct_BLOCK):
        index = active_index[start:start + _rct_BLOCK]
        source_linear = _rct_linear(flat_rgb[index])
        moved = (source_linear @ _rct_LUMA / anchor)[..., None] * target_linear
        clipped_count += int((moved > 1.0 + 1e-6).any(axis=-1).sum())
        moved = _rct_np.clip(moved, 0.0, 1.0)
        w = (flat_weight[index] * surface_share(source_linear))[..., None].astype(_rct_np.float64)
        # The blend is in linear light, so a feathered edge has no dark or bright seam.
        mixed = source_linear * (1.0 - w) + moved * w
        out_rgb[index] = _rct_np.clip(_rct_np.rint(_rct_encode(mixed) * 255.0), 0, 255).astype(_rct_np.uint8)
    unmixed = 0
    if band is not None:
        y0, y1, x0, x1, ring, from_surface, from_kept = band
        rgb_crop = image[y0:y1, x0:x1, :3]
        # The local surface colour comes from the surface's own pixels, not from details on it.
        chosen = _rct_np.flatnonzero(from_surface.ravel())
        for start in range(0, chosen.size, _rct_BLOCK):
            block = chosen[start:start + _rct_BLOCK]
            share = surface_share(_rct_linear(rgb_crop.reshape(-1, 3)[block]))
            from_surface.ravel()[block[share <= 0.5]] = False
        ys, xs = _rct_np.nonzero(ring)
        surface_mean, surface_cover, surface_variance = _rct_local_stats(rgb_crop, from_surface, _rct_SURFACE_RADIUS, ys, xs, spread=True)
        # Of the two rows, the one further from the local surface colour is the purer kept colour.
        kept_mean, kept_cover, _ = _rct_local_stats(rgb_crop, from_kept[0], _rct_KEPT_RADIUS, ys, xs)
        deeper_mean, deeper_cover, _ = _rct_local_stats(rgb_crop, from_kept[1], _rct_KEPT_RADIUS, ys, xs)
        deeper = (deeper_cover > 1e-6) & ((kept_cover <= 1e-6) | (((deeper_mean - surface_mean) ** 2).sum(-1) > ((kept_mean - surface_mean) ** 2).sum(-1)))
        kept_mean[deeper], kept_cover[deeper] = deeper_mean[deeper], deeper_cover[deeper]
        del deeper_mean, deeper_cover, deeper
        inside_kept = kept[y0:y1, x0:x1][ys, xs]
        band_index = (ys + y0) * width + (xs + x0)
        del ring, from_surface, from_kept, ys, xs

        def recoloured(linear):
            return _rct_np.clip((linear @ _rct_LUMA / anchor)[:, None] * target_linear, 0.0, 1.0)

        for start in range(0, band_index.size, _rct_BAND_BLOCK):
            part_of = slice(start, start + _rct_BAND_BLOCK)
            x = _rct_linear(flat_rgb[band_index[part_of]])
            cs = surface_mean[part_of].astype(_rct_np.float64)
            cp = kept_mean[part_of].astype(_rct_np.float64)
            # Each band pixel is read as a mix f * (local surface colour) + (1 - f) * (local kept colour) in linear
            # light, and only its surface part is recoloured: the pixel less its kept share, x - (1 - f) * kept, leaning
            # on the local surface colour as f falls, so a pixel that is nearly all kept detail is nearly unchanged.
            span = cs - cp
            apart = _rct_np.maximum((span * span).sum(-1), 1e-12)
            length = _rct_np.sqrt(apart)
            f = _rct_np.clip(((x - cp) * span).sum(-1) / apart, 0.0, 1.0)
            residual = _rct_np.linalg.norm(x - cp - f[:, None] * span, axis=-1) / length
            # The surface's own texture spreads it along the span too: a pixel within _rct_NOISE standard deviations of
            # the local surface colour is all surface, and two colours closer than that cannot be unmixed.
            noise = _rct_NOISE * _rct_np.sqrt((surface_variance[part_of] * span * span).sum(-1) / apart)
            f = 1.0 - _rct_np.clip(((1.0 - f) * length - noise) / _rct_np.maximum(length - noise, 1e-12), 0.0, 1.0)
            # How well the pixel fits the two-colour mix: fully up to _rct_MAX_RESIDUAL, not at all from twice that.
            # Without the surface's own pixels close by there is no evidence the pixel touches the surface at all.
            # The surface part the mix implies must itself look like the surface: no channel below zero, and the local
            # surface colour's chromaticity, so a third colour (a shadow, a backdrop) is not read as a mix.
            own = x - (1.0 - f)[:, None] * cp
            stray = _rct_np.maximum(-own, 0.0).sum(-1) / (x.sum(-1) + 1e-3)
            stray += _rct_np.linalg.norm(_rct_chromaticity(_rct_np.maximum(own, 0.0)) - _rct_chromaticity(cs), axis=-1)
            fit = _rct_np.clip(2.0 - residual / _rct_MAX_RESIDUAL, 0.0, 1.0) * _rct_np.clip(2.0 - stray / _rct_MAX_STRAY, 0.0, 1.0)
            fit[(surface_cover[part_of] < _rct_MIN_COVER) | (kept_cover[part_of] <= 1e-6) | (length < _rct_np.maximum(_rct_MIN_APART, 2.0 * noise))] = 0.0
            part = f[:, None] * own + (f * (1.0 - f))[:, None] * cs
            mixed = _rct_np.clip(x + band_reach[part_of][:, None] * (recoloured(part) - part), 0.0, 1.0)
            # A pixel that is not such a mix is left as it is inside a kept detail and takes the mask's own weight
            # outside one.
            other = x.copy()
            outside = ~inside_kept[part_of] & (fit < 1.0)
            if outside.any():
                w = (band_weight[part_of][outside] * surface_share(x[outside]))[:, None]
                other[outside] = x[outside] * (1.0 - w) + recoloured(x[outside]) * w
            mixed = fit[:, None] * mixed + (1.0 - fit)[:, None] * other
            out_rgb[band_index[part_of]] = _rct_np.clip(_rct_np.rint(_rct_encode(mixed) * 255.0), 0, 255).astype(_rct_np.uint8)
            unmixed += int(((fit > 0.0) & (f > 1e-3)).sum())
    result_lab = _rct_lab(out_rgb[surface_sample])
    after = _rct_np.median(result_lab, axis=0)
    reference = goal if match_lightness else _rct_np.array([after[0], goal[1], goal[2]])
    before_reference = goal if match_lightness else _rct_np.array([median[0], goal[1], goal[2]])
    per_pixel = _rct_de2000(result_lab, reference)
    return {
        "revision": RECOLOR_TO_TARGET_REVISION,
        "pixels": pixels,
        "measurements": {
            "deltaE2000Before": round(float(_rct_de2000(median, before_reference)), 4),
            "deltaE2000After": round(float(_rct_de2000(after, reference)), 4),
            "deltaE2000P95": round(float(_rct_np.percentile(per_pixel, 95)), 4),
            "recoloredPixels": count,
            "grownPixels": grown,
            "detailPixelsKept": int(round((1.0 - float(surface.mean())) * count)),
            "gamutClippedFraction": round(clipped_count / active_index.size, 6) if active_index.size else 0.0,
            "lightnessMatched": int(bool(match_lightness)),
            "edgesRefined": int(refined),
            "protectedPixels": 0 if kept is None else int((kept & (image[..., 3] > 0)).sum()),
            "protectEdgeUnmixed": unmixed,
        },
    }
