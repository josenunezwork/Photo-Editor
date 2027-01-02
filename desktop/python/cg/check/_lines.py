"""Whether the fine lines of the ground, as the joints of boards, go on in a large filled place as they came up to it. It is read at the photo's own size: the other looks see such a place on a small copy, where a line of some pixels is gone."""
import cv2
import numpy as np

from ._pixels import strips
from ._seams import _evened

LONG = 600
"""Pixels. A place that is shorter the other looks see nearly as large as it is."""
DEEP = 24
"""So many pixels to both sides of the rim each line is read along its own way, and once more as many farther out: there it tells how much it changes by itself."""
SLOPES, WIDTHS, MOST = np.arange(-1.5, 1.51, 0.25), (3, 6, 10), 40
"""Steps along the rim for each step out of the place, pixels across, and how many of the strongest lines are read."""
LEAST, TIMES, ALIKE = 4, 2.5, 0.35
"""A line stands out by so many steps of 100 from black to white and by so many times what is usual there. Its two halves outside differ by such a share of it at most, or it is no line but some spots."""
FEW, MUCH = 6, 0.3
"""One line in ten ends by itself, so of fewer nothing is said. It shows where the lines differ in the place by such a share of themselves more than they do farther out."""

_OUT, _IN = np.arange(2, 2 * DEEP + 2).astype(np.float64), -np.arange(2, DEEP + 2).astype(np.float64)
_NEAR, _FAR = np.arange(DEEP), np.arange(DEEP, 2 * DEEP)
"""The pixels out of the rim, and into it, at which the bands are read; and which of them lie right outside, and farther out. In the place it is all of them, as many as right outside."""


def _rims(place):
    """Each outline that is long enough, a point to every pixel of its length, and the way out of the place at each."""
    for line in cv2.findContours(place, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0]:
        if max(cv2.boundingRect(line)[2:]) < LONG:
            continue
        line = _evened(line[:, 0].astype(np.float64), 3)
        far = np.r_[0, np.hypot(*(np.roll(line, -1, axis=0) - line).T).cumsum()]
        line = np.stack([np.interp(np.arange(int(far[-1])), far, np.r_[line[:, k], line[0, k]]) for k in (0, 1)], axis=1)
        way = np.roll(line, -10, axis=0) - np.roll(line, 10, axis=0)
        out = np.stack([way[:, 1], -way[:, 0]], axis=1) / np.maximum(np.hypot(*way.T), 1e-6)[:, None]
        yield line, -out if (_at(place, line, out, np.array([4.0]))[0] > 0).mean() > 0.5 else out


def _at(img, line, out, offs):
    """What lies so many pixels out of the line at each of its points, and where all of that is in the picture."""
    x, y = ((line[:, k, None] + out[:, k, None] * offs).astype(np.float32) for k in (0, 1))
    how = cv2.INTER_LINEAR if img.ndim > 2 else cv2.INTER_NEAREST
    rows = np.concatenate([cv2.remap(img, x[first:end], y[first:end], how, borderMode=cv2.BORDER_REPLICATE) for first, end in strips(len(x))])
    return rows, (x >= 0) & (y >= 0) & (x <= img.shape[1] - 1) & (y <= img.shape[0] - 1)


def _colors(img, line, out, offs):
    rows, _ = _at(img, line, out, offs)
    return cv2.cvtColor(rows.reshape(-1, 1, 3).astype(np.float32) / 255, cv2.COLOR_RGB2LAB).reshape(rows.shape) * np.float32([1, 1.5, 1.5])


def _along(light, which, slope):
    """The mean light along lines of that slope, one for each point of the rim."""
    out = 0
    for k in which:
        low = int(np.floor(slope * _OUT[k]))
        share = np.float32(slope * _OUT[k] - low)
        out = out + np.roll(light[:, k], -low) * (1 - share) + np.roll(light[:, k], -low - 1) * share
    return (out / len(which))[:, None].astype(np.float64)


def _stand(light, which, slope, wide):
    """By how much a line of that width stands out of both its sides, below 0 where it is darker; 0 where it lies between them."""
    own, side = _evened(_along(light, which, slope), wide // 2)[:, 0], int(round(1.5 * wide)) + 1
    one, other = own - np.roll(own, side), own - np.roll(own, -side)
    return np.where(one * other > 0, np.sign(one) * np.minimum(np.abs(one), np.abs(other)), 0)


def _across(rows, offs, which, at, slope, steps, flat):
    """The colors across one line, the mean along its way, without those of its two sides."""
    spot = at + steps[None] + slope * offs[which][:, None]
    low = np.floor(spot).astype(int)
    share, k, n = (spot - low)[..., None].astype(np.float32), which[:, None], len(rows)
    own = (rows[low % n, k] * (1 - share) + rows[(low + 1) % n, k] * share).mean(axis=0)
    return own - np.concatenate([own[:flat], own[-flat:]]).mean(axis=0)


def _lines(img, place):
    """Of each fine line that comes up to the place: its spot, how strong it is, and by which share of itself it differs in the place and farther out."""
    first, second, found = _NEAR[:DEEP // 2], _NEAR[DEEP // 2:], []
    for line, out in _rims(place):
        n, ground, inside = len(line), _colors(img, line, out, _OUT), _colors(img, line, out, _IN)
        (beside, seen), (own, seen_in) = _at(place, line, out, _OUT), _at(place, line, out, _IN)
        is_free, best = ((beside == 0) & seen).all(axis=1) & ((own > 0) & seen_in).all(axis=1), np.zeros((n, 3))
        for slope in SLOPES:
            for wide in WIDTHS:
                one, other = (_stand(ground[..., 0], half, slope, wide) for half in (first, second))
                much = np.where(one * other > 0, np.minimum(np.abs(one), np.abs(other)), 0)
                more = much > best[:, 0]
                best[more] = np.stack([much[more], np.full(more.sum(), slope), np.full(more.sum(), wide)], axis=1)
        least, is_taken, many = max(LEAST, TIMES * np.median(best[:, 0])), np.zeros(n, bool), 0
        for at in np.argsort(-best[:, 0]):
            much, slope, wide = best[at]
            if much < least or many >= MOST:
                break
            if is_taken[at]:
                continue
            wide = int(wide)
            is_taken[np.arange(at - 2 * wide, at + 2 * wide + 1) % n] = True
            if not is_free[at]:
                continue
            steps, flat = np.arange(-2 * wide - 2, 2 * wide + 2.5, 0.5), max(2, wide)

            def read(rows, offs, which, slope, by=0.0):
                return _across(rows, offs, which, at + by, slope, steps, flat)

            def off(rows, offs, which):
                # A line that lies a pixel beside goes on for the eye.
                return min(((read(rows, offs, which, slope, by) - near) ** 2).sum() for by in (-1, -0.5, 0, 0.5, 1))
            apart, slope = min((((read(ground, _OUT, first, one) - read(ground, _OUT, second, one)) ** 2).sum(), one) for one in slope + np.arange(-0.2, 0.201, 0.025))
            near = read(ground, _OUT, _NEAR, slope)
            own = (near ** 2).sum()
            if apart <= ALIKE ** 2 * own:
                found.append((*line[at], own, *(min(1.2, np.sqrt(off(*one) / own)) for one in ((inside, _IN, _NEAR), (ground, _OUT, _FAR)))))
                many += 1
    return np.array(found).reshape(-1, 5)


def changed(img, cover, least, rim):
    """Where the fine lines of the ground change as they run into a filled place: how plainly, 1 at the least that shows, and a box around the spot of the plainest; None where they go on, or where there are too few to tell.
    Filled is where `cover` is more than `least`, and so many pixels around it, its `rim`."""
    x, y, wide, high = cv2.boundingRect((cover > least).view(np.uint8))
    if max(wide, high) + 2 * rim < LONG:
        return None
    room = 3 * DEEP + rim
    left, top = max(0, x - room), max(0, y - room)
    part = np.s_[top:y + high + room, left:x + wide + room]
    found = _lines(np.ascontiguousarray(img[part][..., :3]), cv2.dilate((cover[part] > least).view(np.uint8), np.ones((2 * rim + 1, 2 * rim + 1), np.uint8)))
    if len(found) < FEW:
        return None
    more = found[:, 3] - found[:, 4]
    if more.mean() < MUCH:
        return None
    u, v = found[np.argmax(more * np.sqrt(found[:, 2])), :2]
    return min(2.0, more.mean() / MUCH), (max(0, int(left + u) - DEEP), max(0, int(top + v) - DEEP), min(img.shape[1], int(left + u) + DEEP), min(img.shape[0], int(top + v) + DEEP))
