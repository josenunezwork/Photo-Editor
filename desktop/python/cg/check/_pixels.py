"""Pictures made small, told apart and labelled, to the same numbers as the app's own code gives."""
import cv2
import numpy as np

from ..pictures import cover_in

HALF = 128
_S = np.arange(256) / 255
LINEAR = np.where(_S <= 0.04045, _S / 12.92, ((_S + 0.055) / 1.055) ** 2.4)
LOG = np.log(np.arange(256) + 2.0)
ROWS = 512
"""So many rows of a photo are reckoned at a time. In long numbers a whole one of 48 megapixels takes more than a gigabyte."""


def picture(img, name="the picture"):
    if not isinstance(img, np.ndarray) or img.dtype != np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError(f"{name} must be a numpy array, height by width by 4, RGBA, uint8.")
    return np.ascontiguousarray(img)


def strips(many, by=1):
    """That many rows of cells, each so many pixels high, some at a time: from, to."""
    step = max(1, int(ROWS // by))
    return [(first, min(many, first + step)) for first in range(0, many, step)]


def same_size(one, other):
    if one.shape[:2] != other.shape[:2]:
        raise ValueError(f"Both pictures must have one size: {one.shape[1]} by {one.shape[0]} and {other.shape[1]} by {other.shape[0]} do not.")


def cover_of(mask, img, name="the mask"):
    """A mask, 0 to 1, as whole numbers from 0 to 255."""
    mask = cover_in(mask, name)
    if mask.shape != img.shape[:2]:
        raise ValueError(f"{name} must be height by width like the picture, float 0 to 1.")
    return cv2.convertScaleAbs(mask, alpha=255)


def js_round(value):
    return np.floor(np.asarray(value, np.float64) + 0.5).astype(np.int64)


def rounded(value):
    return int(np.floor(value + 0.5))


def upper_middle(values):
    """The middle one; of two the higher."""
    values = np.asarray(values)
    n = values.size
    return float(np.partition(values, n >> 1)[n >> 1]) if n else 0.0


def up_to_1(value):
    return min(1.0, max(0.0, value))


def box_of(is_on):
    """(x0, y0, x1, y1) around all that is set, or None."""
    x, y, w, h = cv2.boundingRect(is_on.astype(np.uint8))
    return (x, y, x + w, y + h) if w else None


def oklab(red, green, blue):
    l = np.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
    m = np.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
    s = np.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
    return np.stack([0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
                     1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
                     0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s], axis=-1)


def luma(rgb):
    rgb = np.asarray(rgb, np.float64)
    return 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]


def _edges(size, to):
    k = size / to
    first = np.floor(np.arange(to) * k).astype(np.int64)
    end = np.maximum(first + 1, np.minimum(size, np.floor(np.arange(1, to + 1) * k).astype(np.int64)))
    return first, end


def _sums(channels, rows, cols, by=None):
    """The sum of each cell, from tables of sums; whole numbers stay exact. `by`: how much each pixel counts."""
    (y0, y1), (x0, x1), out = rows, cols, []
    for first, end in strips(len(y0), len(channels) / len(y0)):
        home = y0[first]
        part, top, low = np.ascontiguousarray(channels[home:y1[end - 1]]), y0[first:end] - home, y1[first:end] - home
        if by is not None:
            part = part * by[home:y1[end - 1]].astype(np.uint16)
        # A table of bytes may run over 32 bits; its differences are right all the same, for no cell is that large.
        table = cv2.integral(part).view(np.uint32) if part.dtype == np.uint8 else cv2.integral(part, sdepth=cv2.CV_64F)
        cell = table[np.ix_(low, x1)] - table[np.ix_(top, x1)] - table[np.ix_(low, x0)] + table[np.ix_(top, x0)]
        out.append(cell.astype(np.float64))
    return np.concatenate(out)


def is_opaque(img):
    return cv2.minMaxLoc(img[..., 3])[0] == 255


def on_gray(img):
    """As it is seen: a picture with clear ground keeps colors under it that nobody sees."""
    if is_opaque(img):
        return img
    out = img.copy()
    for first, end in strips(len(img)):
        part = img[first:end]
        out[first:end, :, :3] = np.rint(128 + (part[..., :3].astype(np.float64) - 128) * (part[..., 3:4] / 255))
    out[..., 3] = 255
    return out


def _means(img, rows, cols):
    """The mean of each of those cells, a color counting as much as it is there."""
    count = ((rows[1] - rows[0])[:, None] * (cols[1] - cols[0])[None, :]).astype(np.float64)
    out = np.zeros((*count.shape, 4), np.uint8)
    if is_opaque(img):
        out[..., :3] = np.rint(_sums(img[..., :3], rows, cols) / count[..., None])
        out[..., 3] = 255
        return out
    color = _sums(img[..., :3], rows, cols, img[..., 3:4])
    there = _sums(img[..., 3], rows, cols)
    out[..., :3] = np.rint(color / np.maximum(there, 1)[..., None])
    out[..., 3] = np.rint(there / count)
    return out


def mean_to(img, width, height):
    """In that size: each pixel the mean of what it covers, a color counting as much as it is there."""
    return _means(img, _edges(img.shape[0], height), _edges(img.shape[1], width))


def _size(height, width, edge):
    by = min(1, edge / max(width, height))
    return max(1, rounded(height * by)), max(1, rounded(width * by))


def scaled(img, edge, near=None):
    """With a long side of `edge` at most. `near`: a box in that copy; what lies outside of it stays empty, for where nobody looks nothing needs to be worked out."""
    height, width = _size(*img.shape[:2], edge)
    if near is None:
        return mean_to(img, width, height)
    x0, y0, x1, y1 = near
    (tops, lows), (lefts, rights) = _edges(img.shape[0], height), _edges(img.shape[1], width)
    top, left, out = tops[y0], lefts[x0], np.zeros((height, width, 4), np.uint8)
    part = img[top:lows[y1 - 1], left:rights[x1 - 1]]
    out[y0:y1, x0:x1] = _means(part, (tops[y0:y1] - top, lows[y0:y1] - top), (lefts[x0:x1] - left, rights[x0:x1] - left))
    return out


def shrunk(cover, edge):
    """The same of a mask."""
    height, width = cover.shape
    h, w = _size(height, width, edge)
    if (w, h) == (width, height):
        return cover
    rows, cols = _edges(height, h), _edges(width, w)
    count = (rows[1] - rows[0])[:, None] * (cols[1] - cols[0])[None, :]
    return np.rint(_sums(cover, rows, cols) / count).astype(np.uint8)


def _enlarged(img, width, height):
    def spots(size, to):
        at = np.minimum(size - 1, np.maximum(0, (np.arange(to) + 0.5) * (size / to) - 0.5))
        first = np.floor(at).astype(np.int64)
        return first, np.minimum(size - 1, first + 1), at - first, 1 - at + first
    y0, y1, fy, ny = spots(img.shape[0], height)
    x0, x1, fx, nx = spots(img.shape[1], width)
    there = np.zeros((height, width))
    color = np.zeros((height, width, 3))
    for rows, by_y in ((y0, ny), (y1, fy)):
        for cols, by_x in ((x0, nx), (x1, fx)):
            part = img[np.ix_(rows, cols)].astype(np.float64)
            alpha = part[..., 3] * by_x[None, :] * by_y[:, None]
            there += alpha
            color += part[..., :3] * alpha[..., None]
    out = np.zeros((height, width, 4), np.uint8)
    out[..., :3] = np.rint(color / np.where(there > 0, there, 1)[..., None])
    out[..., 3] = np.rint(there)
    return out


def sized(img, width, height):
    """In just this size, whatever its shape was."""
    h, w = img.shape[:2]
    if (w, h) == (width, height):
        return img
    return mean_to(img, width, height) if width * 1.5 < w or height * 1.5 < h else _enlarged(img, width, height)


def most_apart(one, other):
    """The most any of the channels differs, for each pixel."""
    by = cv2.absdiff(one, other)
    parts = cv2.split(by)
    most = parts[0]
    for part in parts[1:]:
        most = cv2.max(most, part)
    return most


def alike(one, other):
    """Whether all four channels are the same, for each pixel: one number holds them."""
    if one.strides[-1] != 1 or other.strides[-1] != 1:
        return (one == other).all(axis=-1)
    return (one.view(np.uint32) == other.view(np.uint32))[..., 0]


def colors_differ(one, other):
    return cv2.inRange(cv2.absdiff(one, other), (0, 0, 0, 0), (0, 0, 0, 255)) == 0


def steps_to(is_on, most):
    """Steps to the nearest pixel that is set, over sides and corners, up to `most`."""
    if not is_on.any():
        return np.full(is_on.shape, most, np.int32)
    far = cv2.distanceTransform((~is_on).astype(np.uint8), cv2.DIST_C, 3)
    return np.minimum(np.rint(far), most).astype(np.int32)


class Parts:
    """The connected parts of a mask, numbered from 1 in the order of their first pixels."""

    def __init__(self, is_on, connectivity=8):
        many, labels, stats, _ = cv2.connectedComponentsWithStats(is_on.astype(np.uint8), connectivity=connectivity, ltype=cv2.CV_32S)
        flat = labels.ravel()
        first = np.full(many, flat.size, np.int64)
        on = np.flatnonzero(flat)
        first[flat[on[::-1]]] = on[::-1]
        order = np.argsort(first[1:], kind="stable") + 1
        rank = np.zeros(many, np.int32)
        rank[order] = np.arange(1, many)
        self.count = many - 1
        self.labels = rank[labels]
        stats = stats[order]
        self.pixels = stats[:, cv2.CC_STAT_AREA].astype(np.int64)
        x, y = stats[:, cv2.CC_STAT_LEFT], stats[:, cv2.CC_STAT_TOP]
        self.boxes = np.stack([x, y, x + stats[:, cv2.CC_STAT_WIDTH], y + stats[:, cv2.CC_STAT_HEIGHT]], axis=1).astype(np.int64)
        h, w = labels.shape
        b = self.boxes
        self.touches = (b[:, 0] == 0) | (b[:, 1] == 0) | (b[:, 2] == w) | (b[:, 3] == h) if self.count else np.zeros(0, bool)


def places(is_on, most):
    """Boxes around what is set, those that lie near each other as one, the largest first."""
    height, width = is_on.shape
    cell = max(8, rounded(max(width, height) / 48))
    w, h = -(-width // cell), -(-height // cell)
    on = np.zeros((h, w), np.uint8)
    ys, xs = np.nonzero(is_on)
    on[ys // cell, xs // cell] = 1
    parts = near_parts(on)
    order = np.argsort(-parts.pixels, kind="stable")[:most]
    return [(int(x0 * cell), int(y0 * cell), int(min(width, x1 * cell)), int(min(height, y1 * cell))) for x0, y0, x1, y1 in own_boxes(parts, on)[order]]


TRACE, FEW, SQUARE = 0.35, 40, 16


def squares_alike(one, other, on, least=TRACE):
    """Of the cells in `on`, square by square: where the light and dark of one picture is to be seen in the other, whatever its color; and how much of it there is in the first, for each cell.
    The even light across a square does not count, for bare ground has that as well."""
    height, width = on.shape
    squares = np.arange(height)[:, None] // SQUARE * (width // SQUARE + 1) + np.arange(width) // SQUARE + 1
    cells = np.bincount(squares[on], minlength=squares.max() + 1)
    # What is too little to tell by itself is told together.
    which = np.where(on, np.where(cells < FEW, squares.max() + 1, np.arange(cells.size))[squares], 0)
    many = squares.max() + 2
    sums, pairs = np.zeros((3, many)), np.zeros(many)
    for step in (1, 3):
        for near, far in ((np.s_[:, :-step], np.s_[:, step:]), (np.s_[:-step], np.s_[step:])):
            both = on[near] & (which[near] == which[far])
            at, was, now = which[near][both], (one[far] - one[near])[both], (other[far] - other[near])[both]
            count, all_was, all_now = (np.bincount(at, weights=of, minlength=many) for of in (np.ones(at.size), was, now))
            pairs += count
            for n, (of, less) in enumerate(((was * now, all_was * all_now), (was * was, all_was * all_was), (now * now, all_now * all_now))):
                sums[n] += np.bincount(at, weights=of, minlength=many) - less / np.maximum(1, count)
    alike = sums[0] > least * np.sqrt(np.maximum(0, sums[1] * sums[2]))
    alike[0] = False
    return alike[which], (sums[1] / np.maximum(1, pairs))[which]


def near_parts(is_on):
    """Parts of pixels that lie no more than two apart. Each is laid out two by two, and then touches just those."""
    padded = np.zeros((is_on.shape[0] + 1, is_on.shape[1] + 1), np.uint8)
    padded[:-1, :-1] = is_on != 0
    wide = padded.copy()
    wide[1:] |= padded[:-1]
    wide[:, 1:] |= wide[:, :-1].copy()
    parts = Parts(wide, 8)
    parts.labels = np.where(is_on != 0, parts.labels[:-1, :-1], 0)
    parts.pixels = np.bincount(parts.labels.ravel(), minlength=parts.count + 1)[1:]
    return parts


def own_boxes(parts, is_on):
    ys, xs = np.nonzero(is_on)
    ids = parts.labels[ys, xs] - 1
    out = np.empty((parts.count, 4), np.int64)
    out[:, :2], out[:, 2:] = max(is_on.shape), 0
    np.minimum.at(out[:, 0], ids, xs)
    np.minimum.at(out[:, 1], ids, ys)
    np.maximum.at(out[:, 2], ids, xs + 1)
    np.maximum.at(out[:, 3], ids, ys + 1)
    return out


def means_of(plane, by):
    """The mean over whole squares of `by` pixels. OpenCV's own way of making smaller reckons its share in 32 bits, which shows in a faint pattern."""
    if by == 1:
        return plane
    h, w = plane.shape[0] // by, plane.shape[1] // by
    rows = sum(plane[n:h * by:by, :w * by] for n in range(by))
    return sum(rows[:, n::by] for n in range(by)) / (by * by)


def block_means(img, by, table):
    """The mean of `table` over whole squares of `by` pixels, for each of the three colors."""
    h, w = img.shape[0] // by, img.shape[1] // by
    return np.concatenate([means_of(cv2.LUT(img[first * by:end * by, :w * by, :3].copy(), table), by) for first, end in strips(h, by)])


def block_sums(plane, by):
    """The sum over whole squares of `by` pixels."""
    h, w = plane.shape[0] // by, plane.shape[1] // by
    part = plane[:h * by, :w * by]
    rows = np.add.reduceat(part, np.arange(0, h * by, by), axis=0, dtype=np.int64) if by > 1 else part.astype(np.int64)
    return np.add.reduceat(rows, np.arange(0, w * by, by), axis=1) if by > 1 else rows


def nearest_set(is_on, most=None):
    """The way (dx, dy) from each cell to the nearest one that is set, and its square, inf where none was reached; walked as the app walks it."""
    none = 16_000
    height, width = is_on.shape
    flat = is_on.ravel() != 0
    dx = np.where(flat, 0, none).tolist()
    dy = list(dx)
    asked = [np.flatnonzero(~row).tolist() for row in flat.reshape(height, width)]
    cap = float("inf") if most is None else (most + 3) ** 2
    for on in (1, -1):
        rows = range(height) if on > 0 else range(height - 1, -1, -1)
        edge = 0 if on > 0 else width - 1
        for y in rows:
            row, xs = y * width, asked[y]
            has_row = y != (0 if on > 0 else height - 1)
            for x in (xs if on > 0 else reversed(xs)):
                p = row + x
                a, b = dx[p], dy[p]
                best = a * a + b * b
                if x != edge and dx[p - on] != none:
                    u, v = dx[p - on] - on, dy[p - on]
                    d = u * u + v * v
                    if d < best:
                        best, a, b = d, u, v
                if has_row:
                    up = p - on * width
                    for s in (-1, 0, 1):
                        if 0 <= x + s < width and dx[up + s] != none:
                            u, v = dx[up + s] + s, dy[up + s] - on
                            d = u * u + v * v
                            if d < best:
                                best, a, b = d, u, v
                if best <= cap:
                    dx[p], dy[p] = a, b
            last = width - 1 - edge
            for x in (reversed(xs) if on > 0 else xs):
                p = row + x
                if x == last or dx[p + on] == none:
                    continue
                u, v = dx[p + on] + on, dy[p + on]
                if u * u + v * v < dx[p] * dx[p] + dy[p] * dy[p]:
                    dx[p], dy[p] = u, v
    dx, dy = np.array(dx, np.int64), np.array(dy, np.int64)
    far = np.where(dx == none, np.inf, (dx * dx + dy * dy).astype(np.float64))
    return dx.reshape(height, width), dy.reshape(height, width), far.reshape(height, width)
