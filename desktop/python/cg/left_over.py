"""What a careless mask leaves standing at its rim: the head above a body, the handle of a mug, the dark line where a thing stood. Whoever fills the place takes it for something that goes on
behind the thing, and carries it on. So it is not shown to the network that fills (groundfill.py), and where it is the thing's own, it is told.

It is looked for on a small copy. It lies at the rim, hardly has its like in the ground farther off, and ends near the thing. Boards, patterns, horizons and light go on, or come again elsewhere."""
from dataclasses import dataclass

import cv2
import numpy as np
from scipy.spatial import cKDTree

from .smaller import smaller

CELLS, ROOM = 96, 1.25
"""The place is so many cells long, and the ground is looked at so far around it, in lengths of the place."""
FAR, LIKE, RARE = 0.25, 8, 0.015
"""From so many lengths off on all is ground. A color is foreign to it where less than such a share of it lies within so many steps (Lab)."""
ENDS, SAME, ELSEWHERE = 0.9, 3, 0.5
"""What reaches farther than that, in lengths, or to the edge of the photo, goes on. What has its like within so few steps anywhere else beside the place, for so much of it, comes again. Both belong to the
photo, and so does what is larger than the place itself."""
FLAT, CLOSE, PART = 4, 3, 0.25
"""A large piece would vouch for its own color as ground. So what runs on without an edge, in steps smaller than that, from so many cells off the rim on, and is a smaller share of all that lies around, does not count as ground."""
OWN, LEAST = 14, 12
"""It is the thing's own where right across the rim the thing has a color within so many steps, and it is told from so many cells on."""
GROUND, MOST = 100, 3000
"""With fewer cells of ground nothing can be said, and more than so many of it say no more."""


STANDS = 'A piece of the thing still stands beside its mask'


def said(box):
    """What the person and the program are told of it."""
    return f'{STANDS} at ({", ".join(map(str, box))}): draw the mask wider there, and clear once more.'


@dataclass
class LeftOver:
    """`aside`: a mark as large as the photo of all that stands there and is no ground; `box`: the largest piece of it that is the thing's own, left, top, right, bottom, or None."""
    aside: np.ndarray
    box: tuple


def _lab(colors):
    return cv2.cvtColor(np.clip(colors / 255, 0, 1).astype(np.float32), cv2.COLOR_RGB2LAB)


def _areas_at_the_rim(color, hole, away, cell):
    """The areas without an edge that come close to the rim, end near it, and are no large part of what lies around."""
    flat = ~hole
    for first, second in ((np.s_[:-1], np.s_[1:]), (np.s_[:, :-1], np.s_[:, 1:])):
        runs_on = ((color[first] - color[second]) ** 2).sum(2) < FLAT ** 2
        flat[first] &= runs_on | hole[second]
        flat[second] &= runs_on | hole[first]
    many, areas = cv2.connectedComponents(flat.astype(np.uint8), connectivity=4)
    farthest, nearest = np.zeros(many), np.full(many, np.inf)
    np.maximum.at(farthest, areas.ravel(), away.ravel())
    np.minimum.at(nearest, areas.ravel(), away.ravel())
    some = (nearest <= CLOSE * cell) & (farthest <= ENDS) & (np.bincount(areas.ravel(), minlength=many) < PART * np.count_nonzero(~hole))
    some[0] = False
    return cv2.dilate(some[areas].astype(np.uint8), np.ones((3, 3), np.uint8)) > 0


def _photo_ends(shape, at_top, at_bottom, at_left, at_right):
    """The cells at those sides of the part that are sides of the photo, too."""
    out = np.zeros(shape, bool)
    out[0], out[-1] = at_top, at_bottom
    out[:, 0] |= at_left
    out[:, -1] |= at_right
    return out


def _is_own(color, inner, at_rim):
    """Whether the thing goes on over the rim there: in two cells or more it has the color of a cell of the thing at most two cells away."""
    many = 0
    for y, x in zip(*np.nonzero(at_rim)):
        near = np.s_[max(0, y - 2):y + 3, max(0, x - 2):x + 3]
        some = color[near][inner[near]]
        many += len(some) > 0 and ((some - color[y, x]) ** 2).sum(1).min() < OWN ** 2
    return many >= 2


def find(img, place):
    """`img` RGBA or RGB, `place` a mark of all that goes. What was left over, as LeftOver, or None."""
    x, y, wide, high = cv2.boundingRect(place.view(np.uint8))
    long = max(wide, high)
    if not long:
        return None
    by, room = max(1, long / CELLS), int(ROOM * long) + 8
    top, left = max(0, y - room), max(0, x - room)
    part = np.s_[top:y + high + room, left:x + wide + room]
    at = (top, left, *place[part].shape)
    size = max(4, round(at[3] / by)), max(4, round(at[2] / by))
    outside, share = smaller(img, place, at, size)
    cell = by / long
    hole, away = share < 0.5, cv2.distanceTransform((share > 1 - 1e-4).astype(np.uint8), cv2.DIST_L2, 5) * cell
    color = np.where(hole[..., None], _lab(smaller(img, ~place, at, size)[0]), _lab(outside))
    far, near = color[(away > FAR) & ~_areas_at_the_rim(color, hole, away, cell)], away <= 1
    if len(far) < 2 * GROUND:
        return None
    far, foreign = far[::max(1, len(far) // MOST)], np.zeros_like(hole)
    foreign[near] = cKDTree(far).query_ball_point(color[near], LIKE, return_length=True) < RARE * len(far)
    beside = foreign & ~hole
    at_rim = beside & (away <= 1.5 * cell)
    _, pieces = cv2.connectedComponents(beside.astype(np.uint8), connectivity=8)
    names = np.unique(pieces[at_rim])
    ground = color[~hole & ~np.isin(pieces, names) & (away > 2 * cell)]
    if not len(names) or len(ground) < GROUND:
        return None
    ground, aside, largest, box = cKDTree(ground), np.zeros_like(hole), LEAST - 1, None
    edge = _photo_ends(hole.shape, top == 0, top + at[2] == img.shape[0], left == 0, left + at[3] == img.shape[1])
    for name in names:
        on = pieces == name
        if away[on].max() > ENDS or (on & edge).any() or np.count_nonzero(on) > np.count_nonzero(hole):
            continue
        if np.isfinite(ground.query(color[on], distance_upper_bound=SAME)[0]).mean() >= ELSEWHERE:
            continue
        aside |= on
        if np.count_nonzero(on) > largest and _is_own(color, foreign & hole, on & at_rim):
            ys, xs = np.nonzero(on)
            largest, box = len(ys), tuple(int(round(cell * by + home)) for cell, home in ((xs.min(), left), (ys.min(), top), (xs.max() + 1, left), (ys.max() + 1, top)))
    if not aside.any():
        return None
    # Around a piece its colors are mixed with the ground's.
    mark = np.zeros_like(place)
    mark[part] = cv2.resize(cv2.dilate(aside.astype(np.uint8), np.ones((3, 3), np.uint8)), at[:1:-1], interpolation=cv2.INTER_NEAREST).view(bool) & ~place[part]
    return LeftOver(mark, box)
