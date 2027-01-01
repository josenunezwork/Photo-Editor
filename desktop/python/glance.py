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
from cg import check

MOST_PLACES, CHANGED, FAR, STAGE_CHANGED = 4, 14, 22, 5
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
    def thing(self):
        """The mask of the one thing that stands on a new ground, still at its place in the photo; None where that is not so."""
        if self.source is None:
            return None
        try:
            cut = cg.cutout(self.photos[self.source])
        except (cg.NothingFound, RuntimeError):
            return None
        mask = cut.mask
        inside, outside = mask > 0.9, mask < 0.1
        if not cut.sure or not inside.any() or not outside.any():
            return None
        return mask if self.is_new[inside].mean() < 0.5 and self.is_new[outside].mean() > 0.6 else None

    def says(self, words):
        return any(words.search(goal) for goal in self.goals)


# Each gives what cg.check gives, or None where the program's own goals do not say that it applies: a check that does not fit the wish would send a
# right result back.
CHECKS = {
    'changed': lambda seen: check.changed(seen.photos[seen.source], seen.img) if seen.source and seen.results == 1 else None,
    'not_empty': lambda seen: check.not_empty(seen.img, *seen.photos.values()) if seen.photos else None,
    'ground': lambda seen: check.ground(seen.photos[seen.source], seen.img, seen.thing) if seen.says(PLAIN) and not seen.says(LAID) and seen.thing is not None else None,
    'thing': lambda seen: check.thing(seen.photos[seen.source], seen.img, seen.thing) if seen.says(KEPT) and not seen.says(LAID) and not LAID.search(seen.wish) and not seen.is_turned and not turns_thing([seen.wish, *seen.goals]) and seen.thing is not None else None,
}
# These say where to look and are no verdict: the eye hears them as places, and they are never held against a result by themselves.
SIGNS = {'pasted': lambda seen: check.pasted(seen.photos[seen.source], seen.img) if seen.source else None}


def _say(value):
    print(json.dumps(value))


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


def given(name):
    """One given photo: its facts, and a view with its ruler."""
    img = cg.open(name)
    height, width = img.shape[:2]
    says = [f'{width} wide, {height} high']
    clear = float((img[..., 3] < 250).mean())
    if clear > 0.01:
        ys, xs = np.nonzero(img[..., 3] > 127)
        box = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1] if len(xs) else None
        says.append(f'{clear:.0%} of it is see-through' + (f'; what is drawn lies in ({", ".join(map(str, box))})' if box else ''))
    else:
        try:
            cut = cg.cutout(img)
            box = [int(v) for v in cut.box]
            says.append(f'cg.cutout(img) finds one thing in ({", ".join(map(str, box))}), {float(cut.mask.mean()):.0%} of the picture' + ('' if cut.sure else f', and is not sure of it: {cut.why}'))
        except (cg.NothingFound, RuntimeError):
            box = None
            says.append('cg.cutout(img) finds nothing that stands out')
        color, share = _ground(img)
        says.append(f'its edge is {_hex(color[:3])} along {share:.0%}')
    cg.show(img)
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


def _changed(img, photos):
    """The given photo that lies in the result just as it was, and the map of what is new; without one, all that is not ground."""
    alike = [(name, one) for name, one in photos.items() if one.shape == img.shape]
    if alike:
        maps = [(name, np.abs(one.astype(np.int16) - img).max(axis=2) > CHANGED) for name, one in alike]
        name, is_new = min(maps, key=lambda one: one[1].mean())
        if is_new.mean() < 0.97:
            return name, is_new
    color, _ = _ground(img)
    return None, np.abs(img - color).max(axis=2) > FAR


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
    photos, unread = {}, []
    for one in given_names:
        try:
            photos[one] = cg.open(one)
        except Exception as error:
            unread.append(f'{one} could not be opened, so nothing was held against it: {type(error).__name__}'[:300])
    height, width = img.shape[:2]
    source, is_new = _changed(img, photos)
    color, share = _ground(img)
    facts = [f'{width} wide, {height} high' + (', square' if width == height else '')]
    if (img[..., 3] < 250).any():
        facts.append(f'{float((img[..., 3] < 250).mean()):.0%} of it is see-through')
    facts.append(f'{float(is_new.mean()):.1%} of its pixels differ from {source}, which is as large' if source else f'its edge is {_hex(color[:3])} along {share:.0%}')
    seen = Seen(img, photos, source, is_new, list(goals), results, wish, is_turned)
    findings, broken, asked = _checked(CHECKS, seen)
    signs, lost, _ = _checked(SIGNS, seen)
    facts += [f'a place to look at, which may be right: {one["why"]}' for one in signs[:MOST_PLACES]]
    cg.show(img)
    views = ['all of it']
    for box in _boxes(is_new):
        at = _whole(box, (height, width), 0.12)
        cg.show(img if source is None else photos[source], at=at, **({} if source is None else {'beside': img}))
        views.append(f'enlarged, the place ({", ".join(map(str, at))})' + (f': {source} on the left, the finished one on the right' if source else ''))
    _say({'isPicture': True, 'facts': facts, 'views': views, 'findings': findings, 'broken': unread + broken + lost, 'checked': asked, 'signs': [one['why'] for one in signs[:MOST_PLACES]]})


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
    views = ['picture 1, all of it', 'picture 2, all of it']
    if at:
        by = other.shape[1] / one.shape[1], other.shape[0] / one.shape[0]
        cg.show(one, at=_whole(at, one.shape[:2], 0.15))
        cg.show(other, at=_whole([at[0] * by[0], at[1] * by[1], at[2] * by[0], at[3] * by[1]], other.shape[:2], 0.15))
        views += ['picture 1, the place, enlarged', 'picture 2, the place, enlarged']
    _say({'views': views})


def stages_at(size, seen, places):
    """For each place of a result (width, height) the stages that changed it. `seen`: [stage, file, width, height] of the pictures that the stages left."""
    pictures = [(stage, cg.open(file)[..., :3].astype(np.float32)) for stage, file, width, height in seen if [width, height] == list(size)]
    out = []
    for at in places:
        by, before = [], None
        for stage, picture in pictures:
            height, width = picture.shape[:2]
            x0, y0 = int(at[0] * width / size[0]), int(at[1] * height / size[1])
            part = picture[y0:max(y0 + 1, int(np.ceil(at[3] * height / size[1]))), x0:max(x0 + 1, int(np.ceil(at[2] * width / size[0])))]
            if before is None or part.size and float(np.abs(part - before).mean()) > STAGE_CHANGED:
                by.append(stage)
            before = part
        out.append(by)
    _say(out)
