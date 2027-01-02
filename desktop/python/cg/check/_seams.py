"""What an eye sees of a filled place that goes on as the ground does in every spot of it: a step of light or color along its rim, and a piece that was laid again and again."""
import cv2
import numpy as np

LONG, FAR, DEEP = 170, (2, 3, 4, 5, 6, 8, 10, 12), 12
"""The place is so many cells long, and the ground is read so many cells to both sides of its rim. A place that is less than `DEEP` cells deep has no inside to read: letters, a line."""
RINGS, BESIDE = (15, 20, 26), 16
"""The same line so many cells farther out lies on ground alone and crosses the same boards and the same horizon: what it steps by there, in a sixteenth of its length to both sides, is no edge."""
ON_LINE, INSIDE, OUTSIDE, THIN_RINGS, THIN_SHARE = (-2, -1, 0, 1, 2), (-7, -6, -5, -4), (4, 5, 6, 7), (12, 18, 24), 0.3
"""A thin line is looked for right at the rim, held against the ground a little to both sides of it, and against such lines a little farther out; it shows from such a share of the rim on, for a joint of boards may run along a piece of it."""
TIMES, LEAST, SHARE, PLAIN_TIMES, PLAIN_LEAST = 2, 1.5, 0.3, 4, 2.5
"""An edge shows where over such a share of the rim the step is so many times that, and never below so many steps of 100 from black to white; or where on the whole it is plainly more."""
PIECES, PIECE, HOP, APART = 240, 36, 6, 9
"""Pieces of so many cells, in a place that is so many cells long; the next one begins `HOP` farther, on the ground twice that, and another place begins `APART` away."""
ALIKE, HALF_WAY, VISIBLE = 0.8, 0.4, 1.5
"""Two are one from such a likeness on, and only where no two pieces of the ground are as alike. A line is like itself at any step along it, so half way the likeness has to be gone. Nobody sees a pattern weaker than `VISIBLE` of 255."""
CHANCE, MANY, ONE_STEP, MOSTLY = 8, 3, 2, 0.3
"""The likeness has to be so many standard errors from chance (Fisher's), by the number of separate marks in a piece. Soft waves have few of them, and so has a plain piece with an edge in its corner: among thousands of pairs some of
those are alike. What was laid again lies there at one and the same step, give or take `ONE_STEP` cells: so many pieces, and such a share of all that are alike. Waves and boards are alike at any."""
LESS_CHANCE, TOGETHER, MORE_OFTEN = 5, 5, 2
"""A wave that lies there twice has few marks, too. Less is enough where the pieces at one step go so far beyond it together, and half of what all go beyond it, and where a piece has its like so many times more often than on the ground."""
STANDS_OUT = 1.15
"""A piece with so many times the pattern of the ground catches the eye where it lies twice; of a weaker one three have to lie in a row, for a fill takes its ground from somewhere."""


def _small(cover, long_as, room, *others):
    """The part around the place, `long_as` cells to the place's long side: how much of each cell was filled, the same of each other plane, where the part begins, and pixels to a cell."""
    x, y, wide, high = cv2.boundingRect(cover)
    long = max(wide, high)
    more, by = int(long * room) + 8, max(1.0, long / long_as)
    left, top, right, bottom = max(0, x - more), max(0, y - more), min(cover.shape[1], x + wide + more), min(cover.shape[0], y + high + more)
    size, part = (max(8, round((right - left) / by)), max(8, round((bottom - top) / by))), np.s_[top:bottom, left:right]
    return *(cv2.resize(one[part], size, interpolation=cv2.INTER_AREA) for one in (cover.astype(np.float32), *others)), (left, top), by


def _rim(held):
    """The longest line around it, evened, and the way out of it at each point."""
    line = max(cv2.findContours(held, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], key=len, default=np.zeros((0, 1, 2)))[:, 0].astype(np.float64)
    if len(line) < 24:
        return None
    line = _evened(line, max(2, len(line) // 40))
    along = np.roll(line, -1, axis=0) - np.roll(line, 1, axis=0)
    out = np.stack([along[:, 1], -along[:, 0]], axis=1) / np.maximum(np.hypot(*along.T), 1e-6)[:, None]
    x, y = np.rint(line + out * 3).astype(int).T
    ok = (x >= 0) & (y >= 0) & (x < held.shape[1]) & (y < held.shape[0])
    return line, -out if ok.any() and held[y[ok], x[ok]].mean() > 0.5 else out


def _evened(values, by):
    """The mean over `by` points to both sides, round and round."""
    sums = np.concatenate([np.zeros((1, values.shape[1])), np.concatenate([values[-by:], values, values[:by + 1]]).cumsum(axis=0)])
    return (sums[2 * by + 1:-1] - sums[:-2 * by - 2]) / (2 * by + 1)


def _steps(lab, line, out, is_free=None):
    """How far the colors just inside of a line lie from those just outside, for each stretch of it: what both sides come to at the line itself. NaN where a side was not seen."""
    way = np.array(FAR, np.float64)
    at_line = np.linalg.pinv(np.stack([np.ones_like(way), way], axis=1))[0]

    def read(sign):
        x, y = ((line[:, k, None] + out[:, k, None] * way * sign).astype(np.float32) for k in (0, 1))
        ok = ((x >= 0) & (y >= 0) & (x <= lab.shape[1] - 1) & (y <= lab.shape[0] - 1)).all(axis=1)
        if is_free is not None:
            ok &= cv2.remap(is_free, x, y, cv2.INTER_NEAREST).min(axis=1) > 0
        return (cv2.remap(lab, x, y, cv2.INTER_LINEAR) * at_line[None, :, None]).sum(axis=1), ok
    (outside, one), (inside, other) = read(1), read(-1)
    ok = (one & other)[:, None].astype(np.float64)
    # Over a stretch grain comes to nothing, and a step does not.
    by = max(3, len(line) // 14)
    seen = _evened(ok, by)
    step = _evened((inside - outside) * ok, by) / np.maximum(seen, 1e-6)
    step[seen[:, 0] < 0.5] = np.nan
    return step if np.count_nonzero(seen[:, 0] >= 0.5) >= 0.3 * len(line) else None


def _size(step):
    return np.sqrt(step[:, 0] ** 2 + (1.5 * step[:, 1]) ** 2 + (1.5 * step[:, 2]) ** 2)


def _most_beside(values, by):
    """The most within `by` points to both sides, round and round."""
    return np.lib.stride_tricks.sliding_window_view(np.concatenate([values[-by:], values, values[:by]]), 2 * by + 1).max(axis=-1)


class Rim:
    """The rim of a filled place in cells, with the ground around it; `is_deep`: the place has an inside to read."""

    def __init__(self, img, cover, all_filled):
        held, small, filled, (self.left, self.top), self.by = _small(cover, LONG, 1.0, img[..., :3], all_filled.astype(np.float32))
        held = (held > 0.5).astype(np.uint8)
        rim = _rim(held)
        self.is_deep = rim is not None and cv2.distanceTransform(held, cv2.DIST_L2, 3).max() >= DEEP
        if self.is_deep:
            self.line, self.out = rim
            self.lab = cv2.cvtColor(small.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)
            self.is_free = (cv2.dilate((filled > 0.1).astype(np.uint8), np.ones((5, 5), np.uint8)) == 0).astype(np.float32)

    def box(self, on):
        """Around those points of the line, in the pixels of the picture."""
        (x0, y0), (x1, y1) = self.line[on].min(axis=0), self.line[on].max(axis=0)
        return int(self.left + x0 * self.by), int(self.top + y0 * self.by), int(self.left + x1 * self.by) + 1, int(self.top + y1 * self.by) + 1


def line_along(rim):
    """The box of a thin line that lies right on the rim of a filled place, darker or lighter than both its sides; None where there is none, or lines like it lie on the ground around."""
    if not rim.is_deep:
        return None
    light, line, out = rim.lab[..., 0], rim.line, rim.out
    (high, wide), by = light.shape, max(2, len(line) // 50)

    def read(off, is_ground):
        """How much darker, and how much lighter, the line itself is than the nearer of its two sides."""
        rows = []
        for way in ON_LINE, INSIDE, OUTSIDE:
            x, y = ((line[:, k, None] + out[:, k, None] * (np.array(way, np.float64) + off)).astype(np.float32) for k in (0, 1))
            ok = ((x >= 0) & (y >= 0) & (x <= wide - 1) & (y <= high - 1)).all(axis=1)
            if is_ground:
                ok &= cv2.remap(rim.is_free, x, y, cv2.INTER_NEAREST).min(axis=1) > 0
            rows.append((cv2.remap(light, x, y, cv2.INTER_LINEAR), ok))
        (middle, ok), (one, two), (other, three) = rows
        ok, one, other = (ok & two & three)[:, None].astype(np.float64), one.mean(axis=1), other.mean(axis=1)
        much = np.stack([np.minimum(one, other) - middle.min(axis=1), middle.max(axis=1) - np.maximum(one, other)], axis=1)
        seen = _evened(ok, by)
        return np.where(seen > 0.5, _evened(much * ok, by) / np.maximum(seen, 1e-6), np.nan)
    own, grounds = read(0, False), [read(off, True) for off in THIN_RINGS]
    for side in (0, 1):
        seen = np.stack([np.isfinite(one[:, side]) for one in grounds])
        ground = np.sum([_most_beside(np.nan_to_num(one[:, side]), max(2, len(line) // BESIDE)) * on for one, on in zip(grounds, seen)], axis=0) / np.maximum(seen.sum(axis=0), 1)
        on = (np.nan_to_num(own[:, side]) > TIMES * np.maximum(LEAST, ground)) & seen.any(axis=0)
        if on.mean() > THIN_SHARE:
            return rim.box(on)
    return None


def step_along(rim):
    """How many times the step along the rim of a filled place is as large as on the ground around, its box, and how the place is beside that ground; None where no edge shows."""
    if not rim.is_deep:
        return None
    line, out, is_free = rim.line, rim.out, rim.is_free
    lab = cv2.GaussianBlur(rim.lab, (0, 0), 0.8)
    step = _steps(lab, line, out)
    rings = [_size(one) for one in (_steps(lab, line + out * off, out, is_free) for off in RINGS) if one is not None]
    if step is None or not rings:
        return None
    much, seen = _size(step), [np.isfinite(one) for one in rings]
    many = np.sum(seen, axis=0)
    ground = np.sum([_most_beside(np.nan_to_num(one), max(2, len(line) // BESIDE)) * on for one, on in zip(rings, seen)], axis=0) / np.maximum(many, 1)
    usual, own = float(np.mean([np.nanpercentile(one, 80) for one in rings])), float(np.nanpercentile(much, 80))
    on = (np.nan_to_num(much) > TIMES * np.maximum(LEAST, ground)) & (many > 0)
    if on.mean() <= SHARE and not (own > PLAIN_TIMES * usual and own > PLAIN_LEAST):
        return None
    on = on if on.any() else np.nan_to_num(much) >= own
    light, colors = np.nanmean(step[on, 0]), np.hypot(*np.nanmean(step[on, 1:], axis=0))
    how = 'of another color than' if colors > abs(light) else 'lighter than' if light > 0 else 'darker than'
    return own / max(1.0, usual), rim.box(on), how


def repeated(img, cover):
    """Where a piece of the filling lies several times, as left, top, right, bottom; None where none does, or where the ground does the same."""
    _, _, wide, high = cv2.boundingRect(cover)
    if min(wide, high) < PIECE + HOP:
        return None
    held, small, (left, top), by = _small(cover, PIECES, 0.8, img[..., :3])
    light = small.astype(np.float32).mean(axis=-1)
    fine = light - cv2.GaussianBlur(light, (0, 0), 7)
    high, wide, n = *light.shape, PIECE
    if min(high, wide) <= n:
        return None

    def over(plane):
        return cv2.boxFilter(plane, -1, (n, n), anchor=(0, 0), borderType=cv2.BORDER_CONSTANT)[:high - n + 1, :wide - n + 1]
    inside, strong = over((held > 0.5).astype(np.float32)), np.sqrt(over(fine * fine))
    squares = fine.astype(np.float64) ** 2
    slopes = sum(np.gradient(fine.astype(np.float64), axis=axis) ** 2 for axis in (0, 1)) / 2
    # As many as there is room for, by how far the light runs until it is another one; fewer where the pattern stands in one corner.
    marks = 3 * n * n * over(squares) * over(slopes) / np.maximum(2 * np.pi * over(squares * squares), 1e-9)
    if not (inside < 0.02).any():
        return None
    usual = float(np.median(strong[inside < 0.02]))
    least = max(VISIBLE, 0.7 * usual)

    own_mask = inside > 0.9
    own_ys, own_xs = np.nonzero(own_mask)
    oy0, oy1 = (int(own_ys.min()), int(own_ys.max()) + 1) if own_ys.size else (0, 0)
    ox0, ox1 = (int(own_xs.min()), int(own_xs.max()) + 1) if own_xs.size else (0, 0)

    def _corr(y0, x0, y1, x1):
        a, b = fine[y0:y0 + n, x0:x0 + n], fine[y1:y1 + n, x1:x1 + n]
        a, b = a - a.mean(), b - b.mean()
        denom = float(np.sqrt((a * a).sum() * (b * b).sum()))
        return float((a * b).sum() / denom) if denom > 1e-9 else 0.0

    def read(is_own):
        """Of each piece that is strong enough to be seen the likeness, the step to the place where it lies again best, its own place, and how far from chance that is."""
        hop = HOP if is_own else 2 * HOP
        ys, xs = np.nonzero((own_mask if is_own else inside < 0.02)[::hop, ::hop])
        out = []
        for y, x in list(zip(ys * hop, xs * hop))[::max(1, ys.size // (700 if is_own else 250))]:
            if strong[y, x] <= least:
                continue
            t, l = max(0, y - 2 * n), max(0, x - 2 * n)
            b_end, r_end = min(high, y + 3 * n), min(wide, x + 3 * n)
            if is_own:
                t, l = max(t, oy0), max(l, ox0)
                b_end, r_end = min(b_end, oy1 + n - 1), min(r_end, ox1 + n - 1)
            if b_end - t < n or r_end - l < n:
                out.append((0, 0, 0, y, x, 0))
                continue
            where = inside[t:b_end - n + 1, l:r_end - n + 1]
            down, across = np.ogrid[t - y:b_end - n + 1 - y, l - x:r_end - n + 1 - x]
            cand = (where > 0.9 if is_own else where < 0.02) & ((np.abs(down) >= APART) | (np.abs(across) >= APART))
            if not cand.any():
                out.append((0, 0, 0, y, x, 0))
                continue
            like = cv2.matchTemplate(fine[t:b_end, l:r_end], fine[y:y + n, x:x + n], cv2.TM_CCOEFF_NORMED)
            ok = cand & (like[down // 2 + y - t, across // 2 + x - l] < HALF_WAY)
            if not ok.any():
                out.append((0, 0, 0, y, x, 0))
                continue
            at = np.unravel_index(np.where(ok, like, -1).argmax(), like.shape)
            by = np.array([at[0] + t - y, at[1] + l - x])
            third = 0.0
            if is_own and strong[y, x] < STANDS_OUT * usual:
                min_y, max_y = max(0, y - 2 * n), min(high - n, y + 2 * n)
                min_x, max_x = max(0, x - 2 * n), min(wide - n, x + 2 * n)
                vals = []
                for sy, sx in ((y - int(by[0]), x - int(by[1])), (y + 2 * int(by[0]), x + 2 * int(by[1]))):
                    if min_y <= sy <= max_y and min_x <= sx <= max_x:
                        ly, lx = sy - t, sx - l
                        vals.append(float(like[ly, lx]) if 0 <= ly < like.shape[0] and 0 <= lx < like.shape[1] else _corr(y, x, sy, sx))
                third = max(vals, default=0.0)
            much = min(float(like[at]), third) if is_own and strong[y, x] < STANDS_OUT * usual else float(like[at])
            few = min(marks[y, x], marks[y + by[0], x + by[1]])
            out.append((much, *by, y, x, np.arctanh(np.clip(much, 0, 0.9999)) * np.sqrt(max(few - 3, 0))))
        return np.array(out, np.float64).reshape(-1, 6)

    def alike(pieces, chance):
        return pieces[(pieces[:, 0] > ALIKE) & (pieces[:, 5] > chance)]

    def at_one_step(pieces, weights):
        """Of all that lie again at one and the same step those that weigh the most, and how much that is."""
        # Forwards from the one is backwards from the other.
        steps = np.where((pieces[:, 1:2] < 0) | (pieces[:, 1:2] == 0) & (pieces[:, 2:3] < 0), -pieces[:, 1:3], pieces[:, 1:3])
        groups = [np.minimum(np.abs(steps - one), np.abs(steps + one)).max(axis=1) <= ONE_STEP for one in steps]
        best = max(groups, key=lambda one: weights[one].sum(), default=np.zeros(0, bool))
        return pieces[best], weights[best].sum()
    own = read(True)
    likely = alike(own, LESS_CHANCE)
    if len(likely) < MANY:
        return None
    ground = read(False)
    sure = alike(own, CHANCE)
    sure = sure[sure[:, 0] > alike(ground, CHANCE)[:, 0].max(initial=ALIKE)]
    laid, much = at_one_step(sure, np.ones(len(sure)))
    if much < max(MANY, MOSTLY * len(sure)):
        beyond = likely[:, 5] - LESS_CHANCE
        laid, much = at_one_step(likely, beyond)
        if len(laid) < MANY or much < max(TOGETHER, beyond.sum() / 2) or len(likely) / len(own) < MORE_OFTEN * (len(alike(ground, LESS_CHANCE)) + 1) / (len(ground) + 1):
            return None
    ys, xs = laid[:, 3], laid[:, 4]
    return int(left + xs.min() * by), int(top + ys.min() * by), int(left + (xs.max() + n) * by) + 1, int(top + (ys.max() + n) * by) + 1
