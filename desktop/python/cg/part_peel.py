"""Mask separation, depth-order checks, seam/rim ownership, and front-to-back peeling for cg.parts."""
import cv2
import numpy as np

from . import edges
from .fine_edge import finer
from .part_fill import MIN_HOLE_PIXELS
from .seeing import NothingFound, cut_out, find
from .sets import Named

ORDER_MIN_OVERLAP = 30
ORDER_MIN_EDGE = 20
ORDER_STRONG_STEP = 25.0
ORDER_WEAK_STEP = 12.0
ORDER_RATIO = 2.5
ORDER_ENCLOSED = 0.85
SWALLOW_SHARE = 0.70
COVERED_DROP_SHARE = 0.90
COVERED_WIRE_SHARE = 0.80
RIM_CONTRAST_MIN = 25.0
RIM_PERP_MAX = 12.0
RIM_RAISE_GAP = 0.10


def _box_of_bool(binary):
    x, y, wide, high = cv2.boundingRect(binary.astype(np.uint8))
    return (x, y, x + wide, y + high) if wide else None


def _boundary(binary):
    u8 = binary.astype(np.uint8)
    edge = (u8 > cv2.erode(u8, np.ones((3, 3), np.uint8)))
    edge[0, :] = edge[-1, :] = edge[:, 0] = edge[:, -1] = False
    return edge


def _own_crop_box(own_box, other_box, size):
    """Build a padded crop box around `own_box` while keeping clear of `other_box`'s bulk."""
    height, width = size
    x0, y0, x1, y1 = own_box
    ox0, oy0, ox1, oy1 = other_box
    own_w, own_h = max(1, x1 - x0), max(1, y1 - y0)
    pad = max(16, int(round(0.06 * max(own_w, own_h))))
    seam = min(16, int(round(0.03 * max(own_w, own_h))))
    cx_own, cy_own = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
    cx_oth, cy_oth = 0.5 * (ox0 + ox1), 0.5 * (oy0 + oy1)
    dx, dy = cx_oth - cx_own, cy_oth - cy_own
    left = max(0, x0 - (seam if dx < 0 and abs(dx) >= abs(dy) else pad))
    right = min(width, x1 + (seam if dx > 0 and abs(dx) >= abs(dy) else pad))
    top = max(0, y0 - (seam if dy < 0 and abs(dy) > abs(dx) else pad))
    bottom = min(height, y1 + (seam if dy > 0 and abs(dy) > abs(dx) else pad))
    return (left, top, right, bottom)


def _refind_in_crop(img, crop_box, entry):
    """Look for `entry` again inside `crop_box` without the swallowed/swallowing partner."""
    height, width = img.shape[:2]
    x0, y0, x1, y1 = crop_box
    if x1 - x0 < 8 or y1 - y0 < 8:
        return None
    if entry['query'] is not None:
        sub = img[y0:y1, x0:x1]
        try:
            found = find(sub, entry['query'])
        except (ValueError, RuntimeError):
            return None
        if not found:
            return None
        sub_mask = found[0].mask
        full_mask = np.zeros((height, width), np.float32)
        full_mask[y0:y1, x0:x1] = sub_mask
        edge = finer(img, full_mask, is_own=False)
        return edge.mask.copy(), bool(found[0].sure), found[0].why
    if entry['box'] is not None:
        try:
            cut = cut_out(img, box=crop_box)
        except (NothingFound, ValueError, RuntimeError):
            return None
        return cut.mask.copy(), bool(cut.ok and cut.sure), cut.why
    return None


def separate_swallowed(img, found_parts):
    """When one named mask holds most of another, try looking for each again inside its own box without the other.
    Returns dict[idx -> list[str]] of explicit inseparable-pair warnings when separation fails."""
    size = img.shape[:2]
    inseparable = {}
    for i in range(len(found_parts)):
        if found_parts[i]['is_rest']:
            continue
        for j in range(i + 1, len(found_parts)):
            if found_parts[j]['is_rest']:
                continue
            mi = found_parts[i]['raw_mask'] >= 0.5
            mj = found_parts[j]['raw_mask'] >= 0.5
            ai, aj = int(mi.sum()), int(mj.sum())
            if ai < ORDER_MIN_OVERLAP or aj < ORDER_MIN_OVERLAP:
                continue
            ov = int((mi & mj).sum())
            if ov < ORDER_MIN_OVERLAP:
                continue
            if ov / ai >= ORDER_ENCLOSED and ov / aj >= ORDER_ENCLOSED:
                continue
            if ov / aj >= SWALLOW_SHARE and ov / ai < ORDER_ENCLOSED:
                big_idx, small_idx, m_big, m_small, a_small = i, j, mi, mj, aj
            elif ov / ai >= SWALLOW_SHARE and ov / aj < ORDER_ENCLOSED:
                big_idx, small_idx, m_big, m_small, a_small = j, i, mj, mi, ai
            else:
                continue
            # Strip any thin fringe of m_big hugging m_small's outer edge before checking whether their boxes separate.
            k_sep = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17))
            big_only = m_big & ~m_small
            big_core = m_big & ~(cv2.dilate(m_small.astype(np.uint8), k_sep) > 0)
            box_big_only = _box_of_bool(big_core if int(big_core.sum()) >= ORDER_MIN_OVERLAP else big_only)
            box_small = _box_of_bool(m_small)
            if box_big_only is None or box_small is None:
                continue
            bx0, by0, bx1, by1 = box_big_only
            excluded_share = 1.0 - float(m_small[by0:by1, bx0:bx1].sum()) / max(1, a_small)
            if excluded_share < 0.25:
                continue
            crop_big = _own_crop_box(box_big_only, box_small, size)
            crop_small = _own_crop_box(box_small, box_big_only, size)
            res_big = _refind_in_crop(img, crop_big, found_parts[big_idx])
            res_small = _refind_in_crop(img, crop_small, found_parts[small_idx])
            new_big = res_big[0] if res_big is not None else None
            new_small = res_small[0] if res_small is not None else (m_small.astype(np.float32) if new_big is not None else None)
            separated = False
            if new_big is not None and new_small is not None:
                nb_bin, ns_bin = new_big >= 0.5, new_small >= 0.5
                nb_area, ns_area = int(nb_bin.sum()), int(ns_bin.sum())
                if nb_area >= 0.25 * int(big_only.sum()) and ns_area >= 0.25 * a_small:
                    new_ov = int((nb_bin & ns_bin).sum())
                    if new_ov / ns_area < 0.50 and new_ov / nb_area < 0.50:
                        found_parts[big_idx]['raw_mask'] = new_big
                        found_parts[big_idx]['sure'], found_parts[big_idx]['why'] = res_big[1], res_big[2]
                        if res_small is not None:
                            found_parts[small_idx]['raw_mask'] = new_small
                            found_parts[small_idx]['sure'], found_parts[small_idx]['why'] = res_small[1], res_small[2]
                        separated = True
            if not separated:
                msg = f'could not tell "{found_parts[big_idx]["name"]}" and "{found_parts[small_idx]["name"]}" apart.'
                inseparable.setdefault(big_idx, []).append(msg)
                inseparable.setdefault(small_idx, []).append(msg)
    return inseparable


def check_depth_order(img, found_parts):
    """Detect overlapping pairs where the order looks wrong or two names found the same region."""
    grad = cv2.morphologyEx(img[..., :3], cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)).max(axis=-1).astype(np.float32)
    dil7 = np.ones((7, 7), np.uint8)
    warnings, covered_by = {}, {}
    masks = [None if p['is_rest'] else (p['raw_mask'] >= 0.5) for p in found_parts]
    areas = [0 if m is None else int(m.sum()) for m in masks]
    bounds = [None if m is None else _boundary(m) for m in masks]
    for i in range(len(found_parts)):
        mi = masks[i]
        if mi is None or areas[i] == 0:
            continue
        for j in range(i + 1, len(found_parts)):
            mj = masks[j]
            if mj is None or areas[j] == 0:
                continue
            ov = mi & mj
            ov_area = int(ov.sum())
            if ov_area < ORDER_MIN_OVERLAP:
                continue
            name_i, name_j = found_parts[i]['name'], found_parts[j]['name']
            if ov_area / areas[j] >= ORDER_ENCLOSED and ov_area / areas[i] >= ORDER_ENCLOSED:
                warnings.setdefault(j, []).append(f'already covered by "{name_i}" (same region).')
                covered_by.setdefault(j, name_i)
                continue
            edge_j_in_i = bounds[j] & mi
            edge_i_in_j = bounds[i] & mj
            if ov_area / areas[j] >= ORDER_ENCLOSED and ov_area / areas[i] < ORDER_ENCLOSED and int(edge_j_in_i.sum()) >= ORDER_MIN_EDGE:
                vals = grad[edge_j_in_i]
                if float(np.median(vals)) >= 15.0 or float(np.percentile(vals, 75)) >= ORDER_STRONG_STEP:
                    warnings.setdefault(j, []).append(f'"{name_j}" lies inside "{name_i}" and looks in front of it (put "{name_j}" before "{name_i}").')
                    covered_by.setdefault(j, name_i)
                    continue
            pure_j = edge_j_in_i & (cv2.dilate(edge_i_in_j.astype(np.uint8), dil7) == 0)
            pure_i = edge_i_in_j & (cv2.dilate(edge_j_in_i.astype(np.uint8), dil7) == 0)
            if int(pure_j.sum()) >= ORDER_MIN_EDGE and int(pure_i.sum()) >= ORDER_MIN_EDGE:
                step_j = float(np.median(grad[pure_j]))
                step_i = float(np.median(grad[pure_i]))
                if step_j >= ORDER_STRONG_STEP and step_i <= ORDER_WEAK_STEP and step_j >= ORDER_RATIO * max(step_i, 1.0):
                    warnings.setdefault(j, []).append(f'"{name_j}" overlaps "{name_i}" and its edge looks in front of it (put "{name_j}" before "{name_i}").')
    return warnings, covered_by


def drop_covered_parts(found_parts, order_warnings, inseparable_warnings, covered_by, left, size):
    """Leave out any part nearly all covered by earlier parts and name it in `left` with the reason, never as a 1px outline."""
    kept, kept_warnings = [], {}
    covered_so_far = np.zeros(size, bool)
    k3 = np.ones((3, 3), np.uint8)
    for idx, entry in enumerate(found_parts):
        if entry['is_rest']:
            kept_warnings[len(kept)] = list(order_warnings.get(idx, ())) + list(inseparable_warnings.get(idx, ()))
            kept.append(entry)
            continue
        m = entry['raw_mask'] >= 0.5
        area = int(m.sum())
        if area == 0:
            left.append(Named(entry['name'], 'empty mask after finding'))
            continue
        rem = m & ~covered_so_far
        rem_area = int(rem.sum())
        cov_share = 1.0 - rem_area / area
        rem_core = int((cv2.erode(rem.astype(np.uint8), k3) > 0).sum()) if rem_area else 0
        warns = list(order_warnings.get(idx, ())) + list(inseparable_warnings.get(idx, ()))
        is_covered = (
            idx in covered_by
            or cov_share >= COVERED_DROP_SHARE
            or (cov_share >= COVERED_WIRE_SHARE and rem_core < MIN_HOLE_PIXELS)
        )
        if is_covered:
            if warns:
                reason = ' '.join(dict.fromkeys(w.rstrip('.') for w in warns))
            else:
                coverers = [p['name'] for p in kept if not p['is_rest'] and (m & (p['raw_mask'] >= 0.5)).any()]
                who = ', '.join(f'"{n}"' for n in coverers[:3]) if coverers else 'front parts'
                reason = f'nearly all covered by {who} ({cov_share:.0%})'
            left.append(Named(entry['name'], reason))
            continue
        kept_warnings[len(kept)] = warns
        kept.append(entry)
        covered_so_far |= m
    return kept, kept_warnings


def _local_rgb_on_query(img, source_mask, query_mask, radius=4):
    """Compute smooth local RGB of `source_mask` at every True pixel of `query_mask`."""
    ys, xs = np.nonzero(query_mask)
    if not ys.size or not source_mask.any():
        return None
    pad = radius * 2 + 6
    h, w = img.shape[:2]
    y0, y1 = max(0, int(ys.min()) - pad), min(h, int(ys.max()) + pad + 1)
    x0, x1 = max(0, int(xs.min()) - pad), min(w, int(xs.max()) + pad + 1)
    src = source_mask[y0:y1, x0:x1]
    if not src.any():
        return None
    core = cv2.erode(src.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    use = core if core.any() else src
    rgb = img[y0:y1, x0:x1, :3].astype(np.float32)
    w_map = use.astype(np.float32)
    k = 2 * radius + 1
    num = cv2.GaussianBlur(rgb * w_map[..., None], (k, k), 0)
    den = cv2.GaussianBlur(w_map, (k, k), 0)
    qy, qx = ys - y0, xs - x0
    d = den[qy, qx]
    out = np.empty((ys.size, 3), np.float32)
    valid = d > 1e-5
    if valid.any():
        out[valid] = num[qy[valid], qx[valid]] / d[valid, None]
    if not valid.all():
        out[~valid] = np.median(rgb[use], axis=0)
    return out


def _assign_pixels_by_color(img, named, target_mask, candidate_dilate, only_after=None):
    """Assign each pixel of `target_mask` to the neighbouring named part whose local color fits best."""
    if not target_mask.any() or not named:
        return
    ys, xs = np.nonzero(target_mask)
    p_rgb = img[ys, xs, :3].astype(np.float32)
    best_dist = np.full(ys.size, np.inf, np.float32)
    best_idx = np.full(ys.size, -1, np.int32)
    for k, part in enumerate(named):
        if only_after is not None and k <= only_after:
            continue
        hk = part['raw_mask'] >= 0.5
        if not hk.any():
            continue
        near_k = cv2.dilate(hk.astype(np.uint8), candidate_dilate) > 0
        hits = near_k[ys, xs]
        if not hits.any():
            continue
        sub_mask = np.zeros(img.shape[:2], bool)
        sub_mask[ys[hits], xs[hits]] = True
        loc = _local_rgb_on_query(img, hk, sub_mask)
        if loc is None:
            continue
        dist = np.abs(p_rgb[hits] - loc).sum(axis=-1)
        hit_pos = np.flatnonzero(hits)
        better = dist < best_dist[hit_pos]
        if better.any():
            win = hit_pos[better]
            best_dist[win] = dist[better]
            best_idx[win] = k
    for k in range(len(named)):
        chosen = best_idx == k
        if chosen.any():
            named[k]['raw_mask'][ys[chosen], xs[chosen]] = 1.0


def assign_seams_and_rims(img, kept_parts):
    """Send 1-3px seams between neighbouring masks to the neighbour that fits by color,
    give tight-mask rim pixels to the part they belong to, and keep 'the rest' out of inter-part borders."""
    named = [p for p in kept_parts if not p['is_rest']]
    has_rest = any(p['is_rest'] for p in kept_parts)
    if not named:
        return
    size = img.shape[:2]
    opaque_in = img[..., 3] > 0
    k_r2 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    k_r3 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
    k_r4 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))

    # 1. Thin seams (1-3px) trapped between two or more neighbouring named masks go to the colour-best neighbour.
    if len(named) >= 2:
        hards = [p['raw_mask'] >= 0.5 for p in named]
        any_hard = np.logical_or.reduce(hards)
        gap = (~any_hard) & opaque_in
        closed = cv2.morphologyEx(any_hard.astype(np.uint8), cv2.MORPH_CLOSE, k_r2) > 0
        first_id = np.full(size, -1, np.int32)
        two_plus = np.zeros(size, bool)
        for k, hk in enumerate(hards):
            near = cv2.dilate(hk.astype(np.uint8), k_r3) > 0
            two_plus |= near & (first_id >= 0) & (first_id != k)
            first_id = np.where(near & (first_id < 0), k, first_id)
        seam = gap & closed & two_plus
        if seam.any():
            _assign_pixels_by_color(img, named, seam, k_r3)

    if not has_rest:
        return

    # 2. Where a front mask is slightly tight against 'the rest', give high-contrast front rim pixels to the front part.
    hards = [p['raw_mask'] >= 0.5 for p in named]
    any_hard = np.logical_or.reduce(hards)
    any_soft = np.logical_or.reduce([p['raw_mask'] > 0.02 for p in named])
    rest_clean = (~any_soft) & opaque_in
    if rest_clean.any():
        near_rest = cv2.dilate(rest_clean.astype(np.uint8), k_r4) > 0
        for k, part in enumerate(named):
            rm = part['raw_mask']
            other_hard = np.zeros(size, bool)
            for m_idx, hm in enumerate(hards):
                if m_idx != k:
                    other_hard |= hm
            near_hard = cv2.dilate((rm >= 0.5).astype(np.uint8), k_r2) > 0
            cand = (((rm > 0.02) & (rm < 0.99)) | (near_hard & ~any_hard)) & near_rest & ~other_hard & opaque_in
            if not cand.any():
                continue
            f_loc = _local_rgb_on_query(img, rm >= 0.9, cand)
            b_loc = _local_rgb_on_query(img, rest_clean, cand)
            if f_loc is None or b_loc is None:
                continue
            ys, xs = np.nonzero(cand)
            p_rgb = img[ys, xs, :3].astype(np.float32)
            dv = f_loc - b_loc
            denom = (dv * dv).sum(axis=-1)
            valid = np.sqrt(denom) >= RIM_CONTRAST_MIN
            if not valid.any():
                continue
            t = np.clip(((p_rgb[valid] - b_loc[valid]) * dv[valid]).sum(axis=-1) / denom[valid], 0.0, 1.0)
            perp = np.abs(p_rgb[valid] - (b_loc[valid] + t[:, None] * dv[valid])).max(axis=-1)
            cur = rm[ys[valid], xs[valid]]
            take = (perp <= RIM_PERP_MAX) & (t > cur + RIM_RAISE_GAP)
            if take.any():
                v_pos = np.flatnonzero(valid)[take]
                rm[ys[v_pos], xs[v_pos]] = np.where(t[take] >= 0.95, 1.0, t[take]).astype(np.float32)

    # 3. Thin wireframe slivers and narrow seam fingers of 'the rest' (even when connected to open background) go to named neighbours.
    hards = [p['raw_mask'] >= 0.5 for p in named]
    any_hard = np.logical_or.reduce(hards)
    rest_uncov = (~any_hard) & opaque_in
    k_open = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11))
    rest_core = cv2.erode(rest_uncov.astype(np.uint8), k_open) > 0
    rest_open = cv2.dilate(rest_core.astype(np.uint8), k_open) > 0
    if rest_uncov.any():
        _, cc = cv2.connectedComponents(rest_uncov.astype(np.uint8), connectivity=8)
        core_labels = set(int(v) for v in np.unique(cc[rest_core & (cc > 0)]))
        slivers = (cc > 0) & ~np.isin(cc, list(core_labels)) if core_labels else rest_uncov
        # Also catch narrow seam fingers (width <= 10px) running between two named parts while touching open background at one end.
        thin_fingers = np.zeros(size, bool)
        if len(named) >= 2:
            first_id = np.full(size, -1, np.int32)
            two_plus = np.zeros(size, bool)
            for k, hk in enumerate(hards):
                near = cv2.dilate(hk.astype(np.uint8), k_open) > 0
                two_plus |= near & (first_id >= 0) & (first_id != k)
                first_id = np.where(near & (first_id < 0), k, first_id)
            thin_fingers = rest_uncov & ~rest_open & two_plus
        strip_rest = slivers | thin_fingers
        if strip_rest.any():
            _assign_pixels_by_color(img, named, strip_rest, k_open)
    if len(named) >= 2:
        k_r5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11))
        rest_near = cv2.dilate(rest_open.astype(np.uint8), k_r2) > 0 if rest_open.any() else np.zeros(size, bool)
        for idx in range(len(named) - 1):
            rm = named[idx]['raw_mask']
            soft = (rm > 0.0) & (rm < 1.0) & (~rest_near) & opaque_in
            if not soft.any():
                continue
            covered_behind = np.zeros(size, bool)
            for j in range(idx + 1, len(named)):
                covered_behind |= named[j]['raw_mask'] >= 0.99
            need_back = soft & ~covered_behind
            if need_back.any():
                _assign_pixels_by_color(img, named, need_back, k_r5, only_after=idx)
        # Close any remaining inter-part soft leak (e.g. on the last named part) away from 'the rest' interior.
        t_rem = np.ones(size, np.float32)
        for part in named:
            t_rem *= 1.0 - np.clip(part['raw_mask'], 0.0, 1.0)
        stray_leak = (t_rem > 0.5 / 255.0) & (~rest_near) & opaque_in
        if stray_leak.any():
            _assign_pixels_by_color(img, named, stray_leak, k_r5)


def project_soft(P, F, B, f):
    """Project (F, B) onto f * F + (1 - f) * B = P with minimal change, staying in [0, 255]."""
    g = 1.0 - f
    r = P - (f * F + g * B)
    denom = f * f + g * g
    F = np.clip(F + (f / denom) * r, 0.0, 255.0)
    B = np.clip(B + (g / denom) * r, 0.0, 255.0)
    r2 = P - (f * F + g * B)
    f_hi = f >= 0.5
    F = np.where(f_hi, np.clip(F + r2 / np.maximum(f, 1e-6), 0.0, 255.0), F)
    B = np.where(~f_hi, np.clip(B + r2 / np.maximum(g, 1e-6), 0.0, 255.0), B)
    r3 = P - (f * F + g * B)
    B = np.where(f_hi, np.clip(B + r3 / np.maximum(g, 1e-6), 0.0, 255.0), B)
    F = np.where(~f_hi, np.clip(F + r3 / np.maximum(f, 1e-6), 0.0, 255.0), F)
    F_u8 = np.clip(np.rint(F), 0, 255).astype(np.uint8)
    B_adj = np.where(g >= 0.25, np.clip((P - f * F_u8.astype(np.float32)) / np.maximum(g, 1e-6), 0.0, 255.0), B)
    return F_u8, B_adj


def peel_parts(img, kept_parts):
    """Peel kept parts front to back with clean rim colors, exact transmittance, and preserved input alpha."""
    height, width = img.shape[:2]
    photo_a = img[..., 3].astype(np.float32) / 255.0
    remaining = img[..., :3].astype(np.float32)
    t_front = np.ones((height, width), np.float32)
    peeled = []
    for idx, entry in enumerate(kept_parts):
        rem_opacity = np.maximum(0.0, photo_a - (1.0 - t_front))
        a_need = np.where(t_front > 1e-6, np.clip(rem_opacity / np.maximum(t_front, 1e-6), 0.0, 1.0), 0.0)
        raw = np.clip(entry['raw_mask'], 0.0, 1.0)
        if entry['is_rest']:
            w = np.where(rem_opacity > 0.5 / 255.0, 1.0, 0.0).astype(np.float32)
            a = w * a_need
        else:
            cap = 1.0 if float(raw.max()) >= 0.85 else float(raw.max())
            w = np.where(rem_opacity > 0.5 / 255.0, np.minimum(cap, raw * photo_a / np.maximum(rem_opacity, 1e-6)), 0.0)
            a = w * a_need
        alpha_u8 = np.rint(np.clip(a, 0.0, 1.0) * 255.0).astype(np.uint8)
        rgb_u8 = np.zeros((height, width, 3), np.uint8)
        eff_w = np.where(a_need > 1e-6, (alpha_u8.astype(np.float32) / 255.0) / np.maximum(a_need, 1e-6), 0.0)
        hard_on = (alpha_u8 > 0) & (eff_w >= 1.0 - 0.5 / 255.0)
        soft_on = (alpha_u8 > 0) & ~hard_on
        if hard_on.any():
            rgb_u8[hard_on] = np.clip(np.rint(remaining[hard_on]), 0, 255).astype(np.uint8)
        if soft_on.any():
            spot = edges.around(np.clip(eff_w, 0.0, 1.0).astype(np.float32))
            if spot is not None:
                rem_u8 = np.clip(np.rint(remaining[spot]), 0, 255).astype(np.uint8)
                rem_rgba = np.dstack([rem_u8, np.full(rem_u8.shape[:2], 255, np.uint8)])
                fg_est, bg_est = edges.own_and_behind(rem_rgba, np.clip(eff_w[spot], 0.0, 1.0).astype(np.float32))
                s = soft_on[spot]
                f_val = np.clip(eff_w[spot][s], 1e-6, 1.0 - 1e-6)[:, None]
                fg_u8, bg_adj = project_soft(remaining[spot][s], fg_est[s].astype(np.float32), bg_est[s].astype(np.float32), f_val)
                rgb_u8[spot][s] = fg_u8
                remaining[spot][s] = bg_adj
        t_front = np.where(alpha_u8 == 255, 0.0, t_front * (1.0 - alpha_u8.astype(np.float32) / 255.0))
        peeled.append((idx, entry, alpha_u8, rgb_u8))
    return peeled
