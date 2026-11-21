# Match a pasted subject's tone, contrast and color cast to its scene in one call.
# Shipped by the host runner as an experiment prelude (no toolkit image rebuild):
# uses only NumPy/SciPy. Scene statistics come from a ring outside the subject,
# subject statistics from its interior, both in CIE Lab from linear light.
import numpy as _hrm_np
from scipy import ndimage as _hrm_ndi

HARMONIZE_REVISION = "harmonize-subject-to-scene-v4"
_hrm_RIM = 2  # subject rim excluded from its statistics, px
_hrm_L_SHIFT = 12.0  # max L mean shift, Lab units
_hrm_L_GAIN = (0.8, 1.25)  # L std gain clamp
_hrm_AB_SHIFT = 6.0  # max a/b cast shift, Lab units
_hrm_C_GAIN = (0.9, 1.1)  # chroma std gain clamp
_hrm_NEUTRAL = 8.0  # Lab chroma below which a pixel shows the illuminant cast
_hrm_MIN_NEUTRAL = 200  # neutral pixels needed on each side for a white-balance cast
_hrm_M = _hrm_np.array([[0.4124564, 0.3575761, 0.1804375],
                        [0.2126729, 0.7151522, 0.0721750],
                        [0.0193339, 0.1191920, 0.9503041]])
_hrm_WHITE = _hrm_np.array([0.95047, 1.0, 1.08883])


def _hrm_skin(rgb8, lab):
    r, g, b = rgb8[:, 0].astype(float), rgb8[:, 1].astype(float), rgb8[:, 2].astype(float)
    cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b
    cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b
    c = _hrm_np.hypot(lab[:, 1], lab[:, 2])
    h = _hrm_np.degrees(_hrm_np.arctan2(lab[:, 2], lab[:, 1]))
    return ((77 <= cb) & (cb <= 127) & (133 <= cr) & (cr <= 173) & (20 <= lab[:, 0]) & (lab[:, 0] <= 92)
            & (3 <= lab[:, 1]) & (lab[:, 1] <= 35) & (4 <= lab[:, 2]) & (lab[:, 2] <= 45)
            & (7 <= c) & (c <= 52) & (18 <= h) & (h <= 76))


def _hrm_lab(rgb8):
    s = rgb8.astype(_hrm_np.float64) / 255.0
    lin = _hrm_np.where(s <= 0.04045, s / 12.92, ((s + 0.055) / 1.055) ** 2.4)
    t = (lin @ _hrm_M.T) / _hrm_WHITE
    f = _hrm_np.where(t > 216 / 24389, _hrm_np.cbrt(t), (24389 / 27 * t + 16) / 116)
    return _hrm_np.stack([116 * f[:, 1] - 16, 500 * (f[:, 0] - f[:, 1]), 200 * (f[:, 1] - f[:, 2])], 1)


def _hrm_rgb8(lab):
    fy = (lab[:, 0] + 16) / 116
    f = _hrm_np.stack([fy + lab[:, 1] / 500, fy, fy - lab[:, 2] / 200], 1)
    t = _hrm_np.where(f ** 3 > 216 / 24389, f ** 3, (116 * f - 16) / (24389 / 27))
    lin = _hrm_np.clip((t * _hrm_WHITE) @ _hrm_np.linalg.inv(_hrm_M).T, 0.0, 1.0)
    s = _hrm_np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
    return _hrm_np.clip(_hrm_np.rint(s * 255.0), 0, 255).astype(_hrm_np.uint8)


def _hrm_stats(lab):
    chroma = _hrm_np.hypot(lab[:, 1], lab[:, 2])
    neutral = (chroma < _hrm_NEUTRAL) & (lab[:, 0] > 15) & (lab[:, 0] < 97)
    return lab.mean(0), lab[:, 0].std(), chroma.std(), neutral


def _hrm_repair_support(inside, protected, close_px, cap):
    def rejected_holes(labels):
        rejected = _hrm_np.bincount(labels.ravel()) > cap
        rejected[labels[protected]] = True
        rejected[0] = False
        return rejected[labels]

    original_holes = _hrm_ndi.binary_fill_holes(inside) & ~inside
    blocked = rejected_holes(_hrm_ndi.label(original_holes)[0])
    # Extend the image edge for the closing so a cropped subject keeps its existing border.
    if close_px:
        padded = _hrm_np.pad(inside, close_px, mode="edge")
        closed = _hrm_ndi.binary_closing(padded, iterations=close_px)[close_px:-close_px, close_px:-close_px]
        closed = inside | (closed & ~protected & ~blocked)
    else:
        closed = inside
    # Fill only enclosed components, and keep a real opening if it contains protected pixels.
    enclosed = _hrm_ndi.binary_fill_holes(closed) & ~closed
    holes = enclosed & ~rejected_holes(_hrm_ndi.label(enclosed)[0]) & ~blocked
    # Preserve the hole measurements when closing alone seals a tiny pinhole.
    filled = holes | (closed & original_holes)
    return closed | holes, int(filled.sum()), _hrm_ndi.label(filled)[1]


def _hrm_extend_scene_edges(rgb, inside, scene, blocked, reach):
    # Recover shallow bites in the outer mask only when the photo supplies a sustained
    # material-to-scene transition. Scan the four outward directions from the existing silhouette.
    grown = inside.copy()
    for transpose in (False, True):
        planes = (rgb.transpose(1, 0, 2), inside.T, scene.T, blocked.T, grown.T) if transpose else (rgb, inside, scene, blocked, grown)
        for reverse in (False, True):
            colors, subject, exterior, stops, output = (p[:, ::-1] for p in planes) if reverse else planes
            width = subject.shape[1]
            rows = _hrm_np.flatnonzero(subject.any(1))
            edge = width - 1 - subject[rows, ::-1].argmax(1)
            use = (edge >= 2) & (edge + 3 < width)
            rows, edge = rows[use, None], edge[use, None]
            anchor_cols = edge - _hrm_np.arange(3)
            use = subject[rows, anchor_cols].all(1) & ~stops[rows, anchor_cols].any(1)
            rows, edge, anchor_cols = rows[use], edge[use], anchor_cols[use]
            anchor = colors[rows, anchor_cols].astype(_hrm_np.int16)
            center = _hrm_np.median(anchor, axis=1)[:, None, :]
            tolerance = _hrm_np.maximum(26, 3 * _hrm_np.ptp(anchor, axis=1).max(1))[:, None]
            cols = edge + 1 + _hrm_np.arange(reach + 5)
            valid = cols < width
            cols = _hrm_np.minimum(cols, width - 1)
            color_difference = abs(colors[rows, cols] - center).max(2)
            similar = color_difference < tolerance
            # A single specular or compression pixel is insufficient to locate the scene.
            transition = ~similar[:, :-2] & ~similar[:, 1:-1] & ~similar[:, 2:] & valid[:, 2:]
            supported = _hrm_ndi.maximum_filter1d(exterior[rows, cols], size=7, axis=1)
            boundary = transition.argmax(1)
            has_scene = transition.any(1) & supported[_hrm_np.arange(rows.size), boundary]
            # A sustained edge locates the boundary, but an isolated contrasting
            # pixel before it still interrupts evidence for extending the panel.
            matches_subject = similar & (~exterior[rows, cols] | (color_difference <= 18))
            connected = _hrm_np.logical_and.accumulate(~stops[rows, cols] & valid & matches_subject, axis=1)
            add = has_scene[:, None] & (_hrm_np.arange(cols.shape[1]) < boundary[:, None]) & connected
            add &= _hrm_np.arange(cols.shape[1]) < reach
            y, x = _hrm_np.nonzero(add)
            output[rows[y, 0], cols[y, x]] = True
    return grown


def _hrm_ground_edge(rgb, inside, scene, blocked, reach):
    # Floor segmentation can cut into a dark plinth. Locate the material transition
    # in the source before using the segmentation to decide where the relight ends.
    h = inside.shape[0]
    body = _hrm_ndi.binary_opening(inside, structure=_hrm_np.ones((7, 1), bool))
    cols = _hrm_np.flatnonzero(body.any(0))
    if cols.size < 0.8 * body.any(1).sum():
        return None
    base = h - 1 - body[::-1, cols].argmax(0)
    use = (base >= 10) & (base + 3 < h)
    cols, base = cols[use], base[use]
    offsets = _hrm_np.arange(-4, reach + 7)
    rows = base + offsets[:, None]
    valid = (rows < h) & ~blocked[_hrm_np.minimum(rows, h - 1), cols]
    rows = _hrm_np.minimum(rows, h - 1)
    samples = rgb[rows, cols].astype(_hrm_np.int16)
    anchor_rows = base - _hrm_np.arange(5, 10)[:, None]
    anchor = _hrm_np.median(rgb[anchor_rows, cols], axis=0)
    anchored = (inside[anchor_rows, cols].sum(0) >= 3) & ~blocked[anchor_rows, cols].any(0)
    delta = samples - anchor
    different = (abs(delta).max(2) >= 36) & valid
    transition = different[:-2] & different[1:-1] & different[2:]
    # The floor can start late in the segmentation, but must be visible within the same material run.
    floor_witness = (scene[rows, cols] & different)
    supported = _hrm_ndi.maximum_filter1d(floor_witness, size=15, axis=0, origin=-7, mode="constant")
    first = transition.argmax(0)
    index = _hrm_np.arange(cols.size)
    evidence = (anchored & transition.any(0) & supported[first, index]
                & (first >= 2) & (first <= reach + 4))
    # A protected pixel interrupts the profile even when the floor resumes immediately below it.
    connected = _hrm_np.logical_and.accumulate(valid, axis=0)
    evidence &= connected[first + 2, index]
    # Require the gap in the mask to still look like the adjacent subject.
    # Dark rails and door seams belong to the same plinth when their tint agrees.
    lighter_floor = (delta[first, index].mean(1) > 0)[None, :]
    dark_detail = lighter_floor & (delta.max(2) < 12) & (_hrm_np.ptp(delta, axis=2) < 24)
    continuous = (abs(delta).max(2) < 26) | dark_detail | (offsets[:, None] >= offsets[first] - 2)
    evidence &= continuous.all(0)
    cols, base, edge = cols[evidence], base[evidence], (base + offsets[first])[evidence]
    if not cols.size:
        return None

    srgb = _hrm_np.arange(256) / 255.0
    lut = _hrm_np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
    front = _hrm_np.median(lut[rgb[edge - _hrm_np.arange(3, 6)[:, None], cols]], axis=0)
    floor_rows = _hrm_np.minimum(edge + _hrm_np.arange(1, 4)[:, None], h - 1)
    back = _hrm_np.median(lut[rgb[floor_rows, cols]], axis=0)
    axis = front - back
    separation = (axis * axis).sum(1)
    use = separation > 0.008
    if not use.any():
        return None
    cols, base, edge, front, back, axis, separation = (
        data[use] for data in (cols, base, edge, front, back, axis, separation)
    )
    band = edge + _hrm_np.arange(-2, 2)[:, None]
    alpha = ((lut[rgb[band, cols]] - back) * axis).sum(2) / separation
    alpha = _hrm_np.minimum.accumulate(_hrm_np.clip((alpha - 0.05) / 0.90, 0.0, 1.0), axis=0)
    return cols, base, band, alpha.astype(_hrm_np.float32), front, lut


def harmonize_subject_to_scene(image_rgba, subject_mask, *, strength=1.0, band_px=24, edit_mask=None,
                               match=("tone", "color", "contrast"), protect_skin=True, fill_holes=True,
                               hole_px=4096, hole_fraction=0.08, feather_px=2.0,
                               close_px=None, protect_mask=None, scene_mask=None):
    """Pull the subject's tone, contrast and color cast toward the surrounding scene.

    Returns dict: revision, pixels, subjectMask, subjectMatte, gains, skinProtectedPixels, filledHolePixels, filledHoleCount and measurements (flat
    numbers, <= 20 keys). All alpha bytes are unchanged.
    """
    # image_rgba: uint8 straight-alpha sRGB HxWx4; subject_mask: HxW bool or float in [0,1] (>=0.5 is subject).
    # strength: 0..1; band_px: 4..96 scene ring outside subject; edit_mask: optional HxW bool.
    # match: any of "tone" (|L|<=12), "contrast" (0.8..1.25) and "color" (|a|,|b|<=6, chroma 0.9..1.1).
    # protect_skin: keeps skin luminance harmonization while capping skin a*/b* shift, chroma loss and hue drift.
    # Pass people and known scene openings in protect_mask to exclude them from edits and measurements.
    img = _hrm_np.asarray(image_rgba)
    if img.dtype != _hrm_np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError("harmonize image must be uint8 HxWx4 RGBA")
    h, w = img.shape[:2]
    if h < 8 or w < 8 or h * w > 4_194_304:
        raise ValueError("harmonize image size is out of bounds")
    mask = _hrm_np.asarray(subject_mask)
    if mask.shape != (h, w):
        raise ValueError("subject_mask must be HxW on the image grid")
    if mask.dtype == _hrm_np.bool_:
        cover = mask.astype(_hrm_np.float64)
    else:
        cover = mask.astype(_hrm_np.float64)
        if not _hrm_np.isfinite(cover).all():
            raise ValueError("subject_mask must be finite")
        if cover.max() > 1.0:
            cover = cover / 255.0
        cover = _hrm_np.clip(cover, 0.0, 1.0)
    inside = cover >= 0.5
    if not inside.any() or inside.all():
        raise ValueError("subject_mask needs both subject and scene pixels")
    if int(hole_px) < 0 or not 0.0 <= float(hole_fraction) <= 1.0:
        raise ValueError("hole_px must be >= 0 and hole_fraction 0..1")
    if close_px is None:
        if fill_holes:
            extent = max(_hrm_np.count_nonzero(inside.any(0)), _hrm_np.count_nonzero(inside.any(1)))
            close_px = min(12, max(2, round(0.014 * extent)))
        else:
            close_px = 0
    if int(close_px) != close_px or not 0 <= int(close_px) <= 12:
        raise ValueError("close_px must be an integer 0..12")
    strength = float(strength)
    if not 0.0 <= strength <= 1.0:
        raise ValueError("strength must be 0..1")
    feather = float(feather_px)
    if not 0.0 <= feather <= 8.0:
        raise ValueError("feather_px must be 0..8")
    band = int(band_px)
    if not 4 <= band <= 96:
        raise ValueError("band_px must be 4..96")
    match = (match,) if isinstance(match, str) else tuple(match)
    if not match or any(m not in ("tone", "color", "contrast") for m in match):
        raise ValueError("match must name 'tone', 'color' and/or 'contrast'")
    allowed = _hrm_np.ones((h, w), bool) if edit_mask is None else _hrm_np.asarray(edit_mask).astype(bool)
    if allowed.shape != (h, w):
        raise ValueError("edit_mask must be HxW on the image grid")
    protected = _hrm_np.zeros((h, w), bool) if protect_mask is None else _hrm_np.asarray(protect_mask).astype(bool)
    if protected.shape != (h, w):
        raise ValueError("protect_mask must be HxW on the image grid")
    scene = _hrm_np.zeros((h, w), bool) if scene_mask is None else _hrm_np.asarray(scene_mask, dtype=bool)
    if scene.shape != (h, w):
        raise ValueError("scene_mask must be HxW on the image grid")
    filled_hole_px = filled_hole_count = 0
    ground_edge = None
    subject_matte = None
    soft = mask.dtype != _hrm_np.bool_ and bool(((cover > 0.02) & (cover < 0.98)).any())
    cap = min(int(hole_px), int(int(inside.sum()) * float(hole_fraction)))
    if fill_holes and (close_px or cap):
        repaired, filled_hole_px, filled_hole_count = _hrm_repair_support(inside, protected | scene, int(close_px), cap)
        cover[repaired & ~inside] = 1.0
        inside = repaired
    if scene_mask is not None:
        inside &= ~scene
        if fill_holes and close_px:
            blocked = protected | ~allowed | (img[..., 3] == 0)
            refined = _hrm_extend_scene_edges(img[..., :3], inside, scene, blocked, int(close_px) * 2)
            cover[refined & ~inside] = 1.0
            inside = refined
            ground_edge = _hrm_ground_edge(img[..., :3], inside, scene, blocked, int(close_px) * 4)
            if ground_edge is not None:
                cols, base, band_rows, alpha, _, _ = ground_edge
                rows = _hrm_np.arange(img.shape[0])[:, None]
                span = (rows >= _hrm_np.minimum(base, band_rows[0])) & (rows <= _hrm_np.maximum(base, band_rows[-1]))
                span_y, span_x = _hrm_np.nonzero(span)
                subject_matte = inside.astype(_hrm_np.float32)
                subject_matte[span_y, cols[span_x]] = (span_y < band_rows[0, span_x])
                subject_matte[band_rows, cols] = alpha
                inside = subject_matte >= 0.5
                if filled_hole_px < cap:
                    # Once the verified base closes a notch, repair its newly enclosed panel dropout.
                    mixed = (subject_matte > 0.0) & (subject_matte < 1.0)
                    repaired, new_pixels, new_holes = _hrm_repair_support(
                        inside, scene | blocked | mixed, 0, cap - filled_hole_px)
                    cover[repaired & ~inside] = 1.0
                    subject_matte[repaired & ~inside] = 1.0
                    inside = repaired
                    filled_hole_px += new_pixels
                    filled_hole_count += new_holes
    visible = (img[..., 3] > 0) & ~protected
    depth_in = _hrm_ndi.distance_transform_edt(inside)
    depth_out = _hrm_ndi.distance_transform_edt(~inside)
    core = inside & (depth_in > _hrm_RIM) & visible
    if core.sum() < 64:
        core = inside & visible
    visible_ring = (~inside) & (depth_out > _hrm_RIM) & (depth_out <= band + _hrm_RIM) & visible
    ring = visible_ring & ~scene
    if ring.sum() < 16:
        # Floor samples are the only scene reference when the floor surrounds the subject.
        ring = visible_ring
    if core.sum() < 16 or ring.sum() < 16:
        raise ValueError("subject interior or scene ring has too few visible pixels")
    rgb = img[..., :3]
    lab_s, lab_r = _hrm_lab(rgb[core]), _hrm_lab(rgb[ring])
    (mu_s, ls_s, cs_s, neu_s), (mu_r, ls_r, cs_r, neu_r) = _hrm_stats(lab_s), _hrm_stats(lab_r)
    clamped = 0

    def clamp(value, lo, hi):
        nonlocal clamped
        if value < lo or value > hi:
            clamped += 1
        return min(max(value, lo), hi)

    l_shift = clamp(mu_r[0] - mu_s[0], -_hrm_L_SHIFT, _hrm_L_SHIFT) if "tone" in match else 0.0
    l_gain = clamp(ls_r / max(ls_s, 1e-6), *_hrm_L_GAIN) if "contrast" in match else 1.0
    from_neutrals = neu_s.sum() >= _hrm_MIN_NEUTRAL and neu_r.sum() >= _hrm_MIN_NEUTRAL
    cast_s = lab_s[neu_s, 1:].mean(0) if neu_s.any() else None
    cast_r = lab_r[neu_r, 1:].mean(0) if neu_r.any() else None
    if "color" in match:
        diff = cast_r - cast_s if from_neutrals else 0.5 * (mu_r[1:] - mu_s[1:])
        a_shift = clamp(diff[0], -_hrm_AB_SHIFT, _hrm_AB_SHIFT)
        b_shift = clamp(diff[1], -_hrm_AB_SHIFT, _hrm_AB_SHIFT)
        c_gain = clamp(cs_r / max(cs_s, 1e-6), *_hrm_C_GAIN)
    else:
        a_shift = b_shift = 0.0
        c_gain = 1.0
    l_shift, a_shift, b_shift = strength * l_shift, strength * a_shift, strength * b_shift
    l_gain, c_gain = 1.0 + strength * (l_gain - 1.0), 1.0 + strength * (c_gain - 1.0)

    def apply(lab, sw):
        out = lab.copy()
        out[:, 0] = (lab[:, 0] - mu_s[0]) * l_gain + mu_s[0] + l_shift
        out[:, 1] = (lab[:, 1] - mu_s[1]) * c_gain + mu_s[1] + a_shift
        out[:, 2] = (lab[:, 2] - mu_s[2]) * c_gain + mu_s[2] + b_shift
        if sw is not None:
            # Skin keeps luminance matching but bounds white-balance shift (<=2 Lab), chroma (>=92%), and hue (<=4 deg).
            n = float(_hrm_np.hypot(a_shift, b_shift))
            k = min(1.0, 2.0 / n) if n > 1e-6 else 1.0
            sa, sb = lab[:, 1] + a_shift * k, lab[:, 2] + b_shift * k
            c0, c1 = _hrm_np.hypot(lab[:, 1], lab[:, 2]), _hrm_np.hypot(sa, sb)
            h0, h1 = _hrm_np.arctan2(lab[:, 2], lab[:, 1]), _hrm_np.arctan2(sb, sa)
            dh = _hrm_np.clip((h1 - h0 + _hrm_np.pi) % (2 * _hrm_np.pi) - _hrm_np.pi, -0.0698, 0.0698)
            cc = _hrm_np.maximum(c1, c0 * 0.92)
            out[:, 1] += sw * (cc * _hrm_np.cos(h0 + dh) - out[:, 1])
            out[:, 2] += sw * (cc * _hrm_np.sin(h0 + dh) - out[:, 2])
        return out

    # Use one colour transfer on the repaired interior. Residual SAM confidence and feathering
    # belong at the outer rim, where they cannot form mottled islands across a flat material.
    if feather > 0.0:
        distance = _hrm_np.clip((depth_in - 0.5) / feather, 0.0, 1.0)
        ramp = distance * distance * (3.0 - 2.0 * distance)
        if soft:
            rim_cover = _hrm_ndi.gaussian_filter(cover, 1.0)
            ramp += (1.0 - ramp) * rim_cover
    else:
        ramp = inside
    target = inside & allowed & visible & (ramp > 0)
    if ground_edge is not None:
        full = (subject_matte == 1.0) & allowed & visible
        anchor = band_rows[0] - 1
        # Reach the source edge at full strength; an inward fade here leaves
        # unrelit metal next to the floor even when the silhouette is correct.
        rows = _hrm_np.maximum(0, anchor - _hrm_np.arange(max(2, int(_hrm_np.ceil(feather)) + 1))[:, None])
        ramp = ramp.astype(_hrm_np.float32, copy=False)
        ramp[rows, cols] = 1.0
        ramp[span_y, cols[span_x]] = 1.0
        target[rows, cols] = full[rows, cols]
        target[span_y, cols[span_x]] = full[span_y, cols[span_x]]
    result = img.copy()
    skin_px = 0
    if target.any():
        src = rgb[target]
        sl = _hrm_lab(src)
        sw = None
        if protect_skin:
            sb = _hrm_skin(src, sl)
            skin_px = int(sb.sum())
            if skin_px:
                g = _hrm_np.zeros((h, w))
                g[target] = sb
                sw = _hrm_np.clip(_hrm_ndi.gaussian_filter(g, 1.5), 0.0, 1.0)[target]
        new = _hrm_rgb8(apply(sl, sw))
        wgt = ramp[target][:, None]
        result[..., :3][target] = _hrm_np.clip(_hrm_np.rint(src * (1.0 - wgt) + new * wgt), 0, 255).astype(_hrm_np.uint8)
    if ground_edge is not None and strength > 0:
        cols, _, band_rows, alpha, front, lut = ground_edge
        mixed_y, mixed_x = _hrm_np.nonzero((alpha > 0) & (alpha < 1) & (allowed & visible)[band_rows, cols])
        if mixed_y.size:
            y, x = band_rows[mixed_y, mixed_x], cols[mixed_x]
            fg = _hrm_np.searchsorted(lut, front[mixed_x]).astype(_hrm_np.uint8)
            fg_lab = _hrm_lab(fg)
            skin = _hrm_skin(fg, fg_lab) if protect_skin else None
            foreground_change = lut[_hrm_rgb8(apply(fg_lab, skin))] - lut[fg]
            linear = _hrm_np.clip(lut[rgb[y, x]] + alpha[mixed_y, mixed_x, None] * foreground_change, 0, 1)
            srgb = _hrm_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)
            result[y, x, :3] = _hrm_np.rint(255 * srgb).astype(_hrm_np.uint8)
    result[..., 3] = img[..., 3]
    delta = _hrm_np.abs(result[..., :3].astype(_hrm_np.int16) - rgb).max(-1)
    after_core = core & target
    lab_after = _hrm_lab(result[..., :3][core])  # the cast is re-measured on the same neutral pixels
    mu_after = lab_after.mean(0)
    cast_after = lab_after[neu_s, 1:].mean(0) if neu_s.any() else None

    def cast_de(a, b):
        return round(float(_hrm_np.linalg.norm(a - b)), 2) if a is not None and b is not None else -1.0

    gains = {"lShift": round(float(l_shift), 3), "lGain": round(float(l_gain), 4), "aShift": round(float(a_shift), 3),
             "bShift": round(float(b_shift), 3), "chromaGain": round(float(c_gain), 4)}
    flat = {"deltaEBefore": round(float(_hrm_np.linalg.norm(mu_s - mu_r)), 2),
            "deltaEAfter": round(float(_hrm_np.linalg.norm(mu_after - mu_r)), 2),
            "castDeltaEBefore": cast_de(cast_s, cast_r), "castDeltaEAfter": cast_de(cast_after, cast_r),
            **gains, "clampedGains": clamped, "colorFromNeutrals": int(from_neutrals and "color" in match),
            "ringPixels": int(ring.sum()), "subjectPixels": int(core.sum()), "editedSubjectPixels": int(after_core.sum()),
            "ringL": round(float(mu_r[0]), 2), "subjectLBefore": round(float(mu_s[0]), 2),
            "subjectLAfter": round(float(mu_after[0]), 2),
            "changedPixels": int((delta > 0).sum()), "maxChannelDelta": int(delta.max())}
    if subject_matte is not None:
        subject_matte[protected] = 0.0
    return {"revision": HARMONIZE_REVISION, "pixels": result, "subjectMask": inside & ~protected, "subjectMatte": subject_matte, "gains": gains,
            "skinProtectedPixels": skin_px, "filledHolePixels": filled_hole_px, "filledHoleCount": filled_hole_count,
            "measurements": flat}
