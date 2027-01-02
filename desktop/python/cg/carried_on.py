"""What a fill network draws on into a place only because a piece of the thing still stands at its rim: the foot of a vase becomes a bowl. The app's guard against it (src/lib/fill/leftOver.ts), with the same numbers and one more.

The network is asked a second time, for the ground without all that lies right around the place. What the photo shows there instead, in the colors of the thing and hanging together with it, was left over. That is
hidden, and the network is asked again. Its first picture stays where there is no such piece, or where hiding it does not take it out of the place."""
import cv2
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

CELL, SIDE = 4, 128
"""Pixels of the view to a cell, for finer differences are texture; and cells to a side."""
REACH, ENDS, FURTHER = 0.3, 0.95, 3
"""It is looked for within that share of the place's length, and ends within so much of that: what goes on belongs to the photo. The photo's own colors are looked up out to so many times that reach."""
THING, BESIDE, STEP = 30, 18, 30
"""Another color than the ground's, in steps of 255: in the place, and beside it; and a step between two neighbors from which on they belong to two things."""
LEAST_THING, COLORS = 0.03, 200
"""Smaller things in the place than this share of it are none, and so many cells stand for the colors of the rest."""
OWN, NEARER = 14, 0.5
"""It has the thing's color where that is so near, or so many times nearer than the ground's."""
LEAST_CELLS, CLEARLY, MOSTLY = 8, 45, 0.7
"""A piece of it has so many cells, is so far from the ground's color, and what is said of it holds for so much of it."""
GOES_ON, SAME, SMOOTH, ALIKE = 0.15, 14, 10, 5
"""What goes on with so small a step along more than this share of its edge belongs to the photo. Smaller steps than `SMOOTH` between neighbors are those of even ground."""
SOFT = 2
"""The soft edge that goes with it, in cells."""
REDRAWN, GONE, LEAST_GONE, SEEN_ANYWHERE = 0.5, 0.65, 0.01, 30
"""The network drew the thing where its color is so many times nearer to the thing's than the ground's is, and did not where it is so far from it. As much of the place has to be cured,
or so many cells: a blot of that size is seen in a place of any size. That last number the app has not."""

_WIDE = np.ones((3, 3), np.uint8)


def _cells(picture):
    return cv2.resize(np.asarray(picture, np.float32), (SIDE, SIDE), interpolation=cv2.INTER_AREA)


def _apart(one, other):
    return np.sqrt(((one - other) ** 2).sum(-1))


def _round(mark):
    """That mark and all cells next to it."""
    return cv2.dilate(mark.view(np.uint8), _WIDE).view(bool)


def _away(hole, down, across):
    """How far each cell lies from the place, along the sides, where a cell is so high and so wide."""
    out = np.where(hole, 0.0, np.inf)
    for axis, step in ((1, across), (0, down)):
        at = np.expand_dims(np.arange(SIDE) * step, 1 - axis)
        out = np.minimum(np.minimum.accumulate(out - at, axis) + at, np.flip(np.minimum.accumulate(np.flip(out + at, axis), axis), axis) - at)
    return out


def _hanging_together(cells, photo, most=np.inf):
    """A number for each group of neighbors among those cells with no step between two of them as large as `most`; -1 for the others."""
    number = np.arange(SIDE * SIDE).reshape(SIDE, SIDE)
    first, second = [], []
    for a, b in ((np.s_[:, :-1], np.s_[:, 1:]), (np.s_[:-1], np.s_[1:]), (np.s_[:-1, :-1], np.s_[1:, 1:]), (np.s_[:-1, 1:], np.s_[1:, :-1])):
        joined = cells[a] & cells[b] & (_apart(photo[a], photo[b]) < most)
        first.append(number[a][joined])
        second.append(number[b][joined])
    first, second = np.concatenate(first), np.concatenate(second)
    _, groups = connected_components(coo_matrix((np.ones(len(first), bool), (first, second)), (number.size, number.size)), directed=False)
    return np.where(cells, groups.reshape(SIDE, SIDE), -1)


def _touched(cells, by):
    """Those of the cells that can be reached from `by`, step by step over them."""
    groups = cv2.connectedComponents(cells.astype(np.uint8), connectivity=8)[1]
    return cells & np.isin(groups, np.unique(groups[cells & _round(by)]))


def _nearest(photo, cells):
    """How near the color of each cell comes to one of those cells."""
    some = photo[cells]
    if not len(some):
        return np.full((SIDE, SIDE), np.inf)
    some = some[np.arange(min(COLORS, len(some))) * len(some) // min(COLORS, len(some))]
    return cKDTree(some).query(photo)[0]


def without_what_was_left(view, hole, drawn, window, length, draw):
    """`view`: the window as the network sees it, 512 by 512, RGB, with what stands in the place now; `hole`: what of it is not shown; `drawn`: what the network made of that; `window`: how many pixels of the photo
    it is high and wide; `length`: of the place, in the same; `draw(view, hole)`: the network. A mark in the view of what was left over, and the network's picture without it; or None where the first one is to be taken."""
    down, across = window[0] / SIDE, window[1] / SIDE
    reach, hidden = REACH * length, hole.reshape(SIDE, CELL, SIDE, CELL).sum((1, 3))
    inside = 2 * hidden >= CELL ** 2
    away = _away(inside, down, across)
    ground = _cells(draw(view, hole | np.kron(away <= reach, np.ones((CELL, CELL), bool))))
    photo, first = _cells(view), _cells(drawn)
    off, many = _apart(photo, ground), np.count_nonzero(inside)
    least = min(LEAST_GONE * many, SEEN_ANYWHERE)
    redrawn = inside & (off >= BESIDE) & (_apart(first, photo) < REDRAWN * off)
    others = _nearest(photo, (away > reach) & (away <= FURTHER * reach))

    groups = _hanging_together(inside & (off >= THING), photo, STEP)
    numbers, sizes = np.unique(groups[groups >= 0], return_counts=True)
    thing = np.isin(groups, numbers[sizes >= LEAST_THING * many])
    # A loose mask takes ground along: what the network drew again and what stands farther out as well is no color of the thing.
    own = thing & (~redrawn | (others > SAME))
    if not own.any():
        return None
    colors, core = _nearest(photo, own), thing & ~redrawn
    left = (hidden < CELL ** 2) & (away <= reach) & (off >= BESIDE) & (colors < np.maximum(OWN, np.minimum(NEARER * off, others)))
    met = thing.copy()
    while True:
        more = _round(met & inside) & left & ~met
        if not more.any():
            break
        met |= more

    grounds = _hanging_together(~inside, photo, SAME)

    def was_left(piece):
        size = np.count_nonzero(piece)
        if size < LEAST_CELLS or away[piece].max() > ENDS * reach or np.count_nonzero(_touched(redrawn & ~piece, piece)) < least:
            return False
        if _share_that_goes_on(piece, photo, ~inside, (away > reach) | (off >= BESIDE)) > GOES_ON or off[piece].mean() < CLEARLY:
            return False
        # Its color stands nowhere farther out. Or the ground has that color, too: then it does not hang together with that ground, is all in the thing's own, and has light and shade as no ground has.
        if (others[piece] > SAME).mean() >= MOSTLY:
            return True
        if np.isin(grounds[piece], np.unique(grounds[~inside & (away > reach)])).mean() >= MOSTLY:
            return False
        groups = _hanging_together(np.where(inside, (off >= BESIDE) | core, piece), photo, SMOOTH)
        return colors[piece].mean() <= SAME / 2 and np.isin(groups[piece], np.unique(groups[core])).mean() < MOSTLY

    aside = np.zeros((SIDE, SIDE), bool)
    # All that hangs together; where that is none of the thing, what hangs together without an edge.
    for most in (np.inf, STEP):
        if not aside.any():
            groups = _hanging_together(left, photo, most)
            for number in np.unique(groups[met & left & ~inside]):
                piece = groups == number
                if was_left(piece):
                    aside |= piece
    if not aside.any():
        return None
    for _ in range(SOFT):
        aside = _round(aside)
    mark = np.kron(aside, np.ones((CELL, CELL), bool)) & ~hole
    last = draw(view, hole | mark)
    gone = redrawn & (_apart(_cells(last), photo) > GONE * off)
    cured = np.count_nonzero((_touched(gone, aside) | (gone & aside)) & (others > ALIKE))
    return None if cured < least else (mark, last)


def _share_that_goes_on(piece, photo, outside, may):
    """Over what share of its edge the ground beside that piece goes on from it with hardly a step."""
    edge = _round(piece) & ~piece & outside
    small = np.zeros((SIDE, SIDE), bool)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dy or dx:
                here, there = (tuple(slice(max(0, d), SIDE + min(0, d)) for d in way) for way in ((dy, dx), (-dy, -dx)))
                small[here] |= piece[there] & (_apart(photo[here], photo[there]) < SAME)
    return np.count_nonzero(edge & small & may) / max(1, np.count_nonzero(edge))
