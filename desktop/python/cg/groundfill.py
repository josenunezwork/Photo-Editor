"""The place of a thing filled as the ground beside it goes on, also over boards, cloth, grass and brick.

A network that the app runs beside the desk draws the place: it knows how lines, patterns and light go on, but it sees only 512 pixels each way, so a larger place comes
back soft. There the photo's own fine detail is laid over it, as the app's large fill does (src/lib/fill/largeFill.ts, photoGrain.ts). Nothing outside of the place is touched."""
import time

import cv2
import numpy as np

from .asked import asked, picture_of

GOES, MORE = 40 / 255, 4
"""What the mask holds at least so far goes, and so many pixels around it, for there a photo has the ringing of its JPEG and mixed colors. Nothing farther changes."""

SEES = 512
"""Pixels on a side of what the network sees and draws."""
AROUND, WALK, HARDLY = 2, 5, 1.3
"""A place is seen whole with half its length of ground on every side. A long thin one is walked along, in windows five times as wide as it is thick, unless it is hardly longer than one."""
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


def _box(place):
    x, y, wide, high = cv2.boundingRect(place.astype(np.uint8))
    return y, y + high, x, x + wide


def _thick(place):
    top, bottom, left, right = _box(place)
    part = np.pad(place[top:bottom, left:right], 1)
    by = max(1, -(-max(part.shape) // 1600))
    return 2 * by * float(cv2.distanceTransform(np.pad(part[::by, ::by], 1).astype(np.uint8), cv2.DIST_L2, 5).max())


def _asked_of(draw, view, hole):
    """What goes is not shown. On some chips such a network gives nonsense: what does not even have the colors of its rim is no answer."""
    made = draw(np.where(hole[..., None], 0, view).astype(np.uint8), hole)
    wide, inside = np.ones((9, 9), np.uint8), hole.astype(np.uint8)
    rim, inner = (cv2.dilate(inside, wide) > 0) & ~hole, hole & (cv2.erode(inside, wide) == 0)
    if rim.any() and np.abs(view[rim].mean(0) - made[inner].mean(0)).max() > NONSENSE:
        raise RuntimeError('The network drew something that does not belong there.')
    return made


def _view(photo, hidden, at, draw):
    """What the network makes of one window, in the photo's own size, and how many times it had to be enlarged."""
    top, left, high, wide = at
    part, hole = photo[top:top + high, left:left + wide], hidden[top:top + high, left:left + wide]
    if max(high, wide) <= SEES:
        # Where the photo itself ends, it is mirrored.
        pad = (0, SEES - high), (0, SEES - wide)
        return _asked_of(draw, np.pad(part, (*pad, (0, 0)), mode='symmetric'), np.pad(hole, pad, mode='symmetric'))[:high, :wide], 1.0
    known = (~hole).astype(np.float32)
    share = cv2.resize(known, (SEES, SEES), interpolation=cv2.INTER_AREA)
    small = cv2.resize(part * known[..., None], (SEES, SEES), interpolation=cv2.INTER_AREA) / np.maximum(share, 1e-3)[..., None]
    unseen = share < 0.999
    made = _asked_of(draw, np.clip(np.rint(small), 0, 255), unseen)
    # The ground beside the place keeps its own colors, so that enlarging bends the picture to the rim.
    made = np.where(unseen[..., None], made, small).astype(np.float32)
    return cv2.resize(made, (wide, high), interpolation=cv2.INTER_CUBIC), max(high, wide) / SEES


def drawn(photo, place, draw):
    """The photo (RGB, uint8) with what the network draws in the place, and how many times that had to be enlarged."""
    out, hidden, (high, wide) = photo.copy(), place.copy(), place.shape
    walk, scale = max(SEES, int(WALK * _thick(place))), 1.0
    for _ in range(MOST_VIEWS):
        if not hidden.any():
            return out, scale
        y0, y1, x0, x1 = _box(hidden)
        side = max(SEES, AROUND * max(y1 - y0, x1 - x0))
        is_whole = side <= walk * HARDLY
        if is_whole:
            y, x = (y0 + y1) // 2, (x0 + x1) // 2
        elif y1 - y0 >= x1 - x0:
            side = walk
            y, x = y0 + side // 4, int(np.flatnonzero(hidden[y0:y0 + side // 4].any(0)).mean())
        else:
            side = walk
            y, x = int(np.flatnonzero(hidden[:, x0:x0 + side // 4].any(1)).mean()), x0 + side // 4
        h, w = min(high, side), min(wide, side)
        t, l = min(high - h, max(0, y - h // 2)), min(wide - w, max(0, x - w // 2))
        made, by = _view(out, hidden, (t, l, h, w), draw)
        scale = max(scale, by)
        here = np.s_[t:t + h, l:l + w]
        takes = hidden[here].copy()
        if not is_whole:
            # Near a window's own border the network knows the least; the next window comes past there.
            inner = np.zeros_like(takes)
            inner[0 if t == 0 else h // 8:h if t + h == high else h * 7 // 8, 0 if l == 0 else w // 8:w if l + w == wide else w * 7 // 8] = True
            if (takes & inner).any():
                takes &= inner
        out[here][takes] = np.clip(np.rint(made[takes]), 0, 255)
        hidden[here] &= ~takes
    raise RuntimeError('The walk along the place does not end.')


def _sixteen(channel, size, ys, xs):
    """The means of the sixteen parts of each piece, sixteen by pieces. `ys` and `xs`: their corners."""
    part = size // 4
    even = cv2.boxFilter(channel, -1, (part, part), anchor=(0, 0), borderType=cv2.BORDER_REPLICATE)
    high, wide = channel.shape
    return np.stack([even[np.clip(ys + a * part, 0, high - 1), np.clip(xs + b * part, 0, wide - 1)] for a in range(4) for b in range(4)])


def _calm(channel, radius):
    """Two passes of a mean over 2 radius + 1 pixels each way."""
    for _ in range(2):
        channel = cv2.blur(channel, (2 * radius + 1, 2 * radius + 1), borderType=cv2.BORDER_REPLICATE)
    return channel


def _grid(top, bottom, left, right, step):
    return (one.ravel() for one in np.meshgrid(np.arange(top, bottom, step), np.arange(left, right, step), indexing='ij'))


def _with_grain(photo, place, scale):
    """Lays the photo's own fine detail over what stands in the place, which was enlarged `scale` times. Each piece of it comes from a spot beside the place with the same color and
    the same coarser texture, which the network does draw: by color alone the weave of a basket would come to lie on a floor of that color."""
    y0, y1, x0, x1 = _box(place)
    length = max(y1 - y0, x1 - x0)
    more = int(np.clip(0.4 * length, LEAST, FARTHEST))
    here = np.s_[max(0, y0 - more):y1 + more, max(0, x0 - more):x1 + more]
    own, hole = photo[here], place[here]
    high, wide = hole.shape
    radius = max(1, round(0.8 * scale))
    reach, size = 3 * radius + 1, int(np.clip(round(6 * scale), 16, 64)) // 4 * 4
    if min(high, wide) < size:
        return photo
    seen = cv2.integral(hole.astype(np.uint8))

    def holds(y, x, side):
        """Whether any of the place lies in a square."""
        top, left, bottom, right = np.clip(y, 0, high), np.clip(x, 0, wide), np.clip(y + side, 0, high), np.clip(x + side, 0, wide)
        return seen[bottom, right] - seen[top, right] - seen[bottom, left] + seen[top, left] > 0

    ys, xs = _grid(0, high - size + 1, 0, wide - size + 1, max(size // 4, round((high * wide / PLACES) ** 0.5)))
    is_free = ~holds(ys - reach - 1, xs - reach - 1, size + 2 * reach + 2)
    ys, xs = ys[is_free], xs[is_free]
    if len(ys) < FEWEST:
        return photo

    fine, slow = np.empty((high, wide, 3), np.float32), np.empty((high, wide, 3), np.float32)
    texture, detail = np.zeros((high, wide), np.float32), np.zeros((high, wide), np.float32)
    for c in range(3):
        channel = own[..., c].astype(np.float32)
        soft, slow[..., c] = _calm(channel, radius), _calm(channel, reach)
        fine[..., c] = channel - soft
        texture += (soft - slow[..., c]) ** 2
        detail += fine[..., c] ** 2

    def look(y, x):
        """The color and the coarser texture that most of each piece has: an edge that runs through it is neither."""
        return np.stack([np.median(_sixteen(slow[..., c], size, y, x), 0) for c in range(3)], 1), np.log2(np.sqrt(np.median(_sixteen(texture, size, y, x), 0)) + 0.7)
    colors, textures = look(ys, xs)
    parts = _sixteen(detail, size, ys, xs)
    details = parts.mean(0)
    even = parts.max(0) < EDGE * (details + 1e-6)
    if np.count_nonzero(even) >= FEWEST:
        ys, xs, colors, textures, details = ys[even], xs[even], colors[even], textures[even], details[even]

    # Pieces over all of the place, half a piece apart. An edge is thin and a texture broad: a piece on an edge of the drawing goes by its calmest neighbor.
    top, bottom, left, right = _box(hole)
    half = size // 2
    ty, tx = _grid(top - half, bottom, left - half, right, half)
    over = holds(ty, tx, size)
    ty, tx = ty[over], tx[over]
    its_colors, its_textures = look(np.clip(ty, 0, high - size), np.clip(tx, 0, wide - size))
    first = its_textures.copy()
    for a, b in ((a, b) for a in (0, -size, size) for b in (0, -size, size) if a or b):
        y, x = ty + a, tx + b
        other_colors, others = look(np.clip(y, 0, high - size), np.clip(x, 0, wide - size))
        calmer = (y >= 0) & (x >= 0) & (y + size <= high) & (x + size <= wide) & (others < first - 0.7) & (others < its_textures)
        its_colors[calmer], its_textures[calmer] = other_colors[calmer], others[calmer]

    dice, many = np.random.default_rng(7), min(NEAREST, len(ys))
    window = np.sin(np.pi * (np.arange(size) + 0.5) / size).astype(np.float32)
    window = np.outer(window, window)
    laid, weight = np.zeros((high + 2 * size, wide + 2 * size, 3), np.float32), np.zeros((high + 2 * size, wide + 2 * size), np.float32)
    for start in range(0, len(ty), 512):
        some = np.s_[start:start + 512]
        price = ((its_colors[some, None] - colors[None]) ** 2).sum(2) + TEXTURE_PRICE * (its_textures[some, None] - textures[None]) ** 2
        price += FAR_PRICE * ((ty[some, None] - ys[None]) ** 2 + (tx[some, None] - xs[None]) ** 2) / length ** 2
        near = np.argpartition(price, many - 1, 1)[:, :many]
        near = np.take_along_axis(near, np.argsort(details[near], 1), 1)
        picked = near[np.arange(len(near)), dice.integers(0, min(DRAWN_FROM, many), len(near))]
        for y, x, one in zip(ty[some] + size, tx[some] + size, picked):
            laid[y:y + size, x:x + size] += window[..., None] * fine[ys[one]:ys[one] + size, xs[one]:xs[one] + size]
            weight[y:y + size, x:x + size] += window * window
    grain = laid[size:-size, size:-size][hole] / np.sqrt(np.maximum(weight[size:-size, size:-size][hole], 1e-6))[:, None]
    out = photo.copy()
    out[here][hole] = np.clip(np.rint(own[hole] + grain), 0, 255)
    return out


def _drawn_by_the_app(view, hole):
    value, blocks = asked('draw', {}, [np.ascontiguousarray(np.dstack([view, np.where(hole, 0, 255).astype(np.uint8)]))])
    if value['why'] is not None:
        raise RuntimeError(value['why'])
    return picture_of(blocks[0], SEES, SEES)[..., :3]


def filled(img, mask):
    """`img` RGBA, uint8, as it was before anything was filled: what an earlier filling smeared beside the place would be gone on with, too. `mask` 0 to 1.
    The picture with that place filled, or None where nothing came of it: this Mac has no such network, it did not answer in time, there is too little ground around, or the ground is see-through."""
    place = cv2.dilate((mask >= GOES).astype(np.uint8), np.ones((2 * MORE + 1, 2 * MORE + 1), np.uint8)) > 0
    if not place.any():
        return None
    y0, y1, x0, x1 = _box(place)
    if img[max(0, y0 - LEAST):y1 + LEAST, max(0, x0 - LEAST):x1 + LEAST, 3].min() < 255:
        return None
    began = time.monotonic()

    def draw(view, hole):
        if time.monotonic() - began > LONGEST:
            raise RuntimeError('The network is too slow here.')
        return _drawn_by_the_app(view, hole)
    try:
        made = grown(img[..., :3], place, draw)
    except RuntimeError:
        return None
    return None if made is None else np.dstack([made, img[..., 3]])


def grown(photo, place, draw):
    """`photo` RGB, uint8; `place` True where it has to be filled; `draw(view, hole)` what the network makes of a view of 512 pixels a side, RGB. The photo with the place filled, and every other pixel as it was;
    None where there is too little ground to go on from."""
    if not place.any() or np.count_nonzero(place) > MOST * place.size:
        return None
    picture, scale = drawn(photo, place, draw)
    return picture if scale <= SOFT_FROM else _with_grain(picture, place, scale)
