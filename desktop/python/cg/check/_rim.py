import math

import numpy as np

from ._pixels import HALF, Parts, box_of, cover_of, picture, rounded, scaled, shrunk
from ._result import Fault, at, percent, result, side_of

SURE = 0.7
LOOKED, CHANGES = 400, 30
ROOM, ROOM_LEAST, COPY = 0.12, 8, 1200
CHEWED, OVER, BESIDE = 0.55, 0.013, 0.1
LITTLE, MUCH, FAR, NEAR, NONE, WEAK, PLAIN = 2.5, 14, 14, 2, 5, 0.45, 8
WAVERS, STRETCH, ON = 1.2, 120, 30
LEAST_HOLES = 0.0004

_V = np.arange(256)
_LIGHT = np.where(_V <= 10, _V / 3294.6, ((_V / 255 + 0.055) / 1.055) ** 2.4).astype(np.float32).astype(np.float64)
_K = np.arange(4097) / 4096
_ROOTS = np.where(_K > 0.008856, np.cbrt(_K), 7.787 * _K + 16 / 116).astype(np.float32).astype(np.float64)


def _small_mean(img, edge):
    """A copy whose pixels are each the mean of some of what they cover, cut to whole numbers."""
    height, width = img.shape[:2]
    by = min(1, edge / max(width, height))
    w, h = max(1, rounded(width * by)), max(1, rounded(height * by))

    def edges(size, to):
        first = np.floor(np.arange(to) * size / to).astype(np.int64)
        return first, np.maximum(first + 1, np.floor(np.arange(1, to + 1) * size / to).astype(np.int64))
    (left, right), (top, bottom) = edges(width, w), edges(height, h)
    hops, out = np.maximum(1, (right - left) // 3), np.empty((h, w, 3), np.int32)

    def spots(first, end, hop):
        rows = [np.arange(a, b, hop) for a, b in zip(first, end)]
        many = np.array([len(one) for one in rows])
        return np.concatenate(rows), np.cumsum(many) - many, many
    for hop in np.unique(hops):
        on = hops == hop
        (ys, y_from, y_many), (xs, x_from, x_many) = spots(top, bottom, hop), spots(left[on], right[on], hop)
        sums = np.add.reduceat(np.add.reduceat(img[np.ix_(ys, xs)][..., :3], y_from, axis=0, dtype=np.int64), x_from, axis=1)
        out[:, on] = np.floor(sums / (y_many[:, None] * x_many)[..., None])
    return out


def _on_edges(img, cover, box):
    """The share of the rim on which the photo changes too."""
    height, width = cover.shape
    room = rounded(max(box[2] - box[0], box[3] - box[1]) * 0.06) + 6
    l, t, r, b = max(0, box[0] - room), max(0, box[1] - room), min(width, box[2] + room), min(height, box[3] + room)
    small = _small_mean(img[t:b, l:r], LOOKED)
    h, w = small.shape[:2]
    by = (r - l) / w
    ys = np.minimum(height - 1, t + np.floor((np.arange(h) + 0.5) * by).astype(np.int64))
    xs = np.minimum(width - 1, l + np.floor((np.arange(w) + 0.5) * by).astype(np.int64))
    is_in = cover[np.ix_(ys, xs)] >= HALF
    left = np.zeros((h, w), bool)
    left[2:-2, 2:-2] = is_in[2:-2, 2:-2]
    rim = real = 0
    for u, v in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        y, x = np.nonzero(left)
        ok = ~is_in[y + v, x + u]
        y, x = y[ok], x[ok]
        left[y, x] = False
        rim += y.size
        real += np.count_nonzero(np.abs(small[y - 2 * v, x - 2 * u] - small[y + 2 * v, x + 2 * u]).sum(axis=1) > CHANGES)
    return real / rim if rim else 0.0


def _longest(is_on):
    """The longest line round it, along the sides of its pixels: corners numbered in rows of one more than its width."""
    h, w = is_on.shape
    grid = np.zeros((h + 2, w + 2), np.uint8)
    grid[1:-1, 1:-1] = is_on
    row = w + 2
    starts = np.flatnonzero((grid[1:-1, 1:-1] == 1) & (grid[:-2, 1:-1] == 0)).tolist()
    on, seen, best = grid.ravel().tolist(), set(), []
    # For each way on: where it steps to, and the two pixels ahead, left and right of it.
    ways = ((1, 0, -row, 0), (0, 1, 0, -1), (-1, 0, -1, -1 - row), (0, -1, -1 - row, -row))
    for start in starts:
        if start in seen:
            continue
        sy, sx = divmod(start, w)
        x, y, d, line = sx, sy, 0, []
        while True:
            if d == 0:
                seen.add(y * w + x)
            line.append((x, y))
            dx, dy, a, b = ways[d]
            x += dx
            y += dy
            p = (y + 1) * row + x + 1
            if not on[p + b]:
                d = (d + 1) % 4
            elif on[p + a]:
                d = (d + 3) % 4
            if x == sx and y == sy and d == 0:
                break
        if len(line) > len(best):
            best = line
    return np.array(best, np.float64).reshape(-1, 2)


def _lab(img):
    r, g, b = (_LIGHT[img[..., c]] for c in range(3))

    def root(v):
        return _ROOTS[np.minimum(4096, np.floor(v * 4096 + 0.5).astype(np.int64))]
    x, y, z = root((0.412453 * r + 0.35758 * g + 0.180423 * b) / 0.950456), root(0.212671 * r + 0.71516 * g + 0.072169 * b), root((0.019334 * r + 0.119193 * g + 0.950227 * b) / 1.088754)
    raw = np.stack([116 * y - 16, 500 * (x - y), 200 * (y - z)], axis=-1).astype(np.float32).astype(np.float64)
    out = raw.copy()
    out[1:-1, 1:-1] = raw[1:-1, 1:-1] / 2 + (raw[1:-1, :-2] + raw[1:-1, 2:] + raw[:-2, 1:-1] + raw[2:, 1:-1]) / 8
    return out.astype(np.float32).astype(np.float64)


def _rough_line(img, cover):
    """How far the line wavers where the photo has no edge under it: at its worst stretch, over how much of it, with an edge beside how much of that stretch, and where."""
    h, w = cover.shape
    line = _longest(cover >= HALF)
    n = len(line)
    if n < STRETCH:
        return 0.0, 0.0, 0.0, (0.0, 0.0)
    lab = _lab(img)

    def evened(by):
        reach = math.ceil(by * 2.5)
        weight = np.exp(-(np.arange(-reach, reach + 1) ** 2) / 2 / by / by)
        out = np.zeros((n, 2), np.float32)
        for j, one in zip(range(-reach, reach + 1), weight / weight.sum()):
            out = (out + np.roll(line, -j, axis=0) * one).astype(np.float32)
        return out.astype(np.float64)
    little, much = evened(LITTLE), evened(MUCH)
    way = np.roll(little, -4, axis=0) - np.roll(little, 4, axis=0)
    long = np.hypot(way[:, 0], way[:, 1])
    long[long == 0] = 1
    nx, ny, x, y = way[:, 1] / long, -way[:, 0] / long, little[:, 0], little[:, 1]
    here, other = np.zeros(n), np.zeros(n)

    def color(at_x, at_y):
        return lab[np.floor(at_y + 0.5).astype(np.int64).clip(0, h - 1), np.floor(at_x + 0.5).astype(np.int64).clip(0, w - 1)]
    for t in range(-FAR, FAR + 1):
        step = np.sqrt(((color(x + nx * (t - 1.5), y + ny * (t - 1.5)) - color(x + nx * (t + 1.5), y + ny * (t + 1.5))) ** 2).sum(axis=1))
        if abs(t) <= NEAR:
            here = np.maximum(here, step)
        elif abs(t) > NEAR + 1:
            other = np.maximum(other, step)
    # Where the photo ends, or where an edge lies under the line, nothing wavers.
    is_off = (np.minimum(np.minimum(x, y), np.minimum(w - x, h - y)) >= NEAR + 1) & ~((here >= NONE) & (here >= other * WEAK))
    off = np.where(is_off, np.hypot(x - much[:, 0], y - much[:, 1]), 0).astype(np.float32).astype(np.float64)
    is_plain = is_off & (off > 0) & (other > PLAIN)
    round_twice = np.concatenate([[0], np.cumsum(np.concatenate([off, off[:STRETCH]]))])
    first = np.arange(0, n, ON)
    means = (round_twice[first + STRETCH] - round_twice[first]) / STRETCH
    best = int(np.argmax(means))
    worst, start = (float(means[best]), int(first[best])) if means[best] > 0 else (0.0, 0)
    beside = np.count_nonzero(is_plain[(start + np.arange(STRETCH)) % n]) / STRETCH
    mid = little[int(start + STRETCH / 2) % n]
    return worst, np.count_nonzero(off > WAVERS) / n, beside, (mid[0], mid[1])


def rim(img, mask):
    """Whether a cut-out can be built on: its rim lies on the photo's own edges, and is not ragged where the photo shows none.
    `img`: the photo; `mask`: the thing in it. A hole is told and is no fault, for it may be the opening of a handle.
    Numbers: `on_edge`, the share of the rim on an edge of the photo, 0.7 and more is sure; `wavers`, `worst`, `beside` of its line;
    `frame`, the share of the picture it fills; `holes`, their boxes, and `hole`, their share of the thing."""
    img = picture(img)
    cover = cover_of(mask, img)
    good, box = "The rim lies on the photo's own edges.", box_of(cover)
    solid = cover >= HALF
    all_on = np.count_nonzero(solid)
    if not all_on:
        return result([Fault("nothing", "The mask is empty: there is no thing in it.")], good, {"on_edge": 0.0, "frame": 0.0, "hole": 0.0, "holes": []})
    height, width = cover.shape
    x0, y0, x1, y1 = box
    on_edge = _on_edges(img, cover, box)
    gaps = Parts(~solid[y0:y1, x0:x1], 4)
    is_hole = ~gaps.touches
    many = int(gaps.pixels[is_hole].sum())
    holes = [tuple(int(v) for v in one + (x0, y0, x0, y0)) for one, pixels in sorted(zip(gaps.boxes[is_hole], gaps.pixels[is_hole]), key=lambda one: -one[1]) if pixels >= all_on * LEAST_HOLES] if many and many >= all_on * LEAST_HOLES else []
    room = rounded(max(x1 - x0, y1 - y0) * ROOM) + ROOM_LEAST
    l, t, r, b = max(0, x0 - room), max(0, y0 - room), min(width, x1 + room), min(height, y1 + room)
    small, small_cover = scaled(img[t:b, l:r], COPY), shrunk(cover[t:b, l:r], COPY)
    worst, wavers, beside, spot = _rough_line(small, small_cover)
    faults = []
    if on_edge < SURE:
        faults.append(Fault("off edge", f"Only {percent(on_edge)} of the rim{at(box)} lies on an edge of the photo: look at the mask there, and draw it along the thing's own edge."))
    if worst > CHEWED and wavers > OVER and beside > BESIDE:
        by_x, by_y = (r - l) / small_cover.shape[1], (b - t) / small_cover.shape[0]
        half = STRETCH / 4
        place = rounded(max(0, l + (spot[0] - half) * by_x)), rounded(max(0, t + (spot[1] - half) * by_y)), rounded(min(width, l + (spot[0] + half) * by_x)), rounded(min(height, t + (spot[1] + half) * by_y))
        faults.append(Fault("ragged", f"The edge of the thing is ragged {side_of(place, box)}{at(place)}, and the photo shows no edge there: draw the mask along the photo's edge.", place))
    return result(faults, good, {"on_edge": on_edge, "worst": worst, "wavers": wavers, "beside": beside, "frame": all_on / cover.size, "hole": many / all_on, "holes": holes})
