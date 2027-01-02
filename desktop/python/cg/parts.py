"""A photo taken apart into named layers from front to back, with clean soft edges and honest filling behind."""
import re
from dataclasses import dataclass, field

import cv2
import numpy as np

from . import edges
from .asked import text_of
from .fine_edge import finer
from .layers import doc as make_doc
from .part_fill import (
    FLAT_DRIFT_LIMIT,
    FLAT_SPREAD,
    GAP_BRIDGE,
    MAX_HIDDEN_SHARE,
    MAX_HOLE_REACH,
    MIN_HOLE_PIXELS,
    SOFT_TOLERANCE,
    composite as _composite,
    fill_flat_behind,
    fill_nonflat_behind,
    flat_color,
    measure_reconstruction,
)
from .part_peel import (
    assign_seams_and_rims,
    check_depth_order,
    drop_covered_parts,
    peel_parts,
    separate_swallowed,
)
from .pictures import picture, place, save
from .seeing import NothingFound, cut_out, find
from .sets import Named
from .sheet import sheet as make_sheet
from .told import WrongCall, told

FILLS = ('small', 'anyway', 'none')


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
    note: str = ''
    ai_filled: bool = False
    seam: np.ndarray | None = field(default=None, repr=False)
    _is_rest: bool = field(default=False, repr=False)
    _occluded: np.ndarray | None = field(default=None, repr=False)
    _covered: np.ndarray | None = field(default=None, repr=False)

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


def _measure_reconstruction(img, built, flat_cleaned=None):
    """Compatibility helper returning (ok, reasons) for callers inspecting reconstruction."""
    ok, reasons, _ = measure_reconstruction(img, built, flat_cleaned)
    return ok, reasons


class _SheetItem:
    def __init__(self, name, img):
        self.name = name
        self.img = img


class Parts(list):
    """Parts of a photo from front to back, with .ok, .why, .left, .doc, .sheet and .save()."""

    def __init__(self, items, size, ok, why, left, photo=None, _recon_ok=None, _recon_reasons=(), _recon_notes=(), _flat_cleaned=None):
        super().__init__(items)
        self._size = size
        self.ok = ok
        self.why = why
        self.left = left
        self._photo = photo
        self._recon_ok = _recon_ok
        self._recon_reasons = list(_recon_reasons)
        self._recon_notes = list(_recon_notes)
        self._flat_cleaned = _flat_cleaned
        self._sheet_cache = None

    @property
    def doc(self):
        """A cg.doc with one named layer per part, ordered back to front so all layers on match the photo. A part with a .seam is a group of the two."""
        height, width = self._size
        page = make_doc(width, height)
        for one in reversed(self):
            layers = [page.add(img, name) for img, name in ((one.seam, f'{one.name} seam'), (one.img, one.name)) if img is not None and (img[..., 3] > 0).any()]
            if len(layers) > 1:
                page.group(layers, f'{one.name} with its seam')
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
        """Write one transparent PNG per part (and one of its .seam, to lay right beneath it), the layered .psd, and the contact sheet. Returns the saved filenames."""
        if not isinstance(name, str) or not re.fullmatch(r'[^/\\\0.][^/\\\0]{0,140}', name):
            raise WrongCall(f'name must be a plain stem such as "parts", not {name!r}.')
        stem = re.sub(r'\.psd$', '', name, flags=re.I)
        if not stem or not self:
            raise WrongCall('there are no parts to save.' if not self else f'name must be a plain stem such as "parts", not {name!r}.')
        if not any((one.img[..., 3] > 0).any() for one in self):
            raise WrongCall('there are no visible pixels in any part to save.')
        psd_name = f'{stem}.psd'
        sheet_name = f'{stem}_sheet.png'
        # Reserve the PSD and contact sheet names up front so no part PNG can collide with them.
        written, used = [], {psd_name.casefold(), sheet_name.casefold()}
        pictures = [(name, img) for one in self for name, img in ((one.name, one.img), (f'{one.name} seam', one.seam)) if img is not None]
        for own, img in pictures:
            base = _slug(own)
            fname, n = f'{base}.png', 1
            while fname.casefold() in used:
                n += 1
                fname = f'{base}_{n}.png'
            used.add(fname.casefold())
            written.append(save(img, fname))
        written.append(self.doc.save(psd_name))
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


def _find_parts(img, specs, each):
    """Find every named part via the app's own finder (never a rectangle)."""
    size = img.shape[:2]
    found_parts, left = [], []
    for label, box, is_rest in specs:
        if is_rest:
            found_parts.append({'name': label, 'query': None, 'box': None, 'raw_mask': np.ones(size, np.float32), 'sure': True, 'why': '', 'is_rest': True})
            continue
        if box is not None:
            try:
                cut = cut_out(img, box=box)
            except NothingFound as error:
                left.append(Named(label, str(error).rstrip('.')))
                continue
            found_parts.append({'name': label, 'query': None, 'box': box, 'raw_mask': cut.mask.copy(), 'sure': bool(cut.ok and cut.sure), 'why': cut.why, 'is_rest': False})
            continue
        found = find(img, label)
        if not found:
            left.append(Named(label, f'nothing in the picture was found as "{label}"'))
            continue
        is_ambiguous = len(found) > 1 and any('things can be' in one.why for one in found)
        if each and len(found) > 1:
            for idx, one in enumerate(found, 1):
                edge = finer(img, one.mask, is_own=False)
                # When each=True explicitly asks for every match, "N things can be" is no longer an ambiguity warning.
                why = '' if 'things can be' in one.why else one.why
                sure = True if ('things can be' in one.why and not why) else bool(one.sure)
                found_parts.append({'name': f'{label} {idx}', 'query': label, 'box': None, 'raw_mask': edge.mask.copy(), 'sure': sure, 'why': why, 'is_rest': False})
        elif is_ambiguous:
            one = found[0]
            edge = finer(img, one.mask, is_own=False)
            found_parts.append({'name': label, 'query': label, 'box': None, 'raw_mask': edge.mask.copy(), 'sure': False, 'why': one.why, 'is_rest': False})
        else:
            combined = found[0].mask if len(found) == 1 else np.maximum.reduce([one.mask for one in found])
            edge = finer(img, combined, is_own=False)
            sure = all(one.sure for one in found)
            why = '; '.join(dict.fromkeys(one.why for one in found if one.why))
            found_parts.append({'name': label, 'query': label, 'box': None, 'raw_mask': edge.mask.copy(), 'sure': sure, 'why': why, 'is_rest': False})
    return found_parts, left


@told
def parts(img, names, each=False, fill='small'):
    """cg.parts(img, names, each=False, fill="small") -> the photo taken apart into layers from front to back; names are plain words or (name, box) pairs, and the last may be "the rest".
    Each part has .name, .img, .mask, .place, .ok, .why and .guessed (what was filled behind front parts). The result has .ok, .why, .left, .doc, .sheet and .save().

    Each thing is found with the app's own finder, never by a rectangle; what cannot be found or is nearly all covered is in .left and nothing is made up for it.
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

    # 1. Find every named part, separate swallowed pairs inside their own boxes, check order, and drop covered outlines.
    found_parts, left = _find_parts(img, specs, each)
    inseparable_warnings = separate_swallowed(img, found_parts)
    order_warnings, covered_by = check_depth_order(img, found_parts)
    kept_parts, kept_warnings = drop_covered_parts(found_parts, order_warnings, inseparable_warnings, covered_by, left, size)

    # 2. Assign thin seams and tight rim pixels to the part they belong to, then peel front to back.
    assign_seams_and_rims(img, kept_parts)
    peeled = peel_parts(img, kept_parts)

    # 3. Fill behind front parts where honest (clean flat color first on genuinely flat parts), or leave clear.
    short_side = min(height, width)
    t_live = np.ones(size, np.float32)
    flat_cleaned = np.zeros(size, bool)
    built = []
    for idx, entry, alpha_u8, rgb_u8 in peeled:
        part_ok = bool(entry['sure'])
        whys = [entry['why']] if entry['why'] else []
        for warn in kept_warnings.get(idx, ()):
            part_ok = False
            if warn not in whys:
                whys.append(warn)
        occluded = (t_live == 0.0) & (img[..., 3] == 255)
        any_front = (t_live < 1.0) & (img[..., 3] == 255)
        guessed = np.zeros(size, np.float32)
        c_flat = None if fill == 'none' else flat_color(img, alpha_u8, any_front)
        if c_flat is not None:
            fill_ok, fill_whys = fill_flat_behind(img, built, alpha_u8, rgb_u8, guessed, entry, c_flat, occluded, any_front, fill, short_side, flat_cleaned)
        else:
            fill_ok, fill_whys = fill_nonflat_behind(img, alpha_u8, rgb_u8, guessed, entry, occluded, fill, short_side)
        if not fill_ok:
            part_ok = False
        whys.extend(fill_whys)
        if entry['is_rest'] and len(built) >= 2:
            rest_own = (alpha_u8 > 0) & ~any_front
            near_own = cv2.dilate(rest_own.astype(np.uint8), np.ones((15, 15), np.uint8)) > 0
            k_between = np.ones((11, 11), np.uint8)
            seen_front = np.zeros(size, bool)
            between_fronts = np.zeros(size, bool)
            for one in built:
                near_one = cv2.dilate((one.img[..., 3] > 0).astype(np.uint8), k_between) > 0
                between_fronts |= seen_front & near_one
                seen_front |= near_one
            wire = int(((alpha_u8 > 0) & any_front & ~occluded & ~near_own & between_fronts).sum())
            if wire >= MIN_HOLE_PIXELS:
                part_ok = False
                whys.append(f'keeps thin rim outlines between front parts ({wire} px).')
        rgba = np.dstack([rgb_u8, alpha_u8])
        mask = alpha_u8.astype(np.float32) / np.float32(255)
        part_why = ' '.join(whys).strip()
        occ_saved = occluded.copy() if 'hidden, not filled' in part_why.lower() else None
        built.append(Part(entry['name'], rgba, mask, _place_of(mask), part_ok, part_why, guessed, _is_rest=entry['is_rest'], _occluded=occ_saved, _covered=None if occ_saved is None else any_front.copy()))
        t_live = np.where(alpha_u8 == 255, 0.0, t_live * (1.0 - alpha_u8.astype(np.float32) / 255.0))

    # Refresh .place for any front part whose soft rim was extended into a flat fringe.
    for one in built:
        one.place = _place_of(one.mask)

    # 4. Measure reconstruction with all parts on and assemble overall .ok / .why.
    recon_ok, reasons, recon_notes = measure_reconstruction(img, built, flat_cleaned)
    recon_reasons = list(reasons)
    if left:
        reasons.append('Not found: ' + '; '.join(f'{one.name} ({one.why})' for one in left) + '.')
    for one in built:
        if not one.ok and one.why:
            reasons.append(f'{one.name}: {one.why}')
    overall_ok = recon_ok and not left and all(one.ok for one in built)
    overall_why = ' '.join(reasons + recon_notes).strip()
    if overall_why:
        print(f'cg.parts: {overall_why}')
    return Parts(built, size, overall_ok, overall_why, left, photo=img, _recon_ok=recon_ok, _recon_reasons=recon_reasons, _recon_notes=recon_notes, _flat_cleaned=flat_cleaned)
