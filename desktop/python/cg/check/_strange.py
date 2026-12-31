"""How strange a filled place looks beside bare places of the same picture: for each small patch of it the most alike patch of the ground near by."""
import math

import numpy as np

from ._pixels import box_of, rounded

CELLS, PATCH, AROUND, FAR = 40, 5, 0.8, 0.25
SHARE, MOST, WORST = 0.3, 6000, 0.03
PLACES, LEAST_PLACES, TRIES, SIZES, HAIR, SHOWS = 10, 3, 400, (1, 0.7, 0.5), 1.5, 8


def _cells(part, by):
    rows, cols = np.arange(0, part.shape[0], by), np.arange(0, part.shape[1], by)
    return np.add.reduceat(np.add.reduceat(part, rows, axis=0, dtype=np.int64), cols, axis=1)


def _over_patches(plane):
    table = np.zeros((plane.shape[0] + 1, plane.shape[1] + 1))
    table[1:, 1:] = plane.cumsum(axis=0, dtype=np.float64).cumsum(axis=1)
    n = PATCH
    return table[n:, n:] - table[:-n, n:] - table[n:, :-n] + table[:-n, :-n]


def _worst(offs):
    many = max(1, rounded(offs.size * WORST))
    return float(np.sort(offs)[::-1][:many].mean())


def strange_beside_ground(img, place, stays):
    """How many times as strange the place is as the strangest of some bare places of its shape, and its strangest patch; None where there is no room to compare."""
    box = box_of(place)
    if not box:
        return None
    height, width = place.shape
    left, top, right, bottom = box
    long = max(right - left, bottom - top)
    more, by = rounded(long * AROUND), max(1, rounded(long / CELLS))
    x0, y0, x1, y1 = max(0, left - more), max(0, top - more), min(width, right + more), min(height, bottom + more)
    part = np.s_[y0:y1, x0:x1]
    count = _cells(np.ones((y1 - y0, x1 - x0), np.uint8), by)
    high, wide = count.shape
    across, down = wide - PATCH + 1, high - PATCH + 1
    if across < 1 or down < 1:
        return None
    share = _over_patches(((_cells(place[part], by) * 255).astype(np.float32) / count).astype(np.float32) / 255)
    is_inside, is_ground = np.zeros((high, wide), bool), np.zeros((high, wide), bool)
    is_inside[:down, :across] = share > SHARE * PATCH ** 2
    is_ground[:down, :across] = ~is_inside[:down, :across] & (share < 0.02 * PATCH ** 2)
    ground = np.flatnonzero(is_ground)
    if not is_inside.any() or ground.size < PATCH ** 2:
        return None
    some = ground[::math.ceil(ground.size / MOST)]
    end_y, end_x = min(height, y0 + high * by), min(width, x0 + wide * by)
    others = _cells(stays[y0:end_y, x0:end_x], by) > 0
    is_inside[:down, :across] &= _over_patches(others) < 0.5
    inside = np.flatnonzero(is_inside)
    if not inside.size:
        return None
    cells = (np.stack([_cells(img[part][..., c], by) for c in range(3)], axis=-1) / count[..., None]).astype(np.float32).astype(np.float64).reshape(-1, 3)
    spread = np.array([row * wide + n for row in range(PATCH) for n in range(PATCH)])
    way = FAR * math.sqrt(PATCH ** 2 * 3)

    def told(at):
        """A patch as one row: its colors, and its place, so that what lies far away counts as less alike."""
        return np.concatenate([cells[at[:, None] + spread].reshape(at.size, -1), (at % wide * way)[:, None], (at // wide * way)[:, None]], axis=1)
    bases = told(some)
    squares = (bases ** 2).sum(axis=1)

    def offs_of(at, own=None):
        base, square = (bases, squares) if own is None else (bases[~own[some]], squares[~own[some]])
        rows = told(at)
        best = np.empty(at.size)
        for n in range(0, at.size, 1024):
            mine = rows[n:n + 1024]
            nearest = np.argmin(square - 2 * (mine @ base.T), axis=1)
            best[n:n + 1024] = ((mine - base[nearest]) ** 2).sum(axis=1)
        return np.sqrt(best / (PATCH ** 2 * 3))
    xs, ys = inside % wide, inside // wide
    mid_x, mid_y = xs.sum() / xs.size, ys.sum() / ys.size
    # The same places each time: a number that changed by itself would be no measure.
    seed = 7

    def lot(most):
        nonlocal seed
        seed = seed * 48271 % 2147483647
        return seed % most
    bare, flat_ground = [], is_ground.ravel()
    ways = (np.arange(-PATCH, PATCH + 1)[:, None] * wide + np.arange(-PATCH, PATCH + 1)).ravel()
    for _ in range(TRIES):
        if len(bare) >= PLACES:
            break
        size, x, y = SIZES[lot(len(SIZES))], lot(across), lot(down)
        u, v = np.trunc((xs - mid_x) * size).astype(np.int64) + x, np.trunc((ys - mid_y) * size).astype(np.int64) + y
        ok = (u >= 0) & (v >= 0) & (u < across) & (v < down)
        if np.count_nonzero(~ok) > 0.1 * inside.size:
            continue
        shape = np.unique(v[ok] * wide + u[ok])
        if np.count_nonzero(~flat_ground[shape]) > 0.05 * shape.size:
            continue
        own = np.zeros(flat_ground.size, bool)
        to = (shape[:, None] + ways).ravel()
        own[to[(to >= 0) & (to < own.size)]] = True
        if np.count_nonzero(~own[some]) >= PATCH ** 2:
            bare.append(_worst(offs_of(shape[flat_ground[shape]], own)))
    if len(bare) < LEAST_PLACES:
        return None
    offs = offs_of(inside)
    most, worst = int(inside[np.argmax(offs)]), _worst(offs)
    x, y = x0 + most % wide * by, y0 + most // wide * by
    return 0.0 if worst < SHOWS else worst / (sorted(bare)[int((len(bare) - 1) * 0.9)] + HAIR), (x, y, x + PATCH * by, y + PATCH * by)
