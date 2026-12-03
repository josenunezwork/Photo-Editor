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

The region's own outer contour is unmixed the same way (unmix_edges=True): the background around it is an implicit kept
colour, estimated locally from the pixels beyond the edge, so an anti-aliased edge pixel keeps its background share and
only its surface share is recoloured. Decisions are smoothed along each boundary, so a continuous outline stays continuous.

The shading ratio keeps texture contrast in linear light, which in lightness shrinks it when a pale surface turns dark
and inflates it when a dark one turns pale; texture=1 carries the source's fine texture across at its own L* amplitude.
"""
import numpy as _rct_np
from scipy import ndimage as _rct_ndi

RECOLOR_TO_TARGET_REVISION = "recolor-to-target-v12"
_rct_MAX_PIXELS = 4_194_304
_rct_MIN_PIXELS = 16
_rct_SAMPLE = 200_000
_rct_BLOCK = 262_144
_rct_BAND_BLOCK = 65_536
# Studio-white background / hole detection: exterior pixels with L* > _rct_WHITE_L and C* < _rct_WHITE_C mark a
# studio-white backdrop; interior holes matching that range are excluded unless the surface itself is white (L* > _rct_WHITE_SURF_L).
# On a chromatic surface, anti-aliased rim pixels with L* < _rct_WHITE_RIM_L and C* >= _rct_WHITE_RIM_C along the surface
# hue stay eligible for unmixing/growth instead of being locked into white_bg; studio-white-bounded outer-edge growth
# reaches up to _rct_WHITE_OUTER_GROW px over the full object height without crossing any white gap.
_rct_WHITE_L, _rct_WHITE_C, _rct_WHITE_SURF_L = 90.0, 8.0, 88.0
_rct_WHITE_RIM_L, _rct_WHITE_RIM_C, _rct_WHITE_OUTER_GROW = 96.0, 4.5, 12
_rct_BACKDROP_DELTA, _rct_BACKDROP_MIN_L, _rct_HOLE_MIN_PIXELS = 16, 75.0, 6
_rct_COMPACT_APERTURE_MAX_PIXELS = 100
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
_rct_HARDWARE_OUT = 3
_rct_MIN_APART, _rct_MAX_RESIDUAL, _rct_MAX_STRAY, _rct_MIN_COVER, _rct_NOISE = 0.05, 0.35, 0.1, 0.05, 2.0
# Outer contour: the region's last _rct_OUTER_IN rows and the _rct_OUTER_OUT px outside it are unmixed against the local
# background, read in windows of radius _rct_OUTER_RADIUS beyond the band. A kept detail first takes in up to _rct_EXTEND px
# of adjoining pixels that look like it and unlike the surface; the fit of the two-colour mix is smoothed along a
# boundary with a Gaussian of _rct_ALONG px; a fleck is more than _rct_FLECK L* beyond both colours either side; a
# background pixel with less than _rct_FAINT surface share is left exactly as it was.
# Measured in .codex/gia-rough-edges.md (Lane 4).
_rct_OUTER_IN, _rct_OUTER_OUT, _rct_OUTER_RADIUS, _rct_EXTEND, _rct_ALONG, _rct_FLECK, _rct_FAINT = 2, 3, 5, 3, 1.5, 6.0, 0.05
# Texture: the lightness above a Gaussian low-pass of _rct_TEXTURE px, its outliers (seams, piping) beyond _rct_KNEE robust
# standard deviations left to the shading, a pixel never darkened below _rct_FLOOR of its lightness, and the reported ratio
# read above a low-pass of _rct_GRAIN px. Measured in .codex/gia-rough-edges.md (Lane 5).
_rct_TEXTURE, _rct_KNEE, _rct_FLOOR, _rct_GRAIN = 5.0, 12.0, 0.5, 2.5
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


def _rct_local_stats(rgb_crop, select, radius, ys, xs, spread=False, lut=None):
    """At each (ys, xs): the mean linear colour of the selected pixels in the (2*radius+1)^2 window around it, the share
    of the window they fill and, with spread=True, their per-channel variance. One float32 channel at a time, so a
    4.19 MP crop stays well inside the sandbox's memory. lut maps the 0-255 values (default: linear light)."""
    size = 2 * radius + 1
    if lut is None:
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


def _rct_protect_band(kept, region, visible, white_bg=None, hardware_reach=None, auto_hw=None):
    """Where a kept detail meets the recoloured region: the band to unmix and the pure pixels either side, in a crop."""
    surface_radius = _rct_SURFACE_RADIUS + (2 if auto_hw is not None else 0)
    reach_out = _rct_HARDWARE_OUT if hardware_reach is not None else _rct_BAND_OUT
    ring_out = reach_out + surface_radius + 2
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
    if hardware_reach is not None:
        near_kept |= hardware_reach[y0:y1, x0:x1]
    inner = _rct_ndi.binary_erosion(k, structure=square, border_value=1)
    if auto_hw is not None:
        # Let auto-detected hardware rims resolve 2 px inward so minor over-segmentation into near-neutral paint
        # can be softly matted out without ever touching explicit user protect masks' interior.
        hw_crop = auto_hw[y0:y1, x0:x1]
        explicit_crop = k & ~hw_crop
        hw_inner = _rct_ndi.binary_erosion(hw_crop, structure=square, iterations=2, border_value=1)
        explicit_inner = _rct_ndi.binary_erosion(explicit_crop, structure=square, border_value=1) if explicit_crop.any() else _rct_np.zeros_like(inner)
        inner = (inner & explicit_inner) | hw_inner
    # The band is the kept detail's outermost rows and the neighboring pixels next to the region.
    band = (near_kept & ~inner) & _rct_ndi.binary_dilation(r, structure=square, iterations=reach_out + 1) & v
    if white_bg is not None:
        band &= ~white_bg[y0:y1, x0:x1]
    if not band.any():
        return None
    from_surface = r & v & ~near_kept & _rct_ndi.binary_dilation(k, structure=square, iterations=ring_out - 1)
    # The kept detail's own colour is read on its outermost row and on the row inside it, separately: the outer row may
    # itself be mixed with the surface, the inner one may already be the detail's face rather than its border.
    from_kept = (k & v & ~inner, inner & v & ~_rct_ndi.binary_erosion(inner, structure=square, border_value=1))
    return y0, y1, x0, x1, band, from_surface, from_kept


def _rct_trimmed(rgb_crop, select, radius):
    """The selected pixels whose luminance is within 2.5 standard deviations of their own window's, so a stray shadow or
    object at the edge of a background window does not set its colour. Two float32 crop buffers besides the luminance."""
    size = 2 * radius + 1
    lut = _rct_linear(_rct_np.arange(256)).astype(_rct_np.float32)
    luminance = lut[rgb_crop[..., 0]] * _rct_np.float32(_rct_LUMA[0])
    luminance += lut[rgb_crop[..., 1]] * _rct_np.float32(_rct_LUMA[1])
    luminance += lut[rgb_crop[..., 2]] * _rct_np.float32(_rct_LUMA[2])
    floor = _rct_np.maximum(_rct_ndi.uniform_filter(select.astype(_rct_np.float32), size=size, mode="constant"), _rct_np.float32(1e-6))
    work = _rct_np.where(select, luminance, _rct_np.float32(0.0))
    mean = _rct_ndi.uniform_filter(work, size=size, mode="constant")
    mean /= floor
    work *= work
    square = _rct_ndi.uniform_filter(work, size=size, mode="constant")
    del work
    square /= floor
    del floor
    square -= mean * mean
    luminance -= mean
    del mean
    luminance *= luminance
    return select & (luminance <= 6.25 * _rct_np.maximum(square, 0.0) + _rct_np.float32(1e-6))


def _rct_along(values, ys, xs, shape):
    """values on boundary pixels (ys, xs), smoothed along the boundary: a Gaussian over the boundary's own pixels only."""
    field = _rct_np.zeros(shape, _rct_np.float32)
    where = _rct_np.zeros(shape, _rct_np.float32)
    field[ys, xs], where[ys, xs] = values, 1.0
    total = _rct_ndi.gaussian_filter(where, _rct_ALONG)[ys, xs]
    return (_rct_ndi.gaussian_filter(field, _rct_ALONG)[ys, xs] / _rct_np.maximum(total, 1e-6)).astype(_rct_np.float64)


def _rct_extend_kept(image, kept, reach, axis):
    """A kept detail takes in up to _rct_EXTEND px of adjoining pixels, where the recolour would reach, that look like the
    detail and unlike the surface: off the local surface colour by more than its texture; with less than
    _rct_SURFACE_ABOVE of the surface's own saturation on a coloured surface, or lighter than the surface nearby on a
    neutral one (a shadow beside a detail is the surface's own colour, darker, and stays surface); and not a mix of the
    surface and the adjoining kept colour (those are unmixed instead). So a mask that stops a pixel short of a light
    border keeps the whole border. Returns the extended mask and how many pixels joined."""
    if not kept.any():
        return kept, 0
    pad = 2 * _rct_EXTEND + _rct_SURFACE_RADIUS + 2
    rows, cols = _rct_np.flatnonzero(kept.any(axis=1)), _rct_np.flatnonzero(kept.any(axis=0))
    height, width = kept.shape
    y0, y1 = max(0, int(rows[0]) - pad), min(height, int(rows[-1]) + pad + 1)
    x0, x1 = max(0, int(cols[0]) - pad), min(width, int(cols[-1]) + pad + 1)
    square = _rct_np.ones((3, 3), bool)
    k = kept[y0:y1, x0:x1].copy()
    n = reach[y0:y1, x0:x1] & ~k
    rgb = image[y0:y1, x0:x1, :3]
    plain = (_rct_np.arange(256) / 255.0).astype(_rct_np.float32)
    surface = reach[y0:y1, x0:x1] & ~_rct_ndi.binary_dilation(k, structure=square, iterations=_rct_EXTEND + 1)
    joined = 0
    for _ in range(_rct_EXTEND):
        ys, xs = _rct_np.nonzero(_rct_ndi.binary_dilation(k, structure=square) & n & ~k)
        if ys.size == 0:
            break
        mean, cover, variance = _rct_local_stats(rgb, surface, _rct_EXTEND + _rct_SURFACE_RADIUS, ys, xs, spread=True, lut=plain)
        x = plain[rgb[ys, xs]].astype(_rct_np.float64)
        noise = 3.0 * _rct_np.sqrt(variance.sum(-1))
        # The adjoining kept colour: the mean of the kept pixels among the eight neighbours.
        total, hits = _rct_np.zeros((ys.size, 3)), _rct_np.zeros(ys.size)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                qy, qx = _rct_np.clip(ys + dy, 0, k.shape[0] - 1), _rct_np.clip(xs + dx, 0, k.shape[1] - 1)
                near = k[qy, qx][:, None]
                total += _rct_np.where(near, _rct_linear(rgb[qy, qx]), 0.0)
                hits += near[:, 0]
        hits = _rct_np.maximum(hits, 1.0)[:, None]
        cs = _rct_linear(_rct_np.clip(_rct_np.rint(mean * 255.0), 0, 255).astype(_rct_np.uint8))
        _, fit, _, close, _ = _rct_unmix(_rct_linear(rgb[ys, xs]), cs, total / hits, _rct_np.zeros((ys.size, 3)))
        mix = (fit > 0.0) & ~close
        join = (cover >= _rct_MIN_COVER) & (_rct_np.linalg.norm(x - mean, axis=-1) > _rct_np.maximum(noise, 0.1)) & ~mix
        if float(_rct_np.linalg.norm(axis)) >= _rct_MIN_SURFACE:
            join &= (_rct_chromaticity(_rct_linear(rgb[ys, xs])) - 1.0 / 3.0) @ axis / float(axis @ axis) < _rct_SURFACE_ABOVE
        else:
            join &= x.sum(-1) - mean.sum(-1) > noise
        if not join.any():
            break
        k[ys[join], xs[join]] = True
        joined += int(join.sum())
    out = kept.copy()
    out[y0:y1, x0:x1] = k
    return out, joined


def _rct_thin_specular_seams(enclosed_white):
    """Identifies thin elongated bright streaks (<= 1.5 px half-width with slenderness >= 8, or <= 2.5 px with
    slenderness >= 12, >= 20 px) inside a filled product silhouette so specular highlights along painted door lips
    and panel creases are not mistaken for open studio-white backdrop holes or flat labels."""
    if not enclosed_white.any():
        return None
    lbl, count = _rct_ndi.label(enclosed_white, structure=_rct_np.ones((3, 3), bool))
    if count == 0:
        return None
    seams = None
    for cid, sl in enumerate(_rct_ndi.find_objects(lbl), 1):
        if sl is None:
            continue
        sy, sx = sl
        comp = lbl[sy, sx] == cid
        if int(comp.sum()) < 20:
            continue
        ch, cw = sy.stop - sy.start, sx.stop - sx.start
        max_r = float(_rct_ndi.distance_transform_edt(_rct_np.pad(comp, 1)).max())
        diag = float(_rct_np.hypot(cw, ch))
        slender = diag / max(2.0 * max_r, 1.0)
        if (max_r <= 1.5 and slender >= 8.0) or (max_r <= 2.5 and slender >= 12.0):
            if seams is None:
                seams = _rct_np.zeros(enclosed_white.shape, bool)
            seams[sy, sx] |= comp
    return seams


def _rct_backdrop_match(rgb, backdrop):
    match = _rct_np.ones(rgb.shape[:-1], bool)
    for channel, value in enumerate(backdrop):
        match &= rgb[..., channel] >= value - _rct_BACKDROP_DELTA
        match &= rgb[..., channel] <= value + _rct_BACKDROP_DELTA
    return match


def _rct_enclosed_components(candidates, hull, structure):
    labels, _ = _rct_ndi.label(candidates, structure=structure)
    sizes = _rct_np.bincount(labels.ravel())
    border = ~_rct_ndi.binary_erosion(hull, structure=structure)
    sizes[labels[border]] = 0
    sizes[0] = 0
    return labels, sizes


def _rct_shaded_aperture_backdrop(rgb, white, hull, given, square):
    # A compact aperture can show locally shaded backdrop that no longer matches the exterior sample.
    # Require the same channel tolerance to an adjoining backdrop pixel; the next mixed rim stays eligible for unmixing.
    labels, sizes = _rct_enclosed_components(white & hull, hull, square)
    compact = (sizes >= _rct_HOLE_MIN_PIXELS) & (sizes <= _rct_COMPACT_APERTURE_MAX_PIXELS)
    ids = _rct_np.flatnonzero(compact)
    if not ids.size:
        return
    # A matte opening or nearby repeated apertures support the backdrop reading. An isolated glint can be a fitting.
    core = compact[labels]
    clusters, cluster_count = _rct_ndi.label(
        _rct_ndi.binary_dilation(core, structure=square, iterations=_rct_OUTER_RADIUS), structure=square)
    group = _rct_ndi.maximum(clusters, labels=labels, index=ids)
    repeated = _rct_np.bincount(group, minlength=cluster_count + 1)[group] > 1
    open_pixels = _rct_np.bincount(labels[core & ~given], minlength=sizes.size)
    compact[ids] = repeated | (2 * open_pixels[ids] >= sizes[ids])
    core = compact[labels]
    # Highlights next to a broad white detail belong to its existing edge treatment.
    broad_white = (sizes > _rct_COMPACT_APERTURE_MAX_PIXELS)[labels]
    near_detail = _rct_ndi.binary_dilation(broad_white, structure=square, iterations=_rct_OUTER_RADIUS)
    y, x = _rct_np.nonzero(_rct_ndi.binary_dilation(core, structure=square) & hull & ~white & ~near_detail)
    samples = rgb[y, x]
    light, a, b = _rct_lab(samples).T
    neutral = (light > _rct_WHITE_SURF_L) & (_rct_np.hypot(a, b) < _rct_WHITE_RIM_C)
    y, x, samples = y[neutral], x[neutral], samples[neutral].astype(_rct_np.int16)
    matches = _rct_np.zeros(y.size, bool)
    for dy, dx in ((-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)):
        ny = _rct_np.clip(y + dy, 0, hull.shape[0] - 1)
        nx = _rct_np.clip(x + dx, 0, hull.shape[1] - 1)
        matches |= core[ny, nx] & (_rct_np.abs(samples - rgb[ny, nx]).max(axis=-1) <= _rct_BACKDROP_DELTA)
    white[y[matches], x[matches]] = True


def _rct_studio_white_mask(image, given, visible, kept, pad):
    """Keep white studio backdrop and enclosed apertures that show a shaded neutral backdrop."""
    flat_rgb = image[..., :3].reshape(-1, 3)
    outside = _rct_np.flatnonzero((~given & visible).ravel())
    inside_mask = given & visible if kept is None else given & visible & ~kept
    inside = _rct_np.flatnonzero(inside_mask.ravel())
    if outside.size < _rct_MIN_PIXELS or inside.size < _rct_MIN_PIXELS:
        return None
    out_lab = _rct_lab(flat_rgb[outside[:: max(1, outside.size // _rct_SAMPLE)]])
    studio_white = float(((out_lab[:, 0] > _rct_WHITE_L) & (_rct_np.hypot(out_lab[:, 1], out_lab[:, 2]) < _rct_WHITE_C)).mean()) >= 0.5
    in_sample = flat_rgb[inside[:: max(1, inside.size // _rct_SAMPLE)]]
    in_lab = _rct_lab(in_sample)
    neutral_surface = float(_rct_np.median(_rct_np.hypot(in_lab[:, 1], in_lab[:, 2]))) < _rct_WHITE_C
    if neutral_surface and float(_rct_np.median(in_lab[:, 0])) > _rct_WHITE_SURF_L:
        return None
    height, width = given.shape
    rows, cols = _rct_np.flatnonzero(given.any(axis=1)), _rct_np.flatnonzero(given.any(axis=0))
    top, bottom = int(rows[0]), int(rows[-1]) + 1
    left, right = int(cols[0]), int(cols[-1]) + 1
    y0, y1 = max(0, top - pad), min(height, bottom + pad)
    x0, x1 = max(0, left - pad), min(width, right + pad)
    box = _rct_np.s_[top:bottom, left:right]
    padded = _rct_np.s_[y0:y1, x0:x1]
    in_padded = _rct_np.s_[top-y0:bottom-y0, left-x0:right-x0]
    hull = _rct_ndi.binary_fill_holes(given[box]) & visible[box]
    square = _rct_np.ones((3, 3), bool)
    white_bg = _rct_np.zeros((height, width), bool)
    if studio_white:
        step = max(1, _rct_BLOCK // max(1, x1 - x0))
        for r in range(y0, y1, step):
            r1 = min(y1, r + step)
            slab = _rct_lab(image[r:r1, x0:x1, :3])
            white_bg[r:r1, x0:x1] = (slab[..., 0] > _rct_WHITE_L) & (_rct_np.hypot(slab[..., 1], slab[..., 2]) < _rct_WHITE_C) & visible[r:r1, x0:x1]

    # Sample only outside the filled hull so apertures already cut from the matte cannot set the exterior colour.
    exterior = ~given[padded] & visible[padded]
    exterior[in_padded] &= ~hull
    exterior_indices = _rct_np.flatnonzero(exterior)
    if exterior_indices.size >= _rct_MIN_PIXELS:
        sample = exterior_indices[::max(1, exterior_indices.size // _rct_SAMPLE)]
        rgb = image[padded][..., :3]
        exterior_sample = rgb[sample // rgb.shape[1], sample % rgb.shape[1]]
        backdrop = _rct_np.rint(_rct_np.median(exterior_sample, axis=0)).astype(_rct_np.int16)
        light, a, b = _rct_lab(backdrop.astype(_rct_np.uint8))
        distinct = _rct_np.max(_rct_np.abs(_rct_np.median(in_sample, axis=0) - backdrop)) > _rct_BACKDROP_DELTA
        if distinct and light >= _rct_BACKDROP_MIN_L and _rct_np.hypot(a, b) < _rct_WHITE_C:
            if _rct_backdrop_match(exterior_sample, backdrop).mean() >= 0.5:
                matches = hull & _rct_backdrop_match(image[box][..., :3], backdrop)
                labels, sizes = _rct_enclosed_components(matches, hull, square)
                holes = (sizes >= _rct_HOLE_MIN_PIXELS)[labels]
                if holes.any():
                    white_bg[box] |= holes
                    if not studio_white:
                        # Give the existing contour-growth guard a wall on the shaded backdrop as well.
                        white_bg[padded] |= exterior & _rct_backdrop_match(rgb, backdrop)
    if not studio_white and not white_bg.any():
        return None
    if kept is not None:
        white_bg &= ~kept
    seams = _rct_thin_specular_seams(_rct_ndi.binary_fill_holes(given) & white_bg)
    if seams is not None:
        white_bg &= ~seams
    if studio_white and neutral_surface:
        aperture_hull = hull if kept is None else hull & ~_rct_ndi.binary_dilation(
            kept[box], structure=square, iterations=_rct_OUTER_RADIUS)
        if seams is not None:
            aperture_hull = aperture_hull & ~seams[box]
        _rct_shaded_aperture_backdrop(image[box][..., :3], white_bg[box], aperture_hull, given[box], square)
    if int((inside_mask & ~white_bg).sum()) < _rct_MIN_PIXELS:
        return None
    return white_bg


def _rct_hardware_rim(lightness, seed, allowed):
    # A recessed fitting interrupts the local paint gradient even when both have the same hue.
    # Fit that gradient outside the rough part so grey paint in the seed does not become a kept rim.
    y, x = _rct_np.indices(seed.shape, dtype=_rct_np.float32)
    plane = _rct_np.stack((_rct_np.ones_like(y), y - y.mean(), x - x.mean()), axis=-1)
    background = allowed & ~_rct_ndi.binary_dilation(seed, iterations=3)
    if int(background.sum()) < 24:
        return seed
    fit = _rct_np.linalg.lstsq(plane[background], lightness[background], rcond=None)[0]
    residual = lightness - plane @ fit
    center = _rct_np.median(residual[background])
    error = abs(residual[background] - center)
    # A neighboring door seam can sit in the reference ring. Trim it before estimating paint noise.
    typical = abs(residual - center) < max(2.5, 3 * _rct_np.median(error))
    reference = background & typical
    if int(reference.sum()) >= 24:
        fit = _rct_np.linalg.lstsq(plane[reference], lightness[reference], rcond=None)[0]
        residual = lightness - plane @ fit
    smooth = _rct_ndi.gaussian_filter(residual, 0.5)
    sample = smooth[reference if int(reference.sum()) >= 24 else background]
    noise = _rct_np.median(abs(sample - _rct_np.median(sample)))
    different = allowed & (abs(smooth) > max(2.8, 4.2 * noise))
    # Close single-pixel gaps where the bevel crosses the paint tone without bridging distant paint noise.
    closed = _rct_ndi.binary_closing(different, structure=_rct_np.ones((3, 3), bool), iterations=1)
    filled_all = _rct_ndi.binary_fill_holes(closed)
    # Light 4-connected opening shaves isolated 1-px paint hairs while preserving sharp handle and plate corners.
    rounded = _rct_ndi.binary_opening(filled_all)
    labels, count = _rct_ndi.label(rounded & allowed)
    overlaps = _rct_np.bincount(labels[seed], minlength=count + 1)
    overlaps[0] = 0
    if not overlaps.any():
        return seed
    rim = labels == overlaps.argmax()
    # With an ambiguous contour, retain the specular/recess proposal instead of attaching to the next part.
    area = int(seed.sum())
    if not 0.50 * area <= int(rim.sum()) <= 1.25 * area or int(overlaps.max()) < 0.50 * area:
        return seed
    # The center can have the same lightness as the paint. Keep it when refining the silhouette.
    core = _rct_ndi.binary_erosion(seed, iterations=2)
    filled = _rct_ndi.binary_fill_holes(rim | core)
    return _rct_ndi.binary_opening(filled) & allowed


def _rct_auto_hardware_mask(image, given, visible, kept, white_bg):
    """Detects neutral metallic/hardware regions (low-chroma, high-specular, compact small repeated parts such as
    chrome/silver handles, locks, and number plates) inside the masked region so recolor_to_target protects them by
    default even on near-neutral painted surfaces."""
    height, width = given.shape
    work = given & visible
    if kept is not None:
        work = work & ~kept
    surface_px = int((work & ~white_bg).sum()) if white_bg is not None else int(work.sum())
    if surface_px < 400:
        return None
    work_bbox = (work & ~white_bg) if white_bg is not None else work
    rows, cols = _rct_np.flatnonzero(work_bbox.any(axis=1)), _rct_np.flatnonzero(work_bbox.any(axis=0))
    y0, y1 = int(rows[0]), int(rows[-1]) + 1
    x0, x1 = int(cols[0]), int(cols[-1]) + 1
    crop_work = work_bbox[y0:y1, x0:x1]
    crop_given = given[y0:y1, x0:x1]
    crop_h, crop_w = y1 - y0, x1 - x0
    L = _rct_np.empty((crop_h, crop_w), _rct_np.float32)
    C = _rct_np.empty((crop_h, crop_w), _rct_np.float32)
    step = max(1, _rct_BLOCK // max(1, crop_w))
    for r in range(0, crop_h, step):
        r1 = min(crop_h, r + step)
        slab = _rct_lab(image[y0 + r:y0 + r1, x0:x1, :3])
        L[r:r1] = slab[..., 0]
        C[r:r1] = _rct_np.hypot(slab[..., 1], slab[..., 2])
    paint_L = float(_rct_np.median(L[crop_work]))
    paint_C = float(_rct_np.median(C[crop_work]))
    square = _rct_np.ones((3, 3), bool)
    filled_given = _rct_ndi.binary_fill_holes(crop_given)
    # Reclaim enclosed bright specular chrome bezels/highlights inside the filled silhouette that white_bg claimed
    # when their connected component directly touches mid-tone neutral metal (bounded so an open backdrop never leaks).
    if white_bg is not None:
        wb_crop = white_bg[y0:y1, x0:x1] & filled_given & visible[y0:y1, x0:x1]
        if kept is not None:
            wb_crop &= ~kept[y0:y1, x0:x1]
        if wb_crop.any():
            metal_cap = min(2.5, max(0.95, 0.45 * paint_C)) if 1.5 <= paint_C < 8.0 else (min(6.0, 0.25 * paint_C) if paint_C >= 8.0 else 3.0)
            mid_metal = crop_work & (L <= 82.0) & (L >= 18.0) & (C <= metal_cap)
            touch = _rct_ndi.binary_dilation(mid_metal, structure=square, iterations=1)
            wb_lbl, wb_cnt = _rct_ndi.label(wb_crop, structure=square)
            if wb_cnt > 0:
                hit_ids = _rct_np.unique(wb_lbl[wb_crop & touch])
                hit_ids = hit_ids[hit_ids > 0]
                if hit_ids.size:
                    sizes = _rct_np.bincount(wb_lbl.ravel())
                    # Only reclaim compact specular highlights/bezels (<= 0.015 * surface_px), never a backdrop.
                    keep_ids = hit_ids[sizes[hit_ids] <= max(400, int(0.015 * surface_px))]
                    if keep_ids.size:
                        crop_work = crop_work | _rct_np.isin(wb_lbl, keep_ids)
    # Erode only the outer filled silhouette so an internal SAM keyhole or specular glint hole never chews away a fitting.
    outer_inner = _rct_ndi.binary_erosion(filled_given, iterations=2)
    inner = outer_inner & (crop_work | (filled_given & ~crop_given & visible[y0:y1, x0:x1]))
    if kept is not None:
        inner &= ~kept[y0:y1, x0:x1]
    if not inner.any():
        return None
    if paint_C >= 1.5:
        chroma_cap = min(2.5, max(0.95, 0.45 * paint_C)) if paint_C < 8.0 else min(6.0, 0.25 * paint_C)
        seed = inner & (C <= chroma_cap) & (L > 18.0)
    else:
        bright = _rct_ndi.binary_dilation(inner & (L >= max(paint_L + 14.0, 82.0)) & (C <= 3.0), iterations=5)
        dark = _rct_ndi.binary_dilation(inner & (L <= min(paint_L - 18.0, 42.0)) & (C <= 3.0), iterations=5)
        seed = inner & bright & dark & (C <= 3.0)
        chroma_cap = 3.0
    if not seed.any():
        return None
    closed = _rct_ndi.binary_closing(seed, structure=square, iterations=2)
    lbl, count = _rct_ndi.label(closed, structure=square)
    if count == 0:
        return None
    objs = _rct_ndi.find_objects(lbl)
    cands = []
    for cid, sl in enumerate(objs, 1):
        if sl is None:
            continue
        sy, sx = sl
        ch, cw = sy.stop - sy.start, sx.stop - sx.start
        if cw < 10 or ch < 8 or max(cw / ch, ch / cw) > 5.0:
            continue
        filled = _rct_ndi.binary_fill_holes(lbl[sy, sx] == cid)
        px = int(filled.sum())
        if px < 80 or px > 0.04 * surface_px:
            continue
        fill_ratio = px / float(cw * ch)
        if fill_ratio < 0.40:
            continue
        pL = L[sy, sx][filled]
        pC = C[sy, sx][filled]
        l_max = float(pL.max())
        l_min = float(pL.min())
        l_med = float(_rct_np.median(pL))
        c_med = float(_rct_np.median(pC))
        # Metallic hardware spans continuous mid-tone silver (30..82 L*) alongside bright specular highlights and dark recesses;
        # flat bimodal white-and-black labels have near-zero mid-tone share and are left to keep_details instead.
        mid_frac = float(((pL >= 30.0) & (pL <= 82.0)).mean())
        if c_med > chroma_cap or mid_frac < 0.30:
            continue
        if l_max < max(paint_L + 10.0, 82.0) or l_min > min(paint_L - 15.0, 42.0) or (l_max - l_min) < 45.0:
            continue
        # On near-achromatic paint, reject partial fragments of continuous linear seams/hinges whose contrast continues
        # beyond the candidate's major-axis ends (up to 14 px), while recording whether the part sits isolated in smooth paint.
        isolated_neutral = False
        if paint_C < 1.5:
            ey0, ey1 = max(0, sy.start - 5), min(crop_h, sy.stop + 5)
            ex0, ex1 = max(0, sx.start - 5), min(crop_w, sx.stop + 5)
            loc = _rct_np.zeros((ey1 - ey0, ex1 - ex0), bool)
            loc[sy.start - ey0:sy.stop - ey0, sx.start - ex0:sx.stop - ex0] = filled
            ext_ring = _rct_ndi.binary_dilation(loc, structure=square, iterations=4) & ~_rct_ndi.binary_dilation(loc, structure=square, iterations=1) & inner[ey0:ey1, ex0:ex1]
            if int(ext_ring.sum()) < 24:
                continue
            ring_dev = _rct_np.abs(L[ey0:ey1, ex0:ex1][ext_ring] - paint_L)
            ring_contrast = float((ring_dev > 15.0).mean())
            # Measure luminance contrast continuing along the candidate's major axis 2..14 px beyond either end.
            cap_vals = []
            if ch >= cw:
                if sy.start >= 4:
                    s0, s1 = max(0, sy.start - 14), max(0, sy.start - 1)
                    m_cap = inner[s0:s1, sx.start:sx.stop]
                    if m_cap.any():
                        cap_vals.append(float((_rct_np.abs(L[s0:s1, sx.start:sx.stop][m_cap] - paint_L) > 12.0).mean()))
                if sy.stop + 4 <= crop_h:
                    s0, s1 = min(crop_h, sy.stop + 1), min(crop_h, sy.stop + 14)
                    m_cap = inner[s0:s1, sx.start:sx.stop]
                    if m_cap.any():
                        cap_vals.append(float((_rct_np.abs(L[s0:s1, sx.start:sx.stop][m_cap] - paint_L) > 12.0).mean()))
            else:
                if sx.start >= 4:
                    s0, s1 = max(0, sx.start - 14), max(0, sx.start - 1)
                    m_cap = inner[sy.start:sy.stop, s0:s1]
                    if m_cap.any():
                        cap_vals.append(float((_rct_np.abs(L[sy.start:sy.stop, s0:s1][m_cap] - paint_L) > 12.0).mean()))
                if sx.stop + 4 <= crop_w:
                    s0, s1 = min(crop_w, sx.stop + 1), min(crop_w, sx.stop + 14)
                    m_cap = inner[sy.start:sy.stop, s0:s1]
                    if m_cap.any():
                        cap_vals.append(float((_rct_np.abs(L[sy.start:sy.stop, s0:s1][m_cap] - paint_L) > 12.0).mean()))
            cap_contrast = max(cap_vals) if cap_vals else 0.0
            if cap_contrast >= 0.20:
                continue
            isolated_neutral = ring_contrast < 0.15 and cap_contrast < 0.15
        cands.append((sy, sx, filled, px, cw, ch, l_med, l_max, l_min, c_med, fill_ratio, isolated_neutral))
    if not cands:
        return None
    accepted = []
    for i, ci in enumerate(cands):
        sy, sx, filled, px, cw, ch, l_med, l_max, l_min, c_med, fill_ratio, isolated_neutral = ci
        peers = 0
        for j, cj in enumerate(cands):
            if i == j:
                continue
            _, _, _, px2, cw2, ch2, l_med2, _, _, _, _, _ = cj
            if (0.65 <= cw / cw2 <= 1.54 and 0.65 <= ch / ch2 <= 1.54
                and 0.55 <= px / px2 <= 1.82 and abs(l_med - l_med2) <= 15.0):
                peers += 1
        is_repeated = peers >= 1
        is_strong_single = (
            paint_C >= 1.5
            and c_med <= min(0.95, 0.35 * paint_C)
            and l_max >= max(paint_L + 14.0, 86.0)
            and (l_max - l_min) >= 55.0
            and fill_ratio >= 0.50
            and px >= 150
        ) or (
            paint_C < 1.5
            and isolated_neutral
            and max(cw / ch, ch / cw) <= 2.5
            and l_max >= max(paint_L + 22.0, 86.0)
            and l_min <= min(paint_L - 25.0, 32.0)
            and (l_max - l_min) >= 60.0
            and fill_ratio >= 0.50
            and px >= 150
        )
        if is_repeated or is_strong_single:
            accepted.append((sy, sx, filled))
    if not accepted:
        return None
    out = _rct_np.zeros((height, width), bool)
    dark_rim_cap = max(chroma_cap + 0.6, 2.5)
    for sy, sx, filled in accepted:
        # Absorb immediately adjoining dark bevel/recess shadow pixels (L* <= 28) on the part's rim so recessed handles keep crisp edges.
        py0, py1 = max(0, sy.start - 2), min(crop_h, sy.stop + 2)
        px0, px1 = max(0, sx.start - 2), min(crop_w, sx.stop + 2)
        local = _rct_np.zeros((py1 - py0, px1 - px0), bool)
        local[sy.start - py0:sy.stop - py0, sx.start - px0:sx.stop - px0] = filled
        rim = _rct_ndi.binary_dilation(local, structure=square, iterations=2) & ~local
        dark_bevel = rim & (L[py0:py1, px0:px1] <= 28.0) & (C[py0:py1, px0:px1] <= dark_rim_cap) & inner[py0:py1, px0:px1]
        if dark_bevel.any():
            local = _rct_ndi.binary_fill_holes(local | dark_bevel)
        if paint_C < 8.0 and float(filled.mean()) < 0.97:
            # Permit a few exterior samples on all sides, even when the proposal overhangs the true part.
            ry0, ry1 = max(0, py0 - 5), min(crop_h, py1 + 5)
            rx0, rx1 = max(0, px0 - 5), min(crop_w, px1 + 5)
            patch = (slice(ry0, ry1), slice(rx0, rx1))
            padded = _rct_np.zeros((ry1 - ry0, rx1 - rx0), bool)
            padded[py0 - ry0:py1 - ry0, px0 - rx0:px1 - rx0] = local
            refined = _rct_hardware_rim(L[patch], padded, crop_work[patch])
            out[y0 + ry0:y0 + ry1, x0 + rx0:x0 + rx1] |= refined
        else:
            out[y0 + py0:y0 + py1, x0 + px0:x0 + px1] |= local
    return out if out.any() else None


def _rct_outer_band(region, kept, visible, white_bg=None, hardware_reach=None):
    """Where the region meets whatever surrounds it (not a kept detail): the band to unmix, the surface's own pixels inside
    it and the background beyond it, in a crop."""
    if region is None or not region.any():
        return None
    pad = _rct_OUTER_OUT + _rct_OUTER_RADIUS + 2
    rows, cols = _rct_np.flatnonzero(region.any(axis=1)), _rct_np.flatnonzero(region.any(axis=0))
    height, width = region.shape
    y0, y1 = max(0, int(rows[0]) - pad), min(height, int(rows[-1]) + pad + 1)
    x0, x1 = max(0, int(cols[0]) - pad), min(width, int(cols[-1]) + pad + 1)
    square = _rct_np.ones((3, 3), bool)
    r, v = region[y0:y1, x0:x1], visible[y0:y1, x0:x1]
    near = _rct_ndi.binary_dilation(r, structure=square, iterations=_rct_OUTER_OUT)
    inner = _rct_ndi.binary_erosion(r, structure=square, iterations=_rct_OUTER_IN, border_value=1)
    band = near & ~inner & v
    from_surface, from_background = inner & v, ~near & v
    if white_bg is not None:
        wb = white_bg[y0:y1, x0:x1]
        # Excluded studio-white holes stay byte-exact and serve as local background for anti-aliased hole rims.
        band &= ~wb
        from_background = (from_background | wb) & v
    if kept is not None:
        k = kept[y0:y1, x0:x1]
        # A kept detail's own edge is the protect band's; a kept pixel is never background.
        band &= ~_rct_ndi.binary_dilation(k, structure=square, iterations=_rct_BAND_OUT)
        from_surface &= ~_rct_ndi.binary_dilation(k, structure=square, iterations=_rct_BAND_OUT + 1)
        from_background &= ~k
    if hardware_reach is not None:
        # Use the same wider hardware band as the protection pass so this contour cannot overwrite it.
        band &= ~hardware_reach[y0:y1, x0:x1]
    if not band.any():
        return None
    return y0, y1, x0, x1, band, from_surface, from_background


def _rct_unmix(x, cs, cp, surface_variance, kept_variance=None):
    """Reads each pixel x as f * cs + (1 - f) * cp in linear light. Returns f, how well the pixel fits that mix (0-1), the
    implied surface part, whether the two colours are too close to unmix, and how near the pixel lies to the line
    between them (0-1); see the band loop in recolor_to_target."""
    span = cs - cp
    apart = _rct_np.maximum((span * span).sum(-1), 1e-12)
    length = _rct_np.sqrt(apart)
    f = _rct_np.clip(((x - cp) * span).sum(-1) / apart, 0.0, 1.0)
    residual = _rct_np.linalg.norm(x - cp - f[:, None] * span, axis=-1) / length
    # The surface's own texture spreads it along the span too: a pixel within _rct_NOISE standard deviations of
    # the local surface colour is all surface, and two colours closer than that cannot be unmixed.
    noise = _rct_NOISE * _rct_np.sqrt((surface_variance * span * span).sum(-1) / apart)
    if kept_variance is None:
        f = 1.0 - _rct_np.clip(((1.0 - f) * length - noise) / _rct_np.maximum(length - noise, 1e-12), 0.0, 1.0)
    else:
        # A background's texture is a dead zone at its end of the span as well, so a background pixel stays as it was.
        kept_noise = _rct_NOISE * _rct_np.sqrt((kept_variance * span * span).sum(-1) / apart)
        f = _rct_np.clip((f * length - kept_noise) / _rct_np.maximum(length - noise - kept_noise, 1e-12), 0.0, 1.0)
        noise = noise + kept_noise
    # How well the pixel fits the two-colour mix: fully up to _rct_MAX_RESIDUAL, not at all from twice that. The surface
    # part the mix implies must itself look like the surface: no channel below zero, and the local surface colour's
    # chromaticity, so a third colour (a shadow, a backdrop) is not read as a mix.
    own = x - (1.0 - f)[:, None] * cp
    stray = _rct_np.maximum(-own, 0.0).sum(-1) / (x.sum(-1) + 1e-3)
    hue = _rct_np.linalg.norm(_rct_chromaticity(_rct_np.maximum(own, 0.0)) - _rct_chromaticity(cs), axis=-1)
    # Against a background the surface part of a nearly pure background pixel is too small to have a chromaticity of its
    # own; its colour test fades in with its share.
    stray += hue if kept_variance is None else hue * _rct_np.clip(f / 0.25, 0.0, 1.0)
    line = _rct_np.clip(2.0 - residual / _rct_MAX_RESIDUAL, 0.0, 1.0)
    fit = line * _rct_np.clip(2.0 - stray / _rct_MAX_STRAY, 0.0, 1.0)
    return f, fit, own, length < _rct_np.maximum(_rct_MIN_APART, 2.0 * noise), line


def _rct_guided_rim_alpha(rgb, mask, radius=2, eps=1e-3):
    """Local linear guided filter of a binary hardware silhouette against sRGB luma for continuous rim matting."""
    lut = (_rct_np.arange(256, dtype=_rct_np.float32) / _rct_np.float32(255.0))
    guide = lut[rgb[..., 0]] * _rct_np.float32(0.2126)
    guide += lut[rgb[..., 1]] * _rct_np.float32(0.7152)
    guide += lut[rgb[..., 2]] * _rct_np.float32(0.0722)
    p = mask.astype(_rct_np.float32)
    size = 2 * radius + 1
    mean_i = _rct_ndi.uniform_filter(guide, size=size, mode="reflect")
    mean_p = _rct_ndi.uniform_filter(p, size=size, mode="reflect")
    cov = _rct_ndi.uniform_filter(guide * p, size=size, mode="reflect") - mean_i * mean_p
    var = _rct_np.maximum(_rct_ndi.uniform_filter(guide * guide, size=size, mode="reflect") - mean_i * mean_i, _rct_np.float32(0.0))
    a = cov / (var + _rct_np.float32(eps))
    b = mean_p - a * mean_i
    return _rct_np.clip(_rct_ndi.uniform_filter(a, size=size, mode="reflect") * guide + _rct_ndi.uniform_filter(b, size=size, mode="reflect"), 0.0, 1.0)


def _rct_hardware_coverage(rgb, hardware, ring, ys, xs, paint):
    """Estimate continuous paint coverage on a metallic rim via chroma projection on chromatic paint and
    luma+guided-filter rim matting on near-neutral paint."""
    x = _rct_linear(rgb[ys, xs])
    inside = hardware[ys, xs]
    luminance = x @ _rct_LUMA
    paint_luminance = paint @ _rct_LUMA
    chroma = paint - paint_luminance[:, None]
    chroma_squared = (chroma * chroma).sum(-1)
    # Project away neutral light. A dark recess and a silver highlight can then contribute the same zero paint.
    usable = chroma_squared > (0.018 * paint_luminance) ** 2
    projected = ((x - luminance[:, None]) * chroma).sum(-1) / _rct_np.maximum(chroma_squared, 1e-12)
    coverage = _rct_np.where(usable, _rct_np.clip(projected, 0.0, 1.0), ~inside)
    # Near-neutral paint lacks enough chroma to separate silver from paint by chroma alone; resolve the rim smoothly
    # with an image-guided alpha matte and local paint-lightness deviation so neither blocky fringes nor stair-steps remain.
    weak = chroma_squared < (0.09 * paint_luminance) ** 2
    if weak.any():
        guided = _rct_guided_rim_alpha(rgb, hardware, radius=2, eps=1e-3)[ys, xs]
        px_l = _rct_L(luminance.astype(_rct_np.float32).copy())
        paint_l = _rct_L(paint_luminance.astype(_rct_np.float32).copy())
        dl = _rct_np.abs(px_l - paint_l)
        # Soft ramp from flat paint (dL <= 2.0) to clear bevel/recess contrast (dL >= 7.5).
        luma_metal = _rct_np.clip((dl - _rct_np.float32(2.0)) / _rct_np.float32(5.5), 0.0, 1.0)
        # On flat near-neutral paint, guided alpha tracks the edge and luma_metal suppresses over-segmented paint tabs
        # while preserving real bevel contrast and anti-aliased transitions.
        guided_metal = _rct_np.where(
            inside,
            _rct_np.where(dl >= 6.0, _rct_np.maximum(guided, luma_metal), _rct_np.minimum(guided, luma_metal)),
            _rct_np.minimum(guided, luma_metal),
        )
        # Where weak chromatic evidence exists, keep chroma-confirmed neutral metal and chroma-confirmed paint, using
        # the guided matte smoothly on ambiguous neutral-looking rim pixels.
        neutral_paint = weak & ~usable
        weak_chroma = weak & usable
        if neutral_paint.any():
            coverage[neutral_paint] = 1.0 - guided_metal[neutral_paint]
        if weak_chroma.any():
            paint_like = abs(luminance - paint_luminance) < 0.22 * paint_luminance
            looks_like_paint = projected > _rct_np.where(inside, 0.5, -0.1)
            ambiguous = weak_chroma & paint_like & looks_like_paint
            if ambiguous.any():
                coverage[ambiguous] = _rct_np.maximum(coverage[ambiguous], 1.0 - guided_metal[ambiguous])
            # On weak-chroma paint, 1-level JPEG noise makes projected chroma unreliable on flat paint; trust the
            # local paint-lightness + guided alpha matte wherever pixel lightness matches the flat paint plane.
            weak_flat = weak_chroma & (dl < 2.8)
            if weak_flat.any():
                coverage[weak_flat] = _rct_np.maximum(coverage[weak_flat], 1.0 - guided_metal[weak_flat])
    metal = hardware.astype(_rct_np.float32)
    raw = 1.0 - coverage
    metal[ys, xs] = raw
    # Limit isolated chroma/JPEG noise on weak-chroma rims without turning a soft edge into a binary cutout.
    uncertain = weak & usable & (raw > 0.02) & (raw < 0.98)
    if uncertain.any():
        yy, xx = ys[uncertain], xs[uncertain]
        neighborhood = _rct_ndi.median_filter(metal, size=3)[yy, xx]
        metal[yy, xx] = _rct_np.clip(raw[uncertain], neighborhood - 0.15, neighborhood + 0.15)
    # A detached streak of nearly neutral paint cannot be part of the fitting. Keep metal
    # coverage only where it is supported by a path back to the fitting's interior.
    connected = (hardware & ~ring).astype(_rct_np.float32)
    for _ in range(_rct_HARDWARE_OUT + 2):
        _rct_np.minimum(_rct_ndi.maximum_filter(connected, size=3), metal, out=connected)
    return 1.0 - connected[ys, xs]


def _rct_recolor_hardware_edge(source, paint, metal_low, metal_high, coverage, target_scale):
    source_y = source @ _rct_LUMA
    paint_y = paint @ _rct_LUMA
    # The paint's premultiplied contribution cannot be larger than the observed light.
    # What remains is neutral metal. Reconstruct it in linear light to remove fringes from JPEG chroma ringing.
    contribution = _rct_np.minimum(source_y, coverage * paint_y)
    metal = source_y - contribution
    moved = metal[:, None] + _rct_np.minimum(contribution[:, None] * target_scale, coverage[:, None])
    moved[coverage < 0.04] = source[coverage < 0.04]
    pure_paint = coverage > 0.94
    moved[pure_paint] = _rct_np.clip(source_y[pure_paint, None] * target_scale, 0.0, 1.0)
    # Bound noise by the lit sides of the rim and the original pixel. The metal reference
    # lets a genuine dark bevel remain darker than both the paint and nearby highlights.
    paint_result = _rct_np.clip(paint_y[:, None] * target_scale, 0.0, 1.0)
    new_paint_y = paint_result @ _rct_LUMA
    moved_y = moved @ _rct_LUMA
    low = _rct_np.minimum(_rct_np.minimum(new_paint_y, metal_low), source_y)
    high = _rct_np.maximum(_rct_np.maximum(new_paint_y, metal_high), source_y)
    bounded_y = _rct_np.clip(moved_y, low, high)
    overshoot = abs(bounded_y - moved_y) > 1e-6
    endpoint = _rct_np.where((bounded_y == new_paint_y)[:, None], paint_result, source)
    on_metal = (bounded_y == metal_low) | (bounded_y == metal_high)
    endpoint = _rct_np.where(on_metal[:, None], bounded_y[:, None], endpoint)
    return _rct_np.where(overshoot[:, None], endpoint, moved)


def _rct_hsv(rgb8):
    """HSV hue (degrees), saturation and value of sRGB pixels."""
    v = _rct_np.asarray(rgb8, _rct_np.float64) / 255.0
    top, spread = v.max(-1), v.max(-1) - v.min(-1)
    r, g, b = v[..., 0], v[..., 1], v[..., 2]
    safe = _rct_np.maximum(spread, 1e-9)
    hue = _rct_np.where(top == r, ((g - b) / safe) % 6.0, _rct_np.where(top == g, (b - r) / safe + 2.0, (r - g) / safe + 4.0)) * 60.0
    return hue, _rct_np.where(top > 0.0, spread / _rct_np.maximum(top, 1e-9), 0.0), top


def _rct_Y(rgb):
    """Relative luminance (float32) of sRGB uint8 pixels."""
    lut = _rct_linear(_rct_np.arange(256)).astype(_rct_np.float32)
    y = lut[rgb[..., 0]] * _rct_np.float32(_rct_LUMA[0])
    y += lut[rgb[..., 1]] * _rct_np.float32(_rct_LUMA[1])
    y += lut[rgb[..., 2]] * _rct_np.float32(_rct_LUMA[2])
    return y


def _rct_L(y):
    """CIE L* of relative luminance y, in place (float32)."""
    dark = y <= 216.0 / 24389.0
    part = y[dark] * _rct_np.float32(24389.0 / 27.0)
    _rct_np.cbrt(y, out=y)
    y *= _rct_np.float32(116.0)
    y -= _rct_np.float32(16.0)
    y[dark] = part
    return y


def _rct_texture(image, out_rgb, applied, amount, anchor, target_linear):
    """Adds amount times the high-pass of the lightness the shading ratio took away (source L* less recoloured L*) to
    each pixel's lightness, times its own recolour weight, as a luminance scale at its own chromaticity that takes no
    channel past 1: the low-pass, so the shading, stays the ratio's. It fades in from 2 px inside any pixel of zero weight
    (unmixed bands, kept details, the outside). Returns the result's high-pass L* deviation over the source's."""
    height, width = image.shape[:2]
    full = applied.reshape(height, width)
    rows, cols = _rct_np.flatnonzero(full.any(axis=1)), _rct_np.flatnonzero(full.any(axis=0))
    pad = int(4 * _rct_TEXTURE) + 3
    y0, y1, x0, x1 = max(0, int(rows[0]) - pad), min(height, int(rows[-1]) + pad + 1), max(0, int(cols[0]) - pad), min(width, int(cols[-1]) + pad + 1)
    w = full[y0:y1, x0:x1]

    def high(values, weight, sigma=_rct_TEXTURE):
        # In place, so a 4.19 MP crop holds a few float32 fields at a time.
        low = _rct_ndi.gaussian_filter(values * weight, sigma)
        norm = _rct_ndi.gaussian_filter(weight, sigma)
        low /= _rct_np.maximum(norm, _rct_np.float32(1e-6), out=norm)
        del norm
        _rct_np.subtract(values, low, out=low)
        return low

    y = _rct_Y(image[y0:y1, x0:x1, :3])
    # The recoloured lightness before any blend: the shading ratio applied per channel, each clipped at 1.
    moved = _rct_np.zeros_like(y)
    for t, c in zip(target_linear, _rct_LUMA):
        part = y * _rct_np.float32(t / anchor)
        _rct_np.minimum(part, 1.0, out=part)
        part *= _rct_np.float32(c)
        moved += part
        del part
    source = _rct_L(y)
    lost = _rct_np.subtract(source, _rct_L(moved), out=moved)
    deep = _rct_ndi.uniform_filter(_rct_ndi.binary_erosion(w > 0, iterations=2, border_value=1).astype(_rct_np.float32), 5)
    core = (deep >= 1.0) & (w > 0)
    # A seam is shading, not texture: outliers stay out of the low-pass (no light halo beside them) and the term is clipped.
    rough = high(lost, w)
    _rct_np.abs(rough, out=rough)
    pick = rough[core]
    k = _rct_KNEE * 1.4826 * float(_rct_np.median(pick[:: max(1, pick.size // _rct_SAMPLE)])) if pick.size else 0.0
    del pick
    inlier = rough <= k
    del rough
    lift = high(lost, w * inlier)
    del lost, inlier
    _rct_np.clip(lift, -k, k, out=lift)
    lift *= w
    lift *= deep
    lift *= _rct_np.float32(amount)
    del deep
    view = out_rgb.reshape(height, width, 3)[y0:y1, x0:x1]
    step = max(1, _rct_BLOCK // (x1 - x0))
    for r in range(0, y1 - y0, step):
        part = lift[r:r + step]
        pick = _rct_np.abs(part) > 1e-3
        x = _rct_linear(view[r:r + step][pick])
        lum = x @ _rct_LUMA
        now = _rct_L(lum.astype(_rct_np.float32))
        goal = _rct_np.maximum(now + part[pick], now * _rct_FLOOR)
        goal = _rct_np.where(goal > 8.0, ((goal + 16.0) / 116.0) ** 3, goal * 27.0 / 24389.0)
        scale = _rct_np.minimum(goal / _rct_np.maximum(lum, 1e-9), 1.0 / _rct_np.maximum(x.max(-1), 1e-9))
        view[r:r + step][pick] = _rct_np.clip(_rct_np.rint(_rct_encode(x * scale[:, None]) * 255.0), 0, 255).astype(_rct_np.uint8)
    del lift
    if not core.any():
        return 0.0
    on = (w > 0).astype(_rct_np.float32)
    before = float(high(source, on, _rct_GRAIN)[core].std())
    del source
    # A surface without texture of a tenth of an 8-bit step has no ratio to report.
    return float(high(_rct_L(_rct_Y(view)), on, _rct_GRAIN)[core].std()) / before if before >= 0.05 else 0.0


def _rct_edge_counts(image, out_rgb, band, surface_rgb, target):
    """On one unmixed boundary of the result: band pixels still carrying the source surface's hue (within 25 degrees of
    its mean hue, with at least 0.3 saturation, or half the surface's own when it is paler than 0.3; zero for a surface
    paler than 0.05 or a target of the same hue) and flecks the recolour made (more than _rct_FLECK L* lighter or darker
    than both the local recoloured surface and the colour kept on the other side, where the source pixel was not)."""
    if band is None:
        return 0, 0
    y0, y1, x0, x1, ring, from_surface, from_other = band
    width = image.shape[1]
    ys, xs = _rct_np.nonzero(ring)
    after = out_rgb.reshape(-1, width, 3)[y0:y1, x0:x1]
    hue, saturation, _ = _rct_hsv(surface_rgb)
    paleness = float(_rct_np.median(saturation))
    floor = 0.3 if paleness >= 0.3 else 0.5 * paleness
    strong = saturation > floor
    angle = _rct_np.radians(hue[strong])
    mean_hue = float(_rct_np.degrees(_rct_np.arctan2(_rct_np.sin(angle).mean(), _rct_np.cos(angle).mean())) % 360.0) if strong.any() else 0.0

    def old_hue(rgb):
        h, s, v = _rct_hsv(rgb)
        return (_rct_np.abs((h - mean_hue + 180.0) % 360.0 - 180.0) <= 25.0) & (s > floor) & (v >= 0.2)

    hue_count = 0
    if paleness >= 0.05 and strong.any() and not bool(old_hue(target[None, :])[0]):
        hue_count = int(old_hue(after[ys, xs]).sum())
    size = 2 * _rct_OUTER_RADIUS + 1
    covers = [_rct_ndi.uniform_filter(select.astype(_rct_np.float32), size=size, mode="constant")[ys, xs] for select in (from_surface, from_other)]
    known = (covers[0] > 1e-6) & (covers[1] > 1e-6)
    beyond = []
    for rgb in (image[y0:y1, x0:x1, :3], after):
        lightness = _rct_L(_rct_Y(rgb))
        sides =[_rct_ndi.uniform_filter(_rct_np.where(select, lightness, _rct_np.float32(0.0)), size=size, mode="constant")[ys, xs] / _rct_np.maximum(cover, 1e-6) for select, cover in zip((from_surface, from_other), covers)]
        value = lightness[ys, xs]
        del lightness
        beyond.append((value > _rct_np.maximum(sides[0], sides[1]) + _rct_FLECK) | (value < _rct_np.minimum(sides[0], sides[1]) - _rct_FLECK))
    # An unchanged metal highlight can fall outside the two local means solely because the paint darkened.
    changed = (after[ys, xs] != image[y0:y1, x0:x1, :3][ys, xs]).any(-1)
    return hue_count, int((known & beyond[1] & ~beyond[0] & changed).sum())


def recolor_to_target(image_rgba, edit_mask, target_srgb, *, match_lightness=True, strength=1.0, feather_px=1.0, keep_details=True, grow_px=4,
                      refine_edges=True, protect_mask=None, unmix_edges=True, texture=1.0, exclude_white_holes=True, protect_hardware=True):
    """Recolours the masked region to target_srgb (three values 0-255), keeping its shading as a luminance ratio.

    match_lightness=False keeps each pixel's own luminance and takes only the swatch's hue and chroma. strength (0-1)
    scales the change. keep_details=False recolours every masked pixel, including labels, lettering and fittings.
    grow_px (0-6, default 4) lets the mask reach that many pixels further (geodesically, one pixel per step) and fills
    surface-coloured holes, guarded so it never paints background pixels (working on both coloured and neutral surfaces
    against studio-white backdrops). grow_px=0 with refine_edges=False and unmix_edges=False changes nothing outside edit_mask.
    feather_px (0-4) softens the inner edge of the mask; the weight never exceeds the mask, so outside pixels are untouched.
    refine_edges (default True) first moves a hard mask's edge onto the photo's own edge within 3 px (refine_mask_edges,
    shipped with this helper); grow and feather then work from that edge. A soft mask is used as given, and
    refine_edges=False reproduces recolor-to-target-v4 exactly.
    protect_mask: one HxW mask, or a list of up to 4 (bool, uint8 0-255 or float 0-1), of details to keep (a label, piping,
    legs, handles). A pixel at >= 0.5 is never recoloured by the mask, its growth or its feather; within 2 px outside a protect
    edge, and on its outermost pixel row, a pixel that is a mix of the surface and the detail is recoloured in proportion
    to its surface share and the detail's colour is left as it was.
    unmix_edges (default True): on the region's last 2 rows and 3 px outside it, a pixel that reads as a mix of the surface
    and the background beyond is recoloured in proportion to its surface share and keeps its background share (keep_details
    does not hold it, the feather does not thin the contour, and a hard mask's refinement reaches no further); a kept detail
    first takes in up to 3 px of adjoining pixels that look like it and unlike the surface; and whether a pixel is unmixed
    is smoothed along each boundary. unmix_edges=False with texture=0 is recolor-to-target-v6 exactly.
    texture (0-1, default 1): the share of the surface's fine texture (lightness above a 5 px low-pass) kept at the
    source's own L* amplitude rather than the shading ratio's, inside the region from 3 px in; textureRatio reports
    the result's texture over the source's (1 is the source's). texture=0 is recolor-to-target-v7 exactly.
    exclude_white_holes (default True): preserves studio-white holes and enclosed apertures matching a shaded neutral
    backdrop, and guards edge growth against the backdrop when the surface has a distinct colour.
    protect_hardware (default True): preserves compact specular fittings with recessed shadows. On near-neutral paint,
    follows the fitting's change in lightness against the local paint gradient. The rim's mixed pixels carry
    the new paint colour in proportion to their local paint coverage, preserving the metal beneath.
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
    if not isinstance(unmix_edges, bool):
        raise ValueError("unmix_edges must be True or False")
    if isinstance(texture, bool) or not isinstance(texture, (int, float)) or not 0.0 <= texture <= 1.0:
        raise ValueError("texture must be between 0 and 1")
    if not isinstance(exclude_white_holes, bool):
        raise ValueError("exclude_white_holes must be True or False")
    if not isinstance(protect_hardware, bool):
        raise ValueError("protect_hardware must be True or False")
    keep = None if protect_mask is None else _rct_protect(protect_mask, (height, width))
    explicit_keep = keep
    kept = None if keep is None else keep >= 0.5
    explicit_hard = kept
    visible = image[..., 3] > 0
    # Only a hard mask has a stepped edge to move; a soft mask's own ramp is kept.
    refined = refine_edges and bool(_rct_np.isin(weight, (0.0, 1.0)).all())
    given = weight > 0.5
    white_pad = max(grow_px, _rct_WHITE_OUTER_GROW if grow_px > 0 else 0, _rct_OUTER_OUT) + _rct_OUTER_RADIUS + 4
    white_bg = _rct_studio_white_mask(image, given, visible, kept, white_pad) if exclude_white_holes else None
    auto_hw = _rct_auto_hardware_mask(image, given, visible, kept, white_bg) if protect_hardware and keep_details else None
    if auto_hw is not None:
        keep = auto_hw.astype(_rct_np.float32) if keep is None else _rct_np.maximum(keep, auto_hw.astype(_rct_np.float32))
        kept = auto_hw if kept is None else (kept | auto_hw)
        if white_bg is not None:
            white_bg &= ~auto_hw
    white_holes = None
    white_holes_excluded = 0
    if white_bg is not None:
        holes_in_mask = given & visible & white_bg if kept is None else given & visible & white_bg & ~kept
        white_holes_excluded = int(holes_in_mask.sum())
        # Include enclosed studio-white holes even if the caller's mask already punched them out, so edge refinement and unmixing never repaint them.
        enclosed_white = _rct_ndi.binary_fill_holes(given) & white_bg
        if enclosed_white.any():
            white_holes = enclosed_white
            weight[white_holes] = 0.0
    if refined:
        weight = refine_mask_edges(image, weight, radius_px=3)
        if white_bg is not None:
            weight[white_bg] = 0.0
    extended = 0
    if unmix_edges and explicit_hard is not None and explicit_hard.any():
        # The surface's chromaticity axis, read as below from the region before the extension, tells the surface's own
        # pixels apart from the detail's.
        first = _rct_np.flatnonzero(((weight > 0.5) & visible & ~kept & (~white_bg if white_bg is not None else True)).ravel())
        if first.size >= _rct_MIN_PIXELS:
            first_axis = _rct_np.median(_rct_chromaticity(_rct_linear(image[..., :3].reshape(-1, 3)[first[:: max(1, first.size // _rct_SAMPLE)]])), axis=0) - 1.0 / 3.0
            reach = _rct_ndi.binary_dilation(weight > 0.5, structure=_rct_np.ones((3, 3), bool), iterations=_rct_BAND_OUT) & visible
            if auto_hw is not None:
                reach &= ~auto_hw
            explicit_hard, extended = _rct_extend_kept(image, explicit_hard, reach, first_axis)
            del reach
            if extended:
                explicit_keep = _rct_np.maximum(explicit_keep, explicit_hard)
                kept = explicit_hard if auto_hw is None else explicit_hard | auto_hw
                keep = _rct_np.maximum(keep, kept.astype(_rct_np.float32))
        del first
    del explicit_hard
    if auto_hw is None:
        explicit_keep = None
    # Fully transparent source pixels carry no colour to measure or move.
    inside = (weight > 0.5) & (image[..., 3] > 0)
    if kept is not None:
        inside &= ~kept
    if white_bg is not None:
        inside &= ~white_bg
    count = int(inside.sum())
    if count < _rct_MIN_PIXELS:
        raise ValueError("edit_mask must cover at least 16 visible pixels")
    # Statistics come from an even sample of the region and pixels are converted in blocks, so a 4-megapixel mask stays well
    # inside the sandbox's memory.
    inside_index = _rct_np.flatnonzero(inside.ravel())
    sample = inside_index[:: max(1, inside_index.size // _rct_SAMPLE)]
    del inside_index
    flat_rgb = image[..., :3].reshape(-1, 3)
    goal = _rct_lab(target)
    target_linear = _rct_linear(target)
    target_luminance = float(target_linear @ _rct_LUMA)
    sample_linear = _rct_linear(flat_rgb[sample])
    surface_chroma = _rct_np.median(_rct_chromaticity(sample_linear), axis=0)
    # A near-neutral surface has no colour of its own to tell details by, so everything in the mask is the surface.
    axis = surface_chroma - 1.0 / 3.0
    chromatic = float(_rct_np.linalg.norm(axis)) >= _rct_MIN_SURFACE
    protect = keep_details and chromatic
    # On chromatic surfaces over studio-white, warm anti-aliased rim pixels (e.g. vent cutout rims with L* 90-95 and
    # C* >= 4.5 along the surface hue) must not be frozen as pure white background so edge growth and unmixing cover them.
    if white_bg is not None and chromatic:
        wb_idx = _rct_np.flatnonzero(white_bg.ravel())
        if wb_idx.size:
            wb_rgb = flat_rgb[wb_idx]
            tinted = (wb_rgb.max(axis=-1).astype(_rct_np.int16) - wb_rgb.min(axis=-1).astype(_rct_np.int16)) >= 8
            if tinted.any():
                t_idx = wb_idx[tinted]
                t_rgb = wb_rgb[tinted]
                t_lab = _rct_lab(t_rgb)
                t_off = _rct_chromaticity(_rct_linear(t_rgb)) - 1.0 / 3.0
                t_sat = t_off @ axis / float(axis @ axis)
                t_off_axis = _rct_np.linalg.norm(t_off - t_sat[..., None] * axis, axis=-1)
                rim_drop = (t_lab[:, 0] < _rct_WHITE_RIM_L) & (_rct_np.hypot(t_lab[:, 1], t_lab[:, 2]) >= _rct_WHITE_RIM_C) & (t_sat >= _rct_DETAIL_BELOW) & (t_off_axis <= _rct_GROW_HUE)
                if rim_drop.any():
                    dropped = t_idx[rim_drop]
                    white_bg.ravel()[dropped] = False
                    if white_holes is not None:
                        white_holes.ravel()[dropped] = False
                    del dropped
                del t_idx, t_rgb, t_lab, t_off, t_sat, t_off_axis, rim_drop
            del wb_rgb, tinted
        del wb_idx

    def surface_share(linear):
        if not protect:
            return _rct_np.ones(linear.shape[0])
        saturation = (_rct_chromaticity(linear) - 1.0 / 3.0) @ axis / float(axis @ axis)
        t = _rct_np.clip((saturation - _rct_DETAIL_BELOW) / (_rct_SURFACE_ABOVE - _rct_DETAIL_BELOW), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)

    # The mask reaches geodesically into neighbouring surface pixels and holes, never into studio-white or off-surface background.
    grown = 0
    if grow_px > 0 and (chromatic or white_bg is not None):
        square = _rct_np.ones((3, 3), bool)
        blocked = ~visible
        if kept is not None:
            blocked = blocked | kept
        if white_bg is not None:
            blocked = blocked | white_bg
        if not chromatic:
            sample_lab = _rct_lab(flat_rgb[sample])
            surf_l_lo = max(0.0, float(_rct_np.percentile(sample_lab[:, 0], 2)) - 8.0)
            surf_l_hi = min(_rct_WHITE_L - 1.0, float(_rct_np.percentile(sample_lab[:, 0], 98)) + 8.0)
            surf_c_hi = max(_rct_WHITE_C, float(_rct_np.percentile(_rct_np.hypot(sample_lab[:, 1], sample_lab[:, 2]), 95)) + 4.0)
            del sample_lab

        def matches_surface(candidates):
            rgb = flat_rgb[candidates]
            offset = _rct_chromaticity(_rct_linear(rgb)) - 1.0 / 3.0
            if chromatic:
                saturation = offset @ axis / float(axis @ axis)
                off_axis = _rct_np.linalg.norm(offset - saturation[..., None] * axis, axis=-1)
                return (saturation >= _rct_GROW_SATURATION) & (off_axis <= _rct_GROW_HUE)
            clab = _rct_lab(rgb)
            return (clab[:, 0] >= surf_l_lo) & (clab[:, 0] <= surf_l_hi) & (_rct_np.hypot(clab[:, 1], clab[:, 2]) <= surf_c_hi) & (_rct_np.linalg.norm(offset - axis, axis=-1) <= _rct_GROW_HUE)

        # Restore surface pixels in given or refined >= 0.5 whose guided-filter weight sits below 1.0 so rims never stripe.
        if refined:
            dipped = _rct_np.flatnonzero(((given | (weight >= 0.5)) & (weight < 1.0) & ~blocked).ravel())
            if dipped.size:
                lifted = dipped[matches_surface(dipped)]
                if lifted.size:
                    weight.ravel()[lifted] = 1.0
                    grown += int((~given.ravel()[lifted]).sum())
                del lifted
            del dipped
        solid = (weight >= 0.5) & ~blocked
        holes = _rct_ndi.binary_fill_holes(solid) & ~solid & ~blocked
        h_idx = _rct_np.flatnonzero(holes.ravel())
        if h_idx.size:
            hj = h_idx[matches_surface(h_idx)]
            if hj.size:
                weight.ravel()[hj] = 1.0
                solid.ravel()[hj] = True
                grown += int((~given.ravel()[hj]).sum())
        del holes, h_idx
        current = solid
        for _ in range(grow_px):
            ring_mask = _rct_ndi.binary_dilation(current, structure=square) & ~current & ~blocked
            c_idx = _rct_np.flatnonzero(ring_mask.ravel())
            if c_idx.size == 0:
                break
            joined = c_idx[matches_surface(c_idx)]
            if joined.size == 0:
                break
            weight.ravel()[joined] = 1.0
            current.ravel()[joined] = True
            grown += int((~given.ravel()[joined]).sum())
        # On a studio-white backdrop, white_bg walls off the background and any separate object across a white gap, so a
        # full-height connected growth pass can safely close wider missed uprights and rim gaps up to _rct_WHITE_OUTER_GROW px.
        if white_bg is not None and grow_px >= 4 and current.any():
            rows, cols = _rct_np.flatnonzero(current.any(axis=1)), _rct_np.flatnonzero(current.any(axis=0))
            pad = _rct_WHITE_OUTER_GROW + 2
            y0, y1 = max(0, int(rows[0]) - pad), min(height, int(rows[-1]) + pad + 1)
            x0, x1 = max(0, int(cols[0]) - pad), min(width, int(cols[-1]) + pad + 1)
            cur_c = current[y0:y1, x0:x1]
            blk_c = blocked[y0:y1, x0:x1]
            env_c = _rct_ndi.binary_dilation(cur_c, structure=square, iterations=_rct_WHITE_OUTER_GROW) & ~cur_c & ~blk_c
            ey, ex = _rct_np.nonzero(env_c)
            if ey.size:
                e_idx = (ey + y0) * width + (ex + x0)
                e_ok = matches_surface(e_idx)
                if e_ok.any():
                    walk_c = cur_c.copy()
                    walk_c[ey[e_ok], ex[e_ok]] = True
                    labels, _ = _rct_ndi.label(walk_c, structure=square)
                    touch = _rct_np.unique(labels[cur_c])
                    touch = touch[touch > 0]
                    if touch.size:
                        reach_c = _rct_np.isin(labels, touch) & ~cur_c
                        ry, rx = _rct_np.nonzero(reach_c)
                        if ry.size:
                            r_idx = (ry + y0) * width + (rx + x0)
                            weight.ravel()[r_idx] = 1.0
                            current.ravel()[r_idx] = True
                            grown += int((~given.ravel()[r_idx]).sum())
                            del r_idx
                        del reach_c, ry, rx
                    del walk_c, labels, touch
                del e_idx, e_ok
            # Fill any narrow non-white specular seam pixels enclosed after outer-edge growth and cover 2 px surface-hue
            # rims (L* < 92) immediately bordering excluded studio-white holes.
            cur_c = current[y0:y1, x0:x1]
            filled_c = _rct_ndi.binary_fill_holes(cur_c)
            enclosed_white_c = filled_c & white_bg[y0:y1, x0:x1]
            if enclosed_white_c.any():
                if white_holes is None:
                    white_holes = _rct_np.zeros((height, width), bool)
                white_holes[y0:y1, x0:x1] |= enclosed_white_c
            seam_c = filled_c & ~cur_c & ~blk_c
            if chromatic and enclosed_white_c.any():
                vent_ring_c = _rct_ndi.binary_dilation(enclosed_white_c, structure=square, iterations=2) & _rct_ndi.binary_dilation(cur_c, structure=square, iterations=2) & ~cur_c & ~blk_c
                seam_c = seam_c | vent_ring_c
                del vent_ring_c
            sy, sx = _rct_np.nonzero(seam_c)
            if sy.size:
                s_idx = (sy + y0) * width + (sx + x0)
                if chromatic:
                    s_rgb = flat_rgb[s_idx]
                    s_lab = _rct_lab(s_rgb)
                    s_off = _rct_chromaticity(_rct_linear(s_rgb)) - 1.0 / 3.0
                    s_sat = s_off @ axis / float(axis @ axis)
                    s_off_ax = _rct_np.linalg.norm(s_off - s_sat[..., None] * axis, axis=-1)
                    s_ok = (s_lab[:, 0] < 92.0) & (s_sat >= _rct_DETAIL_BELOW) & (s_off_ax <= _rct_GROW_HUE)
                    # Also recover razor-thin enclosed bright specular creases on painted door lips (excluded from white_bg
                    # and not touching protected chrome or studio-white holes) when edge unmixing is enabled.
                    bright_gap = (s_lab[:, 0] >= 82.0) & ~s_ok
                    if unmix_edges and bright_gap.any():
                        gap_grid = _rct_np.zeros(cur_c.shape, bool)
                        gap_grid[sy[bright_gap], sx[bright_gap]] = True
                        thin_gap = _rct_thin_specular_seams(gap_grid)
                        if thin_gap is not None:
                            avoid = _rct_np.zeros(cur_c.shape, bool)
                            if kept is not None:
                                avoid |= _rct_ndi.binary_dilation(kept[y0:y1, x0:x1], structure=square, iterations=1)
                            if enclosed_white_c.any():
                                avoid |= _rct_ndi.binary_dilation(enclosed_white_c, structure=square, iterations=1)
                            if avoid.any():
                                lbl_g, _ = _rct_ndi.label(thin_gap, structure=square)
                                bad_g = _rct_np.unique(lbl_g[avoid & thin_gap])
                                bad_g = bad_g[bad_g > 0]
                                if bad_g.size:
                                    thin_gap &= ~_rct_np.isin(lbl_g, bad_g)
                            if thin_gap.any():
                                s_ok = s_ok | thin_gap[sy, sx]
                        del gap_grid, thin_gap
                    del s_rgb, s_lab, s_off, s_sat, s_off_ax, bright_gap
                else:
                    s_ok = matches_surface(s_idx)
                if s_ok.any():
                    sj = s_idx[s_ok]
                    weight.ravel()[sj] = 1.0
                    current.ravel()[sj] = True
                    grown += int((~given.ravel()[sj]).sum())
                    del sj
                del s_idx, s_ok
            del env_c, ey, ex, filled_c, enclosed_white_c, seam_c, sy, sx
        del current, blocked
    region = (weight >= 0.5) if kept is None else (weight >= 0.5) & ~kept
    if white_bg is not None:
        region = region & ~white_bg
    # The feather softens the edge of the final mask, after it has grown, and never reaches past it. Where the outer
    # contour is unmixed the unfeathered weight is restored below, so the two never both thin an edge.
    sharp = None
    if feather_px > 0:
        if unmix_edges:
            sharp = weight
        weight = _rct_np.minimum(_rct_ndi.gaussian_filter(weight, feather_px), weight)
    weight = _rct_np.where(image[..., 3] > 0, weight, 0.0) * float(strength)
    band = None
    hardware_reach = None if auto_hw is None else _rct_ndi.binary_dilation(auto_hw, structure=_rct_np.ones((3, 3), bool), iterations=_rct_HARDWARE_OUT)
    if kept is not None:
        # A kept pixel is never recoloured by the mask, its growth or its feather; the mixed pixels along a kept
        # detail's edge are unmixed below instead.
        weight *= 1.0 - keep
        if sharp is not None:
            # Any protect weight, even a soft one under one half, also bounds the feather's restoration below.
            sharp = _rct_np.where(keep > 0.0, 0.0, sharp)
        del keep
        band = _rct_protect_band(kept, region, visible, white_holes, hardware_reach, auto_hw)
        if band is not None:
            crop = weight[band[0]:band[1], band[2]:band[3]]
            band_weight = crop[band[4]].astype(_rct_np.float64)
            # A mixed edge pixel takes the strongest weight the mask has next to it (its strength and feather), so it
            # follows the surface beside it, also where the mask stopped short of the detail.
            band_reach = _rct_ndi.maximum_filter(crop, size=2 * _rct_BAND_OUT + 3)[band[4]].astype(_rct_np.float64)
            crop[band[4]] = 0.0
    outer = _rct_outer_band(region, kept, visible, white_holes, hardware_reach)
    if unmix_edges and outer is not None:
        y0, y1, x0, x1, ring = outer[:5]
        crop = weight[y0:y1, x0:x1]
        outer_weight = crop[ring].astype(_rct_np.float64)
        outer_reach = _rct_ndi.maximum_filter(crop, size=2 * _rct_OUTER_OUT + 3)[ring].astype(_rct_np.float64)
        # A part of the region too thin to have surface pixels of its own nearby (a strap, a 3 px bar) is all contour: it
        # takes the unfeathered weight, or the feather would leave it half recoloured.
        thin_reach = outer_reach if sharp is None else _rct_ndi.maximum_filter(_rct_np.where(visible[y0:y1, x0:x1], sharp[y0:y1, x0:x1], 0.0) * float(strength), size=2 * _rct_OUTER_OUT + 3)[ring].astype(_rct_np.float64)
        crop[ring] = 0.0
        if refined:
            # A hard mask's refinement tail beyond the band is replaced by the unmixing, so the background past it is untouched.
            crop[~_rct_ndi.binary_dilation(region[y0:y1, x0:x1], structure=_rct_np.ones((3, 3), bool), iterations=_rct_OUTER_OUT)] = 0.0
            weight[:y0], weight[y1:], weight[:, :x0], weight[:, x1:] = 0.0, 0.0, 0.0, 0.0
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
    # Recover thin elongated specular highlights on painted panel creases/door lips (washed out below surface_share)
    # while leaving compact white labels, studio-white holes, and protected chrome hardware untouched.
    specular_seams = None
    if protect and unmix_edges:
        spec_cand = _rct_np.zeros(height * width, bool)
        spec_l_floor = max(float(median[0]) + 8.0, 82.0)
        reg_idx = _rct_np.flatnonzero(region.ravel())
        for start in range(0, reg_idx.size, _rct_BLOCK):
            block = reg_idx[start:start + _rct_BLOCK]
            lin = _rct_linear(flat_rgb[block])
            low_sat = surface_share(lin) < 0.5
            if low_sat.any():
                sub = block[low_sat]
                sub_l = _rct_L((lin[low_sat] @ _rct_LUMA).astype(_rct_np.float32))
                bright = sub_l >= spec_l_floor
                if bright.any():
                    spec_cand[sub[bright]] = True
        if spec_cand.any():
            seams = _rct_thin_specular_seams(spec_cand.reshape(height, width))
            if seams is not None:
                if kept is not None:
                    # Exclude any specular streak directly touching protected chrome or labels.
                    touch_kept = _rct_ndi.binary_dilation(kept, structure=_rct_np.ones((3, 3), bool), iterations=1)
                    lbl_s, cnt_s = _rct_ndi.label(seams, structure=_rct_np.ones((3, 3), bool))
                    bad = _rct_np.unique(lbl_s[touch_kept & seams])
                    bad = bad[bad > 0]
                    if bad.size:
                        seams &= ~_rct_np.isin(lbl_s, bad)
                if seams.any():
                    specular_seams = seams.ravel()
        del spec_cand, reg_idx
    flat_weight = weight.ravel()
    active_index = _rct_np.flatnonzero(flat_weight > 0)
    clipped_count = 0
    applied = _rct_np.zeros(flat_weight.size, _rct_np.float32)
    for start in range(0, active_index.size, _rct_BLOCK):
        index = active_index[start:start + _rct_BLOCK]
        source_linear = _rct_linear(flat_rgb[index])
        moved = (source_linear @ _rct_LUMA / anchor)[..., None] * target_linear
        clipped_count += int((moved > 1.0 + 1e-6).any(axis=-1).sum())
        moved = _rct_np.clip(moved, 0.0, 1.0)
        share = surface_share(source_linear)
        if specular_seams is not None:
            share = _rct_np.where(specular_seams[index], 1.0, share)
        w = (flat_weight[index] * share)[..., None].astype(_rct_np.float64)
        applied[index] = w[:, 0]
        # The blend is in linear light, so a feathered edge has no dark or bright seam.
        mixed = source_linear * (1.0 - w) + moved * w
        out_rgb[index] = _rct_np.clip(_rct_np.rint(_rct_encode(mixed) * 255.0), 0, 255).astype(_rct_np.uint8)
    del specular_seams
    active = active_index.size
    del active_index

    def recoloured(linear):
        return _rct_np.clip((linear @ _rct_LUMA / anchor)[:, None] * target_linear, 0.0, 1.0)

    def surface_pixels(rgb_crop, select):
        # The local surface colour comes from the surface's own pixels, not from details on it.
        chosen = _rct_np.flatnonzero(select.ravel())
        for start in range(0, chosen.size, _rct_BLOCK):
            block = chosen[start:start + _rct_BLOCK]
            share = surface_share(_rct_linear(rgb_crop.reshape(-1, 3)[block]))
            select.ravel()[block[share <= 0.5]] = False
        return select

    unmixed = 0
    if band is not None:
        y0, y1, x0, x1, ring, from_surface, from_kept = band
        rgb_crop = image[y0:y1, x0:x1, :3]
        from_surface = surface_pixels(rgb_crop, from_surface)
        ys, xs = _rct_np.nonzero(ring)
        surface_radius = _rct_SURFACE_RADIUS + (2 if auto_hw is not None else 0)
        surface_mean, surface_cover, surface_variance = _rct_local_stats(rgb_crop, from_surface, surface_radius, ys, xs, spread=True)
        # Of the two rows, the one further from the local surface colour is the purer kept colour.
        kept_mean, kept_cover, _ = _rct_local_stats(rgb_crop, from_kept[0], _rct_KEPT_RADIUS, ys, xs)
        deeper_mean, deeper_cover, _ = _rct_local_stats(rgb_crop, from_kept[1], _rct_KEPT_RADIUS, ys, xs)
        deeper = (deeper_cover > 1e-6) & ((kept_cover <= 1e-6) | (((deeper_mean - surface_mean) ** 2).sum(-1) > ((kept_mean - surface_mean) ** 2).sum(-1)))
        kept_mean[deeper], kept_cover[deeper] = deeper_mean[deeper], deeper_cover[deeper]
        del deeper_mean, deeper_cover, deeper
        inside_kept = kept[y0:y1, x0:x1][ys, xs]
        hardware_edge = None
        if auto_hw is not None:
            hardware = auto_hw[y0:y1, x0:x1]
            hardware_edge = hardware_reach[y0:y1, x0:x1][ys, xs]
            if explicit_keep is not None:
                hardware_edge &= explicit_keep[y0:y1, x0:x1][ys, xs] == 0
            hardware_edge &= surface_cover >= _rct_MIN_COVER
            coverage = _rct_np.zeros(ys.size, _rct_np.float32)
            metal_y = kept_mean @ _rct_LUMA
            metal_low = _rct_np.where(kept_cover > 1e-6, metal_y, 1.0)
            metal_high = _rct_np.where(kept_cover > 1e-6, metal_y, 0.0)
            if hardware_edge.any():
                hy, hx = ys[hardware_edge], xs[hardware_edge]
                coverage[hardware_edge] = _rct_hardware_coverage(rgb_crop, hardware, ring, hy, hx, surface_mean[hardware_edge])
                core = hardware & ~ring & visible[y0:y1, x0:x1]
                luminance = _rct_Y(rgb_crop)
                size = 2 * (_rct_HARDWARE_OUT + 1) + 1
                # Read the core even where the shorter kept-colour window cannot reach it. Its range
                # also preserves a real dark bevel beside a specular highlight.
                metal_low[hardware_edge] = _rct_np.minimum(metal_low[hardware_edge], _rct_ndi.minimum_filter(_rct_np.where(core, luminance, 1.0), size=size)[hy, hx])
                metal_high[hardware_edge] = _rct_np.maximum(metal_high[hardware_edge], _rct_ndi.maximum_filter(_rct_np.where(core, luminance, 0.0), size=size)[hy, hx])
                del core, luminance
        del explicit_keep
        band_index = (ys + y0) * width + (xs + x0)
        band = (y0, y1, x0, x1, ring, from_surface, from_kept[0] | from_kept[1])
        smooth = None
        for rounds in ((0, 1) if unmix_edges else (1,)):
            fits = []
            for start in range(0, band_index.size, _rct_BAND_BLOCK):
                part_of = slice(start, start + _rct_BAND_BLOCK)
                x = _rct_linear(flat_rgb[band_index[part_of]])
                cs = surface_mean[part_of].astype(_rct_np.float64)
                cp = kept_mean[part_of].astype(_rct_np.float64)
                # Each band pixel is read as a mix f * (local surface colour) + (1 - f) * (local kept colour) in linear
                # light, and only its surface part is recoloured: the pixel less its kept share, x - (1 - f) * kept, leaning
                # on the local surface colour as f falls, so a pixel that is nearly all kept detail is nearly unchanged.
                f, fit, own, close, line = _rct_unmix(x, cs, cp, surface_variance[part_of])
                # Without the surface's own pixels close by there is no evidence the pixel touches the surface at all.
                gated = (surface_cover[part_of] < _rct_MIN_COVER) | (kept_cover[part_of] <= 1e-6) | close
                fit[gated] = 0.0
                if rounds == 0:
                    fits.append(fit)
                    continue
                if smooth is not None:
                    # A pixel of the region or the detail on the line between the two colours takes the decision of the
                    # boundary around it, so a continuous outline is not broken into dashes; any other keeps its own.
                    fit = _rct_np.where((line >= 1.0) & ~gated & member[part_of], smooth[part_of], fit)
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
                counted = (fit > 0.0) & (f > 1e-3)
                if hardware_edge is not None:
                    hw = hardware_edge[part_of]
                    paint_share = coverage[part_of][hw]
                    moved = _rct_recolor_hardware_edge(x[hw], cs[hw], metal_low[part_of][hw], metal_high[part_of][hw], paint_share, target_linear / anchor)
                    hw_weight = _rct_np.where(inside_kept[part_of][hw], band_reach[part_of][hw], band_weight[part_of][hw])
                    mixed[hw] = x[hw] + hw_weight[:, None] * (moved - x[hw])
                    counted[hw] = (paint_share >= 0.04) & (paint_share <= 0.94) & (hw_weight > 0.0)
                out_rgb[band_index[part_of]] = _rct_np.clip(_rct_np.rint(_rct_encode(mixed) * 255.0), 0, 255).astype(_rct_np.uint8)
                unmixed += int(counted.sum())
            if rounds == 0:
                raw = _rct_np.concatenate(fits)
                member = inside_kept | region[y0:y1, x0:x1][ys, xs]
                smooth = raw.copy()
                smooth[member] = _rct_along(raw[member], ys[member], xs[member], ring.shape)
                del fits, raw
    # Counted now, so the protect band's crop masks are freed before the outer contour is worked on.
    protect_counts = _rct_edge_counts(image, out_rgb, band, flat_rgb[surface_sample], target)
    band = None
    outer_unmixed = 0
    if unmix_edges and outer is not None:
        y0, y1, x0, x1, ring, from_surface, from_background = outer
        rgb_crop = image[y0:y1, x0:x1, :3]
        from_surface = surface_pixels(rgb_crop, from_surface.copy())
        from_background = _rct_trimmed(rgb_crop, from_background, _rct_OUTER_RADIUS)
        outer = (y0, y1, x0, x1, ring, from_surface, from_background)
        ys, xs = _rct_np.nonzero(ring)
        surface_mean, surface_cover, surface_variance = _rct_local_stats(rgb_crop, from_surface, _rct_OUTER_RADIUS, ys, xs, spread=True)
        back_mean, back_cover, back_variance = _rct_local_stats(rgb_crop, from_background, _rct_OUTER_RADIUS, ys, xs, spread=True)
        outer_index = (ys + y0) * width + (xs + x0)
        outer_in = region[y0:y1, x0:x1][ys, xs]
        # Where the region has no inner pixels of any colour nearby it is too thin to have an inside (a strap, a 3 px bar).
        thin = _rct_ndi.uniform_filter(_rct_ndi.binary_erosion(region[y0:y1, x0:x1], structure=_rct_np.ones((3, 3), bool), iterations=_rct_OUTER_IN, border_value=1).astype(_rct_np.float32), size=2 * _rct_OUTER_RADIUS + 1, mode="constant")[ys, xs] < _rct_MIN_COVER
        smooth = None
        for rounds in (0, 1):
            fits = []
            for start in range(0, outer_index.size, _rct_BAND_BLOCK):
                part_of = slice(start, start + _rct_BAND_BLOCK)
                x = _rct_linear(flat_rgb[outer_index[part_of]])
                cs = surface_mean[part_of].astype(_rct_np.float64)
                cp = back_mean[part_of].astype(_rct_np.float64)
                # The background is the kept colour here: the pixel keeps its background share and only its surface share
                # is recoloured, by the same reading as a kept detail's edge.
                f, fit, own, close, line = _rct_unmix(x, cs, cp, surface_variance[part_of], back_variance[part_of])
                gated = (surface_cover[part_of] < _rct_MIN_COVER) | (back_cover[part_of] < _rct_MIN_COVER) | close
                fit[gated] = 0.0
                if rounds == 0:
                    fits.append(fit)
                    continue
                # A pixel on the line between the two colours takes the decision of the boundary around it (a seam of a
                # slightly different surface tone is not left behind); one off it, or without both colours close by,
                # keeps its own.
                fit = _rct_np.where((line >= 1.0) & ~gated, smooth[part_of], fit)
                part = f[:, None] * own + (f * (1.0 - f))[:, None] * cs
                mixed = _rct_np.clip(x + outer_reach[part_of][:, None] * (recoloured(part) - part), 0.0, 1.0)
                # A pixel that is not such a mix (a trim, a reflection, a third colour) is treated as the region's
                # interior if it is in the region (keep_details may hold it as a detail) and by its own weight, a refined
                # edge's tail, beyond it.
                other = x.copy()
                w = _rct_np.where(outer_in[part_of], _rct_np.where(thin[part_of], thin_reach[part_of], outer_reach[part_of]), outer_weight[part_of])
                moving = (fit < 1.0) & (w > 0.0)
                if moving.any():
                    w = (w[moving] * surface_share(x[moving]))[:, None]
                    other[moving] = x[moving] * (1.0 - w) + recoloured(x[moving]) * w
                mixed = fit[:, None] * mixed + (1.0 - fit)[:, None] * other
                # Beyond the region a surface share under _rct_FAINT is not visible; the background stays exactly as it was.
                faint = ~outer_in[part_of] & (f < _rct_FAINT)
                mixed[faint] = x[faint]
                out_rgb[outer_index[part_of]] = _rct_np.clip(_rct_np.rint(_rct_encode(mixed) * 255.0), 0, 255).astype(_rct_np.uint8)
                outer_unmixed += int(((fit > 0.0) & (f > 1e-3)).sum())
            if rounds == 0:
                smooth = _rct_along(_rct_np.concatenate(fits), ys, xs, ring.shape)
                del fits
        if sharp is not None:
            # Inside an unmixed contour the feather is undone as far as it reached, in proportion to the contour's fit.
            field = _rct_np.zeros(ring.shape, _rct_np.float32)
            field[ys, xs] = smooth
            spread = _rct_ndi.maximum_filter(field, size=2 * int(_rct_np.ceil(2.0 * feather_px)) + 1)
            del field
            r = region[y0:y1, x0:x1] & ~ring & (spread > 0.0)
            full = _rct_np.where(visible[y0:y1, x0:x1], sharp[y0:y1, x0:x1], 0.0) * float(strength)
            # Band pixels (weight 0 here) were written by their own unmixing and are not touched again.
            r &= (full > weight[y0:y1, x0:x1]) & (weight[y0:y1, x0:x1] > 0.0)
            ry, rx = _rct_np.nonzero(r)
            if ry.size:
                index = (ry + y0) * width + (rx + x0)
                lift = weight[y0:y1, x0:x1][ry, rx] + (full[ry, rx] - weight[y0:y1, x0:x1][ry, rx]) * spread[ry, rx]
                source_linear = _rct_linear(flat_rgb[index])
                w = (lift * surface_share(source_linear))[:, None]
                out_rgb[index] = _rct_np.clip(_rct_np.rint(_rct_encode(source_linear * (1.0 - w) + recoloured(source_linear) * w) * 255.0), 0, 255).astype(_rct_np.uint8)
            del spread, full, r
        sharp = None
    elif outer is not None:
        y0, y1, x0, x1, ring, from_surface, from_background = outer
        outer = (y0, y1, x0, x1, ring, surface_pixels(image[y0:y1, x0:x1, :3], from_surface), from_background)
    del weight, flat_weight, sharp
    texture_ratio = _rct_texture(image, out_rgb, applied, texture, anchor, target_linear) if active else 0.0
    del applied
    outer_counts = _rct_edge_counts(image, out_rgb, outer, flat_rgb[surface_sample], target)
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
            "gamutClippedFraction": round(clipped_count / active, 6) if active else 0.0,
            "lightnessMatched": int(bool(match_lightness)),
            "edgesRefined": int(refined),
            "protectedPixels": 0 if kept is None else int((kept & (image[..., 3] > 0)).sum()),
            "protectEdgeUnmixed": unmixed,
            "protectEdgeSourceHuePixels": protect_counts[0],
            "protectEdgeFlecks": protect_counts[1],
            "outerEdgeUnmixed": outer_unmixed,
            "outerEdgeSourceHuePixels": outer_counts[0],
            "outerEdgeFlecks": outer_counts[1],
            "textureRatio": round(texture_ratio, 3),
            "whiteHolesExcluded": white_holes_excluded,
        },
    }
