"""A photo taken apart into named layers from front to back, with clean soft edges and honest filling behind."""
import re
from dataclasses import dataclass, field

import cv2
import numpy as np

from . import clearing, edges
from .asked import text_of
from .clearing import clear
from .fine_edge import finer
from .layers import doc as make_doc
from .laying import _mixed
from .pictures import picture, place, save
from .seeing import NothingFound, cut_out, find
from .sets import Named
from .sheet import sheet as make_sheet
from .told import WrongCall, told

FILLS = ('small', 'anyway', 'none')
SOFT_TOLERANCE = 2
"""Allowed rounding difference (of 255) in soft edges when all parts are composited back together."""
MAX_HIDDEN_SHARE = 0.25
"""Beyond this hidden share of a part, filling behind would invent too much: leave it clear."""
MAX_HOLE_REACH = 0.10
"""Beyond this distance from any seen pixel of the part (as a share of the photo's shorter side), leave that hole clear."""
MIN_HOLE_PIXELS = 16
"""Ignore tiny rounding specks smaller than this when deciding what to fill."""
FLAT_SPREAD = 12.0
"""Max 90th-percentile RGB deviation from median across a part's seen interior to treat it as nearly one color."""
GAP_BRIDGE = 6
"""Pixels across which an occluded component still counts as touching a part's seen pixels."""
ENCLOSED_SHARE = 0.6
"""Share of an occluded component's non-border rim that must touch a part for it to count as enclosed by that part."""
ORDER_MIN_OVERLAP = 30
ORDER_MIN_EDGE = 20
ORDER_STRONG_STEP = 25.0
ORDER_WEAK_STEP = 12.0
ORDER_RATIO = 2.5
ORDER_ENCLOSED = 0.85


@dataclass
class Part:
    """One part of the photo, in its full size and true place."""
    name: str
    img: np.ndarray = field(repr=False)
    mask: np.ndarray = field(repr=False)
    place: tuple | None
    ok: bool
    why: str
    guessed: np.ndarray = field(repr=False)

    def __repr__(self):
        return f'<part {self.name!r} {self.place}>'


def _slug(name):
    cleaned = re.sub(r'[^a-z0-9]+', '_', name.strip().lower()).strip('_')
    return (cleaned or 'part')[:120]


def _on_checker(rgba):
    """Composite a transparent part onto a light neutral checkerboard so clear areas and pale parts both read clearly."""
    h, w = rgba.shape[:2]
    cell = max(8, min(h, w) // 48)
    yy, xx = np.ogrid[:h, :w]
    bg = np.where(((yy // cell) + (xx // cell)) % 2 == 0, 238, 214).astype(np.float32)
    alpha = rgba[..., 3:4].astype(np.float32) / 255.0
    rgb = rgba[..., :3].astype(np.float32) * alpha + bg[..., None] * (1.0 - alpha)
    return np.dstack([np.clip(np.rint(rgb), 0, 255).astype(np.uint8), np.full((h, w), 255, np.uint8)])


def _fallback_sheet(items):
    """Clean labeled contact sheet when the app's text renderer is not connected."""
    count = len(items)
    cols = max(1, int(np.ceil(np.sqrt(count))))
    rows = -(-count // cols)
    h, w = items[0].img.shape[:2]
    cell_w = max(120, min(520, 2000 // cols))
    cell_h = max(90, int(round(cell_w * h / w)))
    gutter = max(16, cell_w // 18)
    font_scale = float(np.clip(cell_w / 620.0, 0.5, 0.95))
    thickness = 2 if font_scale >= 0.7 else 1
    label_h = max(32, int(round(44 * font_scale)))
    rgb = np.full((rows * (cell_h + label_h) + gutter * (rows + 1), cols * cell_w + gutter * (cols + 1), 3), 255, np.uint8)
    for idx, item in enumerate(items):
        r, c = divmod(idx, cols)
        y0 = gutter + r * (cell_h + label_h + gutter)
        x0 = gutter + c * (cell_w + gutter)
        thumb = cv2.resize(item.img[..., :3], (cell_w, cell_h), interpolation=cv2.INTER_AREA)
        rgb[y0:y0 + cell_h, x0:x0 + cell_w] = thumb
        text = item.name[:44]
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, font_scale, thickness)
        tx = x0 + max(0, (cell_w - tw) // 2)
        ty = y0 + cell_h + (label_h + th) // 2
        cv2.putText(rgb, text, (tx, ty), cv2.FONT_HERSHEY_SIMPLEX, font_scale, (28, 27, 26), thickness, cv2.LINE_AA)
    return np.dstack([rgb, np.full(rgb.shape[:2], 255, np.uint8)])


def _short_clear_why(why):
    """Strip cg.clear's generic user-guidance boilerplate so part.why stays short and specific."""
    text = why.replace(clearing.SHOWS, '')
    for hint in clearing.HINTS.values():
        if hint:
            text = text.replace(hint, '')
    return ' '.join(text.split())


class _SheetItem:
    def __init__(self, name, img):
        self.name = name
        self.img = img


class Parts(list):
    """Parts of a photo from front to back, with .ok, .why, .left, .doc, .sheet and .save()."""

    def __init__(self, items, size, ok, why, left):
        super().__init__(items)
        self._size = size
        self.ok = ok
        self.why = why
        self.left = left
        self._sheet_cache = None

    @property
    def doc(self):
        """A cg.doc with one named layer per part, ordered back to front so all layers on match the photo."""
        height, width = self._size
        page = make_doc(width, height)
        for one in reversed(self):
            if (one.img[..., 3] > 0).any():
                page.add(one.img, one.name)
        return page

    @property
    def sheet(self):
        """All parts side by side on one picture with their names."""
        if self._sheet_cache is None:
            if not self:
                raise WrongCall('there are no parts to show on a sheet.')
            items = [_SheetItem(one.name, _on_checker(one.img)) for one in self]
            try:
                self._sheet_cache = make_sheet(items, names=[one.name for one in self])
            except RuntimeError:
                self._sheet_cache = _fallback_sheet(items)
        return self._sheet_cache

    def save(self, name='parts'):
        """Write one transparent PNG per part, the layered .psd, and the contact sheet. Returns the saved filenames."""
        if not isinstance(name, str) or not re.fullmatch(r'[^/\\\0.][^/\\\0]{0,140}', name):
            raise WrongCall(f'name must be a plain stem such as "parts", not {name!r}.')
        stem = re.sub(r'\.psd$', '', name, flags=re.I)
        if not stem or not self:
            raise WrongCall('there are no parts to save.' if not self else f'name must be a plain stem such as "parts", not {name!r}.')
        written, used = [], set()
        for one in self:
            base = _slug(one.name)
            fname, n = f'{base}.png', 1
            while fname.casefold() in used:
                n += 1
                fname = f'{base}_{n}.png'
            used.add(fname.casefold())
            written.append(save(one.img, fname))
        psd_name = f'{stem}.psd'
        written.append(self.doc.save(psd_name))
        sheet_name = f'{stem}_sheet.png'
        written.append(save(self.sheet, sheet_name))
        return written


def _parse_names(names, size):
    if not isinstance(names, (list, tuple)) or not names:
        raise WrongCall('names must be a non-empty list of plain words or (name, box) pairs, from front to back.')
    specs = []
    for idx, entry in enumerate(names):
        if isinstance(entry, str):
            label = text_of(entry, 'each name').strip()
            is_rest = label.lower() == 'the rest'
            box = None
        elif isinstance(entry, (list, tuple)) and len(entry) == 2 and isinstance(entry[0], str):
            label = text_of(entry[0], 'each name').strip()
            is_rest = label.lower() == 'the rest'
            if is_rest:
                raise WrongCall('"the rest" takes whatever is left, so give it without a box.')
            box = place(entry[1], size, f'box for {label!r}')
        else:
            raise WrongCall(f'each entry in names must be a plain name or (name, box), not {entry!r}.')
        if is_rest and idx != len(names) - 1:
            raise WrongCall('"the rest" must be the last entry in names.')
        specs.append((label, box, is_rest))
    return specs


def _place_of(mask):
    box = edges.box_of(mask)
    if box is not None:
        return box
    x, y, wide, high = cv2.boundingRect((mask > 0).astype(np.uint8))
    return (x, y, x + wide, y + high) if wide else None


def _boundary(binary):
    u8 = binary.astype(np.uint8)
    edge = (u8 > cv2.erode(u8, np.ones((3, 3), np.uint8)))
    edge[0, :] = edge[-1, :] = edge[:, 0] = edge[:, -1] = False
    return edge


def _check_depth_order(img, found_parts):
    """Detect overlapping pairs where the order looks wrong or two names found the same region."""
    grad = cv2.morphologyEx(img[..., :3], cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)).max(axis=-1).astype(np.float32)
    dil7 = np.ones((7, 7), np.uint8)
    warnings, duplicates = {}, set()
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
            # Duplicate: both names resolved to essentially the same pixels.
            if ov_area / areas[j] >= ORDER_ENCLOSED and ov_area / areas[i] >= ORDER_ENCLOSED:
                warnings.setdefault(j, []).append(f'already covered by "{name_i}" (same region).')
                duplicates.add(j)
                continue
            edge_j_in_i = bounds[j] & mi
            edge_i_in_j = bounds[i] & mj
            # Sign 1: j lies almost entirely inside i and has a visible edge inside i.
            if ov_area / areas[j] >= ORDER_ENCLOSED and ov_area / areas[i] < ORDER_ENCLOSED and int(edge_j_in_i.sum()) >= ORDER_MIN_EDGE:
                vals = grad[edge_j_in_i]
                if float(np.median(vals)) >= 15.0 or float(np.percentile(vals, 75)) >= ORDER_STRONG_STEP:
                    warnings.setdefault(j, []).append(f'"{name_j}" lies inside "{name_i}" and looks in front of it (put "{name_j}" before "{name_i}").')
                    duplicates.add(j)
                    continue
            # Sign 2: partial overlap where j's own boundary inside i has a strong edge while i's boundary inside j does not.
            pure_j = edge_j_in_i & (cv2.dilate(edge_i_in_j.astype(np.uint8), dil7) == 0)
            pure_i = edge_i_in_j & (cv2.dilate(edge_j_in_i.astype(np.uint8), dil7) == 0)
            if int(pure_j.sum()) >= ORDER_MIN_EDGE and int(pure_i.sum()) >= ORDER_MIN_EDGE:
                step_j = float(np.median(grad[pure_j]))
                step_i = float(np.median(grad[pure_i]))
                if step_j >= ORDER_STRONG_STEP and step_i <= ORDER_WEAK_STEP and step_j >= ORDER_RATIO * max(step_i, 1.0):
                    warnings.setdefault(j, []).append(f'"{name_j}" overlaps "{name_i}" and its edge looks in front of it (put "{name_j}" before "{name_i}").')
    return warnings, duplicates


def _project_soft(P, F, B, f):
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


def _hidden_hole(seen, raw_mask, occluded, is_rest):
    """Return (true_hole, cut_hole): true_hole is direct overlap or enclosed holes (safe to fill when small);
    cut_hole adds large concave cutouts within the part's hull (used to report large hidden areas and for fill='anyway')."""
    empty = np.zeros_like(occluded)
    if not occluded.any() or not seen.any():
        return empty, empty
    if is_rest:
        return occluded.copy(), occluded.copy()
    direct = (raw_mask >= 0.5) & occluded
    k_bridge = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * GAP_BRIDGE + 1, 2 * GAP_BRIDGE + 1))
    seen_near = cv2.dilate(seen.astype(np.uint8), k_bridge) > 0
    # 1. Enclosed components of occluded whose non-image-border rim mostly touches this part.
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
            enclosed |= comp
    # Drop tiny boundary-grazing slivers from direct overlap (keep enclosed holes intact).
    dist = cv2.distanceTransform((~seen).astype(np.uint8), cv2.DIST_L2, 5)
    direct_kept = np.zeros_like(occluded)
    if direct.any():
        n_d, d_cc, d_stats, _ = cv2.connectedComponentsWithStats(direct.astype(np.uint8), connectivity=8)
        for k in range(1, n_d):
            if d_stats[k, cv2.CC_STAT_AREA] >= MIN_HOLE_PIXELS:
                comp = d_cc == k
                if float(dist[comp].max()) >= 6.0 or (comp & enclosed).any():
                    direct_kept |= comp
    true_hole = direct_kept | enclosed
    if true_hole.any():
        n_h, h_cc, stats, _ = cv2.connectedComponentsWithStats(true_hole.astype(np.uint8), connectivity=8)
        keep = np.flatnonzero(stats[1:, cv2.CC_STAT_AREA] >= MIN_HOLE_PIXELS) + 1
        true_hole = np.isin(h_cc, keep) if len(keep) else np.zeros_like(occluded)
    # 2. Large concave cutouts within seen's hull(s) touching the same occluded region (e.g. luggage cutting into carpet/sofa).
    hull_hole = np.zeros_like(occluded)
    seen_area = int(seen.sum())
    if touching_labels:
        touching_occ = np.isin(cc, list(touching_labels))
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
        cand = (hull_mask > 0) & touching_occ
        if cand.any():
            n_c, c_cc, c_stats, _ = cv2.connectedComponentsWithStats(cand.astype(np.uint8), connectivity=8)
            for k in range(1, n_c):
                if c_stats[k, cv2.CC_STAT_AREA] >= max(100, int(0.02 * seen_area)):
                    comp = c_cc == k
                    if float(dist[comp].max()) >= 12.0:
                        hull_hole |= comp
    return true_hole, true_hole | hull_hole


def _flat_fill(img, seen, region):
    """If `seen` is nearly one color (badge, bar, brush stroke), return an RGB fill for `region`; else None."""
    if not seen.any():
        return None
    interior = cv2.erode(seen.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    sample = img[interior if int(interior.sum()) >= 32 else seen, :3].astype(np.float32)
    median = np.median(sample, axis=0)
    spread = float(np.percentile(np.abs(sample - median).max(axis=-1), 90))
    if spread > FLAT_SPREAD:
        return None
    fill_rgb = np.broadcast_to(np.clip(np.rint(median), 0, 255).astype(np.uint8), img[..., :3].shape).copy()
    if spread > 4.0 and region.any():
        base = np.where(seen[..., None], img[..., :3], fill_rgb)
        fill_rgb = cv2.inpaint(base, region.astype(np.uint8) * 255, 5, cv2.INPAINT_TELEA)
    return fill_rgb


def _clear_hole(img, hole):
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


def _composite(built, size):
    """Stack all built parts back to front onto clear using standard Porter-Duff source-over."""
    height, width = size
    canvas = np.zeros((height, width, 4), np.uint8)
    for one in reversed(built):
        top = one.img
        x, y, wide, high = cv2.boundingRect(top[..., 3])
        if not wide:
            continue
        spot = np.s_[y:y + high, x:x + wide]
        part = top[spot].astype(np.float32) / 255.0
        part[..., :3] *= part[..., 3:]
        canvas[spot] = _mixed(part, canvas[spot].astype(np.float32) / 255.0)
    return canvas


def _measure_reconstruction(img, built):
    """Compare all parts stacked back together against the original photo."""
    comp = _composite(built, img.shape[:2])
    any_soft = np.zeros(img.shape[:2], bool)
    for one in built:
        a = one.img[..., 3]
        any_soft |= (a > 0) & (a < 255)
    uncovered = (comp[..., 3] < 255) & (img[..., 3] == 255)
    covered = ~uncovered & (img[..., 3] == 255)
    diff = np.abs(comp[..., :3].astype(np.int16) - img[..., :3].astype(np.int16)).max(axis=-1)
    hard = covered & ~any_soft
    soft = covered & any_soft
    hard_max = int(diff[hard].max()) if hard.any() else 0
    soft_max = int(diff[soft].max()) if soft.any() else 0
    uncovered_share = float(uncovered.mean())
    reasons = []
    if hard_max > 0:
        reasons.append(f'With all parts on, hard pixels differ from the photo by up to {hard_max} of 255.')
    if soft_max > SOFT_TOLERANCE:
        reasons.append(f'With all parts on, soft edges differ from the photo by up to {soft_max} of 255.')
    if uncovered.any():
        reasons.append(f'{uncovered_share:.1%} of the photo is not covered by any part (add "the rest" last to include it).')
    return not reasons, reasons


@told
def parts(img, names, each=False, fill='small'):
    """cg.parts(img, names, each=False, fill="small") -> the photo taken apart into layers from front to back; names are plain words or (name, box) pairs, and the last may be "the rest".
    Each part has .name, .img, .mask, .place, .ok, .why and .guessed (what was filled behind front parts). The result has .ok, .why, .left, .doc, .sheet and .save().

    Each thing is found with the app's own finder, never by a rectangle; what cannot be found is in .left and nothing is made up for it.
    each=True splits several of a name (such as "stones") into one part each.
    Small holes behind front parts are filled as cg.clear does; large ones stay clear with .why saying "hidden, not filled". fill="anyway" fills them all the same; fill="none" fills none.
    With all parts on, the picture matches the photo; .ok and .why report any difference, missing part, unfilled hole, or overlap whose order looks wrong."""
    img = picture(img)
    if not isinstance(each, bool):
        raise WrongCall(f'each must be True or False, not {each!r}.')
    if fill not in FILLS:
        raise WrongCall(f'fill must be one of {", ".join(FILLS)}, not {fill!r}.')
    size = img.shape[:2]
    height, width = size
    specs = _parse_names(names, size)

    # 1. Find every named part using the app's own finder (never a rectangle).
    found_parts, left = [], []
    for label, box, is_rest in specs:
        if is_rest:
            found_parts.append({'name': label, 'raw_mask': np.ones(size, np.float32), 'sure': True, 'why': '', 'is_rest': True})
            continue
        if box is not None:
            try:
                cut = cut_out(img, box=box)
            except NothingFound as error:
                left.append(Named(label, str(error).rstrip('.')))
                continue
            found_parts.append({'name': label, 'raw_mask': cut.mask.copy(), 'sure': bool(cut.ok and cut.sure), 'why': cut.why, 'is_rest': False})
            continue
        found = find(img, label)
        if not found:
            left.append(Named(label, f'nothing in the picture was found as "{label}"'))
            continue
        is_ambiguous = len(found) > 1 and any('things can be' in one.why for one in found)
        if is_ambiguous:
            one = found[0]
            edge = finer(img, one.mask, is_own=False)
            found_parts.append({'name': label, 'raw_mask': edge.mask.copy(), 'sure': False, 'why': one.why, 'is_rest': False})
        elif each and len(found) > 1:
            for idx, one in enumerate(found, 1):
                edge = finer(img, one.mask, is_own=False)
                found_parts.append({'name': f'{label} {idx}', 'raw_mask': edge.mask.copy(), 'sure': bool(one.sure), 'why': one.why, 'is_rest': False})
        else:
            combined = found[0].mask if len(found) == 1 else np.maximum.reduce([one.mask for one in found])
            edge = finer(img, combined, is_own=False)
            sure = all(one.sure for one in found)
            why = '; '.join(dict.fromkeys(one.why for one in found if one.why))
            found_parts.append({'name': label, 'raw_mask': edge.mask.copy(), 'sure': sure, 'why': why, 'is_rest': False})

    # 2. Check depth order where overlapping masks suggest a back part is actually in front or duplicated.
    order_warnings, duplicate_parts = _check_depth_order(img, found_parts)

    # 3. Peel front to back: clean own colors at rims, exact transmittance accounting, zero seams.
    remaining = img[..., :3].astype(np.float32)
    transmittance = img[..., 3].astype(np.float32) / 255.0
    peeled = []
    for idx, entry in enumerate(found_parts):
        t_before = transmittance.copy()
        raw = np.clip(entry['raw_mask'], 0.0, 1.0)
        if entry['is_rest']:
            alpha_u8 = np.where(t_before > 0, 255, 0).astype(np.uint8)
        else:
            cap = 1.0 if float(raw.max()) >= 0.85 else float(raw.max())
            a = np.where(t_before > 0, np.minimum(cap, raw / np.maximum(t_before, 1e-6)), 0.0)
            alpha_u8 = np.rint(np.clip(a, 0.0, 1.0) * 255.0).astype(np.uint8)
        rgb_u8 = np.zeros((height, width, 3), np.uint8)
        hard_on = alpha_u8 == 255
        soft_on = (alpha_u8 > 0) & (alpha_u8 < 255)
        if hard_on.any():
            rgb_u8[hard_on] = np.clip(np.rint(remaining[hard_on]), 0, 255).astype(np.uint8)
        if soft_on.any():
            spot = edges.around(alpha_u8 / np.float32(255))
            if spot is not None:
                rem_u8 = np.clip(np.rint(remaining[spot]), 0, 255).astype(np.uint8)
                rem_rgba = np.dstack([rem_u8, np.full(rem_u8.shape[:2], 255, np.uint8)])
                fg_est, bg_est = edges.own_and_behind(rem_rgba, alpha_u8[spot] / np.float32(255))
                s = soft_on[spot]
                f_val = (alpha_u8[spot][s].astype(np.float32) / 255.0)[:, None]
                fg_u8, bg_adj = _project_soft(remaining[spot][s], fg_est[s].astype(np.float32), bg_est[s].astype(np.float32), f_val)
                rgb_u8[spot][s] = fg_u8
                remaining[spot][s] = bg_adj
        transmittance = np.where(alpha_u8 == 255, 0.0, transmittance * (1.0 - alpha_u8.astype(np.float32) / 255.0))
        peeled.append((idx, entry, alpha_u8, rgb_u8, t_before))

    # 4. Fill behind front parts where honest, or leave clear with "hidden, not filled".
    short_side = min(height, width)
    t_live = img[..., 3].astype(np.float32) / 255.0
    built = []
    for idx, entry, alpha_u8, rgb_u8, _ in peeled:
        part_ok = bool(entry['sure'])
        whys = [entry['why']] if entry['why'] else []
        for warn in order_warnings.get(idx, ()):
            part_ok = False
            whys.append(warn)
        t_cur = t_live.copy()
        occluded = (t_cur == 0.0) & (img[..., 3] == 255)
        any_front = (t_cur < 1.0) & (img[..., 3] == 255)
        seen = (alpha_u8 >= 128) if (alpha_u8 >= 128).any() else (alpha_u8 > 0)
        guessed = np.zeros(size, np.float32)
        # For a part of nearly one color (badge, bar, brush stroke), fill whole behind front parts, soft rims included.
        flat_seen = seen & ~any_front
        flat_rgb = None if idx in duplicate_parts or fill == 'none' else _flat_fill(img, flat_seen, any_front)
        if flat_rgb is not None:
            _, flat_hole = _hidden_hole(flat_seen, entry['raw_mask'], any_front, entry['is_rest'])
            if flat_hole.any():
                hard_hole = flat_hole & occluded
                soft_hole = flat_hole & ~occluded
                if hard_hole.any():
                    rgb_u8[hard_hole] = flat_rgb[hard_hole]
                    alpha_u8[hard_hole] = 255
                    guessed[hard_hole] = 1.0
                if soft_hole.any():
                    alpha_u8[soft_hole] = 255
                    front_u8 = np.rint(np.clip(1.0 - t_cur, 0.0, 1.0) * 255.0).astype(np.uint8)
                    handled = np.zeros(size, bool)
                    for owner in built:
                        solo = soft_hole & ~handled & (owner.img[..., 3] > 0) & (owner.img[..., 3] == front_u8)
                        if not solo.any():
                            continue
                        f_col = (owner.img[solo, 3].astype(np.float32) / 255.0)[:, None]
                        g_col = 1.0 - f_col
                        c_flat = flat_rgb[solo].astype(np.float32)
                        p_orig = img[solo, :3].astype(np.float32)
                        f_new = np.clip(np.rint((p_orig - g_col * c_flat) / np.maximum(f_col, 1e-6)), 0.0, 255.0)
                        c_new = np.where(np.abs(f_col * f_new + g_col * c_flat - p_orig) <= SOFT_TOLERANCE, c_flat,
                                         np.clip(np.rint((p_orig - f_col * f_new) / np.maximum(g_col, 1e-6)), 0.0, 255.0))
                        owner.img[solo, :3] = f_new.astype(np.uint8)
                        rgb_u8[solo] = np.clip(np.rint(c_new), 0, 255).astype(np.uint8)
                        guessed[solo] = 1.0
                        handled |= solo
                    rest_soft = soft_hole & ~handled
                    if rest_soft.any():
                        rgb_u8[rest_soft] = flat_rgb[rest_soft]
                        guessed[rest_soft] = 1.0
            true_hole, cut_hole = np.zeros(size, bool), np.zeros(size, bool)
        else:
            true_hole, cut_hole = (np.zeros(size, bool), np.zeros(size, bool)) if idx in duplicate_parts else _hidden_hole(seen, entry['raw_mask'], occluded, entry['is_rest'])
        if cut_hole.any():
            if fill == 'none':
                whys.append('hidden, not filled.')
            else:
                to_fill = np.zeros(size, bool)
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
                        # Only auto-fill true_hole (direct overlap or enclosed); large hull cutouts stay clear.
                        hull_only = cut_hole & ~true_hole
                        max_far = 0.0
                        if hull_only.any() and float(dist[hull_only].max()) / short_side > MAX_HOLE_REACH:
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
                    filled_img, fill_ok, fill_why = _clear_hole(img, to_fill)
                    rgb_u8[to_fill] = filled_img[to_fill, :3]
                    alpha_u8[to_fill] = 255
                    guessed[to_fill] = 1.0
                    if not fill_ok:
                        part_ok = False
                        short_why = _short_clear_why(fill_why)
                        if short_why:
                            whys.append(short_why)
        rgba = np.dstack([rgb_u8, alpha_u8])
        mask = alpha_u8.astype(np.float32) / np.float32(255)
        built.append(Part(entry['name'], rgba, mask, _place_of(mask), part_ok, ' '.join(whys).strip(), guessed))
        t_live = np.where(alpha_u8 == 255, 0.0, t_live * (1.0 - alpha_u8.astype(np.float32) / 255.0))

    # 5. Measure reconstruction with all parts on and assemble overall .ok / .why.
    recon_ok, reasons = _measure_reconstruction(img, built)
    if left:
        reasons.append('Not found: ' + '; '.join(f'{one.name} ({one.why})' for one in left) + '.')
    for one in built:
        if not one.ok and one.why:
            reasons.append(f'{one.name}: {one.why}')
    overall_ok = recon_ok and not left and all(one.ok for one in built)
    overall_why = ' '.join(reasons).strip()
    if overall_why:
        print(f'cg.parts: {overall_why}')
    return Parts(built, size, overall_ok, overall_why, left)
