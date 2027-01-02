import cv2
import numpy as np

from ._pixels import HALF, box_of, cover_of, on_gray, picture, rounded, same_size, scaled, shrunk
from ._result import Fault, at, result
from ._strange import AROUND, strange_beside_ground
from ._surface import is_other_ground, look_at

COPY, ROOM = 1400, 60
STEP, OVER, LONG = 14, 1.6, 2
ARRIVES, SAME_LINE, SAME_STEP, MET = 0.55, 0.996, 0.8, 0.3
GAP, GAP_SHARE, MOST_NEW = 20, 0.1, 0.6
TOUCHED, CHANGED, STRANGER = 20, 12, 1.3


def _sums(plane, by):
    """The sums within `by` pixels each way; outside of the plane there is nothing."""
    wide = cv2.boxFilter(plane, cv2.CV_64F, (2 * by + 1, 1), normalize=False, borderType=cv2.BORDER_CONSTANT).astype(np.float32)
    return cv2.boxFilter(wide, cv2.CV_64F, (1, 2 * by + 1), normalize=False, borderType=cv2.BORDER_CONSTANT).astype(np.float32)


def _spot(value):
    return np.floor(value + 0.5).astype(np.int64)


class _Looked:
    """The part around the filled place, with its edges."""

    def __init__(self, img, place, box):
        height, width = place.shape
        self.left, self.top = max(0, box[0] - ROOM), max(0, box[1] - ROOM)
        self.part = np.s_[self.top:min(height, box[3] + ROOM), self.left:min(width, box[2] + ROOM)]
        self.hole = place[self.part].astype(np.float32)
        self.high, self.wide = self.hole.shape
        self.count = _sums(np.ones_like(self.hole), 1).astype(np.float64)
        across, down = [], []
        for c in range(3):
            calm = self._mean(img[self.part][..., c].astype(np.float32))
            off = np.zeros_like(calm)
            off[:, 2:-2] = calm[:, 4:] - calm[:, :-4]
            across.append(self._mean(off))
            off = np.zeros_like(calm)
            off[2:-2] = calm[4:] - calm[:-4]
            down.append(self._mean(off))
        self.across, self.down = np.stack(across, axis=-1).astype(np.float64), np.stack(down, axis=-1).astype(np.float64)
        self.steps = np.sqrt((self.across ** 2 + self.down ** 2).sum(axis=-1)).astype(np.float32)
        self._arrivals()

    def _mean(self, plane):
        return (_sums(plane, 1) / self.count).astype(np.float32)

    def wider(self, by):
        return _sums(self.hole, by) > 0.5

    def across_at(self, ys, xs):
        """The direction across the edge at each pixel, and whether the edge is hardest there."""
        a, b = self.across[ys, xs], self.down[ys, xs]
        turn = np.arctan2(2 * (a * b).sum(axis=1), (a * a).sum(axis=1) - (b * b).sum(axis=1)) / 2
        u, v = np.cos(turn), np.sin(turn)
        is_hardest = np.ones(xs.size, bool)
        for k in (-2, -1, 1, 2):
            is_hardest &= self.steps[_spot(ys + v * k), _spot(xs + u * k)] <= self.steps[ys, xs]
        return u, v, is_hardest

    def _arrivals(self):
        """The edges of the photo that run into the place."""
        outer = self.wider(5)
        beside = np.sort(self.steps[self.wider(30) & ~outer])
        rough = OVER * (float(beside[int(beside.size * 0.7)]) if beside.size else 0.0)
        self.least, self.long = max(STEP, rough), max(STEP, LONG * rough)
        near = _sums(self.hole, 8).astype(np.float64)
        on = outer & ~self.wider(4) & (self.steps > self.least)
        on[:8], on[-8:], on[:, :8], on[:, -8:] = False, False, False, False
        ys, xs = np.nonzero(on)
        u, v, ok = self.across_at(ys, xs)
        nx, ny = near[ys, xs + 1] - near[ys, xs - 1], near[ys + 1, xs] - near[ys - 1, xs]
        long = np.sqrt(nx * nx + ny * ny)
        long[long == 0] = 1
        way = (-v * nx + u * ny) / long
        ok &= np.abs(way) >= ARRIVES
        ys, xs, u, v, to = ys[ok], xs[ok], u[ok], v[ok], np.sign(way[ok])
        by = self.across[ys, xs] * u[:, None] + self.down[ys, xs] * v[:, None]
        self.arrive = {"x": xs, "y": ys, "along": np.stack([-v * to, u * to], axis=1), "over": np.stack([u, v], axis=1), "by": by, "step": self.steps[ys, xs]}

    def through(self):
        """Long edges that the photo has on both sides of the place."""
        on = self.arrive["step"] >= self.long
        x, y, along, over, by = (self.arrive[name][on] for name in ("x", "y", "along", "over", "by"))
        size, out = np.sqrt((by * by).sum(axis=1)), []
        for n in range(x.size - 1):
            dx, dy = x[n + 1:] - x[n], y[n + 1:] - y[n]
            far = np.hypot(dx, dy)
            with np.errstate(all="ignore"):
                wx, wy = dx / far, dy / far
            ok = (far >= 25) & (wx * along[n, 0] + wy * along[n, 1] >= SAME_LINE) & (-(wx * along[n + 1:, 0] + wy * along[n + 1:, 1]) >= SAME_LINE)
            m = np.flatnonzero(ok)
            if not m.size:
                continue
            k = m + n + 1
            theirs = by[k] * np.where(over[k] @ over[n] < 0, -1, 1)[:, None]
            good = (theirs @ by[n] >= SAME_STEP * size[n] * size[k]) & (size[n] <= 2 * size[k]) & (size[k] <= 2 * size[n])
            m, theirs = m[good], theirs[good]
            side = np.where(-wy[m] * over[n, 0] + wx[m] * over[n, 1] < 0, -1, 1)
            out.append(np.column_stack([np.full(m.size, x[n]), np.full(m.size, y[n]), far[m], wx[m], wy[m], -wy[m] * side, wx[m] * side, (theirs + by[n]) / 2]))
        return np.concatenate(out) if out else np.zeros((0, 10))

    def met_at(self, x, y, over, by, aside):
        """With how much of its step an edge is met at a place, or so many pixels to the sides of it."""
        met, square = np.full(x.size, -1.0), (by * by).sum(axis=1)
        for off in range(-aside, aside + 1):
            u, v = _spot(x + over[:, 0] * off), _spot(y + over[:, 1] * off)
            ok = (u >= 0) & (v >= 0) & (u < self.wide) & (v < self.high)
            u, v = u.clip(0, self.wide - 1), v.clip(0, self.high - 1)
            step = self.across[v, u] * over[:, :1] + self.down[v, u] * over[:, 1:]
            met = np.where(ok, np.maximum(met, (step * by).sum(axis=1) / square), met)
        return met


def _broken_edge(seen):
    """The longest stretch in which the filling does not show an edge that the photo has on both sides."""
    worst, box = 0, None
    edges = seen.through()
    for first in range(0, len(edges), 2000):
        some = edges[first:first + 2000]
        many = np.maximum(0, np.ceil((some[:, 2] - 11) / 2)).astype(np.int64)
        which = np.repeat(np.arange(len(some)), many)
        if not which.size:
            continue
        k = 6 + 2 * (np.arange(which.size) - np.repeat(np.cumsum(many) - many, many))
        x, y = some[which, 0] + some[which, 3] * k, some[which, 1] + some[which, 4] * k
        ok = (x >= 0) & (y >= 0) & (x < seen.wide) & (y < seen.high)
        ok[ok] = seen.hole[np.floor(y[ok]).astype(np.int64), np.floor(x[ok]).astype(np.int64)] > 0
        which, k, x, y = which[ok], k[ok], x[ok], y[ok]
        is_met = seen.met_at(x, y, some[which, 5:7], some[which, 7:10], 3) >= MET
        spots = np.arange(which.size)
        is_first = np.ones(which.size, bool)
        is_first[1:] = which[1:] != which[:-1]
        begin = np.maximum.accumulate(np.where(is_first, spots, 0))
        last = np.maximum.accumulate(np.where(is_met, spots, -1))
        run = 2 * (spots - np.maximum(last, begin - 1))
        starts = np.flatnonzero(is_first)
        if not starts.size:
            continue
        asked, longest = np.diff(np.append(starts, which.size)), np.maximum.reduceat(run, starts)
        for n in np.flatnonzero((asked >= 8) & (longest >= np.maximum(GAP, GAP_SHARE * some[which[starts], 2]))):
            if longest[n] <= worst:
                continue
            worst = int(longest[n])
            a = starts[n]
            end = k[a + int(np.argmax(run[a:a + asked[n]] == worst))]
            x0, y0, _, wx, wy = some[which[a], :5]
            xs, ys = [x0 + seen.left + wx * one for one in (end - worst, end)], [y0 + seen.top + wy * one for one in (end - worst, end)]
            box = min(xs) - 6, min(ys) - 6, max(xs) + 6, max(ys) + 6
    return box


def _new_edges(seen, stays, long):
    """How many hard edges the filling has that go on from none outside of it, for its size, and around what they lie."""
    beside, bare = _sums(stays[seen.part].astype(np.float32), 4), _sums(1 - seen.hole, 2)
    is_in = (bare < 0.5) & (beside < 0.5)
    on = (seen.steps > LONG * seen.least) & (is_in | (seen.wider(9) & ~seen.wider(5)))
    on[:6], on[-6:], on[:, :6], on[:, -6:] = False, False, False, False
    ys, xs = np.nonzero(on)
    u, v, ok = seen.across_at(ys, xs)
    ys, xs, u, v = ys[ok], xs[ok], u[ok], v[ok]
    ins = is_in[ys, xs]
    ix, iy, iu, iv = xs[ins], ys[ins], u[ins], v[ins]
    ox, oy, ou, ov = xs[~ins], ys[~ins], u[~ins], v[~ins]
    born = np.ones(ix.size, bool)
    if ox.size:
        for n in range(0, ix.size, 512):
            a, b = ix[n:n + 512, None] - ox, iy[n:n + 512, None] - oy
            goes_on = (np.abs(a * ou + b * ov) < 4 + 0.2 * np.abs(a * ov - b * ou)) & (np.abs(iu[n:n + 512, None] * ou + iv[n:n + 512, None] * ov) > 0.85)
            born[n:n + 512] = ~goes_on.any(axis=1)
    if not born.any():
        return 0.0, None
    bx, by = np.sort(ix[born]), np.sort(iy[born])
    low, end = int((bx.size - 1) * 0.1), int((bx.size - 1) * 0.9)
    mass = float(seen.steps[iy[born], ix[born]].astype(np.float64).sum()) / long / seen.least
    return mass, (int(bx[low]) + seen.left, int(by[low]) + seen.top, int(bx[end]) + seen.left, int(by[end]) + seen.top)


def _touched(before, after, stays):
    """Where a thing that stays is not as in the photo. Its outermost pixels are half ground."""
    flat = stays.ravel()
    w, size = stays.shape[1], flat.size
    p = np.flatnonzero(flat[2 * w:size - 2 * w]) + 2 * w
    p = p[(flat[p - 2] > 0) & (flat[p + 2] > 0) & (flat[p - 2 * w] > 0) & (flat[p + 2 * w] > 0)]
    a, b = before.reshape(-1, 4)[p, :3].astype(np.int32), after.reshape(-1, 4)[p, :3].astype(np.int32)
    p = p[(np.abs(a - b) > CHANGED).any(axis=1)]
    if p.size <= TOUCHED:
        return None
    x, y = p % w, p // w
    return int(x.min()), int(y.min()), int(x.max()) + 1, int(y.max()) + 1


class Small:
    """The photo and the filled place on a copy with a long side of `COPY` at most: worked out once, however many fillings are held against them."""

    def __init__(self, before, cover, stays=None):
        """`cover`: the filled place, and `stays`: what was held out of it, both from 0 to 255."""
        self.size, self.place = before.shape[:2], (shrunk(cover, COPY) > 0).astype(np.uint8)
        self.held = np.zeros_like(self.place) if stays is None else (shrunk(stays, COPY) >= HALF).astype(np.uint8)
        x0, y0, x1, y1 = box_of(self.place | self.held) or (0, 0, 1, 1)
        # No look here goes farther out.
        room, (high, wide) = max(ROOM, rounded(AROUND * max(x1 - x0, y1 - y0))), self.place.shape
        self.near = max(0, x0 - room), max(0, y0 - room), min(wide, x1 + room), min(high, y1 + room)
        self.before = self.of(before)

    def of(self, img):
        return scaled(img, COPY, self.near) if max(self.size) > COPY else img

    def own(self, box):
        """That box in the pixels of the photo."""
        (height, width), (high, wide) = self.size, self.place.shape
        by_y, by_x = height / high, width / wide
        return rounded(max(0, box[0] * by_x)), rounded(max(0, box[1] * by_y)), rounded(min(width, box[2] * by_x)), rounded(min(height, box[3] * by_y))


def fill(before, after, mask, stays=None):
    """Whether a filled place goes on as the ground around it: no long edge that breaks in it, no patch, no thing beside it touched.
    `mask`: the filled place; `stays`: a mask of what was held out of it. It is measured on a copy with a long side of 1400 at most.
    Numbers: `rough`, its hard edges that go on from nothing, in lengths of the place; `strange`, how many times stranger than bare ground, None where there is none to compare."""
    before, after = on_gray(picture(before, "before")), on_gray(picture(after, "after"))
    same_size(before, after)
    return judged(Small(before, cover_of(mask, before), None if stays is None else cover_of(stays, before, "stays")), after)


def judged(small, after):
    """What `fill` says of one filling of that place."""
    before, after, place, held, own = small.before, small.of(after), small.place, small.held, small.own
    faults, numbers, box = [], {"rough": 0.0, "strange": None}, box_of(place)
    touched = _touched(before, after, held)
    if box and is_other_ground(look_at(before, after, place * np.uint8(255), None, box)):
        return result([Fault("patch", f"The ground around the filled place{at(own(box))} is not that of the photo any more, so nothing can be told of the filling: give the picture just before it and the one just after it.", own(box))], "", numbers)
    if touched:
        touched = own(touched)
        faults.append(Fault("thing", f"A thing that was to stay was touched{at(touched)}: put its pixels back from the photo.", touched))
    if box:
        seen = _Looked(after, place, box)
        edge = _broken_edge(seen)
        mass, where = _new_edges(seen, held, max(box[2] - box[0], box[3] - box[1]))
        strange = strange_beside_ground(after, place, held)
        numbers.update(rough=mass, strange=strange and strange[0])
        if edge:
            edge = own(edge)
            faults.append(Fault("edge", f"A long edge of the ground breaks off in the filled place{at(edge)}: carry it on through there.", edge))
        if where and mass > MOST_NEW:
            where = own(where)
            faults.append(Fault("patch", f"The filled place has hard edges{at(where)} that go on from nothing around it: fill it once more from calmer ground.", where))
        if strange and strange[0] > STRANGER:
            where = own(strange[1])
            faults.append(Fault("patch", f"A patch of the filled place{at(where)} is like nothing on the ground around it: fill it once more from the ground beside it.", where))
    return result(faults, "The filled place goes on as the ground around it does.", numbers)
