"""The place of a thing filled as the ground beside it goes on, also over boards, cloth, grass and brick.

A network that the app runs beside the desk draws the place: it knows how lines, patterns and light go on, but it sees only 512 pixels each way, so a larger place comes
back soft. There the photo's own fine detail is laid over it, as the app's large fill does (src/lib/fill/largeFill.ts, photoGrain.ts). Nothing outside of the place is touched.
All of it is worked on in strips of rows: beside the picture that comes of it, a photo of 48 megapixels needs hardly more memory than a small one."""
import ctypes
import os
import resource
import sys
import time
from dataclasses import dataclass

import cv2
import numpy as np

from . import carried_on, left_over
from .asked import asked, picture_of
from .smaller import STRIP, smaller

GOES, MORE = 40 / 255, 4
"""What the mask holds at least so far goes, and so many pixels around it, for there a photo has the ringing of its JPEG and mixed colors. Nothing farther changes."""

SEES = 512
"""Pixels on a side of what the network sees and draws."""
AROUND, WALK, HARDLY = 2, 5, 1.3
"""A place is seen whole with half its length of ground on every side. A long thin one is walked along, in windows five times as wide as it is thick, unless it is hardly longer than one."""
LOOKS = 3
"""A place that is walked along is still looked at as a whole once, for what a careless mask left beside it, up to so many times such a window."""
MOST_VIEWS = 200
LONGEST = 20
"""Seconds. After that no other view is begun: one takes a tenth of a second, and whoever called has another way."""
NONSENSE = 60
"""So many steps of 255 the mean color just inside the rim of a place may lie off that of the ground just outside."""
MOST = 0.4
"""Past that share of the photo there is too little ground left to go on from."""
SOFT_FROM = 1.05
"""Enlarged less than that, nothing is missing."""
LEAST, FARTHEST = 80, 500
"""The detail comes from so far around the place, in pixels: 0.4 of its length, but never nearer or farther than that."""
PLACES, FEWEST = 3000, 4
"""Pieces of ground that are looked at; more bring nothing."""
EDGE = 4
"""A piece one sixteenth of which is so many times as strong as all of it has an edge in it and is no texture."""
TEXTURE_PRICE, FAR_PRICE = 500, 60
"""Of another texture, and of a piece as far away as the place is long, next to a step of color squared."""
NEAREST, DRAWN_FROM = 9, 5
"""The nearest pieces, and those of them with the least detail that one is drawn from."""
PLANES = 24
"""So many planes of floats, each as large as the strip that is worked on, there are at once."""
MOST_BYTES = 4 * 2 ** 30
"""So much memory the program may hold with this. Past 6 GB the app ends it, and all that it made is lost."""


@dataclass
class Filled:
    """`out`: the picture with the place filled. `against`: what speaks against it, though it may look fine, in the form in which the app says it of its own fillings: `why`, how `much`, and `at` which box. Or None."""
    out: np.ndarray
    against: dict


def _box(place):
    x, y, wide, high = cv2.boundingRect(place.view(np.uint8))
    return y, y + high, x, x + wide


def _thick(place):
    top, bottom, left, right = _box(place)
    by = max(1, -(-(max(bottom - top, right - left) + 2) // 1600))
    return 2 * by * float(cv2.distanceTransform(np.pad(np.pad(place[top:bottom, left:right], 1)[::by, ::by], 1).astype(np.uint8), cv2.DIST_L2, 5).max())


def _asked_of(draw, view, hole):
    """What goes is not shown. On some chips such a network gives nonsense: what does not even have the colors of its rim is no answer."""
    made = draw(np.rint(np.where(hole[..., None], 0, view)).astype(np.uint8), hole)
    wide, inside = np.ones((9, 9), np.uint8), hole.astype(np.uint8)
    rim, inner = (cv2.dilate(inside, wide) > 0) & ~hole, hole & (cv2.erode(inside, wide) == 0)
    if rim.any() and np.abs(view[rim].mean(0) - made[inner].mean(0)).max() > NONSENSE:
        raise RuntimeError('The network drew something that does not belong there.')
    return made


def _solid(part):
    """Nobody sees what lies under see-through ground, so nothing goes on from there."""
    if part[..., 3].min() < 255:
        raise RuntimeError('The ground there is see-through.')
    return part


def _window(hidden, walk):
    """The next window, top, left, high, wide, and whether it sees all that is still hidden. Of a long thin place, or of pieces apart, it goes to the first pixel of the upper or left end: that one
    lies at least a quarter of the window inside, so that every window takes some."""
    high, wide = hidden.shape
    y0, y1, x0, x1 = _box(hidden)
    side = max(SEES, AROUND * max(y1 - y0, x1 - x0))
    is_whole = side <= walk * HARDLY
    if is_whole:
        y, x = (y0 + y1) // 2, (x0 + x1) // 2
    else:
        side, quarter, is_tall = walk, walk // 4, y1 - y0 >= x1 - x0
        end = hidden[y0:y0 + quarter, x0:x1] if is_tall else hidden[y0:y1, x0:x0 + quarter].T
        first = int(end[0].argmax())
        across = int(np.clip(np.flatnonzero(end.any(0)).mean(), first - quarter, first + quarter))
        y, x = (y0 + quarter, x0 + across) if is_tall else (y0 + across, x0 + quarter)
    h, w = min(high, side), min(wide, side)
    return (min(high - h, max(0, y - h // 2)), min(wide - w, max(0, x - w // 2)), h, w), is_whole


def _lay(out, hidden, at, is_whole, made):
    """Lays what was drawn of that window into its hidden pixels, enlarged (cubic, as OpenCV has it) where it was shrunk. Near a window's own border the network knows the least: the next one comes past there."""
    top, left, high, wide = at
    y0, y1 = (0 if is_whole or top == 0 else high // 8), (high if is_whole or top + high == len(out) else high * 7 // 8)
    x0, x1 = (0 if is_whole or left == 0 else wide // 8), (wide if is_whole or left + wide == out.shape[1] else wide * 7 // 8)
    if made.shape[:2] != (high, wide):
        made = cv2.resize(made, (wide, SEES), interpolation=cv2.INTER_CUBIC)
    for y in range(y0, y1, STRIP):
        part = np.s_[top + y:top + min(y + STRIP, y1), left + x0:left + x1]
        on = hidden[part]
        if not on.any():
            continue
        if len(made) == high:
            rows = made[y:y + len(on), x0:x1]
        else:
            spot = (np.arange(y, y + len(on)) + 0.5) * SEES / high - 0.5
            first = np.floor(spot).astype(int)
            t = (spot - first).astype(np.float32)[:, None, None]
            weights = ((-0.75 * (t + 1) + 3.75) * (t + 1) - 6) * (t + 1) + 3, (1.25 * t - 2.25) * t * t + 1, (1.25 * (1 - t) - 2.25) * (1 - t) * (1 - t) + 1
            rows = sum(weight * made[np.clip(first - 1 + n, 0, SEES - 1), x0:x1] for n, weight in enumerate((*weights, 1 - sum(weights))))
        out[part][on, :3] = np.clip(np.rint(rows[on]), 0, 255)
        on[:] = False


def _seen(out, unseen, at):
    """That window as the network sees it, 512 by 512, and what of it is not shown. Where the photo itself ends before that, it is mirrored."""
    top, left, high, wide = at
    part = np.s_[top:top + high, left:left + wide]
    if max(high, wide) <= SEES:
        pad = (0, SEES - high), (0, SEES - wide)
        return np.pad(_solid(out[part])[..., :3], (*pad, (0, 0)), mode='symmetric'), np.pad(unseen[part], pad, mode='symmetric')
    small, share = smaller(out, unseen, at, (SEES, SEES))
    return small, share < 0.999


def _without_what_was_left(img, at, length, unseen, hole, made, draw):
    """What the network draws of a window once nothing of the thing is shown to it any more, and the box of that piece; or None where nothing was left over. It is marked in `unseen`, too."""
    top, left, high, wide = at
    thing, _ = _seen(img, np.zeros_like(unseen) if max(high, wide) <= SEES else None, at)
    shown = (SEES, SEES) if max(high, wide) <= SEES else (high, wide)
    try:
        found = carried_on.without_what_was_left(thing, hole, made, shown, length, lambda view, hole: _asked_of(draw, view, hole))
    except RuntimeError:
        return None
    if not found:
        return None
    mark, last = found
    mark = mark[:high, :wide] if max(high, wide) <= SEES else cv2.resize(mark.view(np.uint8), (wide, high), interpolation=cv2.INTER_NEAREST).view(bool)
    unseen[top:top + high, left:left + wide] |= mark
    y0, y1, x0, x1 = _box(np.ascontiguousarray(mark))
    return last, (left + x0, top + y0, left + x1, top + y1)


def drawn(img, place, draw, aside=None):
    """The picture with what the network draws in the place, how many times that had to be enlarged, and the box of a piece of the thing at its rim that the network drew on, or None.
    What is marked in `aside` stays as it is, and is not shown to the network; that piece is marked there, too."""
    out, hidden, scale, piece = img.copy(), place.copy(), 1.0, None
    aside = np.zeros_like(place) if aside is None else aside
    unseen = place | aside
    y0, y1, x0, x1 = _box(place)
    walk, length = max(SEES, int(WALK * _thick(place))), max(y1 - y0, x1 - x0)

    def looked_at(at):
        """The window without what was left over, and what the network makes of it."""
        nonlocal piece
        view, hole = _seen(out, unseen, at)
        made = _asked_of(draw, view, hole)
        found = _without_what_was_left(img, at, length, unseen, hole, made, draw)
        if found:
            made, piece = found
            aside[unseen & ~place] = True
            view, hole = _seen(out, unseen, at)
        return view, hole, made
    if AROUND * length <= LOOKS * walk and not _window(hidden, walk)[1]:
        looked_at(_window(hidden, np.inf)[0])
    for turn in range(MOST_VIEWS):
        if not hidden.any():
            return out, scale, piece
        at, is_whole = _window(hidden, walk)
        top, left, high, wide = at
        if turn == 0 and is_whole:
            view, hole, made = looked_at(at)
        else:
            view, hole = _seen(out, unseen, at)
            made = _asked_of(draw, view, hole)
        if max(high, wide) <= SEES:
            made = made[:high, :wide]
        else:
            # The ground beside the place keeps its own colors, so that enlarging bends the picture to the rim.
            made = np.where(hole[..., None], made, view).astype(np.float32)
            scale = max(scale, max(high, wide) / SEES)
        _lay(out, hidden, at, is_whole, made)
        unseen[top:top + high, left:left + wide] = hidden[top:top + high, left:left + wide] | aside[top:top + high, left:left + wide]
    raise RuntimeError('The walk along the place does not end.')


def _sixteen(channel, size, ys, xs):
    """The means of the sixteen parts of each piece, sixteen by pieces. `ys` and `xs`: their corners."""
    part = size // 4
    even = cv2.boxFilter(channel, -1, (part, part), anchor=(0, 0), borderType=cv2.BORDER_REPLICATE)
    return np.stack([even[ys + a * part, xs + b * part] for a in range(4) for b in range(4)])


def _calm(channel, radius):
    """Two passes of a mean over 2 radius + 1 pixels each way."""
    for _ in range(2):
        channel = cv2.blur(channel, (2 * radius + 1, 2 * radius + 1), borderType=cv2.BORDER_REPLICATE)
    return channel


def _sizes(scale):
    """Of detail that was lost when a view was shrunk so many times: how far it reaches, and how large the pieces are in which it is brought."""
    radius = max(1, round(0.8 * scale))
    return radius, 3 * radius + 1, int(np.clip(round(6 * scale), 16, 64)) // 4 * 4


def _meets(hole, ys, xs, side):
    """Which squares with their corners on that grid hold any of the place."""
    out, wide = np.zeros((len(ys), len(xs)), bool), hole.shape[1]
    for on, y in zip(out, ys):
        met = np.r_[0, np.cumsum(hole[max(0, y):max(0, y + side)].any(0))]
        on[:] = met[np.clip(xs + side, 0, wide)] > met[np.clip(xs, 0, wide)]
    return out


def _on(grid, ys, xs):
    """The corners of the squares that are on."""
    i, j = np.nonzero(grid)
    return ys[i], xs[j]


def _looks(own, ys, xs, radius, reach, size):
    """Of each piece the color and the coarser texture that most of it has: an edge that runs through it is neither. Then its fine detail, in the mean and where it has most."""
    out = np.empty((len(ys), 6), np.float32)
    for start in range(0, len(own), STRIP):
        some = np.flatnonzero((ys >= start) & (ys < start + STRIP))
        if not len(some):
            continue
        top = max(0, start - 2 * reach)
        part, y, x, texture, detail = own[top:start + STRIP + size + 2 * reach], ys[some] - top, xs[some], 0, 0
        for c in range(3):
            channel = part[..., c].astype(np.float32)
            soft, slow = _calm(channel, radius), _calm(channel, reach)
            texture, detail = texture + (soft - slow) ** 2, detail + (channel - soft) ** 2
            out[some, c] = np.median(_sixteen(slow, size, y, x), 0)
        parts = _sixteen(detail, size, y, x)
        out[some, 3], out[some, 4], out[some, 5] = np.log2(np.sqrt(np.median(_sixteen(texture, size, y, x), 0)) + 0.7), parts.mean(0), parts.max(0)
    return out


def _lay_grain(out, place, scale, aside):
    """Lays the photo's own fine detail over what stands in the place, which was enlarged `scale` times. Each piece of it comes from a spot beside the place with the same color and
    the same coarser texture, which the network does draw: by color alone the weave of a basket would come to lie on a floor of that color."""
    y0, y1, x0, x1 = _box(place)
    length = max(y1 - y0, x1 - x0)
    more = int(np.clip(0.4 * length, LEAST, FARTHEST))
    here = np.s_[max(0, y0 - more):y1 + more, max(0, x0 - more):x1 + more]
    own, hole = _solid(out[here]), place[here]
    high, wide = hole.shape
    radius, reach, size = _sizes(scale)
    if min(high, wide) < size:
        return
    step = max(size // 4, round((high * wide / PLACES) ** 0.5))
    grid = np.arange(0, high - size + 1, step), np.arange(0, wide - size + 1, step)
    ys, xs = _on(~_meets(hole | aside[here], grid[0] - reach - 1, grid[1] - reach - 1, size + 2 * reach + 2), *grid)
    if len(ys) < FEWEST:
        return
    # Pieces over all of the place, half a piece apart, and the eight around each. An edge is thin and a texture broad: a piece on an edge of the drawing goes by its calmest neighbor.
    top, bottom, left, right = _box(hole)
    half = size // 2
    grid = np.arange(top - half, bottom, half), np.arange(left - half, right, half)
    ty, tx = _on(_meets(hole, *grid, size), *grid)
    around = [(0, 0), *((a, b) for a in (0, -size, size) for b in (0, -size, size) if a or b)]
    looks = _looks(own, np.concatenate([ys, *(np.clip(ty + a, 0, high - size) for a, _ in around)]), np.concatenate([xs, *(np.clip(tx + b, 0, wide - size) for _, b in around)]), radius, reach, size)
    beside, looks = looks[:len(ys)], looks[len(ys):].reshape(9, -1, 6)
    even = beside[:, 5] < EDGE * (beside[:, 4] + 1e-6)
    if np.count_nonzero(even) >= FEWEST:
        ys, xs, beside = ys[even], xs[even], beside[even]
    mine = looks[0].copy()
    for (a, b), other in zip(around[1:], looks[1:]):
        y, x = ty + a, tx + b
        calmer = (y >= 0) & (x >= 0) & (y + size <= high) & (x + size <= wide) & (other[:, 3] < looks[0, :, 3] - 0.7) & (other[:, 3] < mine[:, 3])
        mine[calmer] = other[calmer]

    dice, many, picked = np.random.default_rng(7), min(NEAREST, len(ys)), []
    for start in range(0, len(ty), 512):
        some = np.s_[start:start + 512]
        price = ((mine[some, None, :3] - beside[None, :, :3]) ** 2).sum(2) + TEXTURE_PRICE * (mine[some, None, 3] - beside[None, :, 3]) ** 2
        price += FAR_PRICE * ((ty[some, None] - ys[None]) ** 2 + (tx[some, None] - xs[None]) ** 2) / length ** 2
        near = np.argpartition(price, many - 1, 1)[:, :many]
        near = np.take_along_axis(near, np.argsort(beside[near, 4], 1), 1)
        picked.append(near[np.arange(len(near)), dice.integers(0, min(DRAWN_FROM, many), len(near))])
    used, which = np.unique(np.concatenate(picked), return_inverse=True)
    pieces = np.empty((len(used), size, size, 3), np.float32)
    for piece, y, x in zip(pieces, ys[used], xs[used]):
        up, back = min(y, 2 * radius), min(x, 2 * radius)
        for c in range(3):
            channel = own[y - up:y + size + 2 * radius, x - back:x + size + 2 * radius, c].astype(np.float32)
            piece[..., c] = (channel - _calm(channel, radius))[up:up + size, back:back + size]
    window = np.sin(np.pi * (np.arange(size) + 0.5) / size).astype(np.float32)
    window = np.outer(window, window)
    laid = np.empty((STRIP + 2 * size, wide + 2 * size, 4), np.float32)
    for start in range(top, bottom, STRIP):
        on, rows = hole[start:min(start + STRIP, bottom)], own[start:min(start + STRIP, bottom)]
        laid[:] = 0
        for n in np.flatnonzero((ty > start - size) & (ty < start + STRIP)):
            spot = laid[ty[n] - start + size:, tx[n] + size:][:size, :size]
            spot[..., :3] += window[..., None] * pieces[which[n]]
            spot[..., 3] += window * window
        grain = laid[size:size + len(on), size:size + wide][on]
        rows[on, :3] = np.clip(np.rint(rows[on, :3] + grain[:, :3] / np.sqrt(np.maximum(grain[:, 3:], 1e-6))), 0, 255)


def grown(img, place, draw):
    """`img` RGBA, uint8; `place` True where it has to be filled; `draw(view, hole)` what the network makes of a view of 512 pixels a side, RGB. Filled: every pixel outside of the place is as it was;
    or None where there is too little ground to go on from."""
    if not place.any() or np.count_nonzero(place) > MOST * place.size:
        return None
    left = left_over.find(img, place)
    aside = left.aside if left else np.zeros_like(place)
    out, scale, piece = drawn(img, place, draw, aside)
    if scale > SOFT_FROM:
        _lay_grain(out, place, scale, aside)
    piece = left.box if left and left.box else piece
    return Filled(out, {'why': 'a piece of the thing still stands beside the mask', 'much': 1, 'at': list(map(int, piece))} if piece else None)


def _drawn_by_the_app(view, hole, mb):
    value, blocks = asked('draw', {'mb': mb}, [np.ascontiguousarray(np.dstack([view, np.where(hole, 0, 255).astype(np.uint8)]))])
    if value['why'] is not None:
        raise RuntimeError(value['why'])
    return picture_of(blocks[0], SEES, SEES)[..., :3]


def place_of(mask):
    """All that goes: what the mask holds and the rim around it."""
    return cv2.dilate((mask >= GOES).view(np.uint8), np.ones((2 * MORE + 1, 2 * MORE + 1), np.uint8)).view(bool)


def needs(place):
    """The most bytes that the filling of a place takes: the picture that comes of it and six marks, as large as the photo; and by the size of the place the strips, one shrunk view and the pieces of detail."""
    high, wide = place.shape
    y0, y1, x0, x1 = _box(place)
    side = max(SEES, AROUND * max(y1 - y0, x1 - x0))
    _, reach, size = _sizes(max(1, min(side, max(high, wide)) / SEES))
    across = min(wide, x1 - x0 + max(side, 2 * FARTHEST))
    return 10 * high * wide + 4 * (PLANES * (STRIP + 2 * reach + size) * across + 8 * SEES * min(high, side) + 3 * PLACES * size * size) + 2 ** 25


def held():
    """Bytes of memory that this process holds now, as macOS counts them; where that is not told, the most that it ever held."""
    told = (ctypes.c_uint64 * 12)()
    if sys.platform == 'darwin' and ctypes.CDLL(None).proc_pid_rusage(os.getpid(), 0, told) == 0:
        # rusage_info_v0: a name of 16 bytes, then ten numbers, the eighth of which is the footprint.
        return told[9]
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == 'darwin' else 1024)


def filled(img, mask):
    """`img` RGBA, uint8, as it was before anything was filled: what an earlier filling smeared beside the place would be gone on with, too. `mask` 0 to 1.
    The picture with that place filled, as Filled, or None where nothing came of it: this Mac has no such network or too little memory for it, it did not answer in time, there is too little ground around,
    or the ground is see-through."""
    place = place_of(mask)
    if not place.any():
        return None
    need, began = needs(place), time.monotonic()
    if held() + need > MOST_BYTES:
        return None

    def draw(view, hole):
        if time.monotonic() - began > LONGEST:
            raise RuntimeError('The network is too slow here.')
        return _drawn_by_the_app(view, hole, need >> 20)
    try:
        return grown(img, place, draw)
    except RuntimeError:
        return None
