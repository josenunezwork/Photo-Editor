"""Behind-front hole detection, flat single-color fills, general hole fills, and reconstruction checks for cg.parts."""
import cv2
import numpy as np

from . import clearing, edges
from .clearing import clear
from .laying import _mix_over

SOFT_TOLERANCE = 2
"""Allowed rounding difference (of 255) in soft edges when all parts are composited back together."""
FLAT_DRIFT_LIMIT = 48
"""Allowed composite difference (of 255) on rim pixels where keeping a flat part's clean color cannot be fully absorbed by front rims (e.g. JPEG ringing)."""
MAX_HIDDEN_SHARE = 0.25
"""Beyond this hidden share of a part, filling behind would invent too much: leave it clear."""
MAX_HOLE_REACH = 0.10
"""Beyond this distance from any seen pixel of the part (as a share of the photo's shorter side), leave that hole clear."""
MAX_FLAT_MARK_REACH = 0.05
"""Thin marks (such as letters or punctuation) on a flat part may still be filled when every pixel lies within this reach of seen pixels."""
MIN_HOLE_PIXELS = 16
"""Ignore tiny rounding specks smaller than this when deciding what to fill on non-flat parts."""
FLAT_MEDIAN_DEV = 2.5
"""Max 50th-percentile RGB deviation from median across a flat part's clean interior."""
FLAT_SPREAD = 5.0
"""Max 90th-percentile RGB deviation from median across a flat part's clean interior."""
FLAT_SPATIAL_DRIFT = 3.5
"""Max median RGB difference between spatial halves (left/right, top/bottom, inner/outer) for a part to count as flat one color."""
FLAT_FRINGE_DIFF = 6
"""RGB deviation from the flat color in the 2px fringe outside a front mask that counts as a tight-mask halo or JPEG ringing."""
GAP_BRIDGE = 6
"""Pixels across which an occluded component still counts as touching a part's seen pixels."""
ENCLOSED_SHARE = 0.6
"""Share of an occluded component's non-border rim that must touch a part for it to count as enclosed by that part."""
HULL_OCCLUDED_SHARE = 0.25
"""Minimum share of a concave hull bay occupied by front parts for the bay to count as a hidden cutout even across a gap > GAP_BRIDGE."""


def short_clear_why(why):
    """Strip cg.clear's generic user-guidance boilerplate so part.why stays short and specific."""
    text = why.replace(clearing.SHOWS, '')
    for hint in clearing.HINTS.values():
        if hint:
            text = text.replace(hint, '')
    return ' '.join(text.split())


def hidden_hole(seen, raw_mask, occluded, is_rest, min_hole_pixels=MIN_HOLE_PIXELS):
    """Return (true_hole, cut_hole): true_hole is direct overlap or enclosed holes (safe to fill when small);
    cut_hole adds concave cutouts within the part's hull occupied by front parts (used to flag large hidden areas and for fill='anyway')."""
    empty = np.zeros_like(occluded)
    if not occluded.any() or not seen.any():
        return empty, empty
    if is_rest:
        return occluded.copy(), occluded.copy()
    direct = (raw_mask >= 0.5) & occluded
    k_bridge = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * GAP_BRIDGE + 1, 2 * GAP_BRIDGE + 1))
    seen_near = cv2.dilate(seen.astype(np.uint8), k_bridge) > 0
    # Compute the part's convex hull(s) so holes never spill outside the part's own silhouette.
    seen_area = int(seen.sum())
    contours, _ = cv2.findContours(seen.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    big_contours = [c for c in contours if cv2.contourArea(c) >= max(MIN_HOLE_PIXELS, 0.01 * seen_area)]
    hull_mask = np.zeros(seen.shape, np.uint8)
    if 1 <= len(big_contours) <= 2:
        # Join up to two pieces split by the same occluder (such as a sofa behind luggage).
        pts = np.vstack(big_contours)
        cv2.fillConvexPoly(hull_mask, cv2.convexHull(pts), 1)
    else:
        for contour in big_contours:
            cv2.fillConvexPoly(hull_mask, cv2.convexHull(contour), 1)
    hull_bool = (hull_mask > 0) | seen
    # 1. Enclosed components of occluded whose non-image-border rim mostly touches this part (clipped to hull).
    enclosed = np.zeros_like(occluded)
    n_cc, cc = cv2.connectedComponents(occluded.astype(np.uint8), connectivity=8)
    touching_labels = set(int(v) for v in np.unique(cc[seen_near & (cc > 0)]))
    k3 = np.ones((3, 3), np.uint8)
    for label in touching_labels:
        comp = cc == label
        rim = (cv2.dilate(comp.astype(np.uint8), k3) > 0) & ~comp
        rim[0, :] = rim[-1, :] = rim[:, 0] = rim[:, -1] = False
        rim_count = int(rim.sum())
        if rim_count > 0 and float((rim & seen_near).sum()) / rim_count >= ENCLOSED_SHARE:
            enclosed |= comp & hull_bool
    # Drop tiny boundary-grazing slivers from direct overlap (keep enclosed holes intact).
    dist = cv2.distanceTransform((~seen).astype(np.uint8), cv2.DIST_L2, 5)
    direct_kept = np.zeros_like(occluded)
    if direct.any():
        n_d, d_cc, d_stats, _ = cv2.connectedComponentsWithStats(direct.astype(np.uint8), connectivity=8)
        for k in range(1, n_d):
            if d_stats[k, cv2.CC_STAT_AREA] >= min_hole_pixels:
                comp = d_cc == k
                if float(dist[comp].max()) >= 6.0 or (comp & enclosed).any():
                    direct_kept |= comp
    true_hole = direct_kept | enclosed
    if true_hole.any() and min_hole_pixels > 1:
        n_h, h_cc, stats, _ = cv2.connectedComponentsWithStats(true_hole.astype(np.uint8), connectivity=8)
        keep = np.flatnonzero(stats[1:, cv2.CC_STAT_AREA] >= min_hole_pixels) + 1
        true_hole = np.isin(h_cc, keep) if len(keep) else np.zeros_like(occluded)
    # 2. Concave cutouts within seen's hull(s) occupied by front parts outside true_hole (works even when a finder gap exceeds GAP_BRIDGE).
    hull_hole = np.zeros_like(occluded)
    occ_in_hull = (hull_mask > 0) & ~seen & ~true_hole & occluded
    if occ_in_hull.any():
        dist_hull = cv2.distanceTransform((~(seen | true_hole)).astype(np.uint8), cv2.DIST_L2, 5)
        min_bay_area = max(100, int(0.003 * seen_area))
        min_bay_reach = 12.0
        n_b, b_cc, b_stats, _ = cv2.connectedComponentsWithStats(occ_in_hull.astype(np.uint8), connectivity=8)
        for k in range(1, n_b):
            if int(b_stats[k, cv2.CC_STAT_AREA]) < min_bay_area:
                continue
            comp = b_cc == k
            if float(dist_hull[comp].max()) >= min_bay_reach:
                hull_hole |= comp
    return true_hole, true_hole | hull_hole


def flat_color(img, alpha_u8, any_front):
    """If the part's clean opaque interior is genuinely one flat color (no shading or gradient), return its RGB uint8 triplet; else None."""
    core = (alpha_u8 == 255) & ~any_front
    if int(core.sum()) < 16:
        return None
    k5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    k3 = np.ones((3, 3), np.uint8)
    er5 = cv2.erode(core.astype(np.uint8), k5) > 0
    er3 = cv2.erode(core.astype(np.uint8), k3) > 0
    sample_mask = er5 if int(er5.sum()) >= 32 else (er3 if int(er3.sum()) >= 32 else core)
    sample = img[sample_mask, :3].astype(np.float32)
    median = np.median(sample, axis=0)
    dev = np.abs(sample - median).max(axis=-1)
    if float(np.percentile(dev, 50)) > FLAT_MEDIAN_DEV or float(np.percentile(dev, 90)) > FLAT_SPREAD:
        return None
    # Reject gently shaded walls, gradients and studio vignettes by checking left/right, top/bottom and inner/outer medians.
    ys, xs = np.nonzero(sample_mask)
    x_mid, y_mid = float(np.median(xs)), float(np.median(ys))
    r2 = (xs - x_mid) ** 2 + (ys - y_mid) ** 2
    r2_mid = float(np.median(r2))
    for side in (xs < x_mid, ys < y_mid, r2 < r2_mid):
        if int(side.sum()) >= 16 and int((~side).sum()) >= 16:
            drift = float(np.abs(np.median(sample[side], axis=0) - np.median(sample[~side], axis=0)).max())
            if drift > FLAT_SPATIAL_DRIFT:
                return None
    return np.clip(np.rint(median), 0, 255).astype(np.uint8)


def _local_owner_rgb(owner_rgba, query_mask, radius=3):
    """Smooth local foreground RGB of `owner_rgba` around `query_mask` from its strong pixels."""
    strong = owner_rgba[..., 3] >= 128
    if not strong.any():
        strong = owner_rgba[..., 3] > 0
    if not strong.any():
        return None
    k = 2 * radius + 1
    spot = edges.around((query_mask | strong).astype(np.float32))
    if spot is None:
        return None
    rgb = owner_rgba[spot][..., :3].astype(np.float32)
    w = strong[spot].astype(np.float32)
    num = cv2.GaussianBlur(rgb * w[..., None], (k, k), 0)
    den = cv2.GaussianBlur(w, (k, k), 0)
    out = np.zeros(owner_rgba[..., :3].shape, np.float32)
    valid = den > 1e-5
    sub = np.zeros_like(rgb)
    sub[valid] = num[valid] / den[valid, None]
    if not valid.all():
        sub[~valid] = np.median(rgb[w > 0], axis=0)
    out[spot] = sub
    return out


def _solve_front_rims_over_flat(img, built, soft_hole, c_flat):
    """Re-solve front layers' soft rims back to front against `c_flat` so front rims absorb the difference."""
    ys, xs = np.nonzero(soft_hole)
    if not ys.size or not built:
        return
    p_orig = img[ys, xs, :3].astype(np.float32)
    flat_vec = np.broadcast_to(c_flat.astype(np.float32), p_orig.shape)
    # Precompute cumulative front premultiplied RGB and transmittance above each layer m.
    c_above_list, t_above_list = [], []
    c_acc = np.zeros_like(p_orig)
    t_acc = np.ones(ys.size, np.float32)
    for owner in built:
        c_above_list.append(c_acc.copy())
        t_above_list.append(t_acc.copy())
        a = owner.img[ys, xs, 3].astype(np.float32) / 255.0
        rgb = owner.img[ys, xs, :3].astype(np.float32)
        c_acc = c_acc + (t_acc * a)[:, None] * rgb
        t_acc = t_acc * (1.0 - a)
    # Walk bottom-most front layer upward so each soft rim absorbs residual against the exact layer stack below it.
    c_below = flat_vec.copy()
    for m in range(len(built) - 1, -1, -1):
        owner = built[m]
        a_u8 = owner.img[ys, xs, 3].copy()
        rgb_u8 = owner.img[ys, xs, :3].copy()
        t_ab = t_above_list[m]
        c_ab = c_above_list[m]
        act = (a_u8 > 0) & (a_u8 < 255) & (t_ab > 1e-6)
        if act.any():
            f = (a_u8[act].astype(np.float32) / 255.0)[:, None]
            g = 1.0 - f
            target = (p_orig[act] - c_ab[act]) / t_ab[act, None]
            f_new = np.clip(np.rint((target - g * c_below[act]) / np.maximum(f, 1e-6)), 0.0, 255.0)
            pred = c_ab[act] + t_ab[act, None] * (f * f_new + g * c_below[act])
            err = np.abs(pred - p_orig[act]).max(axis=-1)
            need_alpha = err > SOFT_TOLERANCE
            if need_alpha.any():
                local_rgb = _local_owner_rgb(owner.img, soft_hole)
                if local_rgb is not None:
                    act_idx = np.flatnonzero(act)[need_alpha]
                    f_loc = local_rgb[ys[act_idx], xs[act_idx]]
                    cb_sub = c_below[act_idx]
                    dv = f_loc - cb_sub
                    denom = (dv * dv).sum(axis=-1)
                    good_c = denom >= 100.0
                    if good_c.any():
                        t_sub = target[need_alpha][good_c]
                        a_opt = np.clip(((t_sub - cb_sub[good_c]) * dv[good_c]).sum(axis=-1) / denom[good_c], 0.0, 1.0)
                        a_cur = a_u8[act_idx[good_c]].astype(np.float32) / 255.0
                        a_try_u8 = np.clip(np.rint(a_opt * 255.0), 1, 254).astype(np.uint8)
                        f_try = (a_try_u8.astype(np.float32) / 255.0)[:, None]
                        f_try_rgb = np.clip(np.rint((t_sub - (1.0 - f_try) * cb_sub[good_c]) / np.maximum(f_try, 1e-6)), 0.0, 255.0)
                        pred_try = c_ab[act_idx[good_c]] + t_ab[act_idx[good_c], None] * (f_try * f_try_rgb + (1.0 - f_try) * cb_sub[good_c])
                        err_try = np.abs(pred_try - p_orig[act_idx[good_c]]).max(axis=-1)
                        better = (a_opt > a_cur) & (err_try + 1.0 < err[need_alpha][good_c])
                        if better.any():
                            sub_pos = np.flatnonzero(need_alpha)[good_c][better]
                            a_u8[act_idx[good_c][better]] = a_try_u8[better]
                            f_new[sub_pos] = f_try_rgb[better]
            rgb_u8[act] = f_new.astype(np.uint8)
            owner.img[ys[act], xs[act], :3] = rgb_u8[act]
            owner.img[ys[act], xs[act], 3] = a_u8[act]
            owner.mask = owner.img[..., 3].astype(np.float32) / np.float32(255)
        f_full = (a_u8.astype(np.float32) / 255.0)[:, None]
        c_below = f_full * rgb_u8.astype(np.float32) + (1.0 - f_full) * c_below


def _absorb_flat_fringe(img, built, fringe, c_flat):
    """Give a tight-mask 1-2px anti-aliased fringe on a flat part to the adjacent front part's soft rim."""
    if not fringe.any() or not built:
        return
    k5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    ys, xs = np.nonzero(fringe)
    p_orig = img[ys, xs, :3].astype(np.float32)
    flat_vec = c_flat.astype(np.float32)
    claimed = np.zeros(ys.size, bool)
    for owner in built:
        near = cv2.dilate((owner.img[..., 3] > 0).astype(np.uint8), k5) > 0
        mine = ~claimed & near[ys, xs] & (owner.img[ys, xs, 3] == 0)
        if not mine.any():
            continue
        local_rgb = _local_owner_rgb(owner.img, fringe)
        if local_rgb is None:
            continue
        idx = np.flatnonzero(mine)
        f_loc = local_rgb[ys[idx], xs[idx]]
        dv = f_loc - flat_vec
        denom = (dv * dv).sum(axis=-1)
        valid = denom >= 100.0
        if not valid.any():
            continue
        v_idx = idx[valid]
        a_opt = np.clip(((p_orig[v_idx] - flat_vec) * dv[valid]).sum(axis=-1) / denom[valid], 0.0, 1.0)
        use = a_opt >= 1.0 / 255.0
        if not use.any():
            continue
        u_idx = v_idx[use]
        a_u8 = np.clip(np.rint(a_opt[use] * 255.0), 1, 254).astype(np.uint8)
        f_val = (a_u8.astype(np.float32) / 255.0)[:, None]
        f_rgb = np.clip(np.rint((p_orig[u_idx] - (1.0 - f_val) * flat_vec) / np.maximum(f_val, 1e-6)), 0.0, 255.0).astype(np.uint8)
        owner.img[ys[u_idx], xs[u_idx], :3] = f_rgb
        owner.img[ys[u_idx], xs[u_idx], 3] = a_u8
        owner.mask = owner.img[..., 3].astype(np.float32) / np.float32(255)
        claimed[u_idx] = True


def fill_flat_behind(img, built, alpha_u8, rgb_u8, guessed, entry, c_flat, occluded, any_front, fill, short_side, flat_cleaned):
    """Fill a genuinely flat single-color part cleanly behind front marks while keeping large-hole limits for non-marks."""
    # On a flat single-color part, keeping the clean flat color behind front marks comes before matching the photo to 2 of 255: front rims absorb the difference, and any remaining composite drift is allowed and reported with its number.
    whys, part_ok = [], True
    seen = (alpha_u8 >= 128) if (alpha_u8 >= 128).any() else (alpha_u8 > 0)
    flat_seen = seen & ~any_front
    true_hole, cut_hole = hidden_hole(flat_seen, entry['raw_mask'], any_front, entry['is_rest'], min_hole_pixels=1)
    hull_only = cut_hole & ~true_hole
    if not cut_hole.any():
        return part_ok, whys
    if fill == 'none':
        return part_ok, ['hidden, not filled.']
    to_fill = np.zeros_like(true_hole)
    too_large = False
    if fill == 'anyway':
        to_fill = true_hole
        if hull_only.any():
            dist = cv2.distanceTransform((~(seen | to_fill)).astype(np.uint8), cv2.DIST_L2, 5)
            part_ok = False
            whys.append(f'hidden, not filled (up to {int(round(float(dist[hull_only].max())))} px from seen pixels).')
    else:
        dist = cv2.distanceTransform((~seen).astype(np.uint8), cv2.DIST_L2, 5)
        seen_area = int(seen.sum())
        hole_area = int(cut_hole.sum())
        hidden_share = hole_area / max(1, seen_area + hole_area)
        max_far = 0.0
        if hull_only.any():
            too_large = True
            max_far = max(max_far, float(dist[hull_only].max()))
        n_cc, cc = cv2.connectedComponents(true_hole.astype(np.uint8), connectivity=8)
        for k in range(1, n_cc):
            comp = cc == k
            comp_hard = comp & occluded
            reach = float(dist[comp_hard].max()) if comp_hard.any() else float(dist[comp].max())
            is_small_mark = not entry['is_rest'] and reach / short_side <= MAX_HOLE_REACH
            if is_small_mark or (hidden_share <= MAX_HIDDEN_SHARE and reach / short_side <= MAX_HOLE_REACH):
                to_fill |= comp
            else:
                too_large = True
                max_far = max(max_far, reach)
        if too_large:
            part_ok = False
            if hidden_share > MAX_HIDDEN_SHARE:
                whys.append(f'hidden, not filled ({hidden_share:.0%} of this part is hidden).')
            else:
                whys.append(f'hidden, not filled (up to {int(round(max_far))} px from seen pixels).')
    if not to_fill.any():
        return part_ok, whys
    # Also clean any 1-2px tight-mask fringe and 3-4px JPEG ringing around front marks inside the flat part's interior.
    k5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    k9 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    k3 = np.ones((3, 3), np.uint8)
    interior = cv2.erode(((alpha_u8 >= 128) | to_fill).astype(np.uint8), k3) > 0
    near_rim = (cv2.dilate(to_fill.astype(np.uint8), k5) > 0) & ~to_fill & interior & ~any_front
    near_ring = (cv2.dilate(to_fill.astype(np.uint8), k9) > 0) & ~to_fill & interior & ~any_front
    fringe = np.zeros_like(to_fill)
    ringing = np.zeros_like(to_fill)
    if near_ring.any():
        diff_flat = np.abs(img[..., :3].astype(np.int16) - c_flat.astype(np.int16)).max(axis=-1)
        fringe = near_rim & (diff_flat > FLAT_FRINGE_DIFF)
        ringing = near_ring & ~fringe & (diff_flat > FLAT_FRINGE_DIFF)
    hard_hole = to_fill & occluded
    soft_hole = to_fill & ~occluded
    raw = np.clip(entry['raw_mask'], 0.0, 1.0)
    # On this part's own outer soft edge (outside interior), fill behind opaque front marks using its own soft alpha,
    # and keep already-peeled soft-over-soft outer rim pixels intact so multi-layer outer edges keep matching the photo.
    own_soft_edge = to_fill & ~interior & (raw > 0.0) & (raw < 0.99)
    fill_hard = hard_hole & ~own_soft_edge
    fill_own_hard = hard_hole & own_soft_edge
    solve_soft = soft_hole & ~own_soft_edge
    solid_fill = fill_hard | solve_soft | fringe | ringing
    rgb_u8[solid_fill] = c_flat
    alpha_u8[solid_fill] = 255
    guessed[solid_fill] = 1.0
    if fill_own_hard.any():
        rgb_u8[fill_own_hard] = c_flat
        alpha_u8[fill_own_hard] = np.maximum(alpha_u8[fill_own_hard], np.rint(raw[fill_own_hard] * 255.0).astype(np.uint8))
        guessed[fill_own_hard] = 1.0
    if solve_soft.any():
        _solve_front_rims_over_flat(img, built, solve_soft, c_flat)
        flat_cleaned |= solve_soft
    if fringe.any():
        _absorb_flat_fringe(img, built, fringe, c_flat)
        flat_cleaned |= fringe
    if ringing.any():
        flat_cleaned |= ringing
    return part_ok, whys


def clear_hole(img, hole):
    """Fill `hole` using cg.clear on a generous crop for large photos, or the full image for small ones."""
    high, wide = hole.shape
    mask = hole.astype(np.float32)
    if max(high, wide) > 600:
        x, y, bw, bh = cv2.boundingRect(hole.astype(np.uint8))
        pad = max(256, max(bw, bh))
        y0, y1 = max(0, y - pad), min(high, y + bh + pad)
        x0, x1 = max(0, x - pad), min(wide, x + bw + pad)
        if (y1 - y0) * (x1 - x0) < 0.5 * high * wide:
            cleared = clear(img[y0:y1, x0:x1], mask[y0:y1, x0:x1], shadow=False)
            out = img.copy()
            out[y0:y1, x0:x1] = cleared
            return out, bool(cleared.ok), cleared.why
    cleared = clear(img, mask, shadow=False)
    return np.asarray(cleared), bool(cleared.ok), cleared.why


def fill_nonflat_behind(img, alpha_u8, rgb_u8, guessed, entry, occluded, fill, short_side):
    """Fill honest small holes behind front parts on non-flat surfaces, leaving large holes clear with 'hidden, not filled'."""
    whys, part_ok = [], True
    seen = (alpha_u8 >= 128) if (alpha_u8 >= 128).any() else (alpha_u8 > 0)
    true_hole, cut_hole = hidden_hole(seen, entry['raw_mask'], occluded, entry['is_rest'])
    if not cut_hole.any():
        return part_ok, whys
    if fill == 'none':
        return part_ok, ['hidden, not filled.']
    to_fill = np.zeros_like(cut_hole)
    too_large = False
    if fill == 'anyway':
        to_fill = cut_hole
    else:
        dist = cv2.distanceTransform((~seen).astype(np.uint8), cv2.DIST_L2, 5)
        seen_area = int(seen.sum())
        hole_area = int(cut_hole.sum())
        hidden_share = hole_area / max(1, seen_area + hole_area)
        if hidden_share > MAX_HIDDEN_SHARE:
            too_large = True
            whys.append(f'hidden, not filled ({hidden_share:.0%} of this part is hidden).')
        else:
            hull_only = cut_hole & ~true_hole
            max_far = 0.0
            if hull_only.any():
                too_large = True
                max_far = max(max_far, float(dist[hull_only].max()))
            n_cc, cc = cv2.connectedComponents(true_hole.astype(np.uint8), connectivity=8)
            for k in range(1, n_cc):
                comp = cc == k
                reach = float(dist[comp].max())
                if reach / short_side <= MAX_HOLE_REACH:
                    to_fill |= comp
                else:
                    too_large = True
                    max_far = max(max_far, reach)
            if too_large:
                whys.append(f'hidden, not filled (up to {int(round(max_far))} px from seen pixels).')
    if too_large:
        part_ok = False
    if to_fill.any():
        filled_img, fill_ok, fill_why = clear_hole(img, to_fill)
        rgb_u8[to_fill] = filled_img[to_fill, :3]
        alpha_u8[to_fill] = 255
        guessed[to_fill] = 1.0
        if not fill_ok:
            part_ok = False
            short_why = short_clear_why(fill_why)
            if short_why:
                whys.append(short_why)
    return part_ok, whys


def stacked(built):
    """The pictures of these parts from front to back, with what lies beneath a part's edge (its .seam) right under it."""
    return [layer for one in built for layer in ((one,) if isinstance(one, np.ndarray) else (one.img, one.seam)) if layer is not None]


def composite(built, size):
    """Stack all built parts back to front onto clear using standard Porter-Duff source-over."""
    height, width = size
    canvas = np.zeros((height, width, 4), np.uint8)
    for top in reversed(stacked(built)):
        x, y, wide, high = cv2.boundingRect(top[..., 3])
        if not wide:
            continue
        spot = np.s_[y:y + high, x:x + wide]
        _mix_over(canvas[spot], top[spot], canvas[spot], premultiplied=False)
    return canvas


def measure_reconstruction(img, built, flat_cleaned=None):
    """Compare all parts stacked back together against the original photo (RGB and alpha).
    Returns (ok, reasons, notes) where `notes` reports allowed small drift on flat-cleaned rims."""
    comp = composite(built, img.shape[:2])
    any_soft = np.zeros(img.shape[:2], bool)
    for one in built:
        a = one.img[..., 3]
        any_soft |= (a > 0) & (a < 255)
    orig_a = img[..., 3]
    comp_a = comp[..., 3]
    opaque = orig_a == 255
    semi = (orig_a > 0) & (orig_a < 255)
    clear_orig = orig_a == 0
    uncovered = (opaque & (comp_a < 255)) | (semi & (comp_a == 0))
    covered_opaque = opaque & ~uncovered
    covered_semi = semi & ~uncovered
    flat_mask = flat_cleaned if flat_cleaned is not None else np.zeros(img.shape[:2], bool)
    diff = np.abs(comp[..., :3].astype(np.int16) - img[..., :3].astype(np.int16)).max(axis=-1)
    alpha_diff = np.abs(comp_a.astype(np.int16) - orig_a.astype(np.int16))
    hard = covered_opaque & ~any_soft & ~flat_mask
    soft = covered_opaque & any_soft & ~flat_mask
    hard_max = int(diff[hard].max()) if hard.any() else 0
    soft_max = int(diff[soft].max()) if soft.any() else 0
    reasons, notes = [], []
    if hard_max > 0:
        reasons.append(f'With all parts on, hard pixels differ from the photo by up to {hard_max} of 255.')
    if soft_max > SOFT_TOLERANCE:
        reasons.append(f'With all parts on, soft edges differ from the photo by up to {soft_max} of 255.')
    # Check flat-cleaned rim pixels: small drift is allowed and reported with its number; large drift still fails.
    flat_check = covered_opaque & flat_mask
    if flat_check.any():
        flat_diffs = diff[flat_check]
        flat_max = int(flat_diffs.max())
        flat_over = int((flat_diffs > SOFT_TOLERANCE).sum())
        if flat_max > FLAT_DRIFT_LIMIT:
            reasons.append(f'Keeping the flat color clean left a rim difference of up to {flat_max} of 255 ({flat_over} pixels).')
        elif flat_max > SOFT_TOLERANCE:
            notes.append(f'Keeping the flat color clean differs from the photo at {flat_over} rim pixels by up to {flat_max} of 255.')
    # Check semi-transparent and clear pixels so alpha corruption is never silent.
    if covered_semi.any():
        semi_a_max = int(alpha_diff[covered_semi].max())
        semi_rgb_max = int(diff[covered_semi].max())
        if semi_a_max > SOFT_TOLERANCE:
            reasons.append(f'With all parts on, see-through pixels differ in opacity by up to {semi_a_max} of 255.')
        if semi_rgb_max > SOFT_TOLERANCE:
            reasons.append(f'With all parts on, see-through pixels differ in color by up to {semi_rgb_max} of 255.')
    if clear_orig.any():
        leaked_a = int(comp_a[clear_orig].max())
        if leaked_a > 0:
            reasons.append(f'Clear pixels of the photo gained opacity up to {leaked_a} of 255.')
    if uncovered.any():
        reasons.append(f'{float(uncovered.mean()):.1%} of the photo is not covered by any part (add "the rest" last to include it).')
    return not reasons, reasons, notes
