"""What a careless mask leaves standing at its rim: the head above a body, the handle of a mug, the dark line where a thing stood. Whoever fills the place takes it for something that goes on
behind the thing, and carries it on. So it is not shown to the network that fills (groundfill.py), and where it is the thing's own, it is told.

It is looked for on a small copy, by two signs, and ends near the thing by both. Either it lies at the rim and hardly has its like in the ground farther off: boards, patterns, horizons and light go on, or come
again elsewhere. Or the thing itself runs on over the rim without an edge. It is the thing's own only where no outline lies between the two, for around a whole thing there is one."""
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
OUTLINE, WAY, FEW, LEAST = 16, 12, 10, 12
"""No outline is in between where the color makes no larger step than that on the way in over the rim, so many cells long; on so many of a hundred ways that is enough. And it is told from so many cells on."""
SMOOTH, MUCH = 3, 0.1
"""The thing runs on over the rim where one area without an edge, in steps smaller than that, fills such a share of the place and goes on beside it."""
SLIVER, INWARDS, THIN, TWICE = 0.05, 0.6, 0.08, 2
"""Only a sliver of it looks out where it fills such a share of the place, reaches so much of the way in to the middle and no farther out than that, in lengths, and is so many times larger inside than outside."""
AS_LARGE, BEYOND, AGAIN = 3, (4, 10), 0.25
"""One brick has others of its kind: of its color, and not so many times larger or smaller. And so many cells beyond its outline such a share of the ground has its color again."""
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


def _apart(colors, one):
    return np.sqrt(((colors - one) ** 2).sum(-1))


def _areas(color, some, step):
    """The areas of these cells in which the color runs on in steps smaller than that: how many, a number for each cell, 0 where there is an edge, and how far from the place each reaches."""
    flat = some.copy()
    for first, second in ((np.s_[:-1], np.s_[1:]), (np.s_[:, :-1], np.s_[:, 1:])):
        runs_on = ((color[first] - color[second]) ** 2).sum(2) < step ** 2
        flat[first] &= runs_on | ~some[second]
        flat[second] &= runs_on | ~some[first]
    return cv2.connectedComponents(flat.astype(np.uint8), connectivity=4)


def _farthest(many, areas, away):
    out = np.zeros(many)
    np.maximum.at(out, areas.ravel(), away.ravel())
    return out


def _areas_at_the_rim(color, hole, away, cell):
    """The areas without an edge that come close to the rim, end near it, and are no large part of what lies around."""
    many, areas = _areas(color, ~hole, FLAT)
    farthest, nearest = _farthest(many, areas, away), np.full(many, np.inf)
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


def _is_own(color, hole, on):
    """Whether the thing goes on over the rim into that piece, with no outline in between."""
    deep = cv2.distanceTransform(hole.astype(np.uint8), cv2.DIST_L2, 5)
    at = np.stack(np.nonzero(hole & (deep <= 1.5) & (cv2.dilate(on.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0)))
    inwards = np.stack(np.gradient(cv2.GaussianBlur(deep, (0, 0), 2)))[:, *at]
    way = at + inwards / (np.hypot(*inwards) + 1e-9) * np.arange(-2, WAY + 1)[:, None, None]
    ys, xs = (np.clip(np.rint(way[:, side]).astype(int), 0, hole.shape[side] - 1) for side in (0, 1))
    steps = np.sqrt((np.diff(color[ys, xs], axis=0) ** 2).sum(-1)).max(0)
    return steps.size > 0 and np.percentile(steps, FEW) <= OUTLINE


def _wider(mark, cells):
    return cv2.dilate(mark.astype(np.uint8), np.ones((2 * cells + 1, 2 * cells + 1), np.uint8)).view(bool)


def _is_of_the_ground(color, hole, areas, inner, outer, one, its):
    """Whether the ground has the like of that area: others of its color that are about as large, or its color again beyond the outline of what looks out of the place, `its`."""
    size = inner + outer
    mean = np.stack([np.bincount(areas.ravel(), color[..., channel].ravel()) for channel in range(3)], 1) / np.maximum(1, size)[:, None]
    alike = (_apart(mean, mean[one]) < 2 * SAME) & (size * AS_LARGE > size[one]) & (size < size[one] * AS_LARGE) & (outer > inner)
    alike[[0, one]] = False
    beyond = _wider(its, BEYOND[1]) & ~_wider(its, BEYOND[0]) & ~hole
    return np.count_nonzero(alike) > 1 or beyond.any() and (_apart(color[beyond], color[its].mean(0)) < 2 * SAME).mean() > AGAIN


def _runs_on_over_the_rim(color, hole, away, edge, cell):
    """Each part of the thing that goes on over the rim without an edge and ends near it. Where more of its color lies elsewhere it is a brick or a board that a wide mask cut. But the color of a gray vase
    lies strewn over any water, too: a sliver of what fills the middle of the place is the thing's own unless the ground has the like of it."""
    many, areas = _areas(color, np.ones_like(hole), SMOOTH)
    inner, outer, all_ = np.bincount(areas[hole], minlength=many), np.bincount(areas[~hole], minlength=many), np.count_nonzero(hole)
    farthest, deep = _farthest(many, areas, away), cv2.distanceTransform(hole.astype(np.uint8), cv2.DIST_L2, 5)
    ends = (outer >= LEAST) & (outer <= all_) & (farthest <= ENDS)
    ends[0] = False
    ends[areas[edge & ~hole]] = False
    is_large = inner >= MUCH * all_
    is_sliver = (inner >= SLIVER * all_) & (inner >= TWICE * outer) & (farthest <= THIN) & (_farthest(many, areas, deep) >= INWARDS * deep.max())
    for one in np.flatnonzero(ends & (is_large | is_sliver)):
        its = (areas == one) & ~hole
        # With its own outline, which is an edge.
        on = _wider(its, 2) & ~hole
        is_rare = is_large[one] and cKDTree(color[~hole & ~on & (away > 2 * cell)]).query_ball_point(color[its], SAME, return_length=True).mean() < outer[one]
        if is_rare or is_sliver[one] and not _is_of_the_ground(color, hole, areas, inner, outer, one, its):
            yield on


def _foreign(color, hole, away, edge, cell):
    """Each piece at the rim that is foreign to the ground, and whether it is the thing's own."""
    far = color[(away > FAR) & ~_areas_at_the_rim(color, hole, away, cell)]
    if len(far) < 2 * GROUND:
        return
    far, foreign, reached = cKDTree(far[::max(1, len(far) // MOST)]), np.zeros_like(hole), -1
    # Each cell takes its time, so it is asked no farther out than what is foreign at the rim goes on.
    for reach in (1.5 * cell, 0.25, 0.5, 1):
        on = ~hole & (away > reached) & (away <= reach)
        foreign[on] = far.query_ball_point(color[on], LIKE, return_length=True) < RARE * far.n
        _, pieces = cv2.connectedComponents(foreign.astype(np.uint8), connectivity=8)
        names = np.unique(pieces[foreign & (away <= 1.5 * cell)])
        if not (np.isin(pieces, names) & (away > reach - 1.5 * cell)).any():
            break
        reached = reach
    ground = color[~hole & ~np.isin(pieces, names) & (away > 2 * cell)]
    if not len(names) or len(ground) < GROUND:
        return
    ground = cKDTree(ground)
    for name in names:
        on = pieces == name
        if away[on].max() > ENDS or (on & edge).any() or np.count_nonzero(on) > np.count_nonzero(hole):
            continue
        if np.isfinite(ground.query(color[on], distance_upper_bound=SAME)[0]).mean() < ELSEWHERE:
            yield on, np.count_nonzero(on) >= LEAST and _is_own(color, hole, on)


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
    edge = _photo_ends(hole.shape, top == 0, top + at[2] == img.shape[0], left == 0, left + at[3] == img.shape[1])
    aside, largest, box = np.zeros_like(hole), 0, None
    for on, is_own in (*((on, True) for on in _runs_on_over_the_rim(color, hole, away, edge, cell)), *_foreign(color, hole, away, edge, cell)):
        aside |= on
        if is_own and np.count_nonzero(on) > largest:
            ys, xs = np.nonzero(on)
            largest, box = len(ys), tuple(int(round(cell * by + home)) for cell, home in ((xs.min(), left), (ys.min(), top), (xs.max() + 1, left), (ys.max() + 1, top)))
    if not aside.any():
        return None
    # Around a piece its colors are mixed with the ground's.
    mark = np.zeros_like(place)
    mark[part] = cv2.resize(cv2.dilate(aside.astype(np.uint8), np.ones((3, 3), np.uint8)), at[:1:-1], interpolation=cv2.INTER_NEAREST).view(bool) & ~place[part]
    return LeftOver(mark, box)
