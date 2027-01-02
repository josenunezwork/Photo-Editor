"""Complete hidden areas of cg.parts layers behind real pixels via Ask's made-picture road."""
import re

import cv2
import numpy as np

from .asked import asked, picture_of
from .part_fill import composite, hidden_hole, measure_reconstruction
from .part_seams import keep_photo_at_seams
from .parts import Part, Parts, _place_of
from .pictures import picture
from .seeing import NoFinder, find
from .told import WrongCall, told

SHEET_SIZE = 2048
MARGIN = 96
GAP = 128
CELL_2X2 = (SHEET_SIZE - 2 * MARGIN - GAP) // 2  # 864
CELL_1X1 = SHEET_SIZE - 2 * MARGIN  # 1856
INNER_PAD = 24
MAX_THINGS_PER_SHEET = 4

BG_RGB = np.array([235, 236, 238], dtype=np.uint8)
MARK_RGB_MINT = np.array([152, 236, 168], dtype=np.uint8)
MARK_RGB_LAVENDER = np.array([208, 168, 238], dtype=np.uint8)

# Trial refusal thresholds (aligned piece back in native photo coordinates).
MAX_SHIFT_PHOTO_PX = 16.0
MAX_SCALE_DRIFT = 0.06
MAX_VISIBLE_LOWPASS_MEAN = 10.0
MAX_VISIBLE_MEAN_L1 = 15.0
MAX_VISIBLE_P95_L1 = 38.0
MIN_SILHOUETTE_RECALL = 0.90
MIN_FILLED_PX = 50
MIN_CORNER_PX = 80
MAX_CORNER_SHARE = 0.12
PERSON_OVERLAP_SHARE = 0.15
PERSON_OVERLAP_MIN_PX = 500
PERSON_OVERLAP_LARGE_SHARE = 0.05

# Half of the widest strip that two neighbouring masks leave between them.
SEAM_REACH = 8
# A thing with more of its seen pixels than this as white as the sheet keeps its white parts.
WHITE_THING_SHARE = 0.03
MAX_SPECK_PX = 24
# A shut-in place is an opening when it is this near to the sheet's ground, and the ground itself is no white.
OPENING_WITHIN = 9.0
WHITEST_GROUND = 242.0
# Closer to the photo than this, a worked-out color still is the photo's.
RECKONED_OFF = 4

AI_LAYER_SUFFIX = ' (part made by AI)'
AI_LAYER_NOTE = 'Part of this layer was completed by AI behind the real pixels.'

# Letter-bounded person and body-part terms (catches underscore/digit names while avoiding "backpack", "handbag", "footwear", "armchair").
_PERSON_WORDS_RE = re.compile(
    r"(?<![A-Za-z])(?:person|people|human|humans|man|men|woman|women|girl|girls|boy|boys|"
    r"child|children|kid|kids|baby|babies|infant|toddler|lady|ladies|gentleman|"
    r"model|models|portrait|selfie|bride|groom|worker|rider|player|dancer|singer|crowd|couple|family|"
    r"shopper|shoppers|customer|customers|runner|runners|"
    r"face|faces|head|heads|hair|hand|hands|finger|fingers|thumb|thumbs|palm|palms|wrist|wrists|"
    r"arm|arms|forearm|forearms|elbow|elbows|shoulder|shoulders|neck|throat|chest|torso|waist|hip|hips|body|bodies|"
    r"leg|legs|thigh|thighs|knee|knees|calf|shin|shins|ankle|ankles|foot|feet|toe|toes|skin|"
    r"eye|eyes|ear|ears|nose|mouth|lip|lips|cheek|cheeks|chin|jaw|jaws|forehead|eyebrow|eyebrows|beard|mustache)"
    r"(?:['’]s)?(?![A-Za-z])",
    re.IGNORECASE,
)


def is_person_name(name):
    """True when a layer name refers to a person or a body part."""
    return bool(isinstance(name, str) and _PERSON_WORDS_RE.search(name))


def _is_rest_part(part):
    return bool(getattr(part, '_is_rest', False)) or part.name.strip().lower() == 'the rest'


def _is_hidden_unfilled(part):
    return 'hidden, not filled' in (part.why or '').lower()


def _detect_person_masks(img):
    """Find any person in `img` on-device via cg.find when a word-finder is present."""
    try:
        found = find(img, 'person')
    except (NoFinder, RuntimeError):
        return []
    return [one.mask >= 0.5 for one in found if (one.mask >= 0.5).any()]


def _overlaps_person(part, person_masks, is_rest=False):
    if not person_masks:
        return False
    vis = part.img[..., 3] > 0
    vis_area = int(vis.sum())
    if vis_area == 0:
        return False
    for pm in person_masks:
        if pm.shape != vis.shape:
            pm = cv2.resize(pm.astype(np.uint8), (vis.shape[1], vis.shape[0]), interpolation=cv2.INTER_NEAREST) > 0
        ov = int((vis & pm).sum())
        if ov == 0:
            continue
        share = ov / vis_area
        if share >= PERSON_OVERLAP_SHARE or (ov >= PERSON_OVERLAP_MIN_PX and share >= PERSON_OVERLAP_LARGE_SHARE):
            return True
        if is_rest:
            pm_area = int(pm.sum())
            person_share = ov / pm_area if pm_area > 0 else 0.0
            if person_share >= PERSON_OVERLAP_SHARE or (ov >= PERSON_OVERLAP_MIN_PX and person_share >= PERSON_OVERLAP_LARGE_SHARE):
                return True
    return False


def _occluded_for(parts_list, idx, photo_shape):
    part = parts_list[idx]
    stored = getattr(part, '_occluded', None)
    if stored is not None and stored.shape == photo_shape:
        return stored.astype(bool)
    occ = np.zeros(photo_shape, dtype=bool)
    for front in parts_list[:idx]:
        occ |= (front.img[..., 3] == 255)
    return occ


def _disc(radius):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1, 2 * radius + 1))


def _closed(mask, radius):
    """Close gaps up to twice `radius` wide, without the picture's edge counting as part of the mask."""
    wide = cv2.copyMakeBorder(mask.astype(np.uint8), radius, radius, radius, radius, cv2.BORDER_CONSTANT, value=0)
    return cv2.morphologyEx(wide, cv2.MORPH_CLOSE, _disc(radius))[radius:-radius, radius:-radius] > 0


def _covered_for(parts_list, idx, photo_shape):
    """Where a front part lies over this piece at all, its soft edge included."""
    stored = getattr(parts_list[idx], '_covered', None)
    if stored is not None and stored.shape == photo_shape:
        return stored.astype(bool)
    covered = _occluded_for(parts_list, idx, photo_shape)
    for front in parts_list[:idx]:
        covered |= front.img[..., 3] > 0
    return covered


def _nearest(mask):
    """For each pixel: how far the nearest pixel of `mask` is, and its row and column."""
    far, label = cv2.distanceTransformWithLabels((~mask).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    ys, xs = np.nonzero(mask)
    at = np.zeros(int(label.max()) + 1, np.int64)
    at[label[ys, xs]] = np.arange(ys.size)
    return far, ys[at[label]], xs[at[label]]


def _color_around(rgb, mask, ys, xs):
    """The mean color of `mask` around the pixel of it that lies nearest to each place, and how far that is."""
    weight = mask.astype(np.float32)
    share = cv2.boxFilter(weight, -1, (9, 9), normalize=False)
    far, ny, nx = _nearest(mask)
    at = ny[ys, xs], nx[ys, xs]
    mean = np.stack([cv2.boxFilter(rgb[..., c].astype(np.float32) * weight, -1, (9, 9), normalize=False)[at] for c in range(3)], axis=-1)
    return mean / share[at][:, None], far[ys, xs]


def _fillable(solid, covered, photo_rgb=None):
    """What may be made: what a front part covers, in full or in part, and of the narrow strip that neither mask took
    the pixels with the piece on one side and the cover on the other. At a corner, where that is not plain,
    not what the photo shows as the open ground beside it.
    Everything else that no front part covers is seen in the photo, and a made pixel would hide it."""
    may = covered & ~solid
    strip = _closed(solid | covered, SEAM_REACH) & ~solid & ~covered
    if not strip.any() or not solid.any() or not covered.any():
        return may
    far_s, sy, sx = _nearest(solid)
    far_c, cy, cx = _nearest(covered)
    strip &= far_c <= 2 * SEAM_REACH
    ys, xs = np.nonzero(strip)
    to_s = np.stack([sy[ys, xs] - ys, sx[ys, xs] - xs], axis=-1).astype(np.float32)
    to_c = np.stack([cy[ys, xs] - ys, cx[ys, xs] - xs], axis=-1).astype(np.float32)
    across = (to_s * to_c).sum(axis=-1) / (np.hypot(*to_s.T) * np.hypot(*to_c.T))
    facing = across <= -0.3
    opened = ~(solid | covered | strip)
    if photo_rgb is not None and opened.any():
        here = photo_rgb[ys, xs].astype(np.float32)
        ground, far_g = _color_around(photo_rgb, opened, ys, xs)
        own, _ = _color_around(photo_rgb, solid, ys, xs)
        facing &= (across <= -0.9) | (far_g > 3 * SEAM_REACH) | (2 * np.linalg.norm(here - ground, axis=-1) >= np.linalg.norm(here - own, axis=-1))
    may[ys[facing], xs[facing]] = True
    # What is then shut in on all sides is the strip's too; what opens to the rest of the photo is not.
    left = ~(solid | covered | may)
    _, cc = cv2.connectedComponents(left.astype(np.uint8), connectivity=4)
    return may | (left & ~np.isin(cc, np.unique(cc[left & ~strip])))


def _pick_marker_color(candidates):
    """Use flat mint green unless a piece itself is close to mint green, then use flat lavender."""
    for _, part, *_ in candidates:
        vis = part.img[..., 3] == 255
        if not vis.any():
            continue
        sample = part.img[vis, :3].astype(np.float32)
        if len(sample) > 4000:
            sample = sample[:: max(1, len(sample) // 4000)]
        med = np.median(sample, axis=0)
        if float(np.linalg.norm(med - MARK_RGB_MINT.astype(np.float32))) < 55.0:
            return MARK_RGB_LAVENDER, 'light lavender'
    return MARK_RGB_MINT, 'light mint-green'


def _crop_and_mark(part, occluded, mark_rgb, fillable=None):
    """Crop `part` with room for its hidden area and mark the occluded region cleanly."""
    h, w = part.img.shape[:2]
    alpha = part.img[..., 3]
    ys, xs = np.nonzero(alpha > 0)
    if not ys.size:
        return None
    px0, py0, px1, py1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
    vw, vh = px1 - px0, py1 - py0
    diag = max(vw, vh)

    seen_hard = (alpha >= 128) if (alpha >= 128).any() else (alpha > 0)
    _, cut_hole = hidden_hole(seen_hard, seen_hard.astype(np.float32), occluded, False)

    # Find occluded pixels adjacent to this piece so padding expands toward occluded sides.
    k_touch = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17))
    touch_zone = cv2.dilate((alpha > 0).astype(np.uint8), k_touch) > 0
    n_cc, cc = cv2.connectedComponents(occluded.astype(np.uint8), connectivity=8)
    touching_labels = set(int(v) for v in np.unique(cc[touch_zone & (cc > 0)]))
    touching_occ = np.isin(cc, list(touching_labels)) if touching_labels else np.zeros_like(occluded)

    base_pad = max(48, min(140, int(round(0.14 * diag))))
    max_side_expand = max(64, int(round(0.45 * diag)))
    pad_l = pad_r = pad_t = pad_b = base_pad
    ml = mr = mt = mb = max(12, int(round(0.05 * diag)))

    if touching_occ.any():
        # Check occluded band just outside each side of the visible bbox.
        band = max(16, int(round(0.08 * diag)))
        if touching_occ[max(0, py0 - band):min(h, py1 + band), max(0, px0 - max_side_expand):px0].any():
            oy, ox = np.nonzero(touching_occ[max(0, py0 - band):min(h, py1 + band), max(0, px0 - max_side_expand):px0])
            reach_l = min(max_side_expand, int(px0 - (max(0, px0 - max_side_expand) + ox.min())))
            ml = max(ml, min(reach_l, int(round(0.35 * diag))))
            pad_l = max(pad_l, ml + base_pad)
        if touching_occ[max(0, py0 - band):min(h, py1 + band), px1:min(w, px1 + max_side_expand)].any():
            oy, ox = np.nonzero(touching_occ[max(0, py0 - band):min(h, py1 + band), px1:min(w, px1 + max_side_expand)])
            reach_r = min(max_side_expand, int(ox.max()) + 1)
            mr = max(mr, min(reach_r, int(round(0.35 * diag))))
            pad_r = max(pad_r, mr + base_pad)
        if touching_occ[max(0, py0 - max_side_expand):py0, max(0, px0 - band):min(w, px1 + band)].any():
            oy, ox = np.nonzero(touching_occ[max(0, py0 - max_side_expand):py0, max(0, px0 - band):min(w, px1 + band)])
            reach_t = min(max_side_expand, int(py0 - (max(0, py0 - max_side_expand) + oy.min())))
            mt = max(mt, min(reach_t, int(round(0.35 * diag))))
            pad_t = max(pad_t, mt + base_pad)
        if touching_occ[py1:min(h, py1 + max_side_expand), max(0, px0 - band):min(w, px1 + band)].any():
            oy, ox = np.nonzero(touching_occ[py1:min(h, py1 + max_side_expand), max(0, px0 - band):min(w, px1 + band)])
            reach_b = min(max_side_expand, int(oy.max()) + 1)
            mb = max(mb, min(reach_b, int(round(0.35 * diag))))
            pad_b = max(pad_b, mb + base_pad)

    cx0, cy0 = max(0, px0 - pad_l), max(0, py0 - pad_t)
    cx1, cy1 = min(w, px1 + pad_r), min(h, py1 + pad_b)
    cw, ch = cx1 - cx0, cy1 - cy0

    crop_rgba = part.img[cy0:cy1, cx0:cx1].copy()
    crop_occ = occluded[cy0:cy1, cx0:cx1]
    crop_fillable = (crop_occ if fillable is None else fillable[cy0:cy1, cx0:cx1]) & (crop_rgba[..., 3] < 255)
    crop_hole = cut_hole[cy0:cy1, cx0:cx1]
    crop_vis = crop_rgba[..., 3] > 0

    vx0, vy0 = px0 - cx0, py0 - cy0
    vx1, vy1 = px1 - cx0, py1 - cy0
    box_mask = np.zeros((ch, cw), dtype=bool)
    box_mask[max(0, vy0 - mt):min(ch, vy1 + mb), max(0, vx0 - ml):min(cw, vx1 + mr)] = True

    max_reach = float(max(ml, mt, mr, mb, 120))
    dist = cv2.distanceTransform((~crop_vis).astype(np.uint8), cv2.DIST_L2, 5)
    near_vis = dist <= max_reach
    mark_mask = ((crop_occ & box_mask & near_vis) | crop_hole) & ~crop_vis

    n_m, m_cc, m_stats, _ = cv2.connectedComponentsWithStats(mark_mask.astype(np.uint8), connectivity=8)
    clean_mark = np.zeros_like(mark_mask)
    for k in range(1, n_m):
        if m_stats[k, cv2.CC_STAT_AREA] >= 250:
            clean_mark |= (m_cc == k)
    clean_mark |= (crop_hole & ~crop_vis)

    canvas = np.full((ch, cw, 3), BG_RGB, dtype=np.uint8)
    canvas[clean_mark] = mark_rgb
    a_f = crop_rgba[..., 3:4].astype(np.float32) / 255.0
    comp = crop_rgba[..., :3].astype(np.float32) * a_f + canvas.astype(np.float32) * (1.0 - a_f)
    canvas = np.clip(np.rint(comp), 0, 255).astype(np.uint8)
    # The strip between the marker and the solid pixels is asked for too: left light, it reads as a gap that is meant.
    near_mark = cv2.dilate(clean_mark.astype(np.uint8), _disc(2 * SEAM_REACH)) > 0
    canvas[crop_fillable & near_mark] = mark_rgb

    return {
        'crop_box': (cx0, cy0, cx1, cy1),
        'crop_rgba': crop_rgba,
        'crop_occ': crop_occ,
        'crop_fillable': crop_fillable,
        'clean_mark': clean_mark,
        'canvas': canvas,
    }


def build_completion_sheet(candidates, mark_rgb=None, mark_name=None):
    """Pack 1 to 4 occluded non-rest pieces onto one 2K (2048x2048) RGBA sheet with plain gaps."""
    if mark_rgb is None or mark_name is None:
        mark_rgb, mark_name = _pick_marker_color(candidates)
    use_single = len(candidates) == 1
    cell = CELL_1X1 if use_single else CELL_2X2
    sheet_rgb = np.full((SHEET_SIZE, SHEET_SIZE, 3), BG_RGB, dtype=np.uint8)
    placements = []

    for slot, (part_idx, part, occluded, fillable) in enumerate(candidates[:MAX_THINGS_PER_SHEET]):
        crop = _crop_and_mark(part, occluded, mark_rgb, fillable)
        if crop is None:
            continue
        if use_single:
            cell_x0, cell_y0 = MARGIN, MARGIN
        else:
            r, c = divmod(slot, 2)
            cell_x0 = MARGIN + c * (cell + GAP)
            cell_y0 = MARGIN + r * (cell + GAP)

        ch, cw = crop['canvas'].shape[:2]
        inner = cell - 2 * INNER_PAD
        scale = min(inner / cw, inner / ch)
        tw = max(1, int(round(cw * scale)))
        th = max(1, int(round(ch * scale)))
        ox = cell_x0 + (cell - tw) // 2
        oy = cell_y0 + (cell - th) // 2
        interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_LANCZOS4
        sheet_rgb[oy:oy + th, ox:ox + tw] = cv2.resize(crop['canvas'], (tw, th), interpolation=interp)

        placements.append({
            'part_idx': part_idx,
            'name': part.name[:200],
            'crop_box': crop['crop_box'],
            'cell_box': (cell_x0, cell_y0, cell_x0 + cell, cell_y0 + cell),
            'placed_box': (ox, oy, ox + tw, oy + th),
            'sheet_scale': float(scale),
            'crop_rgba': crop['crop_rgba'],
            'crop_occ': crop['crop_occ'],
            'crop_fillable': crop['crop_fillable'],
            'clean_mark': crop['clean_mark'],
        })

    sheet_rgba = np.dstack([sheet_rgb, np.full((SHEET_SIZE, SHEET_SIZE), 255, dtype=np.uint8)])
    if use_single:
        names_desc = f'the object ({placements[0]["name"]})' if placements else 'the object'
    else:
        slots = ('top-left', 'top-right', 'bottom-left', 'bottom-right')
        names_desc = '; '.join(f'{slots[i]}: {p["name"]}' for i, p in enumerate(placements))
    prompt = (
        f'Complete the missing parts of {names_desc} on this plain light-gray studio sheet. '
        f'The flat {mark_name} region next to each object marks where it was hidden behind another object. '
        f'Replace every {mark_name} region with the natural missing continuation of that object (or plain light-gray background outside its silhouette). '
        'Keep every visible pixel of every object in its exact position, scale, shape, color, texture, lettering and lighting. '
        'Do not move, resize, rotate or redraw any visible area, and keep wide plain light-gray margins and gaps between cells.'
    )
    return sheet_rgba, placements, prompt


def _ground_prompt(front_names):
    listed = ', '.join(name[:200] for name in front_names[:8]) if front_names else 'the foreground objects'
    return (
        f'Remove {listed} and their cast shadows from this photo, filling the hidden background behind them so the room, '
        'surfaces, patterns and lighting continue naturally. Keep all already-visible background areas in their exact position, '
        'scale, perspective, color and lighting. Return the whole photo with the same framing and no border.'
    )


def _align_crop(orig_rgba, orig_vis, gen_quad, nom_sx, nom_sy, nom_tx, nom_ty, occ_exclude=None):
    """Coarse-to-fine alignment of a generated tile onto native-resolution visible pixels."""
    ch, cw = orig_rgba.shape[:2]
    vis_erode = cv2.erode(orig_vis.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
    if int(vis_erode.sum()) < 200:
        vis_erode = cv2.erode(orig_vis.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    if int(vis_erode.sum()) < 64:
        vis_erode = orig_vis

    # Include a narrow non-occluded outer background collar so flat-color objects stay silhouette-locked.
    align_mask = vis_erode
    if occ_exclude is not None:
        orig_any = orig_rgba[..., 3] > 0
        outer = (cv2.dilate(orig_any.astype(np.uint8), np.ones((21, 21), np.uint8)) > 0) & ~orig_any
        near_occ = cv2.dilate(occ_exclude.astype(np.uint8), np.ones((15, 15), np.uint8)) > 0
        collar = outer & ~near_occ
        if int(collar.sum()) >= 32:
            align_mask = vis_erode | collar

    # Cap working alignment grid so both real 2K sheets and small unit tests align in milliseconds.
    align_max = 320.0
    quad_h, quad_w = gen_quad.shape[:2]
    work_scale = min(1.0, align_max / max(quad_h, quad_w))
    work_w = max(16, int(round(quad_w * work_scale)))
    work_h = max(16, int(round(quad_h * work_scale)))
    work_quad = gen_quad if work_scale >= 1.0 else cv2.resize(gen_quad, (work_w, work_h), interpolation=cv2.INTER_AREA)

    w_sx = nom_sx * (work_w / quad_w)
    w_sy = nom_sy * (work_h / quad_h)
    w_tx = nom_tx * (work_w / quad_w)
    w_ty = nom_ty * (work_h / quad_h)

    ref_w = max(16, int(round(cw * w_sx)))
    ref_h = max(16, int(round(ch * w_sy)))
    bg_f = BG_RGB.astype(np.float32)
    a_f = orig_rgba[..., 3:4].astype(np.float32) / 255.0
    orig_on_bg = np.clip(orig_rgba[..., :3].astype(np.float32) * a_f + bg_f[None, None, :] * (1.0 - a_f), 0, 255).astype(np.uint8)
    ref_rgb = cv2.resize(orig_on_bg, (ref_w, ref_h), interpolation=cv2.INTER_AREA)
    ref_mask = cv2.resize(align_mask.astype(np.uint8) * 255, (ref_w, ref_h), interpolation=cv2.INTER_NEAREST) > 127
    if not ref_mask.any():
        ref_mask = np.ones((ref_h, ref_w), dtype=bool)

    work_f = work_quad.astype(np.float32)
    ref_vis_ys, ref_vis_xs = np.nonzero(ref_mask)
    ref_vis_vals = ref_rgb[ref_vis_ys, ref_vis_xs].astype(np.float32)

    def eval_warp(rsx, rsy, tx, ty):
        mat = np.array([[rsx, 0.0, tx], [0.0, rsy, ty]], dtype=np.float32)
        warped = cv2.warpAffine(work_f, mat, (ref_w, ref_h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
        diff = warped[ref_vis_ys, ref_vis_xs] - ref_vis_vals
        return float(np.mean(diff * diff))

    # Start from exact nominal placement so flat-color regions never drift on equal-MSE ties.
    nom_mse = eval_warp(1.0, 1.0, w_tx, w_ty)
    best_mse = nom_mse
    best_params = (1.0, 1.0, float(w_tx), float(w_ty))

    # Only run broad template search when nominal placement has noticeable error (> 4.0 MSE).
    if nom_mse > 4.0:
        rys, rxs = np.nonzero(ref_mask)
        rx0, ry0, rx1, ry1 = int(rxs.min()), int(rys.min()), int(rxs.max()) + 1, int(rys.max()) + 1
        tmpl_rgb = ref_rgb[ry0:ry1, rx0:rx1]
        tmpl_mask = ref_mask[ry0:ry1, rx0:rx1].astype(np.uint8) * 255

        for rel_s in np.linspace(0.90, 1.10, 21):
            tw = max(4, int(round((rx1 - rx0) * rel_s)))
            th = max(4, int(round((ry1 - ry0) * rel_s)))
            if tw >= work_w - 1 or th >= work_h - 1:
                continue
            t_img = cv2.resize(tmpl_rgb, (tw, th), interpolation=cv2.INTER_AREA)
            t_msk = cv2.resize(tmpl_mask, (tw, th), interpolation=cv2.INTER_NEAREST)
            mask_count = float((t_msk > 0).sum())
            if mask_count < 8:
                continue
            res = cv2.matchTemplate(work_quad, t_img, cv2.TM_SQDIFF, mask=cv2.cvtColor(t_msk, cv2.COLOR_GRAY2BGR))
            _, _, min_loc, _ = cv2.minMaxLoc(res)
            tx_w = min_loc[0] - rx0 * rel_s
            ty_w = min_loc[1] - ry0 * rel_s
            cand_mse = eval_warp(float(rel_s), float(rel_s), float(tx_w), float(ty_w))
            if cand_mse < best_mse - 0.5:
                best_mse = cand_mse
                best_params = (float(rel_s), float(rel_s), float(tx_w), float(ty_w))

    rel_sx, rel_sy, tx_w, ty_w = best_params
    for step_t, step_s in ((1.0, 0.005), (0.3, 0.002), (0.08, 0.0005)):
        for _ in range(12):
            improved = False
            for d_sx, d_sy, d_tx, d_ty in (
                (step_s, 0.0, 0.0, 0.0), (-step_s, 0.0, 0.0, 0.0),
                (0.0, step_s, 0.0, 0.0), (0.0, -step_s, 0.0, 0.0),
                (step_s, step_s, 0.0, 0.0), (-step_s, -step_s, 0.0, 0.0),
                (0.0, 0.0, step_t, 0.0), (0.0, 0.0, -step_t, 0.0),
                (0.0, 0.0, 0.0, step_t), (0.0, 0.0, 0.0, -step_t),
            ):
                cand = eval_warp(rel_sx + d_sx, rel_sy + d_sy, tx_w + d_tx, ty_w + d_ty)
                if cand < best_mse - 1e-3:
                    best_mse = cand
                    rel_sx += d_sx
                    rel_sy += d_sy
                    tx_w += d_tx
                    ty_w += d_ty
                    improved = True
            if not improved:
                break

    # Map refined alignment back to full gen_quad coordinates.
    inv_x = quad_w / work_w
    inv_y = quad_h / work_h
    actual_sx = (ref_w / cw) * rel_sx * inv_x
    actual_sy = (ref_h / ch) * rel_sy * inv_y
    tx_q = tx_w * inv_x
    ty_q = ty_w * inv_y

    vys, vxs = np.nonzero(orig_vis)
    vis_cx_c = float(vxs.mean()) if vxs.size else cw * 0.5
    vis_cy_c = float(vys.mean()) if vys.size else ch * 0.5
    shift_photo_x = ((tx_q + vis_cx_c * actual_sx) - (nom_tx + vis_cx_c * nom_sx)) / max(nom_sx, 1e-6)
    shift_photo_y = ((ty_q + vis_cy_c * actual_sy) - (nom_ty + vis_cy_c * nom_sy)) / max(nom_sy, 1e-6)
    scale_ratio_x = actual_sx / max(nom_sx, 1e-6)
    scale_ratio_y = actual_sy / max(nom_sy, 1e-6)

    map_x = np.broadcast_to((np.arange(cw, dtype=np.float32)[None, :] * actual_sx + tx_q), (ch, cw)).copy()
    map_y = np.broadcast_to((np.arange(ch, dtype=np.float32)[:, None] * actual_sy + ty_q), (ch, cw)).copy()
    aligned_gen = cv2.remap(gen_quad, map_x, map_y, interpolation=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE)

    lp_w = max(16, int(round(cw * nom_sx)))
    lp_h = max(16, int(round(ch * nom_sy)))
    orig_lp = cv2.resize(cv2.resize(orig_on_bg, (lp_w, lp_h), interpolation=cv2.INTER_AREA), (cw, ch), interpolation=cv2.INTER_LANCZOS4)
    return {
        'aligned_gen': aligned_gen,
        'orig_lp': orig_lp,
        'vis_erode': vis_erode,
        'shift_photo': (float(shift_photo_x), float(shift_photo_y)),
        'scale_ratio': (float(scale_ratio_x), float(scale_ratio_y)),
    }


def _clean_fill_seam_ringing(fill_rgb, orig_rgb, vis_clean, fill_bin, orig_any):
    """Remove 1-3 px occluder color bleed echoed onto the made side directly against the old border."""
    seam_strip = fill_bin & ~orig_any & (cv2.dilate(orig_any.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0)
    if not seam_strip.any():
        return fill_rgb
    fill_inner = fill_bin & ~orig_any & ~seam_strip
    if int(fill_inner.sum()) < 20:
        return fill_rgb
    k = 13
    inner_w = fill_inner.astype(np.float32)
    inner_den = cv2.GaussianBlur(inner_w, (k, k), 0)
    inner_loc = np.stack([
        cv2.GaussianBlur(fill_rgb[..., c] * inner_w, (k, k), 0) / np.maximum(1e-4, inner_den)
        for c in range(3)
    ], axis=-1)

    vis_w = vis_clean.astype(np.float32)
    vis_den = cv2.GaussianBlur(vis_w, (k, k), 0)
    vis_loc = np.stack([
        cv2.GaussianBlur(orig_rgb[..., c].astype(np.float32) * vis_w, (k, k), 0) / np.maximum(1e-4, vis_den)
        for c in range(3)
    ], axis=-1)

    ys, xs = np.nonzero(seam_strip & (inner_den > 0.05))
    if not ys.size:
        return fill_rgb
    cur = fill_rgb[ys, xs]
    a = inner_loc[ys, xs]
    b = np.where((vis_den[ys, xs] > 0.05)[:, None], vis_loc[ys, xs], a)
    # Distance from current pixel to the clean segment [a, b] between inner fill and clean real interior.
    ab = b - a
    ab_len2 = np.sum(ab * ab, axis=-1, keepdims=True)
    t = np.where(ab_len2 > 1.0, np.clip(np.sum((cur - a) * ab, axis=-1, keepdims=True) / np.maximum(ab_len2, 1.0), 0.0, 1.0), 0.0)
    proj = a + t * ab
    off = np.linalg.norm(cur - proj, axis=-1)
    # Clean pixels that stick out orthogonally from [a, b] (e.g. echoed red scarf) while preserving natural brightness transitions.
    dirty = off > 14.0
    if dirty.any():
        out = fill_rgb.copy()
        w_blend = np.clip((off[dirty] - 14.0) / 16.0, 0.0, 1.0)[:, None]
        out[ys[dirty], xs[dirty]] = cur[dirty] * (1.0 - w_blend) + proj[dirty] * w_blend
        return out
    return fill_rgb


def _match_grain_and_sharpness(fill_rgb, orig_rgb, vis_clean, fill_alpha, orig_vis):
    """Match sharpness and fine grain of the made side to the real side. Never touches real solid pixels."""
    made_mask = (fill_alpha > 0.25) & ~orig_vis
    fill_core = (cv2.erode(((fill_alpha > 0.5) & ~orig_vis).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0)
    if int(vis_clean.sum()) < 64 or int(fill_core.sum()) < 64:
        return fill_rgb

    out = fill_rgb.astype(np.float32).copy()
    real_f = orig_rgb.astype(np.float32)

    def _luma(arr):
        return 0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]

    y_real = _luma(real_f)
    y_fill = _luma(out)

    # Calm texture pixels (exclude strong structural edges so surface grain/texture is measured cleanly).
    grad_r = np.hypot(cv2.Sobel(y_real, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(y_real, cv2.CV_32F, 0, 1, ksize=3))
    grad_f = np.hypot(cv2.Sobel(y_fill, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(y_fill, cv2.CV_32F, 0, 1, ksize=3))
    calm_r = vis_clean & (grad_r <= float(np.percentile(grad_r[vis_clean], 75)) + 1e-3)
    calm_f = fill_core & (grad_f <= float(np.percentile(grad_f[fill_core], 75)) + 1e-3)
    if int(calm_r.sum()) < 32 or int(calm_f.sum()) < 32:
        calm_r, calm_f = vis_clean, fill_core

    # Multi-scale band decomposition: hp1 (fine grain ~1px), hp2 (mid-high texture ~1-2.5px).
    b1_r = cv2.GaussianBlur(y_real, (0, 0), 1.0)
    b2_r = cv2.GaussianBlur(y_real, (0, 0), 2.5)
    real_s1 = float(1.4826 * np.median(np.abs((y_real - b1_r)[calm_r])))
    real_s2 = float(1.4826 * np.median(np.abs((b1_r - b2_r)[calm_r])))

    b1_f = cv2.GaussianBlur(y_fill, (0, 0), 1.0)
    b2_f = cv2.GaussianBlur(y_fill, (0, 0), 2.5)
    fill_s2 = float(1.4826 * np.median(np.abs((b1_f - b2_f)[calm_f])))

    # Smooth interior weight so sharpening/grain fades gently near the outer alpha edge without halos.
    outer_dist = cv2.distanceTransform((fill_alpha > 0.25).astype(np.uint8), cv2.DIST_L2, 5)
    # Keep full weight right up to the seam against orig_vis, fade only at outer edge against transparent bg.
    near_real = cv2.dilate(orig_vis.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
    edge_w = np.where(near_real, 1.0, np.clip(outer_dist / 4.0, 0.0, 1.0)) * np.clip(fill_alpha, 0.0, 1.0)
    edge_w = np.where(orig_vis, 0.0, edge_w)

    # 1. Gentle clamped sharpness boost on the made side when softer than real (both mid-high energy and fine/mid sharpness ratio).
    b06_r = cv2.GaussianBlur(y_real, (0, 0), 0.75)
    b06_f = cv2.GaussianBlur(y_fill, (0, 0), 0.75)
    real_s06 = float(1.4826 * np.median(np.abs((y_real - b06_r)[calm_r])))
    fill_s06 = float(1.4826 * np.median(np.abs((y_fill - b06_f)[calm_f])))
    fill_s1_init = float(1.4826 * np.median(np.abs((y_fill - b1_f)[calm_f])))
    real_ratio = real_s06 / max(real_s1, 0.2)
    fill_ratio = fill_s06 / max(fill_s1_init, 0.2)
    if real_ratio > fill_ratio * 1.08 and real_s06 > 0.2 and fill_s06 < real_s06 * 0.95 and fill_s1_init < real_s1 * 1.05:
        gain06 = min(1.4, (real_ratio / max(fill_ratio, 0.15) - 1.0) * 1.6)
        hp06_rgb = out - cv2.GaussianBlur(out, (0, 0), 0.75)
        out = np.clip(out + np.clip(gain06 * hp06_rgb, -14.0, 14.0) * edge_w[..., None], 0.0, 255.0)
    if real_s2 > fill_s2 * 1.12 and real_s2 > 0.6:
        gain2 = min(1.5, (real_s2 / max(fill_s2, 0.35)) - 1.0) * 0.65
        hp2_rgb = cv2.GaussianBlur(out, (0, 0), 1.0) - cv2.GaussianBlur(out, (0, 0), 2.5)
        out = np.clip(out + np.clip(gain2 * hp2_rgb, -14.0, 14.0) * edge_w[..., None], 0.0, 255.0)

    # 2. Transfer real high-pass fine grain/micro-texture from the real object onto the made side.
    y_after = _luma(out)
    b1_a = cv2.GaussianBlur(y_after, (0, 0), 1.0)
    cur_s1 = float(1.4826 * np.median(np.abs((y_after - b1_a)[calm_f])))
    if real_s1 > cur_s1 * 1.10 and real_s1 > 0.45:
        deficit = float(np.sqrt(max(0.0, real_s1 * real_s1 - cur_s1 * cur_s1)))
        real_hp_rgb = real_f - cv2.GaussianBlur(real_f, (0, 0), 1.1)
        ch, cw = out.shape[:2]
        grain_layer = np.zeros((ch, cw, 3), dtype=np.float32)

        # Try extracting real high-pass texture patches from calm interior regions of the same object.
        patch_size = 24 if min(ch, cw) >= 48 else 12
        stride = max(4, patch_size // 2)
        patches = []
        patch_lumas = []
        for py in range(0, ch - patch_size + 1, stride):
            for px in range(0, cw - patch_size + 1, stride):
                if calm_r[py:py + patch_size, px:px + patch_size].mean() >= 0.85:
                    p = real_hp_rgb[py:py + patch_size, px:px + patch_size]
                    p = p - p.mean(axis=(0, 1), keepdims=True)
                    patches.append(p)
                    patch_lumas.append(float(y_real[py:py + patch_size, px:px + patch_size].mean()))
            if len(patches) >= 120:
                break

        rng = np.random.default_rng(17)
        if len(patches) >= 2:
            patches_arr = np.stack(patches, axis=0)
            lumas_arr = np.array(patch_lumas, dtype=np.float32)
            win_1d = np.sin(np.pi * (np.arange(patch_size, dtype=np.float32) + 0.5) / patch_size)
            win = np.outer(win_1d, win_1d)
            acc = np.zeros((ch, cw, 3), dtype=np.float32)
            w_acc = np.zeros((ch, cw), dtype=np.float32)
            step = patch_size // 2
            ys_m, xs_m = np.nonzero(made_mask)
            my0, my1 = max(0, int(ys_m.min()) - step), min(ch, int(ys_m.max()) + 1)
            mx0, mx1 = max(0, int(xs_m.min()) - step), min(cw, int(xs_m.max()) + 1)
            for ty in range(my0, my1, step):
                for tx in range(mx0, mx1, step):
                    ey, ex = min(ch, ty + patch_size), min(cw, tx + patch_size)
                    ph, pw = ey - ty, ex - tx
                    if ph < 4 or pw < 4 or not made_mask[ty:ey, tx:ex].any():
                        continue
                    local_y = float(y_after[ty:ey, tx:ex].mean())
                    order = np.argsort(np.abs(lumas_arr - local_y))
                    pick = int(order[int(rng.integers(0, min(6, len(order))))])
                    p = patches_arr[pick, :ph, :pw]
                    if rng.integers(0, 2):
                        p = p[:, ::-1]
                    if rng.integers(0, 2):
                        p = p[::-1, :]
                    w_sub = win[:ph, :pw]
                    acc[ty:ey, tx:ex] += p * w_sub[..., None]
                    w_acc[ty:ey, tx:ex] += w_sub * w_sub
            valid = w_acc > 1e-6
            grain_layer[valid] = acc[valid] / np.sqrt(w_acc[valid, None])
            # Normalize grain_layer energy to match the exact fine-frequency deficit.
            g_y = _luma(grain_layer)
            g_s1 = float(1.4826 * np.median(np.abs(g_y[calm_f])))
            if g_s1 > 1e-3:
                scale_g = min(2.0, deficit / g_s1)
                grain_layer = np.clip(grain_layer * scale_g, -16.0, 16.0)
        else:
            # Fallback for tiny synthetic shapes: sample from the real pixel high-pass distribution directly.
            vals = real_hp_rgb[calm_r]
            idx = rng.integers(0, len(vals), size=(ch, cw))
            grain_layer = vals[idx]
            g_y = _luma(grain_layer)
            g_s1 = float(1.4826 * np.median(np.abs(g_y[calm_f])))
            if g_s1 > 1e-3:
                grain_layer = np.clip(grain_layer * min(2.0, deficit / g_s1), -16.0, 16.0)

        out = np.clip(out + grain_layer * edge_w[..., None], 0.0, 255.0)

    return out


def _clean_soft_border_rim(orig_rgba, orig_vis, fill_rgb, fill_alpha, allowed_rim=None):
    """Clean occluder-contaminated soft rim pixels (0 < alpha < 255) on the old occluded border.
    Solid real pixels (alpha == 255) and clean non-occluded outer edges are NEVER modified."""
    alpha_u8 = orig_rgba[..., 3]
    near_fill = cv2.dilate((fill_alpha > 0.5).astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
    border_soft = (alpha_u8 > 0) & (alpha_u8 < 255) & near_fill
    if allowed_rim is not None:
        border_soft &= allowed_rim
    if not border_soft.any():
        return orig_rgba[..., :3].astype(np.float32), alpha_u8.astype(np.float32) / 255.0

    # Sample clean real interior color (eroded well clear of the 1-2px occluded border).
    vis_clean = cv2.erode(orig_vis.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    if int(vis_clean.sum()) < 20:
        vis_clean = cv2.erode(orig_vis.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    if not vis_clean.any():
        vis_clean = orig_vis
    k = 15
    vw = vis_clean.astype(np.float32)
    vden = cv2.GaussianBlur(vw, (k, k), 0)
    real_loc = np.stack([
        cv2.GaussianBlur(orig_rgba[..., c].astype(np.float32) * vw, (k, k), 0) / np.maximum(1e-4, vden)
        for c in range(3)
    ], axis=-1)

    rgb_work = orig_rgba[..., :3].astype(np.float32).copy()
    a_work = alpha_u8.astype(np.float32) / 255.0

    ys, xs = np.nonzero(border_soft)
    cur = rgb_work[ys, xs]
    a_r = a_work[ys, xs]
    f_col = fill_rgb[ys, xs]
    r_col = np.where((vden[ys, xs] > 0.02)[:, None], real_loc[ys, xs], f_col)

    # Distance of each soft rim pixel to the clean segment [r_col, f_col].
    seg = f_col - r_col
    seg_len2 = np.sum(seg * seg, axis=-1, keepdims=True)
    t = np.where(seg_len2 > 1.0, np.clip(np.sum((cur - r_col) * seg, axis=-1, keepdims=True) / np.maximum(seg_len2, 1.0), 0.0, 1.0), 0.0)
    proj = r_col + t * seg
    off = np.linalg.norm(cur - proj, axis=-1)

    # Replace contaminated or interior-seam soft rim pixels with clean real-to-fill blend (never touches alpha==255).
    covered_seam = fill_alpha[ys, xs] >= 0.8
    clean_rgb = r_col * a_r[:, None] + f_col * (1.0 - a_r[:, None])
    contaminated = covered_seam | (off > 6.0)
    if contaminated.any():
        cy, cx = ys[contaminated], xs[contaminated]
        w_fix = np.where(covered_seam[contaminated], 1.0, np.clip((off[contaminated] - 6.0) / 10.0, 0.0, 1.0))[:, None]
        rgb_work[cy, cx] = cur[contaminated] * (1.0 - w_fix) + clean_rgb[contaminated] * w_fix
    return rgb_work, a_work


def _reckoned(rgba, covered, photo):
    """Seen pixels of a piece whose color cg.parts worked out beneath a front part's soft edge, where the photo shows another."""
    if covered is None or photo is None:
        return np.zeros(rgba.shape[:2], bool)
    return covered & (rgba[..., 3] > 0) & (np.abs(rgba[..., :3].astype(np.int16) - photo[..., :3]).max(axis=-1) > RECKONED_OFF)


def _mend_reckoned(out_rgba, reckoned):
    """Carry the colors on both sides over the thin line of worked-out pixels along the old border."""
    line = reckoned & (out_rgba[..., 3] == 255)
    x, y, wide, high = cv2.boundingRect(line.astype(np.uint8))
    if not wide:
        return out_rgba
    spot = np.s_[max(0, y - 8):y + high + 8, max(0, x - 8):x + wide + 8]
    line, rgb, whole = line[spot], out_rgba[spot][..., :3].copy(), out_rgba[spot][..., 3] == 255
    known = whole & ~line
    if not known.any():
        return out_rgba
    _, ys, xs = _nearest(known)
    rgb[~known] = rgb[ys[~known], xs[~known]]
    mended = cv2.inpaint(rgb, line.astype(np.uint8), 3, cv2.INPAINT_TELEA)
    out = out_rgba.copy()
    out[spot][line, :3] = mended[line]
    return out


def _detect_neighbour_corner(orig_vis, orig_any, occ_crop, bg_l2, fg_thresh):
    """Detect a small protruding corner in the real mask that the model treated as plain background.
    Returns pixel count if present (told honestly, never hidden/erased)."""
    vis_area = int(orig_vis.sum())
    if vis_area < 200:
        return 0
    near_border = (cv2.dilate(occ_crop.astype(np.uint8), np.ones((25, 25), np.uint8)) > 0) | (
        cv2.dilate((~orig_any).astype(np.uint8), np.ones((15, 15), np.uint8)) > 0
    )
    protruding = orig_vis & (bg_l2 <= fg_thresh * 0.95) & near_border
    protruding = cv2.morphologyEx(protruding.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0
    if not protruding.any():
        return 0
    n_cc, _, stats, _ = cv2.connectedComponentsWithStats(protruding.astype(np.uint8), connectivity=8)
    total = 0
    for k in range(1, n_cc):
        area = int(stats[k, cv2.CC_STAT_AREA])
        if MIN_CORNER_PX <= area <= int(MAX_CORNER_SHARE * vis_area):
            total += area
    return total


def _is_paper(gen_f, gen_bg_rgb, fg_thresh, real_rgb, empty):
    """The sheet's empty ground in the made picture: what hangs together with its outer margin or with `empty`, where
    the photo shows that the thing is not. It often comes back whiter than it went out, so white counts too, unless
    the thing itself is white in places. Shut in by the thing, only the sheet's own gray is an opening: white is a tag."""
    off = gen_f - gen_bg_rgb
    paper = (np.linalg.norm(off, axis=-1) <= fg_thresh) & (np.abs(off).max(axis=-1) <= fg_thresh * 0.75)
    ground = float(gen_bg_rgb.min())
    white = lambda rgb: (rgb.min(axis=-1) >= ground - 4.0) & (rgb.max(axis=-1) - rgb.min(axis=-1) <= 12.0)
    margin = np.zeros(paper.shape, bool)
    margin[[0, -1]] = margin[:, [0, -1]] = True
    start = paper & (margin | empty)
    if real_rgb.size and float(white(real_rgb).mean()) < WHITE_THING_SHARE:
        paper |= white(gen_f)
    n_cc, cc, stats, _ = cv2.connectedComponentsWithStats(paper.astype(np.uint8), connectivity=4)
    is_empty = np.isin(np.arange(n_cc), np.unique(cc[start]))
    if ground <= WHITEST_GROUND:
        for k in np.flatnonzero(~is_empty & (stats[:, cv2.CC_STAT_AREA] > MAX_SPECK_PX)):
            x, y, wide, high = stats[k, :4]
            one = np.s_[y:y + high, x:x + wide]
            is_empty[k] = np.abs(np.median(gen_f[one][cc[one] == k], axis=0) - gen_bg_rgb).max() <= OPENING_WITHIN
    return paper & is_empty[cc]


def _made_matte(aligned_gen, paper, solid, fillable):
    """How much of each fillable pixel the made thing takes, and its own color there, free of the paper behind it."""
    made = ~paper & fillable
    # Single specks the color of the paper inside the thing are no holes.
    n_cc, cc, stats, _ = cv2.connectedComponentsWithStats((~(made | solid)).astype(np.uint8), connectivity=4)
    specks = np.flatnonzero(stats[:, cv2.CC_STAT_AREA] <= MAX_SPECK_PX)
    made |= np.isin(cc, specks[specks > 0]) & fillable
    slits = _closed(made | solid, 2) & fillable & ~made & (cv2.dilate(solid.astype(np.uint8), _disc(3)) > 0)
    made |= slits
    _, cc = cv2.connectedComponents((made | solid).astype(np.uint8), connectivity=8)
    made &= np.isin(cc, np.unique(cc[solid]))
    # One pixel in from the paper, softened: the outermost one always holds some of it.
    thing = made | solid
    inner = cv2.erode(thing.astype(np.uint8), np.ones((3, 3), np.uint8), borderType=cv2.BORDER_REPLICATE) > 0
    soft = cv2.GaussianBlur(inner.astype(np.float32), (3, 3), 0.8)
    near_solid = cv2.dilate(solid.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    alpha = np.where(inner | (made & near_solid), 1.0, soft).astype(np.float32)
    alpha[~made] = 0.0
    core = cv2.erode(thing.astype(np.uint8), np.ones((5, 5), np.uint8), borderType=cv2.BORDER_REPLICATE) > 0
    rgb = aligned_gen.astype(np.float32).copy()
    rim = (alpha > 0) & (~core | slits)
    source = core & ~paper
    if rim.any() and source.any():
        _, ys, xs = _nearest(source)
        rgb[rim] = rgb[ys[rim], xs[rim]]
    return alpha, rgb


def complete_piece_from_sheet(placement, gen_sheet_rgb, sheet_size=(SHEET_SIZE, SHEET_SIZE)):
    """Align, validate, mend rim & grain, and composite one piece strictly BEHIND its real pixels."""
    in_w, in_h = sheet_size
    gen_h, gen_w = gen_sheet_rgb.shape[:2]
    ratio_x = gen_w / in_w
    ratio_y = gen_h / in_h

    orig_rgba = placement['crop_rgba']
    occ_crop = placement['crop_occ']
    mark_crop = placement['clean_mark']
    ox, oy, _, _ = placement['placed_box']
    cell_x0, cell_y0, cell_x1, cell_y1 = placement['cell_box']
    nom_scale = placement['sheet_scale']
    ch, cw = orig_rgba.shape[:2]

    orig_vis = orig_rgba[..., 3] == 255
    orig_any = orig_rgba[..., 3] > 0

    gx0 = max(0, int(np.floor((cell_x0 - 48) * ratio_x)))
    gy0 = max(0, int(np.floor((cell_y0 - 48) * ratio_y)))
    gx1 = min(gen_w, int(np.ceil((cell_x1 + 48) * ratio_x)))
    gy1 = min(gen_h, int(np.ceil((cell_y1 + 48) * ratio_y)))
    gen_quad = gen_sheet_rgb[gy0:gy1, gx0:gx1]

    nom_sx = nom_scale * ratio_x
    nom_sy = nom_scale * ratio_y
    nom_tx = ox * ratio_x - gx0
    nom_ty = oy * ratio_y - gy0

    aligned = _align_crop(orig_rgba, orig_vis, gen_quad, nom_sx, nom_sy, nom_tx, nom_ty, occ_exclude=occ_crop | mark_crop)
    aligned_gen = aligned['aligned_gen']
    orig_lp = aligned['orig_lp']
    vis_erode = aligned['vis_erode']
    shift_x, shift_y = aligned['shift_photo']
    scale_x, scale_y = aligned['scale_ratio']

    # Measure visible-region fidelity (native and low-pass).
    vis_diff = np.abs(aligned_gen.astype(np.float32) - orig_rgba[..., :3].astype(np.float32))
    vis_l1 = vis_diff[vis_erode].mean(axis=-1)
    vis_mean_l1 = float(vis_l1.mean()) if vis_l1.size else 0.0
    vis_p95_l1 = float(np.percentile(vis_l1, 95)) if vis_l1.size else 0.0

    lp_diff = np.abs(aligned_gen.astype(np.float32) - orig_lp.astype(np.float32))
    lp_l1 = lp_diff[vis_erode].mean(axis=-1)
    lp_mean_l1 = float(lp_l1.mean()) if lp_l1.size else 0.0

    # Background color from outer margin of gen_quad.
    b_pad = max(4, min(16, min(gen_quad.shape[:2]) // 10))
    quad_border = np.zeros(gen_quad.shape[:2], dtype=bool)
    quad_border[:b_pad, :] = True
    quad_border[-b_pad:, :] = True
    quad_border[:, :b_pad] = True
    quad_border[:, -b_pad:] = True
    border_px = gen_quad[quad_border].astype(np.float32)
    gen_bg_rgb = np.median(border_px, axis=0).astype(np.float32)
    mad = np.median(np.abs(border_px - gen_bg_rgb[None, :]), axis=0)
    bg_std = float(np.mean(mad) * 1.4826)

    bg_l2 = np.linalg.norm(aligned_gen.astype(np.float32) - gen_bg_rgb[None, None, :], axis=-1)
    orig_dist_bg = np.linalg.norm(orig_rgba[..., :3].astype(np.float32) - BG_RGB.astype(np.float32)[None, None, :], axis=-1)
    non_bg_vis = vis_erode & (orig_dist_bg > 22.0)
    sil_recall = float((bg_l2[non_bg_vis] > 14.0).mean()) if int(non_bg_vis.sum()) > 100 else 1.0

    fg_thresh = float(np.clip(5.0 * bg_std + 10.0, 14.0, 26.0))
    fillable = placement.get('crop_fillable')
    fillable = (occ_crop | mark_crop if fillable is None else fillable) & ~orig_vis
    paper = _is_paper(aligned_gen.astype(np.float32), gen_bg_rgb, fg_thresh, orig_rgba[orig_vis][:, :3].astype(np.float32), ~fillable & ~orig_any)
    fill_alpha, made_rgb = _made_matte(aligned_gen, paper, orig_vis, fillable)

    filled_px = int((fill_alpha > 0.5).sum())

    # Refusal gate using the trial's limits.
    reasons = []
    shift_mag = float(np.hypot(shift_x, shift_y))
    scale_err = max(abs(scale_x - 1.0), abs(scale_y - 1.0))
    if shift_mag > MAX_SHIFT_PHOTO_PX:
        reasons.append(f'moved {shift_mag:.1f} px (limit {MAX_SHIFT_PHOTO_PX:.0f} px)')
    if scale_err > MAX_SCALE_DRIFT:
        reasons.append(f'scale drifted {scale_err:.1%} (limit {MAX_SCALE_DRIFT:.0%})')
    if lp_mean_l1 > MAX_VISIBLE_LOWPASS_MEAN:
        reasons.append(f'visible low-pass RGB diff {lp_mean_l1:.2f} > {MAX_VISIBLE_LOWPASS_MEAN:.1f}')
    if vis_mean_l1 > MAX_VISIBLE_MEAN_L1:
        reasons.append(f'visible mean L1 RGB diff {vis_mean_l1:.2f} > {MAX_VISIBLE_MEAN_L1:.1f}')
    if vis_p95_l1 > MAX_VISIBLE_P95_L1:
        reasons.append(f'visible p95 L1 RGB diff {vis_p95_l1:.1f} > {MAX_VISIBLE_P95_L1:.1f}')
    if sil_recall < MIN_SILHOUETTE_RECALL:
        reasons.append(f'visible silhouette recall {sil_recall:.1%} < {MIN_SILHOUETTE_RECALL:.0%}')
    if filled_px < MIN_FILLED_PX:
        reasons.append('no missing-area pixels generated')

    metrics = {
        'shift_photo_px': (round(shift_x, 2), round(shift_y, 2)),
        'scale_ratio': (round(scale_x, 4), round(scale_y, 4)),
        'visible_mean_l1': round(vis_mean_l1, 2),
        'visible_p95_l1': round(vis_p95_l1, 2),
        'visible_lowpass_mean_l1': round(lp_mean_l1, 2),
        'silhouette_recall': round(sil_recall, 4),
        'filled_px': filled_px,
    }
    if reasons:
        return {'accepted': False, 'reasons': reasons, 'metrics': metrics, 'corner_px': 0}

    # Color match along seam using ERODED real interior (4px inward) so old border contamination never leaks into the fill.
    fill_bin = fill_alpha > 0.5
    vis_clean = cv2.erode(orig_vis.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    if int(vis_clean.sum()) < 20:
        vis_clean = cv2.erode(orig_vis.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    if int(vis_clean.sum()) < 20:
        vis_clean = orig_vis
    vis_seam_band = vis_clean & (cv2.dilate(fill_bin.astype(np.uint8), np.ones((29, 29), np.uint8)) > 0)
    fill_rgb = made_rgb
    if int(vis_seam_band.sum()) >= 20:
        delta_map = np.zeros((ch, cw, 3), dtype=np.float32)
        w_map = np.zeros((ch, cw), dtype=np.float32)
        raw_delta = np.clip(orig_rgba[..., :3].astype(np.float32) - fill_rgb, -35.0, 35.0)
        delta_map[vis_seam_band] = raw_delta[vis_seam_band]
        w_map[vis_seam_band] = 1.0
        w_blur = cv2.GaussianBlur(w_map, (0, 0), 24.0)
        smooth_delta = np.stack([
            cv2.GaussianBlur(delta_map[..., c], (0, 0), 24.0) / np.maximum(1e-4, w_blur)
            for c in range(3)
        ], axis=-1)
        global_delta = np.median(raw_delta[vis_seam_band], axis=0)
        dist_vis = cv2.distanceTransform((~orig_vis).astype(np.uint8), cv2.DIST_L2, 5)
        decay = np.exp(-dist_vis / 80.0)[..., None]
        conf = np.clip(w_blur / 0.05, 0.0, 1.0)[..., None]
        applied = conf * decay * smooth_delta + (1.0 - conf * decay) * (0.5 * global_delta[None, None, :])
        fill_rgb = np.clip(fill_rgb + applied, 0.0, 255.0)

    # Mend Fault #1 (fill side ringing + soft border rim only, never solid pixels).
    fill_rgb = _clean_fill_seam_ringing(fill_rgb, orig_rgba[..., :3], vis_clean, fill_bin, orig_any)
    # Mend Fault #2 (match grain & sharpness on the made side only).
    fill_rgb = _match_grain_and_sharpness(fill_rgb, orig_rgba[..., :3], vis_clean, fill_alpha, orig_vis)
    real_rgb_work, a_real = _clean_soft_border_rim(orig_rgba, orig_vis, fill_rgb, fill_alpha, allowed_rim=fillable)

    # Composite strictly BEHIND real pixels, keeping every solid real pixel bit-for-bit identical.
    a_fill = np.clip(fill_alpha, 0.0, 1.0)
    a_out = a_real + (1.0 - a_real) * a_fill
    out_rgb_f = np.where(
        a_out[..., None] > 1e-6,
        (real_rgb_work * a_real[..., None] + fill_rgb * (1.0 - a_real[..., None]) * a_fill[..., None]) / np.maximum(1e-6, a_out[..., None]),
        0.0,
    )
    out_rgba = np.zeros_like(orig_rgba)
    out_rgba[..., :3] = np.clip(np.rint(out_rgb_f), 0, 255).astype(np.uint8)
    out_rgba[..., 3] = np.clip(np.rint(a_out * 255.0), 0, 255).astype(np.uint8)
    out_rgba[orig_vis] = orig_rgba[orig_vis]
    out_rgba[a_fill == 0.0] = orig_rgba[a_fill == 0.0]
    reckoned = _reckoned(orig_rgba, placement.get('crop_covered'), placement.get('crop_photo'))
    out_rgba = _mend_reckoned(out_rgba, reckoned & (cv2.dilate(fill_bin.astype(np.uint8), _disc(4)) > 0))

    # Guarantee bit-exact equality on all opaque real pixels.
    true_vis = orig_vis & ~reckoned
    if not np.array_equal(out_rgba[true_vis], orig_rgba[true_vis]):
        raise AssertionError('Opaque real pixels were modified during completion.')

    corner_px = _detect_neighbour_corner(orig_vis, orig_any, occ_crop, bg_l2, fg_thresh)
    return {
        'accepted': True,
        'reasons': [],
        'metrics': metrics,
        'out_rgba': out_rgba,
        'fill_mask': (a_fill > 0.5) & ~orig_vis,
        'corner_px': corner_px,
    }


def complete_ground_from_reply(rest_part, gen_ground_rgb, photo_alpha=None, reckoned=None):
    """Align, validate, mend rim & grain, and lay a generated clean ground BEHIND real visible ground pixels."""
    orig_rgba = rest_part.img
    h, w = orig_rgba.shape[:2]
    gen_h, gen_w = gen_ground_rgb.shape[:2]
    orig_vis = orig_rgba[..., 3] == 255
    orig_any = orig_rgba[..., 3] > 0
    if not orig_vis.any():
        return {'accepted': False, 'reasons': ['no visible ground pixels to align against'], 'metrics': {}}

    if photo_alpha is not None and photo_alpha.shape == (h, w):
        target_alpha = np.clip(photo_alpha.astype(np.float32) / 255.0, 0.0, 1.0)
    else:
        target_alpha = np.ones((h, w), dtype=np.float32)
    orig_a_f = orig_rgba[..., 3].astype(np.float32) / 255.0

    nom_sx = gen_w / w
    nom_sy = gen_h / h
    aligned = _align_crop(orig_rgba, orig_vis, gen_ground_rgb, nom_sx, nom_sy, 0.0, 0.0)
    aligned_gen = aligned['aligned_gen']
    orig_lp = aligned['orig_lp']
    vis_erode = aligned['vis_erode']
    shift_x, shift_y = aligned['shift_photo']
    scale_x, scale_y = aligned['scale_ratio']

    vis_diff = np.abs(aligned_gen.astype(np.float32) - orig_rgba[..., :3].astype(np.float32))
    vis_l1 = vis_diff[vis_erode].mean(axis=-1)
    vis_mean_l1 = float(vis_l1.mean()) if vis_l1.size else 0.0
    vis_p95_l1 = float(np.percentile(vis_l1, 95)) if vis_l1.size else 0.0

    lp_diff = np.abs(aligned_gen.astype(np.float32) - orig_lp.astype(np.float32))
    lp_l1 = lp_diff[vis_erode].mean(axis=-1)
    lp_mean_l1 = float(lp_l1.mean()) if lp_l1.size else 0.0

    # Where the photo itself is see-through, more ground beneath a front part would show through it.
    fill_mask = (~orig_vis) & (orig_a_f < target_alpha - 1e-4) & (target_alpha == 1.0)
    filled_px = int(fill_mask.sum())
    reasons = []
    shift_mag = float(np.hypot(shift_x, shift_y))
    scale_err = max(abs(scale_x - 1.0), abs(scale_y - 1.0))
    if shift_mag > MAX_SHIFT_PHOTO_PX:
        reasons.append(f'ground moved {shift_mag:.1f} px (limit {MAX_SHIFT_PHOTO_PX:.0f} px)')
    if scale_err > MAX_SCALE_DRIFT:
        reasons.append(f'ground scale drifted {scale_err:.1%} (limit {MAX_SCALE_DRIFT:.0%})')
    if lp_mean_l1 > MAX_VISIBLE_LOWPASS_MEAN:
        reasons.append(f'visible ground low-pass RGB diff {lp_mean_l1:.2f} > {MAX_VISIBLE_LOWPASS_MEAN:.1f}')
    if vis_mean_l1 > MAX_VISIBLE_MEAN_L1:
        reasons.append(f'visible ground mean L1 RGB diff {vis_mean_l1:.2f} > {MAX_VISIBLE_MEAN_L1:.1f}')
    if vis_p95_l1 > MAX_VISIBLE_P95_L1:
        reasons.append(f'visible ground p95 L1 RGB diff {vis_p95_l1:.1f} > {MAX_VISIBLE_P95_L1:.1f}')
    if filled_px < MIN_FILLED_PX:
        reasons.append('no missing ground pixels to fill')

    metrics = {
        'shift_photo_px': (round(shift_x, 2), round(shift_y, 2)),
        'scale_ratio': (round(scale_x, 4), round(scale_y, 4)),
        'visible_mean_l1': round(vis_mean_l1, 2),
        'visible_p95_l1': round(vis_p95_l1, 2),
        'visible_lowpass_mean_l1': round(lp_mean_l1, 2),
        'filled_px': filled_px,
    }
    if reasons:
        return {'accepted': False, 'reasons': reasons, 'metrics': metrics}

    fill_alpha = np.where(fill_mask, np.clip((target_alpha - orig_a_f) / np.maximum(1e-6, 1.0 - orig_a_f), 0.0, 1.0), 0.0).astype(np.float32)
    vis_clean = cv2.erode(orig_vis.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    if int(vis_clean.sum()) < 20:
        vis_clean = orig_vis
    fill_rgb = aligned_gen.astype(np.float32)
    vis_seam = vis_clean & (cv2.dilate(fill_mask.astype(np.uint8), np.ones((25, 25), np.uint8)) > 0)
    if int(vis_seam.sum()) >= 20:
        delta_map = np.zeros((h, w, 3), dtype=np.float32)
        w_map = np.zeros((h, w), dtype=np.float32)
        raw_delta = np.clip(orig_rgba[..., :3].astype(np.float32) - fill_rgb, -35.0, 35.0)
        delta_map[vis_seam] = raw_delta[vis_seam]
        w_map[vis_seam] = 1.0
        w_blur = cv2.GaussianBlur(w_map, (0, 0), 24.0)
        smooth_delta = np.stack([
            cv2.GaussianBlur(delta_map[..., c], (0, 0), 24.0) / np.maximum(1e-4, w_blur)
            for c in range(3)
        ], axis=-1)
        global_delta = np.median(raw_delta[vis_seam], axis=0)
        dist_vis = cv2.distanceTransform((~orig_vis).astype(np.uint8), cv2.DIST_L2, 5)
        decay = np.exp(-dist_vis / 80.0)[..., None]
        conf = np.clip(w_blur / 0.05, 0.0, 1.0)[..., None]
        fill_rgb = np.clip(fill_rgb + conf * decay * smooth_delta + (1.0 - conf * decay) * (0.5 * global_delta[None, None, :]), 0.0, 255.0)

    fill_rgb = _clean_fill_seam_ringing(fill_rgb, orig_rgba[..., :3], vis_clean, fill_mask, orig_any)
    fill_rgb = _match_grain_and_sharpness(fill_rgb, orig_rgba[..., :3], vis_clean, fill_alpha, orig_vis)
    real_rgb_work, a_real = _clean_soft_border_rim(orig_rgba, orig_vis, fill_rgb, fill_alpha, allowed_rim=fill_mask)

    a_fill = np.where(fill_mask, np.clip((target_alpha - a_real) / np.maximum(1e-6, 1.0 - a_real), 0.0, 1.0), 0.0).astype(np.float32)
    a_out = a_real + (1.0 - a_real) * a_fill
    out_rgb_f = np.where(
        a_out[..., None] > 1e-6,
        (real_rgb_work * a_real[..., None] + fill_rgb * (1.0 - a_real[..., None]) * a_fill[..., None]) / np.maximum(1e-6, a_out[..., None]),
        0.0,
    )
    out_rgba = np.zeros_like(orig_rgba)
    out_rgba[..., :3] = np.clip(np.rint(out_rgb_f), 0, 255).astype(np.uint8)
    out_rgba[..., 3] = np.clip(np.rint(a_out * 255.0), 0, 255).astype(np.uint8)
    out_rgba[orig_vis] = orig_rgba[orig_vis]
    out_rgba[~fill_mask] = orig_rgba[~fill_mask]
    true_vis = orig_vis
    if reckoned is not None:
        out_rgba = _mend_reckoned(out_rgba, reckoned & (cv2.dilate(fill_mask.astype(np.uint8), _disc(4)) > 0))
        true_vis = orig_vis & ~reckoned
    if not np.array_equal(out_rgba[true_vis], orig_rgba[true_vis]):
        raise AssertionError('Opaque real ground pixels were modified during completion.')

    return {'accepted': True, 'reasons': [], 'metrics': metrics, 'out_rgba': out_rgba, 'fill_mask': fill_mask}


def _ai_name(name):
    return name if 'made by ai' in name.lower() else f'{name}{AI_LAYER_SUFFIX}'


def _copy_part(one):
    return Part(
        one.name,
        one.img.copy(),
        one.mask.copy(),
        one.place,
        one.ok,
        one.why,
        one.guessed.copy(),
        one.note,
        one.ai_filled,
        None if one.seam is None else one.seam.copy(),
        getattr(one, '_is_rest', False),
        getattr(one, '_occluded', None),
        getattr(one, '_covered', None),
    )


def _strip_hidden_why(why):
    cleaned = re.sub(r'hidden, not filled(?:\s*\([^)]*\))?\.?', '', why or '', flags=re.IGNORECASE)
    return ' '.join(cleaned.split()).strip()


def _prior_recon_state(parts):
    """Preserve any reconstruction warning or notes from cg.parts, even when hidden parts also had ok=False."""
    stored_ok = getattr(parts, '_recon_ok', None)
    if stored_ok is not None:
        return bool(stored_ok), list(getattr(parts, '_recon_reasons', ())), list(getattr(parts, '_recon_notes', ()))
    if parts.ok:
        return True, [], []
    rem = parts.why or ''
    if parts.left:
        left_clause = 'Not found: ' + '; '.join(f'{one.name} ({one.why})' for one in parts.left) + '.'
        rem = rem.replace(left_clause, ' ')
    for one in parts:
        if not one.ok and one.why:
            rem = rem.replace(f'{one.name}: {one.why}', ' ')
            rem = rem.replace(one.why, ' ')
    rem = ' '.join(rem.split()).strip()
    if rem:
        return False, [rem], []
    if (not parts.left) and all(one.ok for one in parts):
        return False, ([parts.why] if parts.why else []), []
    return True, [], []


def _rebuild_parts(updated, size, left, photo, extra_notes=(), prior_ok=True, prior_reasons=(), prior_notes=(), flat_cleaned=None):
    reasons = [r for r in prior_reasons if r]
    if left:
        reasons.append('Not found: ' + '; '.join(f'{one.name} ({one.why})' for one in left) + '.')
    for one in updated:
        if not one.ok and one.why:
            reasons.append(f'{one.name}: {one.why}')
    reasons.extend(n for n in prior_notes if n)
    reasons.extend(n for n in extra_notes if n)
    overall_ok = prior_ok and not left and all(one.ok for one in updated)
    overall_why = ' '.join(reasons).strip()
    if overall_why:
        print(f'cg.complete_parts: {overall_why}')
    return Parts(
        updated,
        size,
        overall_ok,
        overall_why,
        list(left),
        photo=photo,
        _recon_ok=prior_ok,
        _recon_reasons=list(prior_reasons),
        _recon_notes=list(prior_notes),
        _flat_cleaned=flat_cleaned,
    )


@told
def complete_parts(parts, ground=False, img=None):
    """cg.complete_parts(parts, ground=False, img=None) -> parts with hidden areas completed behind real pixels by the image model when the person agrees; ground=True also completes "the rest". Leaves people out; returns parts unchanged when declined or unavailable.

    Only pieces that cg.parts marked "hidden, not filled" are considered, up to four non-background pieces on one 2K sheet and optionally "the rest" as a second picture.
    Nothing is sent without the person's yes and within the spending cap. Pieces showing a part of a person are never completed. Refused or drifted completions leave the original clear holes untouched; real solid pixels stay bit-exact, and completed layers are marked as partly made by AI.
    With all layers on, the picture is still the photo: a front part then has .seam, what the photo shows at its edge, to lay right beneath its .img (None elsewhere). .doc, .save and .ok count it in; leave it out where the front part is hidden or stands alone."""
    if not isinstance(parts, Parts):
        raise WrongCall('parts must be what cg.parts gave back.')
    if not isinstance(ground, bool):
        raise WrongCall(f'ground must be True or False, not {ground!r}.')
    size = parts._size
    if img is not None:
        photo = picture(img)
        if photo.shape[:2] != size:
            raise WrongCall(
                f'img size {photo.shape[1]}x{photo.shape[0]} does not match parts size {size[1]}x{size[0]}.'
            )
    else:
        photo = getattr(parts, '_photo', None)
    if photo is None:
        photo = composite(parts, size)
    flat_cleaned = getattr(parts, '_flat_cleaned', None)
    updated = [_copy_part(one) for one in parts]
    prior_ok, prior_reasons, prior_notes = _prior_recon_state(parts)
    notes = []

    person_masks = _detect_person_masks(photo)
    thing_candidates = []
    rest_candidate = None

    for idx, one in enumerate(updated):
        if not _is_hidden_unfilled(one):
            continue
        if _is_rest_part(one):
            if ground:
                if _overlaps_person(one, person_masks, is_rest=True):
                    msg = 'not completed: shows a part of a person.'
                    one.why = f'{one.why} {msg}'.strip() if msg not in one.why else one.why
                    notes.append(f'{one.name}: {msg}')
                else:
                    rest_candidate = (idx, one)
            continue
        if is_person_name(one.name) or _overlaps_person(one, person_masks):
            msg = 'not completed: shows a part of a person.'
            one.why = f'{one.why} {msg}'.strip() if msg not in one.why else one.why
            notes.append(f'{one.name}: {msg}')
            continue
        may = _fillable(one.img[..., 3] == 255, _covered_for(parts, idx, size), photo[..., :3]) & (photo[..., 3] == 255)
        thing_candidates.append((idx, one, _occluded_for(parts, idx, size), may))

    if len(thing_candidates) > MAX_THINGS_PER_SHEET:
        overflow = thing_candidates[MAX_THINGS_PER_SHEET:]
        thing_candidates = thing_candidates[:MAX_THINGS_PER_SHEET]
        for _, skipped, *_ in overflow:
            msg = f'not completed: at most {MAX_THINGS_PER_SHEET} pieces go on one sheet.'
            skipped.why = f'{skipped.why} {msg}'.strip()
            notes.append(f'{skipped.name}: {msg}')

    if not thing_candidates and rest_candidate is None:
        return _rebuild_parts(updated, size, parts.left, photo, notes, prior_ok=prior_ok, prior_reasons=prior_reasons, prior_notes=prior_notes, flat_cleaned=flat_cleaned)

    sent_pictures = []
    placements = []
    sheet_prompt = ''
    ground_prompt = ''

    if thing_candidates:
        sheet_rgba, placements, sheet_prompt = build_completion_sheet(thing_candidates)
        if placements:
            sent_pictures.append(sheet_rgba)

    has_ground = False
    if rest_candidate is not None and (photo[..., 3] > 0).any():
        # Downscale photo to <= 2048 on long edge for the second picture if larger.
        ph, pw = photo.shape[:2]
        scale = min(1.0, SHEET_SIZE / max(ph, pw))
        g_in = photo if scale >= 1.0 else cv2.resize(photo, (max(1, int(round(pw * scale))), max(1, int(round(ph * scale)))), interpolation=cv2.INTER_AREA)
        front_names = [one.name for one in parts if not _is_rest_part(one)]
        ground_prompt = _ground_prompt(front_names)
        sent_pictures.append(np.ascontiguousarray(g_in))
        has_ground = True

    if not sent_pictures:
        return _rebuild_parts(updated, size, parts.left, photo, notes, prior_ok=prior_ok, prior_reasons=prior_reasons, prior_notes=prior_notes, flat_cleaned=flat_cleaned)

    tool_args = {
        'pieces': [p['name'][:200] for p in placements],
        'hasGround': has_ground,
        'sheetWords': sheet_prompt,
        'groundWords': ground_prompt,
        'attempt': 1,
    }
    try:
        value, blocks = asked('complete_parts', tool_args, sent_pictures)
    except RuntimeError as error:
        notes.append(str(error))
        return _rebuild_parts(updated, size, parts.left, photo, notes, prior_ok=prior_ok, prior_reasons=prior_reasons, prior_notes=prior_notes, flat_cleaned=flat_cleaned)

    if not value.get('available', False) or not value.get('agreed', False):
        why = value.get('why') or 'Hidden areas were left clear.'
        notes.append(why)
        return _rebuild_parts(updated, size, parts.left, photo, notes, prior_ok=prior_ok, prior_reasons=prior_reasons, prior_notes=prior_notes, flat_cleaned=flat_cleaned)

    returned_specs = value.get('pictures', [])
    partial_why = value.get('partialWhy') or ''
    block_idx = 0

    if placements and block_idx < len(blocks) and block_idx < len(returned_specs):
        spec = returned_specs[block_idx]
        gen_sheet = picture_of(blocks[block_idx], spec['width'], spec['height'])[..., :3]
        block_idx += 1
        for p in placements:
            x0, y0, x1, y1 = p['crop_box']
            p['crop_covered'] = _covered_for(parts, p['part_idx'], size)[y0:y1, x0:x1]
            p['crop_photo'] = photo[y0:y1, x0:x1]
            res = complete_piece_from_sheet(p, gen_sheet)
            target = updated[p['part_idx']]
            if not res['accepted']:
                why_ref = f'completion refused ({"; ".join(res["reasons"])}).'
                target.why = f'{target.why} {why_ref}'.strip()
                continue
            cx0, cy0, cx1, cy1 = p['crop_box']
            target.img[cy0:cy1, cx0:cx1] = res['out_rgba']
            target.mask = target.img[..., 3].astype(np.float32) / np.float32(255)
            target.place = _place_of(target.mask)
            target.guessed[cy0:cy1, cx0:cx1] = np.maximum(target.guessed[cy0:cy1, cx0:cx1], res['fill_mask'].astype(np.float32))
            target.name = _ai_name(target.name)
            target.ai_filled = True
            note_bits = [AI_LAYER_NOTE]
            rem_why = _strip_hidden_why(target.why)
            if res['corner_px'] > 0:
                corner_msg = f'a small corner near the border ({res["corner_px"]} px) may belong to a neighbour in the original mask and was left as it is.'
                note_bits.append(corner_msg)
                rem_why = f'{rem_why} {corner_msg}'.strip()
                target.ok = False
            else:
                target.ok = not rem_why
            target.note = ' '.join(note_bits)
            target.why = rem_why

    if has_ground and rest_candidate is not None:
        rest_idx, rest_target = rest_candidate
        if block_idx < len(blocks) and block_idx < len(returned_specs):
            spec = returned_specs[block_idx]
            gen_ground = picture_of(blocks[block_idx], spec['width'], spec['height'])[..., :3]
            res_g = complete_ground_from_reply(rest_target, gen_ground, photo_alpha=photo[..., 3], reckoned=_reckoned(rest_target.img, _covered_for(parts, rest_idx, size), photo))
            target = updated[rest_idx]
            if not res_g['accepted']:
                why_ref = f'completion refused ({"; ".join(res_g["reasons"])}).'
                target.why = f'{target.why} {why_ref}'.strip()
            else:
                target.img = res_g['out_rgba']
                target.mask = target.img[..., 3].astype(np.float32) / np.float32(255)
                target.place = _place_of(target.mask)
                target.guessed = np.maximum(target.guessed, res_g['fill_mask'].astype(np.float32))
                target.name = _ai_name(target.name)
                target.ai_filled = True
                target.note = AI_LAYER_NOTE
                rem_why = _strip_hidden_why(target.why)
                target.ok = not rem_why
                target.why = rem_why
        elif partial_why:
            target = updated[rest_idx]
            msg = f'not completed: {partial_why}'
            target.why = f'{target.why} {msg}'.strip() if msg not in target.why else target.why
            notes.append(f'{target.name}: {msg}')
    elif partial_why:
        notes.append(partial_why)

    if any(now.ai_filled and not was.ai_filled for was, now in zip(parts, updated)):
        keep_photo_at_seams(photo, parts, updated)
        recon_ok, reasons, recon_notes = measure_reconstruction(photo, updated, flat_cleaned)
        prior_ok = prior_ok and recon_ok
        prior_reasons, prior_notes = list(dict.fromkeys([*prior_reasons, *reasons])), list(dict.fromkeys([*prior_notes, *recon_notes]))
    return _rebuild_parts(updated, size, parts.left, photo, notes, prior_ok=prior_ok, prior_reasons=prior_reasons, prior_notes=prior_notes, flat_cleaned=flat_cleaned)
