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


FAINT, STANDS_OUT, INK, ALIKE, REACH = 4, 2.5, 0.7, 0.45, 0.03
"""Letters or a mark differ so much from the ground right beside them (Lab), and so many times more than that ground differs from itself; and so much of what is taken of them differs the same way. Near by they are nearer
to their color, in the light that falls there, than such a share of the way to the ground; near is so far, in lengths of the place."""
SPECK, CRUMB, OTHERS, ROUNDS, GAP = 12, 3, 3, 6, 6
"""A piece of fewer pixels is none, and beside one that is, of fewer than the second; and where so many times more pieces of that color lie near but apart from the mask, it is a pattern of the ground. From one letter it goes on to the next, so many times at most, over a gap of so many pixels."""


def _lab_u8(rgb):
    out = np.empty(rgb.shape, np.float32)
    for r0 in range(0, rgb.shape[0], 256):
        r1 = min(rgb.shape[0], r0 + 256)
        s = rgb[r0:r1].astype(np.float32)
        s /= 255
        out[r0:r1] = cv2.cvtColor(s, cv2.COLOR_RGB2LAB)
    return out


def _box_dilate(mask, radius):
    if radius <= 0:
        return mask.copy()
    k = 2 * radius + 1
    u = mask.astype(np.uint8)
    h = (cv2.boxFilter(u, cv2.CV_32S, (k, 1), normalize=False, borderType=cv2.BORDER_CONSTANT) > 0).astype(np.uint8)
    return cv2.boxFilter(h, cv2.CV_32S, (1, k), normalize=False, borderType=cv2.BORDER_CONSTANT) > 0


def _light_of(color, on, far, *, need_alone=None):
    """The color that those cells have around each cell, or all of them where none is near; and where that is.
    `need_alone`: optional boolean mask where `is_alone` fallback values are actually read; skips the median when disjoint from `is_alone`."""
    high, wide = on.shape
    if far > 8 and min(high, wide) > 16:
        by = far / 6
        small = (max(2, round(wide / by)), max(2, round(high / by)))
        much_s = cv2.GaussianBlur(cv2.resize(on.astype(np.float32), small, interpolation=cv2.INTER_AREA), (0, 0), 6)
        masked = np.where(on[..., None], color, np.float32(0))
        sum_s = cv2.GaussianBlur(cv2.resize(masked, small, interpolation=cv2.INTER_AREA), (0, 0), 6)
        del masked
        much = cv2.resize(much_s, (wide, high), interpolation=cv2.INTER_LINEAR)
        summed = cv2.resize(sum_s, (wide, high), interpolation=cv2.INTER_LINEAR)
    else:
        much = cv2.GaussianBlur(on.astype(np.float32), (0, 0), far)
        masked = np.where(on[..., None], color, np.float32(0))
        summed = cv2.GaussianBlur(masked, (0, 0), far)
        del masked
    is_alone = much < 1e-3
    np.maximum(much, np.float32(1e-3), out=much)
    summed /= much[..., None]
    del much
    if is_alone.any() and (need_alone is None or (is_alone & need_alone).any()):
        if on.any():
            fallback = np.array([np.median(color[..., c][on]) for c in range(3)], np.float32)
            summed[is_alone] = fallback
        else:
            summed[is_alone] = 0
    return summed, is_alone


def strokes(img, mask, rim):
    """Parts of letters or of a mark of one color that a careless mask left out, too thin for `find`: they touch the rim of what was taken, or what of them was found before. The mask with them, and their box, or None."""
    wider, most = mask, 2 * np.count_nonzero(mask >= 0.5)
    for _ in range(ROUNDS):
        more = _next_strokes(img, wider, rim)
        if more is None or np.count_nonzero(more >= 0.5) > most:
            break
        wider, rim = more, rim | _wider(more >= 0.5, 3)
    if wider is mask:
        return None
    x, y, wide, high = cv2.boundingRect(((wider >= 0.5) & (mask < 0.5)).astype(np.uint8))
    return wider, (x, y, x + wide, y + high)


def _next_strokes(img, mask, rim):
    x, y, wide, high = cv2.boundingRect(rim.astype(np.uint8))
    room = max(wide, high) // 4 + 8
    part = np.s_[max(0, y - room):y + high + room, max(0, x - room):x + wide + room]
    on, taken = mask[part] >= 0.5, rim[part]
    if not taken.any() or not on.any():
        return None
    color = _lab_u8(img[part][..., :3])
    far = max(6, REACH * max(wide, high))
    # Threads and grain are not what is asked for here.
    cv2.GaussianBlur(color, (0, 0), 1, dst=color)
    beside = _box_dilate(taken, int(2 * far)) & ~taken
    if not beside.any():
        return None
    grounds, is_alone = _light_of(color, ~taken, far, need_alone=beside)
    active = on & ~is_alone
    if not active.any():
        return None
    dist_sq = np.zeros(int(np.count_nonzero(beside)), np.float32)
    off_by = np.empty(3, np.float32)
    for c in range(3):
        diff = color[..., c][beside] - grounds[..., c][beside]
        diff *= diff
        dist_sq += diff
        del diff
        off_c = color[..., c][active] - grounds[..., c][active]
        off_by[c] = np.median(off_c)
        del off_c
    np.sqrt(dist_sq, out=dist_sq)
    least = max(FAINT, STANDS_OUT * float(np.median(dist_sq)))
    del dist_sq, beside
    if np.hypot.reduce(off_by) < least:
        return None
    dot = np.zeros(int(np.count_nonzero(active)), np.float32)
    for c in range(3):
        dot += (color[..., c][active] - grounds[..., c][active]) * off_by[c]
    is_ink_on = dot > 0.5 * (off_by ** 2).sum()
    del dot
    if np.count_nonzero(is_ink_on) < INK * len(is_ink_on):
        return None
    # Past early exit: fill `is_alone` on `grounds` if `~taken` had any alone pixels outside `beside`.
    if is_alone.any() and (is_alone & ~taken).any():
        grounds[is_alone] = np.array([np.median(color[..., c][~taken]) for c in range(3)], np.float32) if (~taken).any() else 0
    is_ink = np.zeros_like(on)
    is_ink[active] = is_ink_on
    inks, is_far = _light_of(color, is_ink, far)
    # What was left out has tinted the ground beside it, so that is taken once more without it.
    clear_ground = np.zeros_like(on)
    for r0 in range(0, on.shape[0], 256):
        r1 = min(on.shape[0], r0 + 256)
        c_s = color[r0:r1]
        clear_ground[r0:r1] = ~taken[r0:r1] & (_apart(c_s, inks[r0:r1]) > _apart(c_s, grounds[r0:r1]))
    del grounds
    grounds, _ = _light_of(color, clear_ground, far)
    del clear_ground
    alike = np.zeros_like(on)
    for r0 in range(0, on.shape[0], 256):
        r1 = min(on.shape[0], r0 + 256)
        step_s = _apart(inks[r0:r1], grounds[r0:r1])
        alike[r0:r1] = (_apart(color[r0:r1], inks[r0:r1]) < ALIKE * step_s) & (step_s > least) & ~is_far[r0:r1] & ~taken[r0:r1]
    del inks, grounds, color
    many, pieces, stats, _ = cv2.connectedComponentsWithStats(alike.astype(np.uint8), connectivity=8)
    left, top, across, down, size = stats.T
    is_piece = (size >= SPECK) & (left > 0) & (top > 0) & (left + across < on.shape[1]) & (top + down < on.shape[0])
    is_piece[0] = False
    touches = np.zeros(many, bool)
    touches[np.unique(pieces[_wider(taken, GAP)])] = True
    own = is_piece & touches
    if not own.any() or np.count_nonzero(is_piece & ~touches) > OTHERS * np.count_nonzero(own) or size[own].sum() > np.count_nonzero(on):
        return None
    own |= touches & (size >= CRUMB) & (size < SPECK)
    own[0] = False
    wider = mask.copy()
    wider[part] = np.maximum(wider[part], _wider(own[pieces], 3))
    return wider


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
    return _box_dilate(mark, cells)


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
