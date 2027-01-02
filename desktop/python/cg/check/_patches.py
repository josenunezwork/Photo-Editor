"""What an eye at full size sees of a filled place: a patch of light, a thing cut off at its rim, and whether it has the ground's own pattern."""
import math
from dataclasses import dataclass

import cv2
import numpy as np

from ._pixels import LINEAR, LOG, Parts, block_means, block_sums, box_of, colors_differ, cover_of, nearest_set, oklab, rounded, strips

PLACES, CELLS, AROUND = 160, 72, 0.5
LEAST, MOST = 10, 4
SHOWS, TIMES, WIPED, GRAIN = 0.025, 1.5, 0.55, 1.2
RAN_ON, BREAKS, ALONG, LEAST_ALONG = 0.12, 0.4, 0.012, 8
JUST_OUT, DARKER, AROUND_IT, STRETCHES, SAME = 3, 0.07, 0.13, 5, 0.12
SHADE = 2.5


@dataclass(frozen=True)
class Patch:
    """`share`: so much lighter, below 0 darker, than the ground; `piece`: where something is cut off."""
    place: tuple
    share: float | None
    piece: tuple | None


def patches_in(before, after):
    height, width = before.shape[:2]
    by = max(4, math.ceil(max(width, height) / PLACES))
    differs = colors_differ(before, after)
    cells = np.logical_or.reduceat(np.logical_or.reduceat(differs, np.arange(0, height, by), axis=0), np.arange(0, width, by), axis=1)
    parts, out = Parts(cells, 8), []
    for n in np.argsort(-parts.pixels, kind="stable")[:MOST]:
        x0, y0, x1, y1 = (int(v) * by for v in parts.boxes[n])
        place = x0, y0, min(width, x1), min(height, y1)
        if place[2] - place[0] >= LEAST and place[3] - place[1] >= LEAST:
            patch = _patch_at(before, after, place, differs)
            if patch:
                out.append(patch)
    return out


def _smooth_light(light, is_open, wide, high):
    """How far each cell lies from one smooth light through most of what is open, and how much that varies; darker cells count less."""
    size = light.size
    some = np.arange(0, size, max(1, size // 4000))
    some = some[is_open[some]]

    def terms(q):
        x, y = q % wide / wide * 2 - 1, q // wide / high * 2 - 1
        return np.stack([np.ones(q.size), x, y, x * x, y * y, x * y], axis=1)
    rows, lights = terms(some), light[some]
    off, spread, by = np.zeros(some.size), 1.0, None
    for turn in range(10):
        weight = 1 / (1 + (off * np.where(off < 0, SHADE, 1) / spread / 1.5) ** 2) ** 2 if turn else np.ones(some.size)
        left, right = (rows * weight[:, None]).T @ rows, rows.T @ (weight * lights)
        left[range(1, 6), range(1, 6)] += some.size * 1e-3
        if np.linalg.matrix_rank(left) < 6:
            return np.zeros(size), math.inf
        by = np.linalg.solve(left, right)
        off = lights - rows @ by
        absolute = np.sort(np.abs(off))
        spread = 1.5 * float(absolute[absolute.size >> 1]) + 1e-3
    return light - terms(np.arange(size)) @ by, spread


def _grain(colors, on):
    """How far each pixel lies from those around it: beside a place, and in it. `colors` is a row and a column wider than `on` on each side."""
    sums, many = np.zeros(2), np.count_nonzero(on)
    for first, end in strips(len(on)):
        total = colors[first:end + 2].sum(axis=2, dtype=np.int32)
        fine = np.minimum(12, np.abs(4 * total[1:-1, 1:-1] - total[1:-1, :-2] - total[1:-1, 2:] - total[:-2, 1:-1] - total[2:, 1:-1]) / 12)
        sums += fine[~on[first:end]].sum(), fine[on[first:end]].sum()
    return sums[0] / (on.size - many), sums[1] / many


def _patch_at(before, after, place, differs):
    height, width = before.shape[:2]
    left, top, right, bottom = place
    room = rounded(max(right - left, bottom - top) * AROUND) + LEAST
    l, t, r, b = max(0, left - room), max(0, top - room), min(width, right + room), min(height, bottom + room)
    by = max(1, math.ceil(max(r - l, b - t) / CELLS))
    wide, high = (r - l) // by, (b - t) // by
    x1, y1 = l + wide * by, t + high * by
    part = after[t:y1, l:x1]
    is_other = differs[t:y1, l:x1]
    changed = block_sums(is_other, by).ravel()
    is_filled, is_open = changed > by * by * 0.9, changed == 0
    # Added up as 32 bits hold it, pixel after pixel, as the app does.
    shares, now = LOG / by / by, np.zeros((high, wide, 3), np.float32)
    for first, end in strips(high, by):
        logs = cv2.LUT(part[first * by:end * by, :, :3].copy(), shares)
        for v in range(by):
            for u in range(by):
                now[first:end] = now[first:end] + logs[v::by, u::by]
    y0, x0, y2, x2 = max(t, 1), max(l, 1), min(y1, height - 1), min(x1, width - 1)
    on = differs[y0:y2, x0:x2]
    many = np.count_nonzero(on)
    if np.count_nonzero(is_filled) < 12 or np.count_nonzero(is_open) < 40 or not many or many == on.size:
        return None
    grain = _grain(after[y0 - 1:y2 + 1, x0 - 1:x2 + 1, :3], on)
    now = now.reshape(-1, 3).astype(np.float64)
    light = (now[:, 0] + now[:, 1] + now[:, 2]) / 3
    off, spread = _smooth_light(light, is_open, wide, high)

    def mid(values):
        values = np.sort(values)
        return float(values[values.size >> 1])
    # Two readings, and the one that says less: beside a dark thing or on folds the one light through all is far off.
    one, other = mid(off[is_filled]), mid(light[is_filled]) - mid(light[is_open])
    least = math.copysign(min(abs(one), abs(other)), one) if np.sign(one) == np.sign(other) else 0.0
    share = math.exp(least) - 1
    piece = _broken_at(before, after, place, (l, t, r, b), differs)
    is_lit = abs(share) > max(SHOWS, TIMES * spread)
    is_wiped = grain[0] > GRAIN and grain[1] < WIPED * grain[0]
    if is_lit or is_wiped or piece or _has_dark_rim(after, place, differs):
        return Patch(place, share if is_lit else None, piece)
    return None


def _has_dark_rim(after, place, differs):
    """Whether something dark stands around a good part of the place, between it and the ground farther out."""
    height, width = differs.shape
    left, top, right, bottom = place
    long = max(right - left, bottom - top)
    by = max(4, rounded(long / 40))
    wide = -(-(right - left) // by) + 2
    size = wide * (-(-(bottom - top) // by) + 2) * 4
    outs = [JUST_OUT + max(4, rounded(share * long)) for share in (0.06, 0.12, 0.2)]
    many, sums = np.zeros(size, np.int64), np.zeros((size, 3))
    y0, y1, x0, x1 = max(1, top), min(height - 1, bottom), max(1, left), min(width - 1, right)
    if y1 <= y0 or x1 <= x0:
        return False
    here = differs[y0:y1, x0:x1]

    def logs(y, x):
        return LOG[after[y, x, :3]]

    def light(of):
        return (of[:, 0] + of[:, 1] * 2 + of[:, 2]) / 4
    for way, (u, v) in enumerate(((1, 0), (-1, 0), (0, 1), (0, -1))):
        y, x = np.nonzero(here & ~differs[y0 + v:y1 + v, x0 + u:x1 + u])
        y, x = y + y0, x + x0

        def is_in(at_y, at_x):
            return (at_x >= 0) & (at_x < width) & (at_y >= 0) & (at_y < height)
        ok = is_in(y + v * JUST_OUT, x + u * JUST_OUT) & is_in(y - v * JUST_OUT, x - u * JUST_OUT)
        y, x = y[ok], x[ok]
        ok = ~differs[y + v * JUST_OUT, x + u * JUST_OUT] & differs[y - v * JUST_OUT, x - u * JUST_OUT]
        y, x = y[ok], x[ok]
        if not y.size:
            continue
        inner = logs(y - v * JUST_OUT, x - u * JUST_OUT)
        dim, lit = light(logs(y + v * JUST_OUT, x + u * JUST_OUT)), light(inner)
        most, least = np.full(y.size, -np.inf), np.full(y.size, np.inf)
        for out in outs:
            fy, fx = y + v * out, x + u * out
            ok = is_in(fy, fx)
            fy, fx = np.clip(fy, 0, height - 1), np.clip(fx, 0, width - 1)
            far = logs(fy, fx)
            ok &= ~differs[fy, fx] & (np.abs(far - inner) < SAME).all(axis=1)
            far = light(far)
            most, least = np.where(ok, np.maximum(most, far), most), np.where(ok, np.minimum(least, far), least)
        cell = (((y - top) // by + 1) * wide + (x - left) // by + 1) * 4 + way
        many += np.bincount(cell, minlength=size)
        ok = np.isfinite(most)
        for c, of in enumerate((lit, most, least)):
            sums[:, c] += np.bincount(cell[ok], weights=(of - dim)[ok], minlength=size)
    on = many >= 3
    inner, most, least = (sums[on] / many[on, None]).T
    # Rough ground has dark spots there, and as many light ones: only what is more than those counts.
    is_dark = (inner > DARKER) & (most > DARKER)
    dark = np.count_nonzero(is_dark) - np.count_nonzero(~is_dark & (inner < -DARKER) & (least < -DARKER))
    return dark >= STRETCHES and dark >= AROUND_IT * np.count_nonzero(on)


def _broken_at(before, after, place, near, differs):
    """Where a thing that ran on over the rim breaks off now."""
    l, t, r, b = near
    long = max(place[2] - place[0], place[3] - place[1])
    by = max(4, rounded(long / 40))
    wide, high = -(-(r - l) // by), -(-(b - t) // by)
    cells = np.zeros(wide * high, np.int64)
    x0, y0, x1, y1 = l + 2, t + 2, r - 3, b - 3
    if x1 <= x0 or y1 <= y0:
        return None
    logs = np.log(np.arange(256) + 8.0)
    for v, u in ((0, 1), (1, 0)):
        y, x = np.nonzero(differs[y0:y1, x0:x1] != differs[y0 + v:y1 + v, x0 + u:x1 + u])
        y, x = y + y0, x + x0

        def step(img):
            return np.abs(logs[img[y - v, x - u, :3]] - logs[img[y + 2 * v, x + 2 * u, :3]]).max(axis=1)
        on = (step(before) < RAN_ON) & (step(after) > BREAKS)
        cells += np.bincount((y[on] - t) // by * wide + (x[on] - l) // by, minlength=cells.size)
    parts = Parts((cells > 0).reshape(high, wide), 8)
    if not parts.count:
        return None
    counts = np.bincount(parts.labels.ravel(), weights=cells, minlength=parts.count + 1)[1:]
    most = int(np.argmax(counts))
    if counts[most] < max(LEAST_ALONG, ALONG * long):
        return None
    bx0, by0, bx1, by1 = parts.boxes[most]
    return int(l + bx0 * by), int(t + by0 * by), int(min(r, l + bx1 * by)), int(min(b, t + by1 * by))


LOOK_CELLS, LOOK_ROOM, STEP = 120, 0.18, 2
LOOK_SOFT, CALM, HOLLOW, FEW, SHARES = 0.5, 0.002, 0.03, 80, (0.5, 0.8)
RIM_DARKER, OVER, THING, STRAYS, HUE = 0.012, 3, 0.12, 3, 0.02
COARSE = 4
"""In cells of so many pixels the grain of a photo is gone."""
LIVELY = 0.01
"""With so much pattern at four fifths of it a ground is not plain. A shadow beside a thing or the weave of a cloth comes to 0.004, trees under a sky to 0.02 and more."""
SURELY = 1.5
"""Of 244 places none was given the light alone where the ground had so many times `CALM` and another filling was no worse."""


def _cross(of):
    """Each cell and the four beside it, so many cells away."""
    return of[STEP:-STEP, STEP:-STEP], of[STEP:-STEP, :-2 * STEP], of[STEP:-STEP, 2 * STEP:], of[:-2 * STEP, STEP:-STEP], of[2 * STEP:, STEP:-STEP]


def _all_of_cross(of):
    out = np.zeros(of.shape, bool)
    out[STEP:-STEP, STEP:-STEP] = np.logical_and.reduce(_cross(of))
    return out


def _cells(img, cover, box, least=1):
    """The part of the picture around the place, its cells in Oklab, how much of each is covered, how far its light differs from that beside it, and how many pixels, `least` or more, a cell is long. None where there are too few."""
    height, width = img.shape[:2]
    room = math.ceil(max(box[2] - box[0], box[3] - box[1]) * LOOK_ROOM) + 4 * least
    left, top, right, bottom = max(0, box[0] - room), max(0, box[1] - room), min(width, box[2] + room), min(height, box[3] + room)
    by = max(least, math.ceil(max(right - left, bottom - top) / LOOK_CELLS))
    w, h = (right - left) // by, (bottom - top) // by
    if w <= 2 * STEP or h <= 2 * STEP:
        return None
    part = np.s_[top:top + h * by, left:left + w * by]
    means = block_means(img[part], by, LINEAR)
    lab = oklab(means[..., 0], means[..., 1], means[..., 2]).astype(np.float32).astype(np.float64)
    mid, *beside = _cross(lab[..., 0])
    rough = np.zeros((h, w), np.float32)
    rough[STEP:-STEP, STEP:-STEP] = np.abs(mid - sum(beside) / 4)
    return part, lab, (block_sums(cover[part], by) / (by * by) / 255).astype(np.float32), rough, by


def _pattern_around(img, mask, least=1):
    """How far the light of each cell of the ground around the place differs from that beside it, the least first, and how many cells lie in the place. None where no look can be had."""
    cover = cover_of(mask, img)
    box = box_of(cover)
    cells = box and _cells(img, cover, box, least)
    if not cells:
        return None
    _, _, much, rough, _ = cells
    around = np.sort(rough[_all_of_cross(much < 0.02)])
    return (around, np.count_nonzero(_all_of_cross(much > 0.5))) if around.size else None


def is_calm(img, mask):
    """Whether the ground around the place has so little pattern that its light alone is enough there. Half of it may be calm and the rest not: a sky over trees is no plain ground."""
    seen = _pattern_around(img, mask, COARSE)
    return bool(seen) and all(float(seen[0][math.floor(seen[0].size * share)]) < most for share, most in zip(SHARES, (CALM, LIVELY)))


def shows_bare(img, mask):
    """Whether the place shows if only the light of the ground is laid there, as the app says of it: the ground has a pattern, or the place is too small for that to be told. It is asked of the photo, so well over the app's limit."""
    seen = _pattern_around(img, mask)
    return seen is None or seen[1] < FEW or float(seen[0][math.floor(seen[0].size * SHARES[0])]) > SURELY * CALM


def place_look(before, after, cover, box, kept):
    """Of the ground's own pattern: how much the place has, how strong it is in the ground, and along how much of its rim the place breaks off dark."""
    cells = _cells(after, cover, box)
    if not cells:
        return None
    part, lab, much, rough, by = cells
    h, w = much.shape
    changed = (block_sums(colors_differ(before[part], after[part]), by) / (by * by)).astype(np.float32)
    stays = block_sums(kept[part] > 0, by) > 0 if kept is not None else np.zeros((h, w), bool)
    inner, ground = _all_of_cross(much > 0.5), _all_of_cross((much < 0.02) & ~stays & (changed < 0.2))
    if np.count_nonzero(inner) < FEW or not ground.any():
        return None
    dx, dy, _ = nearest_set(ground)
    ys, xs = np.nonzero(inner)
    own, around = np.sort(rough[inner]), np.sort(rough[ground])
    its = np.sort(rough[ys + dy[ys, xs], xs + dx[ys, xs]])

    def at(values, share):
        return float(values[math.floor(values.size * share)])

    def has(values):
        return min(at(own, share) / max(1e-6, at(values, share)) for share in SHARES)
    return max(has(around), has(its)), at(around, SHARES[0]), _broken_off(lab.reshape(-1, 3), much.ravel(), stays.ravel(), w)


def _broken_off(lab, much, stays, width):
    size, rim, dark = much.size, 0, 0
    light = lab[:, 0]
    inside = np.flatnonzero(much > 0.5)
    for step in (-1, 1, -width, width):
        q = inside[_within(inside + step * 6, inside, size, width, step) & _within(inside - step * 2, inside, size, width, step)]
        inner, outer, far = q - step * 2, q + step * 3, q + step * 6
        ok = (much[q + step] <= 0.5) & (much[inner] > 0.5) & (much[outer] <= 0) & (much[far] <= 0)
        for n in range(1, 7):
            ok &= ~stays[q + step * n]
        inner, outer, far = inner[ok], outer[ok], far[ok]
        rim += inner.size
        drop = light[outer] - light[inner]
        dark += np.count_nonzero((drop > np.maximum(RIM_DARKER, OVER * np.abs(light[far] - light[outer]))) & (drop < THING) & (np.hypot(lab[outer, 1] - lab[inner, 1], lab[outer, 2] - lab[inner, 2]) < HUE))
    return dark / rim if dark > STRAYS else 0.0


def _within(p, q, size, width, step):
    ok = (p >= 0) & (p < size)
    return ok & (p // width == q // width) if abs(step) == 1 else ok
