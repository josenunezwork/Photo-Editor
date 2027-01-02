"""What the app measures and shows of photos and results, in a process of its own: no program of a model runs in here, so none can change what is seen.
Each function prints one line of JSON and shows views in the order that the line names them."""
import json
import os
import re
from dataclasses import dataclass
from functools import cached_property

import cv2
import numpy as np
from scipy import ndimage

import cg
import standing
from cg import check, fine_edge
from cg.pictures import LAYERED
from cg.rooms import margin_of
from cg.view import show_bare
from layered_outline import LEAST_OUTLINE, MOST_OUTLINE, has_picture, in_json, of_file

MOST_PLACES, CHANGED, FAR, STAGE_CHANGED = 4, 14, 22, 5
PLAIN_FROM, CUT_FROM = 0.6, 0.9
"""So much of a result's edge has one color where things stand on a plain ground, and where a thing that the edge cuts off was not meant to run over it."""
MOST_THINGS, LEAST_THING, NEAR_EDGE, LEAST_OVERLAP, LARGEST_MARK = 3, 0.005, 0.03, 0.03, 0.25
CLOSE_WIDE, RIM_WIDE = 700, 160
"""How wide a foot or a piece of rim is shown, and how much of the rim that is, in pixels."""
ROWS = 512
PLAIN = re.compile(r'\b(plain|even|solid|uniform|pure|single|one)\b[^.]*\b(back)?(ground|drop)\b|\b(back)?(ground|drop)\b[^.]*\b(plain|even|solid|uniform|pure)\b', re.I)
KEPT = re.compile(r'\b(unchanged|untouched|as (it|they) (was|were|is|are)|as in the photo|keeps?|kept)\b', re.I)
LAID = re.compile(r'\b(text|words?|letters?|names?|prices?|logos?|labels?|bars?|tags?|badges?|banners?|stickers?|prints?|frames?|arrows?)\b', re.I)

COLOR = r'(?:white|black|gr[ae]y|red|blue|navy|green|yellow|orange|purple|violet|pink|coral|brown|beige|cream|gold(?:en)?|silver|teal|turquoise|mint|olive|terracotta|#[0-9a-f]{3,8}|wei(?:ß|ss)|schwarz|rot|blau|gr[üu]n|gelb|blanc[oa]|negr[oa]|roj[oa]|azul|verde|amarill[oa])'
SOME = rf'(?:(?:a|an|the|one|new|old|plain|even|solid|pure|warm|cool|dusty|soft|light|dark|pale|deep|bright|studio|{COLOR})\s+)*'
# A ground with the words that say its color: these say nothing of the thing.
GROUND = re.compile(rf'{SOME}(?:back)?(?:ground|drop)\b(?:\s+(?:is|becomes|turns|in|to))?(?:\s+{SOME}{COLOR}\b)?', re.I)
TURNED = re.compile(rf'\b(?:re-?colou?r\w*|dye[ds]?|tint\w*|another colou?r|new colou?r|(?:bright|dark|light|warm|cool)er|relight|light up|sharp\w*|clean\w*|repair\w*|restor\w*|retouch\w*|cast|dust\w*|stains?|scratch\w*|remove|erase|{COLOR})(?:\b|(?<=\w))', re.I)


def turns_thing(said):
    """Whether one of these sentences has the thing itself changed. What it says of the ground, or of what stays, does not count."""
    parts = [part for one in said for part in re.split(r'[,.;:]|\b(?:and|but|und|y)\b', one)]
    return any(not KEPT.search(part) and not re.search(r'\b(?:remove|erase|clean)\w*[^.]*ground', part, re.I) and TURNED.search(GROUND.sub(' ', part)) for part in parts)


@dataclass
class Seen:
    """All that a check may know. `source`: the given photo that is as large and lies in the result in part, or None."""
    img: np.ndarray
    photos: dict
    source: str | None
    is_new: np.ndarray
    goals: list
    results: int
    # What the person said, and whether a step of the program gave something another color or light.
    wish: str = ''
    is_turned: bool = False

    @cached_property
    def edge(self):
        return _ground(self.img)

    @cached_property
    def masks(self):
        """Of each photo, by its name, the mask of its one thing. A logo on clear ground is no photo."""
        out = {}
        for name, photo in self.photos.items():
            if (photo[..., 3] < 250).mean() > 0.01:
                continue
            try:
                with fine_edge.without():
                    out[name] = np.array(cg.cutout(photo).mask)
            except (cg.NothingFound, RuntimeError):
                pass
        return out

    @cached_property
    def parts(self):
        """What stands on the plain ground; without one, of what was laid on the photo the words and marks alone."""
        color, share = self.edge
        if share >= PLAIN_FROM:
            return standing.parts_of(self.img, color, self.photos, self.masks)
        return standing.marks_in(self.img, self.is_new) if self.source else []

    @property
    def things(self):
        """The largest that were photographed."""
        return [one for one in self.parts if one.kind == 'thing' and one.pixels > LEAST_THING * self.is_new.size][:MOST_THINGS] if self.edge[1] >= PLAIN_FROM else []

    @cached_property
    def thing(self):
        """The mask of the one thing that stands on a new ground, still at its place in the photo; None where that is not so."""
        if self.source is None:
            return None
        try:
            with fine_edge.without():
                cut = cg.cutout(self.photos[self.source])
        except (cg.NothingFound, RuntimeError):
            return None
        mask = cut.mask
        inside, outside = mask > 0.9, mask < 0.1
        if not cut.sure or not inside.any() or not outside.any():
            return None
        return mask if self.is_new[inside].mean() < 0.5 and self.is_new[outside].mean() > 0.6 else None

    @cached_property
    def held(self):
        """The thing against its photo, or None where the goals do not say that it was to stay."""
        if not self.says(KEPT) or self.says(LAID) or LAID.search(self.wish) or self.is_turned or turns_thing([self.wish, *self.goals]) or self.thing is None:
            return None
        return check.thing(self.photos[self.source], self.img, self.thing)

    def says(self, words):
        return any(words.search(goal) for goal in self.goals)


def _at(box):
    return f'({", ".join(map(str, box))})'


SIDES = 'left', 'top', 'right', 'bottom'


def _cut_off(seen):
    """A thing that the edge of a plain ground cuts off though its photo shows all of it."""
    if seen.edge[1] < CUT_FROM:
        return None
    faults = []
    for one in seen.parts:
        if one.photo is None:
            continue
        mask, sides = seen.masks[one.photo], [side for side, is_on in zip(SIDES, standing.touches(one.box, seen.img.shape[:2])) if is_on]
        if sides and not any(standing.touches(cg.edges.box_of(mask), mask.shape)):
            faults.append(check.Fault('cut off', f'The {" and the ".join(sides)} edge of the picture cuts off the thing at {_at(one.box)}, though {one.photo} shows all of it. Whether that was wanted, the wish says.', one.box))
    return check.Result(not faults, '', {}, tuple(faults))


def _near_edge(seen):
    """Words or a mark with hardly any air, counted against the height at the top and the foot, and against the shorter side at the left and the right. What touches the edge may be meant to run over it. As much air as cg.free_room leaves by itself is enough."""
    height, width = seen.img.shape[:2]
    beside = min(height, width)
    # The boxes are found in a smaller picture.
    enough = margin_of((height, width)) - int(np.ceil(max(height, width) / standing.LONG)) + 1
    faults = []
    for one in seen.parts:
        x0, y0, x1, y1 = one.box
        share, air, side = min((by / of, by, side) for by, of, side in zip((x0, y0, width - x1, height - y1), (beside, height) * 2, SIDES))
        if one.kind == 'mark' and not any(standing.touches(one.box, (height, width))) and share < NEAR_EDGE and air < enough and (x1 - x0) * (y1 - y0) < LARGEST_MARK * height * width:
            faults.append(check.Fault('near edge', f'Words or a mark at {_at(one.box)} stand only {air} pixels from the {side} edge, {share:.1%} of its {"height" if side in ("top", "bottom") else "shorter side"}.', one.box))
    return check.Result(not faults, '', {}, tuple(faults))


def _grazes(seen):
    """Two that run into each other by so little that nobody can have meant it. Lines of words may do so."""
    faults = []
    for n, one in enumerate(seen.parts):
        for other in seen.parts[:n]:
            (a, b, c, d), (e, f, g, h) = one.box, other.box
            box = max(a, e), max(b, f), min(c, g), min(d, h)
            wide, high, smaller = box[2] - box[0], box[3] - box[1], min((c - a) * (d - b), (g - e) * (h - f))
            if wide > 0 and high > 0 and wide * high < LEAST_OVERLAP * smaller and 'thing' in (one.kind, other.kind) and one.is_in(box) and other.is_in(box):
                faults.append(check.Fault('grazes', f'The {other.kind} at {_at(other.box)} and the {one.kind} at {_at(one.box)} run into each other by only {min(wide, high)} pixels at {_at(box)}.', box))
    return check.Result(not faults, '', {}, tuple(faults))


def _of_held(seen, counts):
    if seen.held is None:
        return None
    faults = tuple(one for one in seen.held.faults if counts(one.kind))
    return check.Result(not faults, '', seen.held.numbers, faults)


def _cut_shadow(seen):
    """Nobody can tell whose such a line is where a given photo shows one, too."""
    said = check.cut_shadow(seen.img)
    return None if not said.ok and any(not check.cut_shadow(one).ok for one in seen.photos.values()) else said


# Each gives what cg.check gives, or None where the program's own goals do not say that it applies: a check that does not fit the wish would send a
# right result back.
CHECKS = {
    'changed': lambda seen: check.changed(seen.photos[seen.source], seen.img) if seen.source and seen.results == 1 else None,
    'not_empty': lambda seen: check.not_empty(seen.img, *seen.photos.values()) if seen.photos else None,
    'ground': lambda seen: check.ground(seen.photos[seen.source], seen.img, seen.thing) if seen.says(PLAIN) and not seen.says(LAID) and seen.thing is not None else None,
    'thing': lambda seen: _of_held(seen, lambda kind: kind != 'patch'),
    'cut_shadow': _cut_shadow,
}
# These say where to look and are no verdict: the eye hears them as places, beside the wish, and they are never held against a result by themselves.
SIGNS = {
    'cut_off': _cut_off,
    'near_edge': _near_edge,
    'grazes': _grazes,
    # Nobody here knows what the program laid there on purpose, such as a second thing in front.
    'over it': lambda seen: _of_held(seen, lambda kind: kind == 'patch'),
    'pasted': lambda seen: check.pasted(seen.photos[seen.source], seen.img) if seen.source else None,
}
# The question of the look that a place is for.
ASKED_BY = {'cut_off': 'whole', 'near_edge': 'whole', 'grazes': 'stands'}
# Whoever runs their own program hears these as doubts: no eye comes after it that would take up a fact.
DOUBTED = 'cut_off', 'over it', 'pasted'


def _say(value):
    print(in_json(value))


def _hex(color):
    return '#' + ''.join(f'{int(v):02x}' for v in color)


def _whole(box, size, room=0.0):
    x0, y0, x1, y1 = box
    dx, dy = (x1 - x0) * room, (y1 - y0) * room
    return [max(0, int(x0 - dx)), max(0, int(y0 - dy)), min(size[1], int(np.ceil(x1 + dx))), min(size[0], int(np.ceil(y1 + dy)))]


def _ground(img):
    """The color along the edge, and the share of the edge that has it."""
    deep = max(1, min(img.shape[:2]) // 60)
    edge = np.concatenate([part.reshape(-1, 4) for part in (img[:deep], img[-deep:], img[:, :deep], img[:, -deep:])])
    color = np.median(edge, axis=0)
    return color, float((np.abs(edge - color).max(axis=1) < FAR).mean())


def _opened(names):
    """The given photos by name, and those that cannot be read. A layered file without a finished picture is neither: nothing can be held against it."""
    photos, lost = {}, []
    for one in names:
        try:
            if has_picture(one):
                photos[one] = cg.open(one)
        except Exception:
            lost.append(one)
    return photos, lost


def given(name, has_ruler=True, layered=1):
    """One given photo: its facts, and a view, with its ruler or without; of a layered file, one of so many, its layers in the place of what stands out. For the eye, which has no ruler, one that cannot be read is named and costs the others nothing."""
    if name.lower().endswith(LAYERED):
        try:
            img, says, layers = of_file(name, max(LEAST_OUTLINE, MOST_OUTLINE // max(1, layered)))
        except Exception:
            if has_ruler:
                raise
            _say({'unread': [name]})
            return
        if img is not None:
            (cg.show if has_ruler else show_bare)(img)
        _say({'box': None, 'says': says, 'outline': layers})
        return
    try:
        img = cg.open(name)
    except Exception:
        if has_ruler:
            raise
        _say({'unread': [name]})
        return
    height, width = img.shape[:2]
    says = [f'{width} wide, {height} high']
    clear = float((img[..., 3] < 250).mean())
    if clear > 0.01:
        ys, xs = np.nonzero(img[..., 3] > 127)
        box = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1] if len(xs) else None
        says.append(f'{clear:.0%} of it is see-through' + (f'; what is drawn lies in ({", ".join(map(str, box))})' if box else ''))
    else:
        try:
            with fine_edge.without():
                cut = cg.cutout(img)
            box = [int(v) for v in cut.box]
            says.append(f'cg.cutout(img) finds one thing in ({", ".join(map(str, box))}), {float(cut.mask.mean()):.0%} of the picture' + ('' if cut.sure else f', and is not sure of it: {cut.why}'))
        except (cg.NothingFound, RuntimeError):
            box = None
            says.append('cg.cutout(img) finds nothing that stands out')
        color, share = _ground(img)
        says.append(f'its edge is {_hex(color[:3])} along {share:.0%}')
    if has_ruler:
        cg.show(img)
    else:
        show_bare(img)
    _say({'box': box, 'says': '; '.join(says)})


def _boxes(is_on):
    """The largest places of a map, joined where they nearly touch; one that fills much of the picture comes in two halves."""
    height, width = is_on.shape
    tile = max(4, max(height, width) // 60)
    rows, columns = -(-height // tile), -(-width // tile)
    grid = cv2.resize(is_on.astype(np.float32), (columns, rows), interpolation=cv2.INTER_AREA) > 0.08
    parts, _ = ndimage.label(ndimage.binary_dilation(grid))
    found = []
    for number, (ys, xs) in enumerate(ndimage.find_objects(parts), 1):
        many = int(((parts[ys, xs] == number) & grid[ys, xs]).sum())
        found.append((many, [xs.start * tile, ys.start * tile, min(width, xs.stop * tile), min(height, ys.stop * tile)]))
    places = []
    for many, (x0, y0, x1, y1) in sorted(found, key=lambda one: -one[0]):
        if many < 2 and places:
            continue
        if (x1 - x0) * (y1 - y0) < 0.2 * height * width:
            places.append([x0, y0, x1, y1])
        elif x1 - x0 > y1 - y0:
            places += [[x0, y0, (x0 + x1) // 2, y1], [(x0 + x1) // 2, y0, x1, y1]]
        else:
            places += [[x0, y0, x1, (y0 + y1) // 2], [x0, (y0 + y1) // 2, x1, y1]]
    return places[:MOST_PLACES]


def _apart(img, other, by):
    """Where a picture lies further than that from another one, or from one color. In strips: of 50 megapixels at once the numbers between take 4 GB."""
    out = np.empty(img.shape[:2], bool)
    for first in range(0, len(img), ROWS):
        part = img[first:first + ROWS]
        out[first:first + ROWS] = (np.abs(part.astype(np.float32) - other) if other.ndim == 1 else cv2.absdiff(part, other[first:first + ROWS])).max(axis=2) > by
    return out


def _changed(img, photos):
    """The given photo that lies in the result just as it was, and the map of what is new; without one, all that is not ground."""
    alike = [(name, one) for name, one in photos.items() if one.shape == img.shape]
    if alike:
        maps = [(name, _apart(img, one, CHANGED)) for name, one in alike]
        name, is_new = min(maps, key=lambda one: one[1].mean())
        if is_new.mean() < 0.97:
            return name, is_new
    color, _ = _ground(img)
    return None, _apart(img, color.astype(np.float32), FAR)


def _share(check, fault, said, seen):
    """How much of the thing a fault is about, 0 to 1, where a check counts it. The place of a fault says nothing of that: it has always the same size."""
    if check != 'thing':
        return {}
    if fault.kind == 'part gone':
        return {'share': min(1.0, float(said.numbers['gone']) / max(1e-6, float((seen.thing > 0.5).mean())))}
    return {'share': 1.0} if fault.kind in ('softer', 'other color') else {}


def _checked(table, seen):
    findings, broken, asked = [], [], []
    for name, held in table.items():
        try:
            said = held(seen)
        except Exception as error:
            broken.append(f'{name}: {type(error).__name__}: {error}'[:300])
            continue
        if said is None:
            continue
        asked.append(name)
        if not said.ok:
            faults = [one for one in getattr(said, 'faults', ()) if one.sure >= 0.5]
            findings += [{'id': name, 'why': one.why, 'at': None if one.box is None else [int(v) for v in one.box], **_share(name, one, said, seen)} for one in faults] or [{'id': name, 'why': said.why, 'at': None}]
    return findings, broken, asked


def result(name, given_names, goals=(), results=1, wish='', is_turned=False):
    """One result of so many: what the checks say, facts, the whole of it, and the changed places enlarged, beside the photo where it lies in there as it was."""
    try:
        img = cg.open(name)
    except Exception:
        _say({'isPicture': False, 'facts': [], 'views': [], 'findings': [], 'broken': []})
        return
    photos, lost_photos = _opened(given_names)
    height, width = img.shape[:2]
    source, is_new = _changed(img, photos)
    seen = Seen(img, photos, source, is_new, list(goals), results, wish, is_turned)
    color, share = seen.edge
    facts = [f'{width} wide, {height} high' + (', square' if width == height else '')]
    if (img[..., 3] < 250).any():
        facts.append(f'{float((img[..., 3] < 250).mean()):.0%} of it is see-through')
    facts.append(f'{float(is_new.mean()):.1%} of its pixels differ from {source}, which is as large' if source else f'its edge is {_hex(color[:3])} along {share:.0%}')
    if lost_photos:
        facts.append(f'it was not held against {" and ".join(lost_photos[:3])}{f" and {len(lost_photos) - 3} more" if len(lost_photos) > 3 else ""}, which cannot be read')
    findings, broken, asked = _checked(CHECKS, seen)
    signs, lost, _ = _checked(SIGNS, seen)
    signs = [one for name in SIGNS for one in [sign for sign in signs if sign['id'] == name][:MOST_PLACES]]
    # Of a thing whose photo is not known its shadow may be counted in.
    try:
        facts += [f'thing {n} in {_at(one.box)}, {one.size[0]} wide, {one.size[1]} high' for n, one in enumerate(seen.things, 1) if one.photo]
    except Exception as error:
        broken.append(f'things: {type(error).__name__}: {error}'[:300])
    facts += [f'a place to look at{f" for the question {ASKED_BY[one["id"]]}" if one["id"] in ASKED_BY else ""}, which may be right: {one["why"]}' for one in signs]
    cg.show(img)
    views = ['all of it']
    for box in _boxes(is_new):
        at = _whole(box, (height, width), 0.12)
        cg.show(img if source is None else photos[source], at=at, **({} if source is None else {'beside': img}))
        views.append(f'enlarged, the place ({", ".join(map(str, at))})' + (f': {source} on the left, the finished one on the right' if source else ''))
    global _last
    _last = seen
    _say({'isPicture': True, 'unread': lost_photos, 'facts': facts, 'views': views, 'findings': findings, 'broken': broken + lost, 'checked': asked, 'signs': [one['why'] for one in signs if one['id'] in DOUBTED]})


_last = None
"""What `result` saw last, for `feet_and_rims`."""


def _foot(seen, one):
    """Where its lowest eighth stands, with some of the ground under that."""
    rows, columns = one.mask.shape
    lowest = np.flatnonzero(one.mask[rows - -(-rows // 8):].any(0))
    by, (x0, _, _, y1), (wide, high) = one.size[0] / columns, one.box, one.size
    return _whole((x0 + lowest[0] * by - wide * 0.04, y1 - high / 8, x0 + (lowest[-1] + 1) * by + wide * 0.04, y1 + max(high / 16, 24)), seen.img.shape)


def _rim(seen, one):
    """The window along its outline in which the most pixels are neither it nor the ground. A shadow beside it is the ground."""
    x0, y0, x1, y1 = spot = _whole(one.box, seen.img.shape, 0.02)
    part, half = seen.img[y0:y1, x0:x1], RIM_WIDE // 2
    mask = np.zeros(part.shape[:2], np.uint8)
    left, top, (wide, high) = one.box[0] - x0, one.box[1] - y0, one.size
    mask[top:top + high, left:left + wide] = cv2.resize(one.mask.astype(np.float32), (wide, high), interpolation=cv2.INTER_LINEAR)[:mask.shape[0] - top, :mask.shape[1] - left] > 0.5
    line = cv2.morphologyEx(mask, cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)) > 0
    _, is_shade, by = standing.off_ground(part, seen.edge[0])
    most = cv2.dilate(by, np.ones((13, 13), np.uint8))
    mixed = (cv2.dilate(line.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0) & (by > FAR) & (by < 0.8 * most) & ~(is_shade & (mask == 0))
    many = cv2.boxFilter(mixed.astype(np.float32), -1, (RIM_WIDE, RIM_WIDE), normalize=False, borderType=cv2.BORDER_CONSTANT)
    y, x = np.unravel_index(int(np.argmax(np.where(line, many, -1))), line.shape)
    left, top = (int(np.clip(v - half, 0, max(0, most - RIM_WIDE))) for v, most in ((x + x0, seen.img.shape[1]), (y + y0, seen.img.shape[0])))
    return _whole((left, top, left + RIM_WIDE, top + RIM_WIDE), seen.img.shape)


def feet_and_rims():
    """Of the result that was measured last: the foot of each of its largest things, and the place where its rim is most mixed, beside the same place of its photo."""
    views, broken = [], []

    def put_up(n, one):
        photo = None if one.photo is None else cv2.warpAffine(_last.photos[one.photo], one.way, _last.img.shape[1::-1], flags=cv2.INTER_AREA if np.hypot(*one.way[0, :2]) < 1 else cv2.INTER_CUBIC)
        for what, at in ((f'the foot of thing {n} and the ground under it, for the question stands', _foot(_last, one)), (f'a piece of the rim of thing {n}, for the question edge', _rim(_last, one))):
            cg.show(_last.img if photo is None else photo, at=at, zoom=min(64, CLOSE_WIDE / (at[2] - at[0])), **({} if photo is None else {'beside': _last.img}))
            views.append(f'enlarged, {what}, {_at(at)}' + ('' if photo is None else f': as it is in {one.photo} on the left, the finished one on the right'))
    try:
        for n, one in enumerate(_last.things if _last else [], 1):
            put_up(n, one)
    except Exception as error:
        broken.append(f'feet and rims: {type(error).__name__}: {error}'[:300])
    _say({'views': views, 'broken': broken})


WORDS = re.compile(r'\b(texts?|words?|letters?|lettering|writing|titles?|headlines?|headings?|captions?|slogans?|prices?|names?|says|reads|schrift|worte?|titel|preise?|textos?|palabras?|t[ií]tulos?|precios?)\b', re.I)


def file_words(name, said, drew, others):
    """Whether a layered file has its words only as pixels. `drew`: the program itself set words. It speaks only where a layer is named for words, or
    where the wish or the goals speak of them and no other result, of another size, can be what they mean."""
    from psd_tools import PSDImage
    try:
        file = PSDImage.open(name if os.path.isfile(name) else os.path.join('..', 'given', name))
        layers = [one for one in file.descendants() if not one.is_group()]
    except Exception:
        _say(None)
        return
    if not drew or not layers or any(one.kind == 'type' for one in layers):
        _say(None)
        return
    named = [one.name for one in layers if WORDS.search(one.name.replace('_', ' '))]
    is_meant = any(WORDS.search(one) for one in said)
    for one in others if is_meant and not named else ():
        try:
            height, width = cg.open(one).shape[:2]
        except Exception:
            continue
        is_meant = is_meant and (width, height) == (file.width, file.height)
    _say({'layers': named[:5]} if named or is_meant else None)


def place(name, at):
    """One place of a result, enlarged."""
    img = cg.open(name)
    cg.show(img, at=_whole(at, img.shape[:2], 0.15))
    _say({})


def two(first, second, at=None):
    """Two results: both whole, and the same place of both. `at` counts in the first one."""
    one, other = cg.open(first), cg.open(second)
    cg.show(one)
    cg.show(other)
    views = ['version 1, all of it', 'version 2, all of it']
    if at:
        by = other.shape[1] / one.shape[1], other.shape[0] / one.shape[0]
        cg.show(one, at=_whole(at, one.shape[:2], 0.15))
        cg.show(other, at=_whole([at[0] * by[0], at[1] * by[1], at[2] * by[0], at[3] * by[1]], other.shape[:2], 0.15))
        views += ['version 1, the place, enlarged', 'version 2, the place, enlarged']
    _say({'views': views})


def stages_at(size, seen, places, given_names=()):
    """For each place of a result (width, height) the stages that changed it. `seen`: [stage, file, width, height] of the pictures that the stages left.
    The first of them is held against the given photo that is as large; where there is none, it made the place."""
    pictures = [(stage, cg.open(file)[..., :3].astype(np.float32)) for stage, file, width, height in seen if [width, height] == list(size)]
    photos = [one for one in _opened(given_names)[0].values() if [one.shape[1], one.shape[0]] == list(size)] if pictures else []
    if pictures:
        across, down = pictures[0][1].shape[1::-1]
        photos = [cv2.resize(one[..., :3], (across, down), interpolation=cv2.INTER_AREA).astype(np.float32) for one in photos]
    out = []
    for at in places:
        def part_of(picture):
            height, width = picture.shape[:2]
            x0, y0 = int(at[0] * width / size[0]), int(at[1] * height / size[1])
            return picture[y0:max(y0 + 1, int(np.ceil(at[3] * height / size[1]))), x0:max(x0 + 1, int(np.ceil(at[2] * width / size[0])))]
        by, before = [], [part_of(one) for one in photos]
        for stage, picture in pictures:
            part = part_of(picture)
            if not before or part.size and min(float(np.abs(part - one).mean()) for one in before) > STAGE_CHANGED:
                by.append(stage)
            before = [part]
        out.append(by)
    _say(out)
