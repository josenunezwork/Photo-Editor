import math

import cv2
import numpy as np

from ._pixels import most_apart, near_parts, picture, places, rounded, steps_to
from ._result import Fault, at, result

STRIP, EVEN, STEP, EDGE_STOOD = 0.03, 7, 14, 12


def _changed_in(before, after):
    """What changed by more than saving the picture again does: single pixels along an edge do not count."""
    by = most_apart(before, after)
    count = np.cumsum(cv2.calcHist([by], [0], None, [256], [0, 256]).ravel().astype(np.int64))
    middle = int(np.argmax(count >= by.size / 2))
    is_on = (by > min(24, max(6, middle * 3))).astype(np.uint8)
    out = (cv2.boxFilter(is_on, -1, (3, 3), normalize=False, borderType=cv2.BORDER_CONSTANT) >= 5) & (is_on == 1)
    out[0], out[-1], out[:, 0], out[:, -1] = False, False, False, False
    return out


def _densest(is_on, box):
    """The part of a large place where most of it is: the middle of a ring is empty."""
    cell, n = max(8, max(240, rounded(max(is_on.shape) * 0.16)) >> 3), 8
    w, h = math.ceil((box[2] - box[0]) / cell), math.ceil((box[3] - box[1]) / cell)
    if w <= n and h <= n:
        return box
    part = is_on[box[1]:box[3], box[0]:box[2]]
    cells = np.add.reduceat(np.add.reduceat(part, np.arange(0, part.shape[0], cell), axis=0, dtype=np.int64), np.arange(0, part.shape[1], cell), axis=1)
    table = np.zeros((h + 1, w + 1), np.int64)
    table[1:, 1:] = cells.cumsum(axis=0).cumsum(axis=1)
    y, x = np.arange(max(0, h - n) + 1), np.arange(max(0, w - n) + 1)
    b, r = np.minimum(h, y + n), np.minimum(w, x + n)
    sums = table[np.ix_(b, r)] - table[np.ix_(y, r)] - table[np.ix_(b, x)] + table[np.ix_(y, x)]
    v, u = np.unravel_index(int(np.argmax(sums)), sums.shape)
    return int(box[0] + u * cell), int(box[1] + v * cell), int(min(box[2], box[0] + r[u] * cell)), int(min(box[3], box[1] + b[v] * cell))


def _steps(img):
    """The largest step of a color over two pixels, across or down."""
    edged = cv2.copyMakeBorder(img, 1, 1, 1, 1, cv2.BORDER_REPLICATE)
    across, down = cv2.absdiff(edged[1:-1, 2:], edged[1:-1, :-2]), cv2.absdiff(edged[2:, 1:-1], edged[:-2, 1:-1])
    r, g, b, _ = cv2.split(cv2.max(across, down))
    return cv2.max(cv2.max(r, g), b)


def _edges(before, after, changed):
    """Hard edges that were not there, just where the change ends."""
    far, deep = steps_to(changed, 3), steps_to(~changed, 3)
    rim = ((far > 0) & (far <= 2)) | ((deep > 0) & (deep <= 2))
    many = np.count_nonzero(rim)
    if many < 24:
        return []
    was, now = _steps(before), _steps(after)
    noise = np.sort(was[rim])
    least = max(6, int(noise[noise.size >> 1]) * 2.5)
    around = np.sort(was.ravel()[::max(1, changed.size // 4000)])
    stood = max(EDGE_STOOD, int(around[around.size >> 1]) * 3)
    is_on = rim & (now >= least) & (was < now / 2) & (cv2.dilate(was, np.ones((5, 5), np.uint8)) < stood)
    if np.count_nonzero(is_on) < max(24, many * 0.06):
        return []
    boxes = [_densest(is_on, box) for box in places(is_on, 3)]
    return [Fault("edge", f"A hard edge that was not there before stands where the change ends{at(box)}: soften the mask there, or carry the change on to the thing's own edge.", box) for box in boxes]


def _bins(img):
    img = img[..., :3].astype(np.int32) >> 4
    return img[..., 0] << 8 | img[..., 1] << 4 | img[..., 2]


def _rests(before, after, changed):
    """Pixels beside the change that kept the color of what went, and stand out from what came instead."""
    beyond = min(250, max(12, rounded(max(changed.shape) * 0.05)))
    near = steps_to(changed, beyond)
    now = _bins(after)
    all_on = np.count_nonzero(changed)
    if all_on < 24:
        return []
    is_far = ~changed & (near >= beyond)
    went, came, kept = (np.bincount(one, minlength=4096) for one in (_bins(before)[changed], now[changed], now[is_far]))
    is_old = (went > all_on * 0.004) & (went > came * 6) & (kept <= np.maximum(np.count_nonzero(is_far) * 0.0005, went))
    is_on = (changed | (near < beyond)) & is_old[now]
    # Only what hangs together with the change: the same color farther off is another thing's.
    parts = near_parts(is_on)
    touches = np.zeros(parts.count + 1, bool)
    touches[parts.labels[is_on & (near <= 3)]] = True
    touches[0] = False
    is_on = touches[parts.labels]
    if np.count_nonzero(is_on) < max(12, all_on * 0.002):
        return []
    boxes = [_densest(is_on, box) for box in places(is_on, 2)]
    return [Fault("rest", f"Some pixels still have the color of what was changed{at(box)}: draw the mask wider there and do the step once more.", box) for box in boxes]


def _ground_of(img):
    """The color most of the outer line has."""
    line = np.concatenate([img[0, :, :3], img[-1, :, :3], img[1:-1, 0, :3], img[1:-1, -1, :3]])
    return np.sort(line, axis=0)[len(line) >> 1].astype(np.float64)


def _rims(img, ground):
    """The old ground on the rim of a thing that was cut out."""
    height, width = img.shape[:2]
    far = steps_to(img[..., 3] < 20, 9)
    tile = max(24, rounded(max(width, height) / 60))
    across, down = -(-width // tile), -(-height // tile)

    def means(is_on):
        ys, xs = np.nonzero(is_on)
        at_tile = ys // tile * across + xs // tile
        many = np.bincount(at_tile, minlength=across * down)
        colors = img[ys, xs]
        return many, np.stack([np.bincount(at_tile, weights=colors[:, c], minlength=many.size) for c in range(3)], axis=1) / np.maximum(1, many)[:, None]
    (rim, its), (inner, own) = means((far >= 1) & (far <= 2) & (img[..., 3] >= 128)), means((far >= 5) & (far <= 8))
    to = ground - own
    whole = (to * to).sum(axis=1)
    counts = (rim >= 8) & (inner >= 8) & (whole >= 40 * 40)
    bad = np.flatnonzero(counts & (((its - own) * to).sum(axis=1) >= 0.25 * whole))
    every = np.count_nonzero(counts)
    if bad.size < 3 or bad.size < every * 0.12:
        return []
    is_on = np.zeros((height, width), bool)
    is_on[np.minimum(height - 1, bad // across * tile + (tile >> 1)), np.minimum(width - 1, bad % across * tile + (tile >> 1))] = True
    share = rounded(bad.size / every * 100)
    return [Fault("rim", f"The color of the old ground is left on {share} % of the cut-out's rim{at(box)}: draw the mask a pixel or two closer there, or clean the rim's color.", box, share / 100) for box in places(is_on, 2)]


def _strips(img):
    """An even line of another color along a side: a bit of the ground that was cut with the picture."""
    height, width = img.shape[:2]
    found = []
    for side, lines in (("left", img.transpose(1, 0, 2)), ("top", img), ("right", img.transpose(1, 0, 2)[::-1]), ("bottom", img[::-1])):
        deep, long = lines.shape[:2]
        most = max(3, rounded(deep * STRIP))
        mean = np.cumsum(lines[0, :, :3] / long, axis=0)[-1]

        def off(n):
            return np.abs(lines[n, :, :3] - mean).max(axis=1)

        def is_like(n):
            return np.count_nonzero((lines[n, :, 3] > 200) & (off(n) <= EVEN)) / long >= 0.9
        if deep < 40 or not is_like(0):
            continue
        thick = 1
        while thick <= most and is_like(thick):
            thick += 1
        if thick > most or np.count_nonzero(off(min(deep - 1, thick + 2)) > STEP) < long * 0.85:
            continue
        to, near = min(long, 200), thick + 2
        box = {"left": (0, 0, near, to), "top": (0, 0, to, near), "right": (width - near, 0, width, to), "bottom": (0, height - near, to, height)}[side]
        found.append((side, thick, box))
    return found


def _is_partly_clear(img):
    return np.count_nonzero(img[..., 3] < 20) > img.shape[0] * img.shape[1] * 0.02


def pasted(before, after):
    """Whether a finished picture shows signs of work: a new hard edge, a rest in the old color, the old ground on a cut-out's rim, a strip along a side.
    Needs the photo and the result. What the photo shows at the same place already is no sign.
    Returns a fault of the kind 'edge', 'rest', 'rim' or 'strip' for each; a sign says where to look, and is no verdict."""
    before, after = picture(before, "before"), picture(after, "after")
    faults, is_clear = [], _is_partly_clear(after)
    if is_clear and not _is_partly_clear(before):
        faults += _rims(after, _ground_of(before))
    is_like = before.shape == after.shape
    old = {one[:2] for one in _strips(before)} if is_like else set()
    for side, thick, box in _strips(after):
        if (side, thick) not in old:
            faults.append(Fault("strip", f"An even line, {thick} pixels thick, runs along the whole {side} side{at(box)}: cut it off.", box))
    if is_like and not is_clear:
        changed = _changed_in(before, after)
        if changed.any():
            faults += _rests(before, after, changed) + _edges(before, after, changed)
    return result(faults, "Nothing in the picture looks pasted in.", {kind: sum(one.kind == kind for one in faults) for kind in ("edge", "rest", "rim", "strip")})
