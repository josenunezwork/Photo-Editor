"""Whether a place that was cleared or filled passes for ground: what the app's own two checks see (_rest.py, _fill.py), and what an eye sees besides."""
from dataclasses import dataclass, replace
from functools import cached_property

import cv2
import numpy as np

from .. import left_over, shades
from ..edges import kept as once
from . import _fill, _lines, _patches, _rest, _unlike
from ._grain import smeared
from ._pixels import alike, box_of, cover_of, on_gray, picture, same_size, up_to_1
from ._result import Fault, at, result
from ._seams import Rim, line_along, repeated, step_along
from ._surface import inside

ROOM, LONG = 1.15, 1000
"""The ground is looked at so far around the place, in lengths of it, on a copy whose long side is so many pixels."""
SOME, RIM = 0.15, 4
"""What is filled is all of the mask that is more than `SOME`, and so many pixels around it."""
PLACES, AS_LARGE, WIDER = 3, 0.2, 0.02
"""Of several places so many are looked at, each at least so large beside the largest. Where by such a share more was changed than that, as with a shadow, the rim of it all is looked at, too."""
STANDS_OUT, FEW = 20, 12
"""Pixels that were left of a thing differ so much from what lies around them, and so many are seen."""
BEHIND, ENDS = (15, 18, 21), 0.3
"""So many cells behind the spot where an edge comes up to the rim it is looked for again; with less than such a share of its step it ends there."""
SMEARED = 3
"""How strong a smear is: it lies over most of the place, so it shows more than a filling that has the grain of the ground and lacks its pattern."""
CLOUD, CLOUDED = 15, 1.5
"""So far from the ground, of 255, a soft cloud counts as much as any other fault, and up to so many times as much where it is farther. An edge of as much is seen sooner and counts for more."""
LEFT = {'shadow': 'Its shadow still stands', 'part': 'A part was left out of the mask'}
LAY = 'Lay a piece of the same ground from beside it there, with a soft edge.'


@dataclass
class _Near:
    """The place with the ground around it, small."""
    before: np.ndarray
    after: np.ndarray
    mask: np.ndarray
    rim: np.ndarray
    part: tuple
    left: int
    top: int
    is_right: bool
    is_bottom: bool
    by: float

    def own(self, box):
        """That box in the pixels of the picture."""
        return tuple(int(round(side * self.by + home)) for side, home in zip(box, (self.left, self.top) * 2))

    def of(self, after):
        """The same with that filling."""
        return replace(self, after=cv2.resize(after[self.part], self.mask.shape[::-1], interpolation=cv2.INTER_AREA))


def _near(before, cover):
    """As the photo itself has it, or None where nothing is marked."""
    box = box_of(cover > 255 * SOME)
    if not box:
        return None
    room = int(max(box[2] - box[0], box[3] - box[1]) * ROOM) + 16
    left, top = max(0, box[0] - room), max(0, box[1] - room)
    part = np.s_[top:box[3] + room, left:box[2] + room]
    high, wide = cover[part].shape
    by = max(1.0, max(high, wide) / LONG)
    size = max(1, round(wide / by)), max(1, round(high / by))
    small, mask = (cv2.resize(one, size, interpolation=cv2.INTER_AREA) for one in (before[part], np.divide(cover[part], np.float32(255), dtype=np.float32)))
    more = max(1, round(RIM / by))
    return _Near(small, small, mask, cv2.dilate((mask > SOME).astype(np.uint8), np.ones((2 * more + 1, 2 * more + 1), np.uint8)), part, left, top, left + wide == cover.shape[1], top + high == cover.shape[0], by)


class Place:
    """A photo, and the place in it that was cleared or filled. What the looks need of these two alone is worked out once, however many fillings are held against them."""

    def __init__(self, before, mask, stays=None, name='stays'):
        self.before, self.cover = on_gray(picture(before, 'before')), cover_of(mask, before)
        self.stays = None if stays is None else cover_of(stays, before, name)

    @cached_property
    def near(self):
        return _near(self.before, self.cover)

    @cached_property
    def small(self):
        return _fill.Small(self.before, self.cover, self.stays)

    def seen(self, after):
        """A filling as an eye has it, and the part around the place with it."""
        # Nobody sees the colors that a file keeps under what is clear.
        after = on_gray(picture(after, 'after'))
        same_size(self.before, after)
        return after, self.near and self.near.of(after)


def is_plain(img, mask):
    """Whether the ground around a place has hardly any pattern, as a wall or paper, and no long edge that runs on behind it, as a joint or the corner of a room. The grain of the photo is no pattern.
    False where no ground is to be seen."""
    near = _near(img, cover_of(mask, img))
    return bool(near and _patches.is_calm(near.before, near.mask) and not len(_edges(near).through()))


def _left_standing(before, after, cover):
    """The box of pixels that were to go and are still those of the photo, where they stand out of what lies around them now; None where there are none."""
    box = box_of(cover > 127)
    if not box:
        return None
    left, top = max(0, box[0] - 9), max(0, box[1] - 9)
    part = np.s_[top:box[3] + 9, left:box[2] + 9]
    same = (cover[part] > 127) & alike(after[part], before[part])
    if not same.any():
        return None
    now = np.ascontiguousarray(after[part][..., :3])
    stands = same & (cv2.absdiff(now, cv2.medianBlur(now, 9)).max(axis=-1) > STANDS_OUT)
    if np.count_nonzero(stands) < FEW:
        return None
    x0, y0, x1, y1 = box_of(stands)
    return left + x0, top + y0, left + x1, top + y1


_left_in = once(left_over.find)
"""The photo and the mask are the same for every filling that is tried, and so is what was left standing."""


def _left_out(near, stays):
    """The box of a piece of the thing that its mask left out and that stands there still, or None. `stays`: how far what was to stay covers each pixel of the picture, or None; that is no such piece."""
    found = _left_in(near.before, near.rim > 0)
    if not found or not found.box:
        return None
    x0, y0, x1, y1 = found.box
    part = np.s_[y0:y1, x0:x1]
    is_gone = cv2.absdiff(near.after[part], near.before[part])[..., :3].max(axis=-1) > 2
    if stays is not None:
        left, top, right, bottom = near.own(found.box)
        is_gone |= cv2.resize(stays[top:bottom, left:right], (x1 - x0, y1 - y0), interpolation=cv2.INTER_AREA) > 127
    return None if is_gone[found.aside[part]].mean() > 0.5 else found.box


def _edges(near):
    """The edges around the place with its rim. The app reads them right at the mask, and where the rim was filled, too, they end before that."""
    return _fill._Looked(near.after, near.rim, box_of(near.rim))


def _ending_edges(near, seen):
    """The box of the places where strong edges of the ground come up to the rim and do not go on behind it; None where too few do."""
    box, strong = box_of(near.rim), seen.arrive['step'] >= seen.long
    if not strong.any():
        return None
    x, y, along, over, by = (seen.arrive[name][strong] for name in ('x', 'y', 'along', 'over', 'by'))
    inside, met = np.zeros(x.size, bool), np.zeros(x.size)
    for far in BEHIND:
        u, v = np.rint(x + along[:, 0] * far).astype(int), np.rint(y + along[:, 1] * far).astype(int)
        ok = (u >= 0) & (v >= 0) & (u < seen.wide) & (v < seen.high)
        inside |= ok & (seen.hole[v.clip(0, seen.high - 1), u.clip(0, seen.wide - 1)] > 0)
        met = np.maximum(met, seen.met_at(x + along[:, 0] * far, y + along[:, 1] * far, over, by, 4))
    lost = np.zeros(seen.hole.shape, np.uint8)
    lost[y[inside & (met < ENDS)], x[inside & (met < ENDS)]] = 1
    # The few pixels where one line comes in are one.
    _, lines = cv2.connectedComponents(cv2.dilate(lost, np.ones((7, 7), np.uint8)), connectivity=8)
    many, (high, wide) = np.bincount(lines[lost > 0], minlength=1), near.rim.shape
    is_cut_off = (near.left == 0 and box[0] == 0) or (near.top == 0 and box[1] == 0) or (near.is_right and box[2] == wide) or (near.is_bottom and box[3] == high)
    # Somewhere a line may end by itself. At the rim of the photo there is no other side from which it could go on.
    ends = np.flatnonzero(many >= (2 if is_cut_off else 3))
    if len(ends) < (1 if is_cut_off else 2):
        return None
    x0, y0, x1, y1 = box_of(np.isin(lines, ends) & (lost > 0))
    return x0 + seen.left, y0 + seen.top, x1 + seen.left, y1 + seen.top


def _places(near):
    """Each filled place by itself, and with them what was changed beside them."""
    _, pieces, facts, _ = cv2.connectedComponentsWithStats(near.rim, connectivity=8)
    largest = sorted(range(1, len(facts)), key=lambda one: -facts[one, cv2.CC_STAT_AREA])[:PLACES]
    out = [(pieces == one).astype(np.uint8) for one in largest if facts[one, cv2.CC_STAT_AREA] >= AS_LARGE * facts[largest[0], cv2.CC_STAT_AREA]]
    changed = (np.abs(near.after[..., :3].astype(np.int16) - near.before[..., :3]).max(axis=-1) > 2).astype(np.uint8)
    _, pieces = cv2.connectedComponents(cv2.morphologyEx(changed, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) | near.rim, connectivity=8)
    whole = np.isin(pieces, np.unique(pieces[near.rim > 0])).astype(np.uint8)
    return out + [whole] if np.count_nonzero(whole) > (1 + WIDER) * np.count_nonzero(near.rim) else out


def rest(before, after, mask, kept=None):
    """Whether a thing that was taken away is gone: no piece of it left, no patch that shows, no smear in its place, no shadow of it beside that.
    `mask`: what was to go; `kept`: a mask of what was to stay. A soft shade of the ground itself is no fault, and a clear sky no smear.
    Numbers: `step`, how much darker (below 0) or lighter the filled place is all around its rim; `pattern`, how much of the ground's own pattern it has, 1 as much as beside it."""
    place = Place(before, mask, kept, 'kept')
    return _gone(place, *place.seen(after))


def _gone(place, after, near):
    cover, stays, faults = place.cover, place.stays, []
    own = _rest.judged(place.before, after, cover, stays)
    if not near:
        return own
    left = _left_standing(place.before, after, cover if stays is None else np.where(stays > 127, 0, cover).astype(np.uint8))
    if left:
        faults.append(Fault('left over', f'A piece of it still stands{at(left)}, as a line or some specks: fill that place again, a little wider.', left))
    if any(_rest.SMOOTH in one.why for one in own.faults) and _unlike.is_clear(near.after, near.rim):
        # The pattern of trees or rocks near by is none that a clear sky has to have.
        own = result([one for one in own.faults if _rest.SMOOTH not in one.why], _rest.GONE, own.numbers)
    still, out = shades.beside(near.after, near.mask, near.before), _left_out(near, stays)
    # What is told of a shadow is not told once more as a piece of the thing.
    if out and not (still and inside(out, still[1]) > 0.5):
        faults.append(Fault('left out', left_over.said(near.own(out)), near.own(out)))
    if still:
        what, place = still[0], near.own(still[1])
        faults.append(Fault(what, f'{LEFT[what]}{at(place)}: mark it, too, and nothing else that stands there.', place))
    return result([*own.faults, *faults], own.why, own.numbers)


def fill(before, after, mask, stays=None):
    """Whether a filled place goes on as the ground around it: no long edge that breaks in it, no joint or other fine line that changes at its rim, no patch, no smear, no soft cloud and no even field, no step of light or color and no thin line along its rim, no straight edge and no marks through it that the ground has nowhere, no piece laid again and again, no thing beside it touched.
    `mask`: the filled place; `stays`: a mask of what was held out of it. It is measured on a copy with a long side of 1400 at most, and its fine lines at their own size.
    Numbers: `rough`, its hard edges that go on from nothing, in lengths of the place; `strange`, how many times stranger than bare ground, None where there is none to compare."""
    place = Place(before, mask, stays)
    return _goes_on(place, *place.seen(after))


def _goes_on(place, after, near):
    own = _fill.judged(place.small, after)
    if not near:
        return own
    faults, places = [], _places(near)
    smear = smeared(after, place.cover, 255 * SOME)
    if smear:
        faults.append(Fault('grain', f'The filling is smeared{at(smear)}: it has not the grain of the ground around it. {LAY}', smear, SMEARED))
    elif (even := _unlike.even_field(near.after, near.rim)):
        faults.append(Fault('even', f'The filled place is an even field{at(near.own(even))}: the ground around it is nowhere as even. {LAY}', near.own(even)))
    rims = [Rim(near.after, one, near.rim | one) for one in places]
    steps, thin = [step for step in map(step_along, rims) if step], next((box for box in map(line_along, rims) if box), None)
    sharp, straight = _unlike.edges(near.after, near.rim)
    if steps:
        times, box, than = max(steps)
        faults.append(Fault('step', f'The edge of the filled place shows{at(near.own(box))}: it is {than} the ground right beside it.', near.own(box), max(up_to_1(times / 6), sharp[0] if sharp else 0)))
    elif sharp:
        faults.append(Fault('step', f'The edge of the filled place shows{at(near.own(sharp[1]))}: nothing on the ground around it is as sharp. {LAY}', near.own(sharp[1]), sharp[0]))
    if straight:
        faults.append(Fault('straight', f'A straight edge runs through the filled place{at(near.own(straight))}: the ground around it has none like it. {LAY}', near.own(straight)))
    if thin:
        faults.append(Fault('line', f'A thin line is left along the rim of the filled place{at(near.own(thin))}: take a little more around it into the mask.', near.own(thin), 0.8))
    edges = _edges(near)
    broken = None if any(one.kind == 'edge' for one in own.faults) else _fill._broken_edge(edges)
    if broken:
        faults.append(Fault('edge', f'A long edge of the ground breaks off in the filled place{at(near.own(broken))}: carry it on through there.', near.own(broken)))
    ends = None if broken else _ending_edges(near, edges)
    if ends:
        faults.append(Fault('ends', f'Lines of the ground end at the rim of the filled place{at(near.own(ends))}: carry them on through there.', near.own(ends), 0.8))
    again = next((box for box in (repeated(near.after, one) for one in places[:1]) if box), None)
    if again:
        faults.append(Fault('again', f'One piece of the ground lies several times in the filled place{at(near.own(again))}: lay other ground there.', near.own(again), 0.6))
    much, soft = _unlike.cloud(near.after, near.rim)
    if soft:
        faults.append(Fault('cloud', f'A soft cloud lies in the filled place{at(near.own(soft))}: the calm ground around it goes on without one. {LAY}', near.own(soft), min(CLOUDED, much / CLOUD)))
    # They are the last thing that is looked for: an edge or a joint that was told has steps of its own.
    run = None if own.faults or faults else _unlike.marks(near.after, near.rim)
    if run:
        faults.append(Fault('marks', f'Marks run through the filled place{at(near.own(run))} that the ground around it has nowhere, as across the grain of wood or in a weave of another kind. {LAY}', near.own(run)))
    fine = _lines.changed(after, place.cover, 255 * SOME, RIM)
    if fine:
        much, spot = fine
        faults.append(Fault('lines', f'Joints or other fine lines of the ground are of another width, color or place in the filled place, so{at(spot)}: seen at full size they break at its rim. Lay a strip of each from beside it on through there.', spot, much))
    return result([*own.faults, *faults], own.why, own.numbers)


def both(place, after):
    """What `rest` and `fill` say of one filling of that place."""
    seen = place.seen(after)
    return {'rest': _gone(place, *seen), 'fill': _goes_on(place, *seen)}
