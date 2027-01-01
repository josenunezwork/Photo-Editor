"""Whether a place that was cleared or filled passes for ground: what the app's own two checks see (_rest.py, _fill.py), and what an eye sees besides."""
from dataclasses import dataclass

import cv2
import numpy as np

from .. import shades
from . import _fill, _rest
from ._pixels import box_of, cover_of, up_to_1
from ._result import Fault, at, result
from ._seams import repeated, step_along

ROOM, LONG = 1.15, 1000
"""The ground is looked at so far around the place, in lengths of it, on a copy whose long side is so many pixels."""
SOME, RIM = 0.15, 4
"""What is filled is all of the mask that is more than `SOME`, and so many pixels around it."""
PLACES, AS_LARGE, WIDER = 3, 0.2, 0.02
"""Of several places so many are looked at, each at least so large beside the largest. Where by such a share more was changed than that, as with a shadow, the rim of it all is looked at, too."""


@dataclass
class _Near:
    """The place with the ground around it, small."""
    before: np.ndarray
    after: np.ndarray
    mask: np.ndarray
    rim: np.ndarray
    left: int
    top: int
    by: float

    def own(self, box):
        """That box in the pixels of the picture."""
        return tuple(int(round(side * self.by + home)) for side, home in zip(box, (self.left, self.top) * 2))


def _near(before, after, cover):
    box = box_of(cover > 255 * SOME)
    if not box:
        return None
    room = int(max(box[2] - box[0], box[3] - box[1]) * ROOM) + 16
    left, top = max(0, box[0] - room), max(0, box[1] - room)
    part = np.s_[top:box[3] + room, left:box[2] + room]
    high, wide = cover[part].shape
    by = max(1.0, max(high, wide) / LONG)
    size = max(1, round(wide / by)), max(1, round(high / by))
    before, after, mask = (cv2.resize(one[part], size, interpolation=cv2.INTER_AREA) for one in (before, after, cover.astype(np.float32) / 255))
    more = max(1, round(RIM / by))
    return _Near(before, after, mask, cv2.dilate((mask > SOME).astype(np.uint8), np.ones((2 * more + 1, 2 * more + 1), np.uint8)), left, top, by)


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
    `mask`: what was to go; `kept`: a mask of what was to stay. A soft shade of the ground itself is no fault.
    Numbers: `step`, how much darker (below 0) or lighter the filled place is all around its rim; `pattern`, how much of the ground's own pattern it has, 1 as much as beside it."""
    own = _rest.rest(before, after, mask, kept)
    near = _near(before, after, cover_of(mask, before))
    if not near:
        return own
    cast = shades.find(near.before, near.mask)
    still = cast and shades.still_in(cast, near.before, near.after, near.rim)
    if not still:
        left = shades.find(near.after, np.maximum(near.mask, near.rim))
        still = left and left.box
    faults = [Fault('shadow', f'Its shadow still stands{at(near.own(still))}: take it into the mask, too.', near.own(still))] if still else []
    return result([*own.faults, *faults], own.why, own.numbers)


def fill(before, after, mask, stays=None):
    """Whether a filled place goes on as the ground around it: no long edge that breaks in it, no patch, no step of light or color along its rim, no piece laid again and again, no thing beside it touched.
    `mask`: the filled place; `stays`: a mask of what was held out of it. It is measured on a copy with a long side of 1400 at most.
    Numbers: `rough`, its hard edges that go on from nothing, in lengths of the place; `strange`, how many times stranger than bare ground, None where there is none to compare."""
    own = _fill.fill(before, after, mask, stays)
    near = _near(before, after, cover_of(mask, before))
    if not near:
        return own
    faults, places = [], _places(near)
    steps = [step for step in (step_along(near.after, place, near.rim | place) for place in places) if step]
    if steps:
        times, box, than = max(steps)
        faults.append(Fault('step', f'The edge of the filled place shows{at(near.own(box))}: it is {than} the ground right beside it.', near.own(box), up_to_1(times / 6)))
    again = next((box for box in (repeated(near.after, place) for place in places[:1]) if box), None)
    if again:
        faults.append(Fault('again', f'One piece of the ground lies several times in the filled place{at(near.own(again))}: lay other ground there.', near.own(again), 0.6))
    return result([*own.faults, *faults], own.why, own.numbers)
