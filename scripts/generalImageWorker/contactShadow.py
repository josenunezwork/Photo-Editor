# add_contact_shadow: soft contact (and optional cast) shadows under pasted subjects, one call.
# Host-shipped experiment prelude (NumPy/SciPy only). Darkens scene pixels multiplicatively in linear light,
# never subject pixels or alpha, inside edit_mask and the supported floor.
import math as _shd_math
import numpy as _shd_np
from scipy import ndimage as _shd_ndi

CONTACT_SHADOW_REVISION = "add-contact-shadow-v11"
_shd_FLAT = 1.5  # contact shadow is this many times wider than tall (ground perspective)
_shd_SLAB = 0.03  # lowest fraction of each part's height that rests on the ground
_shd_SOFT = 0.03  # default softness / part height
_shd_MIN_PART = 0.02  # smaller parts (area / largest) are ignored specks
_shd_FADE = 0.6  # cast shadow opacity lost at its far tip
_shd_SWEEP_KEEP = 0.5  # share of the unclipped peak a blown-out white sweep always keeps


def _shd_linear(srgb):
    return _shd_np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def _shd_srgb(linear):
    linear = _shd_np.clip(linear, 0.0, 1.0)
    return _shd_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)


def _shd_ring_sharpness(before, after, shadow):
    # Detector k_dark_sharpness: mean added vertical Sobel |dL*| where L* fell > 10 (rings ~25, soft <9).
    ys, xs = _shd_np.nonzero(shadow)
    if ys.size < 31:
        return 0.0
    win = slice(max(0, ys.min() - 3), ys.max() + 4), slice(max(0, xs.min() - 3), xs.max() + 4)
    ls, lc = [_shd_np.cbrt(sum(k * _shd_linear(_shd_ndi.gaussian_filter(a[win][..., c] / _shd_np.float32(255), 1.0))
                               for c, k in enumerate((0.2126, 0.7152, 0.0722)))) * 116 for a in (before, after)]
    dark = (ls - lc > 10) & (shadow[win] > 0)
    gain = abs(_shd_ndi.sobel(lc, 0)) - abs(_shd_ndi.sobel(ls, 0))
    return round(float(gain[dark].mean()), 2) if dark.sum() > 30 else 0.0


def _shd_field(name, value, h, w):
    if value is None:
        return _shd_np.ones((h, w), _shd_np.float32)
    arr = _shd_np.asarray(value)
    if arr.shape != (h, w):
        raise ValueError(f"{name} must be HxW on the image grid")
    if arr.dtype == _shd_np.bool_:
        return arr.astype(_shd_np.float32)
    arr = arr.astype(_shd_np.float32)
    if not _shd_np.isfinite(arr).all():
        raise ValueError(f"{name} must be finite")
    return _shd_np.clip(arr / 255.0 if arr.max() > 1.0 else arr, 0.0, 1.0)


def _shd_ellipse(contact, seed, slab_row_map, cy0, cy1, cx0, cx1, soft, strength, yy):
    dist = _shd_ndi.distance_transform_edt(~seed, sampling=(_shd_FLAT, 1.0)).astype(contact.dtype)
    climb = _shd_np.clip(1.0 - (slab_row_map - yy[cy0:cy1]) / soft, 0.0, 1.0)
    field = (strength * _shd_np.exp(-0.5 * (dist / soft) ** 2) * climb).astype(contact.dtype)
    _shd_np.maximum(contact[cy0:cy1, cx0:cx1], field, out=contact[cy0:cy1, cx0:cx1])
    return (cy0, cy1, cx0, cx1, field)


def _shd_seam_boxes(contours, h, w):
    # Full-width seam boxes [x, y, width, height] along grounded base contours (1 box when flat, up to 3 slices when sloped).
    if not contours:
        return []
    xs, ys = _shd_np.concatenate([c[0] for c in contours]), _shd_np.concatenate([c[1] for c in contours])
    if not xs.size:
        return []
    x0, x1 = int(xs.min()), int(xs.max())
    n, span = (3 if int(ys.max() - ys.min()) > 24 else 1), x1 - x0 + 1
    out = []
    for i in range(n):
        a, b = x0 + (i * span) // n, x0 + ((i + 1) * span) // n - 1
        sy = ys[(xs >= a) & (xs <= b)]
        if sy.size:
            bx0, bx1 = max(0, a - (16 if i == 0 else 8)), min(w, b + 1 + (16 if i == n - 1 else 8))
            by0, by1 = max(0, int(sy.min()) - 24), min(h, int(sy.max()) + 49)
            out.append([bx0, by0, bx1 - bx0, by1 - by0])
    return out


def _shd_two_component_field(contact, seed, base_rows, cols, slab_row_map, cy0, cy1, cx0, cx1, soft, strength, yy, *, matte_footprint=False, bounce_scale=1.0):
    # Two-component linear-light contact model: tight 0-4 px foot-contact AO plus a
    # distance-linear proximity penumbra sigma(d) = sigma_0 + k*d (no flat horizontal squash).
    d_raw = _shd_ndi.distance_transform_edt(~seed).astype(contact.dtype)
    d_ao = _shd_np.maximum(0.0, d_raw - 0.5)
    sigma_ao = min(4.0, max(2.2, 0.30 * soft))
    sigma_0 = max(2.8, 0.65 * soft)
    sigma_d = sigma_0 + 0.14 * d_ao
    ao = _shd_np.exp(-0.5 * (d_ao / sigma_ao) ** 2)
    prox = _shd_np.exp(-0.5 * (d_ao / sigma_d) ** 2) * _shd_np.exp(-0.5 * (d_ao / (1.25 * soft)) ** 2)
    w_ao = 0.42
    w_prox = (1.0 - w_ao) * bounce_scale
    field = (strength * (w_ao * ao + w_prox * prox)).astype(contact.dtype)
    if matte_footprint:
        tip_feather = max(2.0, 0.35 * soft)
        projected_base = _shd_np.interp(_shd_np.arange(cx0, cx1), cols, base_rows).astype(contact.dtype)
        depth = _shd_np.arange(cy0, cy1, dtype=contact.dtype)[:, None] - projected_base
        floor_side = _shd_np.clip(1.0 + depth / tip_feather, 0.0, 1.0)
        field *= floor_side * floor_side * (3.0 - 2.0 * floor_side)
    else:
        climb = _shd_np.clip(1.0 - (slab_row_map - yy[cy0:cy1]) / soft, 0.0, 1.0)
        field *= climb
    _shd_np.maximum(contact[cy0:cy1, cx0:cx1], field, out=contact[cy0:cy1, cx0:cx1])
    return (cy0, cy1, cx0, cx1, field)


def _shd_matte_field(contact, cols, base, soft, strength, h, w, *, bounce_scale=1.0):
    # The footprint seeds the entire falloff. Seeding from the slab above it
    # can send an extra lobe up either end when the floor mask spills.
    reach = int(_shd_math.ceil(4.5 * soft)) + 2
    tip_feather = max(2.0, 0.35 * soft)
    y0 = max(0, int(base.min()) - int(_shd_math.ceil(tip_feather)))
    y1 = min(h, int(base.max()) + reach + 1)
    x0, x1 = max(0, int(cols[0]) - reach), min(w, int(cols[-1]) + reach + 1)
    seed = _shd_np.zeros((y1 - y0, x1 - x0), bool)
    seed[base - y0, cols - x0] = True
    return _shd_two_component_field(contact, seed, base, cols, None, y0, y1, x0, x1, soft, strength, None,
                                    matte_footprint=True, bounce_scale=bounce_scale)


def _shd_contact_into(contact, body, height, soft, strength, h, w, yy, *, per_column=False, matte_footprint=False, bounce_scale=1.0):
    rows = _shd_np.nonzero(body.any(1))[0]
    top, bottom = int(rows[0]), int(rows[-1])
    slab_h = max(3, int(round(_shd_SLAB * height)))
    slab_top = bottom - slab_h
    pcols = _shd_np.nonzero(body.any(0))[0]
    cbot = (h - 1) - _shd_np.argmax(body[::-1, pcols], axis=0) if per_column else None
    in_f = (cbot < h - 2) if per_column else None
    flat_ok = (not per_column) or (in_f.all() and int(cbot.max() - cbot.min()) <= slab_h)
    if flat_ok or not in_f.any():
        seed = body & (yy >= slab_top)
        cols = _shd_np.nonzero(seed.any(0))[0]
        off_frame = (bottom >= h - 2) if not per_column else (not in_f.any())
        pwin = None
        base_rows = cbot[_shd_np.searchsorted(pcols, cols)] if per_column else _shd_np.full(cols.size, bottom, _shd_np.int32)
        if strength > 0 and not off_frame and matte_footprint:
            pwin = _shd_matte_field(contact, cols, base_rows, soft, strength, h, w, bounce_scale=bounce_scale)
        elif strength > 0 and not off_frame:
            reach = int(_shd_math.ceil(4.5 * soft)) + 2
            cy0, cy1 = max(0, int(_shd_math.floor(slab_top - soft)) - 1), min(h, bottom + reach + 1)
            cx0, cx1 = max(0, int(cols[0]) - reach), min(w, int(cols[-1]) + reach + 1)
            if per_column:
                bseed = _shd_np.zeros((cy1 - cy0, cx1 - cx0), bool)
                bseed[base_rows - cy0, cols - cx0] = True
                pwin = _shd_two_component_field(contact, bseed, base_rows, cols, slab_top, cy0, cy1, cx0, cx1,
                                                soft, strength, yy, bounce_scale=bounce_scale)
            else:
                pwin = _shd_ellipse(contact, seed[cy0:cy1, cx0:cx1], slab_top, cy0, cy1, cx0, cx1, soft, strength, yy)
        contour = None if off_frame else (cols, base_rows)
        return cols, off_frame, int(0 if off_frame else cols.size), int(cols.size if off_frame else 0), pwin, contour

    # Ground staggered feet (lowest 15% band) and continuous sloped bases (even touching a bottom corner).
    fbot = _shd_np.full(w, -1, _shd_np.int32)
    fbot[pcols] = cbot
    act = _shd_np.zeros(w, bool)
    tol = max(6, int(round(0.025 * height)))
    floor = top + int(round(0.45 * height))
    act[pcols[in_f & (cbot >= int(cbot[in_f].max()) - max(slab_h, int(round(0.15 * height))))]] = True
    for x in pcols[in_f]:
        if any(0 <= x + d < w and fbot[x + d] >= h - 2 and abs(int(fbot[x]) - int(fbot[x + d])) <= tol for d in (-1, 1)):
            act[x] = True
    for d in (1, -1):
        for x in (range(1, w) if d == 1 else range(w - 2, -1, -1)):
            if act[x - d] and floor <= fbot[x] < h - 2 and abs(int(fbot[x]) - int(fbot[x - d])) <= tol:
                act[x] = True
    gcols = _shd_np.nonzero(act)[0]
    off_n = int((~in_f).sum())
    if not gcols.size:
        return pcols, True, 0, off_n, None, None
    gbot = fbot[gcols]
    pwin = None
    if strength > 0 and matte_footprint:
        pwin = _shd_matte_field(contact, gcols, gbot, soft, strength, h, w, bounce_scale=bounce_scale)
    elif strength > 0:
        reach = int(_shd_math.ceil(4.5 * soft)) + 2
        cy0, cy1 = max(0, int(_shd_math.floor(int((gbot - slab_h).min()) - soft)) - 1), min(h, int(gbot.max()) + reach + 1)
        cx0, cx1 = max(0, int(gcols[0]) - reach), min(w, int(gcols[-1]) + reach + 1)
        wseed = _shd_np.zeros((cy1 - cy0, cx1 - cx0), bool)
        wseed[gbot - cy0, gcols - cx0] = True
        xs = _shd_np.arange(cx0, cx1)
        ni = _shd_np.clip(_shd_np.searchsorted(gcols, xs), 0, gcols.size - 1)
        pi = _shd_np.maximum(ni - 1, 0)
        bi = _shd_np.where(_shd_np.abs(xs - gcols[pi]) < _shd_np.abs(xs - gcols[ni]), pi, ni)
        pwin = _shd_two_component_field(contact, wseed, gbot, gcols, (gbot[bi] - slab_h).astype(_shd_np.float32)[None, :],
                                        cy0, cy1, cx0, cx1, soft, strength, yy, bounce_scale=bounce_scale)
    return gcols, False, int(gcols.size), off_n, pwin, (gcols, gbot)


def _shd_room_light(img, ground, excluded, references):
    """Estimate the opposite of a coherent dark lobe near a reference object's feet."""
    votes = _shd_np.zeros(2)
    total = 0.0
    labels, _ = _shd_ndi.label(references)
    for label, window in enumerate(_shd_ndi.find_objects(labels), 1):
        if window is None:
            continue
        y, x = window
        width, height = x.stop - x.start, y.stop - y.start
        if min(width, height) < 10:
            continue
        ys, xs = _shd_np.nonzero(labels[window] == label)
        foot_x = float(_shd_np.median(xs[ys >= height - max(3, height // 12)])) + x.start
        foot_y = y.stop - 1
        reach = min(96, max(12, int(0.45 * width)))
        y0, y1 = max(0, foot_y - 2 * reach), min(img.shape[0], foot_y + 2 * reach + 1)
        x0, x1 = max(0, int(foot_x) - 2 * reach), min(img.shape[1], int(foot_x) + 2 * reach + 1)
        patch = _shd_np.s_[y0:y1, x0:x1]
        valid = (ground[patch] >= 0.5) & ~excluded[patch] & (img[patch][..., 3] > 0)
        dy, dx = _shd_np.ogrid[y0:y1, x0:x1]
        dy, dx = dy - foot_y, dx - foot_x
        distance = _shd_np.hypot(dx, dy) / reach
        far = valid & (distance >= 1.2) & (distance <= 1.9)
        near = valid & (distance >= 0.25) & (distance <= 1.0)
        if far.sum() < 24 or near.sum() < 24:
            continue
        luma = img[patch][..., :3] @ _shd_np.array([0.2126, 0.7152, 0.0722], _shd_np.float32)
        floor_level = float(_shd_np.median(luma[far]))
        contrast = _shd_np.maximum(0.0, floor_level - luma[near] - 6.0)
        radius = distance[near] * reach
        votes += (_shd_np.dot(contrast, _shd_np.broadcast_to(dx, near.shape)[near] / radius),
                  _shd_np.dot(contrast, _shd_np.broadcast_to(dy, near.shape)[near] / radius))
        total += contrast.sum()
    if total < 120.0 or _shd_np.linalg.norm(votes) < 0.55 * total:
        return None
    return _shd_math.degrees(_shd_math.atan2(votes[1], -votes[0])) % 360.0


def _shd_ambient_tint(img, ground, excluded, lut):
    # Sample ambient shadow chromaticity C_sh from darker vs lit room floor quantiles
    # so cast shadows carry room fill tint rather than collapsing toward neutral #000 black.
    obs = (ground >= 0.5) & ~excluded & (img[..., 3] > 0)
    count = int(obs.sum())
    if count < 64:
        return _shd_np.ones(3, _shd_np.float32), 0.5, 0.0
    rgb = img[obs, :3]
    clip_frac = float((rgb.min(axis=-1) >= 253).mean())
    lin = lut[rgb]
    luma_w = _shd_np.array([0.2126, 0.7152, 0.0722], _shd_np.float32)
    y = lin @ luma_w
    flr_y = float(_shd_np.median(y))
    y_lo, y_hi = float(_shd_np.percentile(y, 12)), float(_shd_np.percentile(y, 85))
    if y_hi - y_lo >= 0.025 and (y <= y_lo).sum() >= 16 and (y >= y_hi).sum() >= 16:
        dark_rgb = _shd_np.median(lin[y <= y_lo], axis=0)
        lit_rgb = _shd_np.median(lin[y >= y_hi], axis=0)
        ratio = _shd_np.clip(dark_rgb / _shd_np.maximum(lit_rgb, 1e-4), 0.05, 0.99)
        att = 1.0 - ratio
        denom = float(att @ luma_w)
        if denom > 1e-4:
            tint = _shd_np.clip(att / denom, 0.75, 1.25).astype(_shd_np.float32)
            tint /= float(tint @ luma_w)
            return tint, flr_y, clip_frac
    return _shd_np.ones(3, _shd_np.float32), flr_y, clip_frac


def _shd_cast_into(cast, body, bottom, height, length, soft, light, strength, h, w, contour=None, *, legacy=False, ground=None):
    # One part's perspective-sheared ground/wall cast shadow with distance-linear penumbra sigma(d) = sigma_0 + k*d.
    vx, vy = -_shd_math.cos(_shd_math.radians(light)), _shd_math.sin(_shd_math.radians(light))
    ys, xs = _shd_np.nonzero(body)
    if contour is None:
        base = bottom
        t = ((bottom - ys) / max(height - 1, 1)).astype(_shd_np.float32)
    else:
        # Project along the perspective base. A single bottom row can sit entirely off the floor.
        base = _shd_np.interp(xs, *contour).astype(_shd_np.float32)
        t = _shd_np.clip((base - ys) / _shd_np.maximum(base - bottom + height - 1, 1), 0.0, 1.0)
    if legacy:
        tx = _shd_np.rint(xs + t * (length * vx)).astype(_shd_np.int32)
        ty = _shd_np.rint(base + t * (length * vy)).astype(_shd_np.int32)
    else:
        # Perspective ground foreshortening compresses receding casts while bending rays onto a vertical wall if reached.
        vy_persp = vy * (0.78 if vy < 0 else 0.95)
        tx = _shd_np.rint(xs + t * (length * vx)).astype(_shd_np.int32)
        ty = _shd_np.rint(base + t * (length * vy_persp)).astype(_shd_np.int32)
        if ground is not None and vy < -0.15:
            gtop = _shd_np.argmax(ground >= 0.5, axis=0)
            has_g = (ground >= 0.5).any(axis=0)
            tx_c = _shd_np.clip(tx, 0, w - 1)
            wall_y = gtop[tx_c]
            past_wall = has_g[tx_c] & (ty < wall_y)
            if past_wall.any():
                # Climb vertically up the wall plane past the floor-wall crease.
                ty = _shd_np.where(past_wall, wall_y - _shd_np.rint((wall_y - ty) * 0.65).astype(_shd_np.int32), ty)
    del ys, xs
    keep = (tx >= 0) & (tx < w) & (ty >= 0) & (ty < h)
    tx, ty, t = tx[keep], ty[keep], t[keep]
    del keep
    if not tx.size:
        return
    # Wide blurs run on a grid reduced by about softness/4 (block means in, linear zoom out).
    f = max(1, int(soft // 4))
    sigma_0 = max(1.5, 0.50 * soft)
    sigma_far_px = max(3.0 * soft, sigma_0 + 0.22 * length) if not legacy else 3.0 * soft
    pad = int(_shd_math.ceil(4.0 * sigma_far_px)) + 4
    cy0, cy1 = max(0, int(ty.min()) - pad), min(h, int(ty.max()) + pad + 1)
    cx0, cx1 = max(0, int(tx.min()) - pad), min(w, int(tx.max()) + pad + 1)
    hr, wr = -(-(cy1 - cy0) // f), -(-(cx1 - cx0) // f)
    ry, rx = ty - cy0, tx - cx0
    del tx, ty
    hits = _shd_np.zeros((cy1 - cy0, cx1 - cx0), bool)
    hits[ry, rx] = True
    occ = _shd_ndi.binary_fill_holes(_shd_ndi.binary_closing(hits, iterations=2))

    def _shd_reduce(field):
        grid = _shd_np.zeros((hr * f, wr * f), _shd_np.float32)
        grid[:field.shape[0], :field.shape[1]] = field
        return grid.reshape(hr, f, wr, f).mean(axis=(1, 3), dtype=_shd_np.float32)

    occ_r, hit_r = _shd_reduce(occ), _shd_reduce(hits)
    del occ, hits
    ridx = (ry // f) * wr + rx // f
    del ry, rx
    count = _shd_np.bincount(ridx, minlength=hr * wr).reshape(hr, wr).astype(_shd_np.float32)
    tsum = _shd_np.bincount(ridx, weights=t, minlength=hr * wr).reshape(hr, wr).astype(_shd_np.float32)
    del ridx, t
    tmean = _shd_np.where(count > 0, tsum / _shd_np.maximum(count, 1.0), 0.0).astype(_shd_np.float32)
    del count, tsum
    sigma_far = sigma_far_px / f
    tt = _shd_np.clip(_shd_ndi.gaussian_filter(tmean * hit_r, sigma_far)
                      / _shd_np.maximum(_shd_ndi.gaussian_filter(hit_r, sigma_far), 1e-6), 0.0, 1.0)
    del tmean, hit_r
    if legacy:
        near = _shd_ndi.gaussian_filter(occ_r, 0.5 * soft / f)
        far = _shd_ndi.gaussian_filter(occ_r, sigma_far)
        del occ_r
        cast_r = (strength * (1.0 - _shd_FADE * tt) * (near * (1.0 - tt) + far * tt)).astype(_shd_np.float32)
        del near, far, tt
    else:
        # 4-band scale-space interpolation evaluating distance-linear penumbra sigma(d) = sigma_0 + k*d.
        s_lo = sigma_0 / f
        s_hi = sigma_far
        sigma_d = _shd_np.clip((sigma_0 + 0.22 * length * tt) / f, s_lo, s_hi)
        pos = 3.0 * (sigma_d - s_lo) / max(s_hi - s_lo, 1e-6)
        bands = [_shd_ndi.gaussian_filter(occ_r, s_lo + (s_hi - s_lo) * (k / 3.0)) for k in range(4)]
        del occ_r
        idx = _shd_np.clip(_shd_np.floor(pos).astype(_shd_np.int32), 0, 2)
        frac = (pos - idx).astype(_shd_np.float32)
        blended = _shd_np.where(idx == 0, bands[0] * (1.0 - frac) + bands[1] * frac,
                  _shd_np.where(idx == 1, bands[1] * (1.0 - frac) + bands[2] * frac,
                                bands[2] * (1.0 - frac) + bands[3] * frac))
        del bands, idx, frac, pos, sigma_d
        cast_r = (strength * (1.0 - _shd_FADE * tt) * blended).astype(_shd_np.float32)
        del blended, tt
    if f > 1:
        cast_r = _shd_ndi.zoom(cast_r, f, order=1, mode="nearest", grid_mode=True)
    patch = cast_r[:cy1 - cy0, :cx1 - cx0]
    _shd_np.maximum(cast[cy0:cy1, cx0:cx1], patch, out=cast[cy0:cy1, cx0:cx1])
    return (cy0, cy1, cx0, cx1, patch)


def _shd_bridge_floor(ground, contours, gap):
    floor_contacts = []
    for cols, base in contours:
        rows = base + _shd_np.arange(1, gap + 2)[:, None]
        in_frame = rows < ground.shape[0]
        rows = _shd_np.minimum(rows, ground.shape[0] - 1)
        values = ground[rows, cols]
        floor = in_frame & (values >= 0.5)
        connected = floor.any(axis=0)
        first_floor = floor.argmax(axis=0)
        y, x = _shd_np.nonzero(connected & (_shd_np.arange(gap + 1)[:, None] < first_floor))
        ground[rows[y, x], cols[x]] = _shd_np.maximum(values[y, x], values[first_floor[x], x])
        floor_contacts.append((cols[connected], base[connected], first_floor[connected]))
    return floor_contacts


def _shd_recover_floor_at_base(img, ground, contours, blocked, gap, softness):
    # Grow a continuous profile from observed floor. A stripe can start below the
    # contact or end halfway through its fade, so reconnect in both directions.
    h = ground.shape[0]
    reach = min(96, max(gap * 4, int(softness * 2.5)))
    for cols, base in contours:
        offsets = _shd_np.arange(reach)[:, None]
        rows = base + 1 + offsets
        inside = rows < h
        rows = _shd_np.minimum(rows, h - 1)
        free = inside & ~blocked[rows, cols]
        open_ground = free & (ground[rows, cols] >= 0.5)
        solid = open_ground[:-2] & open_ground[1:-1] & open_ground[2:]
        first = solid.argmax(0)
        col_index = _shd_np.arange(cols.size)
        rgb = img[rows, cols, :3].astype(_shd_np.int16)
        reference = _shd_np.median(rgb[first + _shd_np.arange(3)[:, None], col_index], axis=0)
        observed = solid.any(0)
        if not observed.any():
            continue
        # A narrow dropout can erase every floor pixel in a column. Interpolate
        # its reference only between nearby observations of the same material.
        left = _shd_np.maximum.accumulate(_shd_np.where(observed, col_index, -1))
        right = _shd_np.minimum.accumulate(_shd_np.where(observed, col_index, cols.size)[::-1])[::-1]
        left_safe = _shd_np.maximum(left, 0)
        right_safe = _shd_np.minimum(right, cols.size - 1)
        span = cols[right_safe] - cols[left_safe]
        inferred = (~observed & (left >= 0) & (right < cols.size) & (span <= gap * 4)
                    & (abs(reference[left_safe] - reference[right_safe]).max(1) <= 18))
        weight = ((cols - cols[left_safe]) / _shd_np.maximum(1, span))[:, None]
        reference[inferred] = (reference[left_safe] * (1 - weight) + reference[right_safe] * weight)[inferred]
        # At a cropped diagonal, the floor can be visible but too shallow for
        # the segmenter to mark. Use one nearby observation only in that thin strip.
        clipped = (h - base <= gap + 2) & ~observed
        at_left = clipped & (left < 0) & (cols[right_safe] - cols <= gap * 4)
        at_right = clipped & (right == cols.size) & (cols - cols[left_safe] <= gap * 4)
        reference[at_left] = reference[right_safe[at_left]]
        reference[at_right] = reference[left_safe[at_right]]
        inferred |= at_left | at_right
        subject = img[_shd_np.maximum(0, base - 3), cols, :3]
        contrasting = abs(reference - subject).max(1) >= 40
        match = abs(rgb - reference).max(2) <= 24
        appearance = match & free
        visible_floor = appearance[:-2] & appearance[1:-1] & appearance[2:]
        first[inferred] = visible_floor.argmax(0)[inferred]
        anchors = contrasting & (observed | (inferred & visible_floor.any(0) & (first <= gap)))
        before = offsets < first
        above = before & _shd_np.logical_and.accumulate((~before | (match & free))[::-1], axis=0)[::-1]
        below = ~before & _shd_np.logical_and.accumulate(before | open_ground | appearance, axis=0)
        y, x = _shd_np.nonzero(anchors & (above | below) & ~open_ground)
        ground[rows[y, x], cols[x]] = 1.0


def _shd_fill_floor_holes(ground, excluded, limit):
    solid = ground >= 0.5
    area = int(solid.sum())
    if area == 0 or area == solid.size:
        return
    if limit is None:
        limit = min(4096, area // 50)
    if limit == 0:
        return
    connected = _shd_np.ones((3, 3), bool)
    h, w = solid.shape
    # The crop can cut across the same floor on both sides of a gap. Let those
    # runs enclose shallow cavities at the bottom without extending the floor sideways.
    reach = min(32, max(2, w // 40))
    bottom = _shd_np.pad(solid[-1], reach, mode="edge")
    bottom = _shd_ndi.binary_closing(bottom, iterations=reach)[reach:-reach] | solid[-1]
    enclosed = _shd_ndi.binary_fill_holes(_shd_np.vstack((solid, bottom)), structure=connected)[:-1]
    # SAM can leave a pinhole channel from a floor dropout to the edge.
    # Close the narrow channel for classification, then require a real cavity inside it.
    padded = _shd_np.pad(solid, 2, mode="edge")
    sealed = solid | _shd_ndi.binary_closing(padded, iterations=2)[2:-2, 2:-2]
    filled = _shd_ndi.binary_fill_holes(sealed, structure=connected)
    holes, count = _shd_ndi.label((filled | enclosed) & ~solid, structure=connected)
    inside = (enclosed & ~solid) | (filled & ~sealed)
    sizes = _shd_np.bincount(holes.ravel())
    core_sizes = _shd_np.bincount(holes[inside], minlength=count + 1)
    keep = (sizes <= limit) & (2 * core_sizes >= sizes)
    for frame in (holes[0, :], holes[:, 0], holes[:, -1]):
        keep[frame] = False
    # Only short, shallow gaps with floor on both sides can touch the crop edge.
    keep[holes[-1, ~bottom]] = False
    shallow = min(16, max(3, h // 40))
    deep_labels = _shd_np.bincount(holes[:-shallow].ravel(), minlength=count + 1) > 0
    keep[holes[-1]] &= ~deep_labels[holes[-1]]
    # One excluded pixel makes the entire hole ambiguous, even if the remainder is editable.
    protected_holes = _shd_np.zeros_like(keep)
    protected_holes[holes[excluded]] = True
    protected_holes[0] = False
    keep[protected_holes] = False
    keep[0] = False
    ground[keep[holes]] = 1.0
    return protected_holes[holes] if protected_holes.any() else None


def _shd_remove_floor_fringe(img, shadow, scene, contact, floor_contacts, gap, strength, lut, *, broad_base):
    # A fixed opacity can leave bright paste pixels lighter than the shaded floor. Cap their
    # luminance using the next darker floor sample, within the contact band and past the bridge.
    # A protected or disallowed row interrupts the profile, so it supplies no reference color.
    weights = _shd_np.array([0.2126, 0.7152, 0.0722], _shd_np.float32)
    for cols, base, first_floor in floor_contacts:
        offsets = _shd_np.arange(gap + 4)[:, None]
        rows = base + 1 + offsets
        in_frame = rows < img.shape[0]
        rows = _shd_np.minimum(rows, img.shape[0] - 1)
        active = in_frame & (scene[rows, cols] > 0) & (contact[rows, cols] > 1e-3)
        active = _shd_np.logical_and.accumulate(active, axis=0)
        luma = lut[img[rows, cols, :3]] @ weights
        opacity = shadow[rows, cols]
        base_luma = lut[img[base, cols, :3]] @ weights
        first = (first_floor, _shd_np.arange(cols.size))
        floor_luma = luma[first]
        contrast = floor_luma - base_luma
        # The bridge can contain the antialiased plinth edge. Shade its floor contribution
        # so near-subject colors in the gap do not become a second, painted outline.
        mixed = active & active[first] & (offsets <= first_floor) & (contrast > 0.04)
        share = _shd_np.clip((luma - base_luma) / _shd_np.maximum(contrast, 0.04), 0.0, 1.0)
        opacity[mixed] *= share[mixed]
        floor_side = active & (~mixed | (share >= 0.12))
        if broad_base:
            reference_rows = first_floor + _shd_np.arange(3)[:, None]
            reference = (reference_rows, _shd_np.arange(cols.size))
            raw_floor = _shd_np.median(luma[reference], axis=0)[None, :]
            # Keep the opacity decreasing through the floor. Compare opacity on the same
            # material so a dark fleck cannot pull the entire column down to its luminance.
            same_floor = floor_side & (offsets >= first_floor) & (abs(luma - raw_floor) <= 0.12 * raw_floor)
            envelope = _shd_np.maximum.accumulate(_shd_np.where(same_floor, opacity, 0.0)[::-1], axis=0)[::-1]
            opacity[same_floor] = envelope[same_floor]
            shaded = luma * (1.0 - opacity)
            # Use several verified floor rows to cap bright paste pixels at the transition.
            typical = _shd_np.median(shaded[reference], axis=0)[None, :]
            limit = _shd_np.where(luma[first] > 0.84 * raw_floor, _shd_np.minimum(typical, shaded[first]), typical)
            brighter = (floor_side & active[reference].all(0) & (offsets <= first_floor)
                        & (luma > raw_floor * 1.08) & (limit < shaded))
        else:
            shaded = luma * (1.0 - opacity)
            limit = _shd_np.minimum.accumulate(_shd_np.where(floor_side, shaded, _shd_np.inf)[::-1], axis=0)[::-1]
            brighter = floor_side & (limit < shaded)
        limit = _shd_np.broadcast_to(limit, shaded.shape)
        opacity[brighter] += strength * (shaded[brighter] - limit[brighter]) / luma[brighter]
        y, x = _shd_np.nonzero(active)
        shadow[rows[y, x], cols[x]] = opacity[y, x]


def _shd_match_matted_contact(img, shadow, scene, contact, ground, matte, floor_contacts, allowed, soft, lut):
    # Keep concrete tone continuous through the first few floor rows. A floor-mask
    # feather is useful at open edges, but can detach the shadow from the plinth.
    weights = _shd_np.array([0.2126, 0.7152, 0.0722], _shd_np.float32)
    fade = int(_shd_np.clip(round(soft / 2), 8, 20))
    h = img.shape[0]
    mixed = (matte > 0) & (matte < 1)
    shadow[mixed] = 0.0
    patches = []
    for cols, base, first_floor in floor_contacts:
        offsets = _shd_np.arange(-2, int(first_floor.max(initial=0)) + fade + 1)[:, None]
        rows = base + 1 + offsets
        in_frame = (rows >= 0) & (rows < h)
        rows = _shd_np.clip(rows, 0, h - 1)
        alpha = matte[rows, cols]
        active = in_frame & (scene[rows, cols] > 0) & (alpha == 0)
        start = offsets >= 0
        connected = _shd_np.logical_and.accumulate(~start | active | ((alpha > 0) & (alpha < 1) & allowed[rows, cols]), axis=0)
        floor_run = active & connected & start
        pixels = lut[img[rows, cols, :3]]
        reference = (first_floor + 2 + _shd_np.arange(4, 9)[:, None], _shd_np.arange(cols.size))
        usable = floor_run[reference].all(0)
        floor_rgb = _shd_np.median(pixels[reference], axis=0)
        # Preserve markings and other materials with a different color from the adjoining floor.
        floor_delta = pixels - floor_rgb
        floor_like = (abs(floor_delta).max(2) < 0.20) & (_shd_np.ptp(floor_delta, axis=2) < 0.07)
        floor_run &= usable & floor_like
        fade_weight = 1.0 - _shd_np.clip((offsets - first_floor - 2) / (fade - 2), 0.0, 1.0)
        fade_weight *= fade_weight * (3.0 - 2.0 * fade_weight)
        field = contact[rows, cols]
        opacity = shadow[rows, cols]
        opacity[floor_run] = _shd_np.maximum(opacity, field * fade_weight * ground[rows, cols])[floor_run]
        luma = pixels @ weights
        reference_luma = floor_rgb @ weights
        excess = _shd_np.maximum(luma - 1.05 * reference_luma, 0.0)
        # Cap a pale residual against the same floor material while retaining its texture.
        opacity += ((1.0 - opacity) * _shd_np.minimum(excess / _shd_np.maximum(luma, 1e-6), 0.18)
                    * floor_run * fade_weight * _shd_np.minimum(1.0, 2.0 * field))
        y, x = _shd_np.nonzero(floor_run)
        shadow[rows[y, x], cols[x]] = opacity[y, x]

        rim_access = _shd_np.logical_and.accumulate((in_frame & allowed[rows, cols])[:3][::-1], axis=0)[::-1]
        permitted = in_frame & allowed[rows, cols] & connected
        permitted[:3] &= rim_access
        rim = permitted & (alpha > 0) & (alpha < 1) & (abs(offsets) <= 2)
        first_contact = _shd_np.maximum(field[2], field[3])
        # Blend the floor's contribution in linear light, even where the mixed
        # pixel is mostly subject. Darkening the whole pixel paints a second rim.
        strength = (1.0 - alpha) * first_contact
        y, x = _shd_np.nonzero(rim & usable & (strength >= 1e-3))
        ys, xs = rows[y, x], cols[x]
        floor_contribution = _shd_np.minimum(floor_rgb[x] * (1.0 - alpha[y, x, None]), pixels[y, x])
        patch = floor_contribution * first_contact[x, None]
        mixed_opacity = (patch @ weights) / _shd_np.maximum(luma[y, x], 1e-6)
        hit = mixed_opacity >= 1e-3
        shadow[ys[hit], xs[hit]] = mixed_opacity[hit]
        patches.append((ys[hit], xs[hit], (pixels[y, x] - patch)[hit]))
    return patches


def add_contact_shadow(image_rgba, subject_mask, *, light_dir_deg=None, contact_strength=0.5, cast_strength=None,
                       cast_length_px=None, softness_px=None, ground_mask=None, edit_mask=None, components="all",
                       bridge_gap_px=0, protect_mask=None, fill_floor_holes_px=None, subject_matte=None):
    """Darken the scene where each subject part meets the ground.
    Returns revision, pixels, shadow, subjects, ungrounded, seamBoxes and measurements (<= 18 keys).
    """
    # subject_mask: HxW bool/float [0,1] or list/tuple/dict of HxW masks. components="all" grounds every
    # eligible subject (including diagonal bases touching a frame corner and staggered feet) and reports
    # any subject that could not be grounded in ungrounded; "largest" keeps v1 single-part compatibility.
    img = _shd_np.asarray(image_rgba)
    if img.dtype != _shd_np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError("shadow image must be uint8 HxWx4 RGBA")
    if components not in ("all", "largest"):
        raise ValueError('components must be "all" or "largest"')
    h, w = img.shape[:2]
    if h < 8 or w < 8 or h * w > 4_194_304:
        raise ValueError("shadow image size is out of bounds")
    multi = isinstance(subject_mask, (list, tuple, dict))
    if multi:
        named = list(subject_mask.items()) if isinstance(subject_mask, dict) else [(f"subject-{i}", m) for i, m in enumerate(subject_mask)]
        if not named:
            raise ValueError("subject_mask list must not be empty")
        cover = _shd_np.zeros((h, w), _shd_np.float32)
        specs = []
        for sid, raw_m in named:
            c = _shd_field(f"subject_mask[{sid}]", raw_m, h, w)
            _shd_np.maximum(cover, c, out=cover)
            b = c >= 0.5
            specs.append((str(sid), b, int(b.sum())))
        if not any(a > 0 for _, _, a in specs) or (cover >= 0.5).all():
            raise ValueError("subject_mask needs both subject and scene pixels")
        largest_spec = max(specs, key=lambda s: s[2])
        eligible_n = len(specs)
        parts_to_run = specs if components == "all" else [largest_spec]
        largest_body, largest_area = largest_spec[1], largest_spec[2]
    else:
        cover = _shd_field("subject_mask", subject_mask, h, w)
        labels, count = _shd_ndi.label(cover >= 0.5)
        if count == 0 or (cover >= 0.5).all():
            raise ValueError("subject_mask needs both subject and scene pixels")
        areas = _shd_np.bincount(labels.ravel())[1:]
        largest_id = int(_shd_np.argmax(areas)) + 1
        largest_area = int(areas[largest_id - 1])
        eids = [largest_id] + [int(i) + 1 for i in _shd_np.argsort(-areas, kind="stable") if int(i) + 1 != largest_id and areas[i] >= _shd_MIN_PART * largest_area]
        eligible_n = len(eids)
        parts_to_run = [(f"component-{k}", labels == pid, int(areas[pid - 1])) for k, pid in enumerate(eids if components == "all" else [largest_id])]
        largest_body = labels == largest_id
        del labels
    matte = None if subject_matte is None else _shd_field("subject_matte", subject_matte, h, w)
    if matte is not None and not _shd_np.array_equal(matte >= 0.5, cover >= 0.5):
        raise ValueError("subject_matte must agree with subject_mask at 0.5 coverage")
    contact_strength = float(contact_strength)
    cast_strength = None if cast_strength is None else float(cast_strength)
    if not 0.0 <= contact_strength <= 1.0 or (cast_strength is not None and not 0.0 <= cast_strength <= 1.0):
        raise ValueError("contact_strength and cast_strength must be 0..1")
    ground = _shd_field("ground_mask", ground_mask, h, w)
    protected = _shd_field("protect_mask", protect_mask, h, w) > 0 if protect_mask is not None else _shd_np.zeros((h, w), bool)
    allowed = None if edit_mask is None else _shd_np.asarray(edit_mask, dtype=bool)
    if allowed is not None and allowed.shape != (h, w):
        raise ValueError("edit_mask must be HxW on the image grid")
    visible = img[..., 3] > 0
    if softness_px is not None and not 1.0 <= float(softness_px) <= 128.0:
        raise ValueError("softness_px must be 1..128")
    if cast_length_px is not None and not 0.0 <= float(cast_length_px) <= 2.0 * max(h, w):
        raise ValueError("cast_length_px is out of bounds")
    bridge_gap = int(bridge_gap_px)
    if bridge_gap < 0 or bridge_gap > 32 or bridge_gap != bridge_gap_px:
        raise ValueError("bridge_gap_px must be an integer 0..32")
    floor_hole_limit = None if fill_floor_holes_px is None else int(fill_floor_holes_px)
    if floor_hole_limit is not None and (not 0 <= floor_hole_limit <= 4096 or floor_hole_limit != fill_floor_holes_px):
        raise ValueError("fill_floor_holes_px must be None or an integer 0..4096")
    protected_floor_holes = None
    if floor_hole_limit != 0 and ground_mask is not None:
        excluded = (cover > 0) | protected | ~visible
        if allowed is not None:
            excluded |= ~allowed
        protected_floor_holes = _shd_fill_floor_holes(ground, excluded, floor_hole_limit)
        del excluded
    legacy = components == "largest"
    lut = _shd_linear(_shd_np.arange(256, dtype=_shd_np.float64) / 255.0).astype(_shd_np.float32)
    ambient_tint = _shd_np.ones(3, _shd_np.float32)
    flr_y, clip_frac = 0.5, 0.0
    if not legacy:
        obs_excl = (cover >= 0.5) | protected | ~visible
        if allowed is not None:
            obs_excl |= ~allowed
        ambient_tint, flr_y, clip_frac = _shd_ambient_tint(img, ground, obs_excl, lut)
        del obs_excl
    # High-reflectance bright studio sweeps add indirect bounce fill that softens broad proximity tails
    # while leaving mid-tone room floors (Y <= 0.70) at full physical occlusion depth.
    bounce_scale = 1.0
    if not legacy and ground_mask is not None and flr_y > 0.70:
        t_hi = min(1.0, (flr_y - 0.70) / 0.16)
        bounce_scale = 1.0 - 0.48 * t_hi
    yy = _shd_np.arange(h, dtype=_shd_np.float32)[:, None]
    contact = _shd_np.zeros((h, w), _shd_np.float32)
    geometry, subjects, pwins, contours, grounded, off_frames, main = [], [], [], [], 0, 0, None
    broad_base = False
    for sid, body, area in parts_to_run:
        if area == 0:
            subjects.append({"id": sid, "grounded": False, "reason": "empty-mask", "shadowPixels": 0, "offFrameColumns": 0, "groundedColumns": 0, "bbox": [0, 0, 0, 0]})
            pwins.append(None)
            continue
        rows, xcols = _shd_np.nonzero(body.any(1))[0], _shd_np.nonzero(body.any(0))[0]
        top, bottom = int(rows[0]), int(rows[-1])
        height = bottom - top + 1
        footprint = int(xcols[-1] - xcols[0] + 1)
        room_base = components == "all" and ground_mask is not None and footprint >= 0.8 * height
        broad_base |= room_base
        default_soft = max(4.0, _shd_SOFT * height, min(128.0, 0.045 * footprint) if room_base else 0.0)
        soft = default_soft if softness_px is None else float(softness_px)
        length = (max(0.16 * height, 0.12 * footprint) if room_base else 0.4 * height) if cast_length_px is None else float(cast_length_px)
        cols, off_frame, g_n, o_n, pwin, contour = _shd_contact_into(
            contact, body, height, soft, contact_strength, h, w, yy,
            per_column=components == "all" or multi, matte_footprint=room_base and matte is not None,
            bounce_scale=bounce_scale,
        )
        off_frames += int(off_frame)
        ok = contact_strength > 0 and not off_frame
        grounded += int(ok)
        strength = (0.28 if room_base else 0.0) if cast_strength is None else cast_strength
        geometry.append((body, bottom, height, soft, length, strength, contour if room_base else None))
        subjects.append({"id": sid, "grounded": ok, "reason": None if ok else ("off-frame" if off_frame else "contact-strength-zero"), "shadowPixels": 0, "offFrameColumns": o_n, "groundedColumns": g_n, "bbox": [int(xcols[0]), top, int(xcols[-1]) + 1, bottom + 1]})
        pwins.append(pwin)
        if contour is not None:
            contours.append(contour)
        if main is None or (multi and area == largest_area and main["_a"] < area):
            main = dict(bottom=bottom, height=height, soft=soft, length=length if strength else 0.0, cols=cols, off_frame=off_frame, _a=area)

    floor_cast = components == "all" and ground_mask is not None and any(p[5] > 0 for p in geometry)
    if light_dir_deg is not None:
        light = float(light_dir_deg) % 360.0
        if not _shd_math.isfinite(light):
            raise ValueError("light_dir_deg must be finite")
    elif floor_cast:
        # Only infer direction from actual floor shadows, never from the pasted object's brightness.
        inferred = _shd_room_light(img, ground, (cover > 0) | protected, protected) if protect_mask is not None else None
        light = 90.0 if inferred is None else inferred
    else:
        lbody = largest_body if len(geometry) == 1 else _shd_np.logical_or.reduce([b for b, *_ in geometry])
        ys, xs = _shd_np.nonzero(lbody)
        luma = img[ys, xs, :3].astype(_shd_np.float32) @ _shd_np.array([0.2126, 0.7152, 0.0722], _shd_np.float32)
        mid = xs.mean()
        left, right = luma[xs < mid], luma[xs >= mid]
        light = 225.0 if left.size and right.size and left.mean() >= right.mean() else 315.0
        del lbody, ys, xs, luma, left, right
    cast = _shd_np.zeros((h, w), _shd_np.float32)
    cwins = [
        _shd_cast_into(cast, body, bottom, height, length, 0.65 * soft if contour is not None else soft, light, strength, h, w, contour,
                       legacy=legacy, ground=ground if ground_mask is not None else None)
        if strength > 0 and length > 0 else None
        for body, bottom, height, soft, length, strength, contour in geometry
    ]
    multi_part = len(geometry) > 1
    del geometry, largest_body

    floor_contacts = []
    if bridge_gap > 0 and ground_mask is not None and contours:
        # The bridge starts at the actual base of each column, including flat-looking slopes.
        ground = ground.copy()
        # An explicit hole limit governs which floor gaps the caller wants to fill.
        if broad_base and floor_hole_limit is None:
            blocked = (cover > 0) | protected | ~visible
            if allowed is not None:
                blocked |= ~allowed
            if protected_floor_holes is not None:
                blocked |= protected_floor_holes
            _shd_recover_floor_at_base(img, ground, contours, blocked, bridge_gap, main["soft"])
        floor_contacts = _shd_bridge_floor(ground, contours, bridge_gap)
    scene = (1.0 - cover) * (cover < 0.5)
    if broad_base:
        # Soften abrupt coverage cutoffs on the floor without widening support or detaching the contact seam.
        # Treat the subject as solid alongside the floor so the fade starts only at exposed boundaries. A soft
        # matte's partial-coverage rim is subject too: fading from it left a light seam under the product edge.
        floor_edge = _shd_ndi.distance_transform_edt(((ground >= 0.5) | (cover > 0)) & ~protected)
        fade_px = _shd_np.clip(0.25 * main["soft"], 2.0, 12.0)
        edge = _shd_np.clip((floor_edge - 0.5) / fade_px, 0.0, 1.0)
        if contact_strength > 0:
            for cols, base, first_floor in floor_contacts:
                # A notch in a neighboring column should not feather the shadow away
                # right at a confirmed contact. Blend back to the floor edge farther out.
                offsets = _shd_np.arange(bridge_gap + 1 + int(_shd_math.ceil(fade_px)))[:, None]
                rows = base + 1 + offsets
                seam_edge = _shd_np.clip(1.0 - (offsets - first_floor) / fade_px, 0.0, 1.0)
                y, x = _shd_np.nonzero(rows < h)
                _shd_np.maximum.at(edge, (rows[y, x], cols[x]), seam_edge[y, x])
        scene *= edge * edge * (3.0 - 2.0 * edge)
        del floor_edge, edge
    del cover
    scene *= ground * visible * ~protected
    if matte is None:
        del ground
    if allowed is not None:
        scene *= allowed
    if multi_part and contact_strength > 0 and any(cw is not None for cw in cwins):
        # Per-subject contact+cast, then pixelwise max across subjects so overlapping shadows never stack.
        comb = _shd_np.maximum(contact, cast)
        for pw, cw in zip(pwins, cwins):
            if pw and cw:
                oy0, oy1, ox0, ox1 = max(pw[0], cw[0]), min(pw[1], cw[1]), max(pw[2], cw[2]), min(pw[3], cw[3])
                if oy1 > oy0 and ox1 > ox0:
                    s = 1.0 - (1.0 - pw[4][oy0 - pw[0]:oy1 - pw[0], ox0 - pw[2]:ox1 - pw[2]]) * (1.0 - cw[4][oy0 - cw[0]:oy1 - cw[0], ox0 - cw[2]:ox1 - cw[2]])
                    _shd_np.maximum(comb[oy0:oy1, ox0:ox1], s, out=comb[oy0:oy1, ox0:ox1])
        shadow = _shd_np.clip(comb * scene, 0.0, 1.0)
        del comb
    else:
        shadow = _shd_np.clip((1.0 - (1.0 - contact) * (1.0 - cast)) * scene, 0.0, 1.0)
    del cwins
    unramped, sweep_ev = None, 1.0
    if not legacy and ground_mask is not None and clip_frac >= 0.55:
        # Blown-out pure-white studio sweeps carry overexposure headroom above 1.0 linear:
        # outer penumbra tails clip back to white while the peak contact crease dips softly below 255.
        sweep_ev = 1.0 + 0.42 * min(1.0, (clip_frac - 0.55) / 0.25)
        unramped, keep = shadow, (sweep_ev - _shd_SWEEP_KEEP) * float(shadow.max())
        if keep < sweep_ev - 1.0:
            # A faint requested shadow keeps a fixed share of its peak instead of clipping away entirely.
            shadow = _shd_np.clip(sweep_ev * shadow - keep, 0.0, 1.0)
        else:
            shadow = _shd_np.clip(1.0 - sweep_ev * (1.0 - shadow), 0.0, 1.0)
    if floor_contacts and contact_strength > 0:
        _shd_remove_floor_fringe(img, shadow, scene, contact, floor_contacts, bridge_gap, min(1.0, 2.0 * contact_strength), lut, broad_base=broad_base)
    patches = []
    if matte is not None and floor_contacts and contact_strength > 0:
        permitted = visible & ~protected
        if allowed is not None:
            permitted &= allowed
        patches = _shd_match_matted_contact(img, shadow, scene, contact, ground, matte, floor_contacts, permitted, main["soft"], lut)
    shadow[shadow < 1e-3] = 0.0
    result = img.copy()
    hit = shadow > 0
    changed = _shd_np.zeros((h, w), bool)
    max_delta = 0
    if hit.any():
        before = img[..., :3][hit]
        if legacy:
            factor = (1.0 - shadow[hit])[:, None]
        else:
            factor = _shd_np.clip(1.0 - shadow[hit, None] * ambient_tint[None, :], 0.04, 1.0)
        new = _shd_np.minimum(_shd_np.clip(_shd_np.rint(_shd_srgb(lut[before] * factor) * 255.0), 0, 255).astype(_shd_np.uint8), before)
        result[..., :3][hit] = new
        for ys, xs, linear in patches:
            result[ys, xs, :3] = _shd_np.rint(255.0 * _shd_srgb(linear)).astype(_shd_np.uint8)
        if patches:
            new = result[..., :3][hit]
        step = (before.astype(_shd_np.int16) - new.astype(_shd_np.int16)).max(-1)
        changed[hit] = step > 0
        max_delta = int(step.max())
        del before, new, step
    result[..., 3] = img[..., 3]
    for rep, pwin in zip(subjects, pwins):
        if pwin is not None:
            cy0, cy1, cx0, cx1, field = pwin
            px = int((changed[cy0:cy1, cx0:cx1] & ((field * scene[cy0:cy1, cx0:cx1]) > 1e-3)).sum())
            rep["shadowPixels"] = px
            if rep["grounded"] and px == 0:
                own = field * scene[cy0:cy1, cx0:cx1] > 1e-3
                # Only the high-key ramp can take a shadow that was there below the visible threshold.
                ramped = unramped is not None and unramped[cy0:cy1, cx0:cx1][own].max(initial=0) >= 1e-3 > shadow[cy0:cy1, cx0:cx1][own].max(initial=0)
                rep["grounded"], rep["reason"] = False, "headroom-clipped" if ramped else "blocked-by-ground-or-edit-mask"
    ungrounded = [{"id": r["id"], "reason": r["reason"], "bbox": r["bbox"]} for r in subjects if not r["grounded"]]
    cols = main["cols"]
    flat = {"shadowPixels": int(changed.sum()),
            "meanDarkening": round(float(shadow[changed].mean()), 4) if changed.any() else 0.0,
            "maxDarkening": round(float(shadow.max()), 4),
            "contactRowY": main["bottom"], "contactOffFrame": int(main["off_frame"]),
            "contactX0": int(cols[0]), "contactX1": int(cols[-1]) + 1,
            "contactPixels": int((changed & (contact * scene > 1e-3)).sum()),
            "castPixels": int((changed & (cast * scene > 1e-3)).sum()),
            "lightDirDeg": round(light, 1), "castLengthPx": round(main["length"], 1),
            "softnessPx": round(main["soft"], 1), "subjectHeightPx": main["height"], "maxChannelDelta": max_delta,
            "ringSharpness": _shd_ring_sharpness(img[..., :3], result[..., :3], shadow),
            "components": eligible_n, "componentsGrounded": grounded, "componentsOffFrame": off_frames}
    if sweep_ev > 1.0:
        flat["headroomClipped"] = 1
    return {"revision": CONTACT_SHADOW_REVISION, "pixels": result, "shadow": shadow, "subjects": subjects, "ungrounded": ungrounded, "seamBoxes": _shd_seam_boxes(contours, h, w), "measurements": flat}
