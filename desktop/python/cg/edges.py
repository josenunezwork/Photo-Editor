"""The edge of a cut-out: the thing's own colors at its rim, and whether that rim is soft.

At its rim a photo holds a mix of the thing and of the ground it stood on. `own_colors` takes the two apart again and leaves the mask as it is."""
import hashlib
from collections import OrderedDict

import cv2
import numpy as np
from scipy import sparse
from scipy.sparse.linalg import splu

LOOKED = 768
"""The long side of the copy on which a rim is judged. On it single hairs, as one cut-out model draws them, and the haze that another one lays over fur look alike, and a clean line is a pixel wide."""
SOFT_FROM, SOFT_SHARE = 1.9, 0.12
"""From so many undecided pixels for each pixel of the evened outline on an edge is soft: a clean line has up to 1.8. And so much of the outline must be soft for the thing to count as soft.
Set on the masks of both models for 34 photos, 15 of them of fur or hair, as they are and down to an eighth."""
SOFT_HERE, FOOT = 0.2, 0.05
"""So much of a stretch of such an outline must be soft for the stretch to be fur or hair, and so much of its height a thing stands on."""
AROUND = 40
"""Pixels of the old ground that are looked at around the thing."""
MOST_KEPT = 400_000_000
"""Bytes. The pixels are kept in this process alone: working them out again takes no longer than reading them from a disk."""
MOST_IN_DOUBT, WINDOWS = 400_000, 40_000
"""Pixels of a rim that are worked out hair by hair, and how many of them at a time. Fur in a photo of 12 megapixels has about half as many; far more would take the memory of the cell."""

STRIP, BESIDE = 256, 10
"""Rows of a photo that are worked out at a time, so that one of 48 megapixels takes little more memory than a small one; and rows on both sides of them that are worked out along and
thrown away. A pixel leans on others up to 8 rows away: 4 by which the rim is widened, and 4 that two turns reach."""

_kept = OrderedDict()


def _size(answer):
    """The bytes of an answer with all that is in it."""
    parts = answer if isinstance(answer, tuple) else vars(answer).values() if hasattr(answer, '__dict__') else ()
    return getattr(answer, 'nbytes', 0) + sum(map(_size, parts))


def kept(work):
    """The same pixels and values give the answer that is there already."""
    def called(*given):
        made = hashlib.sha256(f'{work.__module__}.{work.__name__}'.encode())
        for one in given:
            made.update(f'{one.shape} {one.dtype}'.encode())
            made.update(memoryview(np.ascontiguousarray(one)).cast('B'))
        key = made.digest()
        if key not in _kept:
            _kept[key] = work(*given)
            while len(_kept) > 1 and sum(map(_size, _kept.values())) > MOST_KEPT:
                _kept.popitem(last=False)
        _kept.move_to_end(key)
        return _kept[key]
    return called


def around(mask):
    """The place of the thing with some of its ground, as two slices, or None where the mask is empty."""
    seen = (mask > 0.02).astype(np.uint8)
    x, y, wide, high = cv2.boundingRect(seen)
    if not wide:
        return None
    return slice(max(0, y - AROUND), min(mask.shape[0], y + high + AROUND)), slice(max(0, x - AROUND), min(mask.shape[1], x + wide + AROUND))


def box_of(mask):
    x, y, wide, high = cv2.boundingRect((mask >= 0.5).astype(np.uint8))
    return (x, y, x + wide, y + high) if wide else None


def _round(radius):
    radius = max(1, int(round(radius)))
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1, 2 * radius + 1))


def _scale(mask):
    return max(mask.shape) / 1600


def _softness(mask):
    """On a small copy: where the evened outline runs, how many undecided pixels lie near each place of it for each pixel of its length, and the scale of the copy."""
    by = min(1, LOOKED / max(mask.shape))
    small = cv2.resize(mask, None, fx=by, fy=by, interpolation=cv2.INTER_AREA) if by < 1 else mask
    evened = cv2.GaussianBlur(small, (0, 0), LOOKED * 0.012)
    # Summed up across the outline its slope is one for each pixel of length, whichever way the outline runs.
    slope = cv2.magnitude(*(cv2.Sobel(evened, cv2.CV_32F, *way, scale=1 / 8) for way in ((1, 0), (0, 1))))
    # A half covered pixel counts whole, and one that is nearly all thing or all ground next to nothing.
    lines, parts = (cv2.GaussianBlur(one, (0, 0), LOOKED * 0.015) for one in (slope, 1 - np.abs(2 * small - 1)))
    inside = (evened > 0.5).astype(np.uint8)
    at = np.nonzero(inside != cv2.erode(inside, _round(1)))
    return at, parts[at] / lines[at], by


@kept
def soft_share(mask):
    """How much of the outline is soft, 0 to 1. `mask` is cut to the thing's place."""
    _, soft, _ = _softness(mask)
    return float((soft > SOFT_FROM).mean()) if soft.size else 0.0


def is_hair(mask, box):
    """Whether the outline in that place is fur or hair. There it is no single line that could waver; only what a thing stands in can hide its foot, so at the foot it never is."""
    spot, whole = around(mask), box_of(mask)
    if not spot or not whole or box[3] >= whole[3] - (whole[3] - whole[1]) * FOOT:
        return False
    part = np.ascontiguousarray(mask[spot])
    if soft_share(part) < SOFT_SHARE:
        return False
    (ys, xs), soft, by = _softness(part)
    left, top, right, bottom = ((value - home) * by for value, home in zip(box, (spot[1].start, spot[0].start) * 2))
    wide, high = (right - left) / 2, (bottom - top) / 2
    near = soft[(xs >= left - wide) & (xs <= right + wide) & (ys >= top - high) & (ys <= bottom + high)]
    return near.size > 0 and float((near > SOFT_FROM).mean()) >= SOFT_HERE


def _swept(image, alpha, both, at, turns, top):
    """The thing's color and the ground's, six values a pixel, at the pixels `at`, in place: each pulled towards the photo's mix and towards its four neighbors.
    The pixels are taken like the fields of a chessboard, first those of one color and then the other. `top`: the row of the picture that is the first one here."""
    high, wide = alpha.shape
    cover, colors, flat = alpha.ravel(), image.reshape(-1, 3), both.reshape(-1, 6)
    at = at.astype(np.int32)
    ys, xs = np.divmod(at, np.int32(wide))
    fields = []
    for field in (0, 1):
        mine = (ys + xs + top) % 2 == field
        here, x, y = at[mine], xs[mine], ys[mine]
        # A neighbor outside the picture is the pixel itself.
        near = [here - (x > 0), here + (x < wide - 1), here - wide * (y > 0), here + wide * (y < high - 1)]
        a = cover[here]
        pulls = [1e-5 + np.abs(a - cover[one]) for one in near]
        whole = sum(pulls)
        aa, ab, bb = a * a + whole, a * (1 - a), (1 - a) ** 2 + whole
        by = 1 / (aa * bb - ab * ab)
        mix = colors[here]
        fields.append((here, near, [one[:, None] for one in pulls], (bb * by)[:, None], (-ab * by)[:, None], (aa * by)[:, None], np.hstack([a[:, None] * mix, (1 - a)[:, None] * mix])))
    for _ in range(turns):
        for here, near, pulls, first, cross, second, own in fields:
            total = own.copy()
            for one, pull in zip(near, pulls):
                total += pull * flat[one]
            f, b = total[:, :3], total[:, 3:]
            flat[here] = np.clip(np.hstack([first * f + cross * b, cross * f + second * b]), 0, 1)


def _nearest(size, to):
    """Which of `size` pixels in a row cv2 takes for each of `to`, where it takes the nearest."""
    return np.minimum(np.floor(np.arange(to) * (1 / (to / size))).astype(np.int64), size - 1)


def _at_size(photo, cover, before, wide, high):
    """One size of `_thing_alone`, in strips of rows: each strip as it comes, with its first row."""
    xs, ys = _nearest(photo.shape[1], wide), _nearest(photo.shape[0], high)
    was_x, was_y = _nearest(before.shape[1], wide), _nearest(before.shape[0], high)
    is_small = max(wide, high) <= 32
    for first in range(0, high, STRIP):
        rows = slice(max(0, first - BESIDE), min(high, first + STRIP + BESIDE))
        image, alpha = (one[ys[rows]][:, xs].astype(np.float32) / 255 for one in (photo[..., :3], cover))
        # In one piece, or what is written into its flat view below would be lost.
        both = np.ascontiguousarray(before[was_y[rows]][:, was_x])
        if is_small:
            at = np.arange(alpha.size)
        else:
            # Wide enough that no pixel of the rim looks at one outside of it that still has the color of a smaller size.
            at = np.flatnonzero(cv2.dilate(((alpha > 0) & (alpha < 1)).astype(np.uint8), np.ones((9, 9), np.uint8)))
            flat, a, colors = both.reshape(-1, 6), alpha.ravel()[at], image.reshape(-1, 3)[at]
            starts = flat[at]
            starts[a >= 1, :3], starts[a <= 0, 3:] = colors[a >= 1], colors[a <= 0]
            flat[at] = starts
        _swept(image, alpha, both, at, 10 if is_small else 2, rows.start)
        yield first, both[first - rows.start:][:STRIP]


def _levels(photo, cover):
    """Fast multi-level foreground/background estimation (Germer and others, 2020), up to the level below full size."""
    high, wide = cover.shape
    both = np.concatenate([cv2.mean(photo, which.astype(np.uint8))[:3] for which in (cover > 0.9 * 255, cover < 0.1 * 255)]).astype(np.float32).reshape(1, 1, 6) / 255
    levels = max(1, int(np.ceil(np.log2(max(wide, high)))))
    for level in range(levels):
        size = round(wide ** (level / levels)), round(high ** (level / levels))
        made = np.empty((size[1], size[0], 6), np.float32)
        for first, strip in _at_size(photo, cover, both, *size):
            made[first:first + STRIP] = strip
        both = made
    return both


def _thing_alone(photo, cover):
    """Fast multi-level foreground estimation (Germer and others, 2020), as PyMatting has it: from one pixel up to full size, each size starting from the one before.
    At the large sizes only the rim is worked out; elsewhere a pixel is all thing or all ground. All is counted to 255, as in the photo."""
    high, wide = cover.shape
    both = _levels(photo, cover)
    colors = np.empty((high, wide, 3), np.uint8)
    for first, strip in _at_size(photo, cover, both, wide, high):
        colors[first:first + STRIP] = np.rint(strip[..., :3] * 255)
    return colors


@kept
def own_and_behind(photo, mask):
    """Both the thing's own colors and the colors behind it at its rim, RGB uint8. `photo` and `mask` are cut to the thing's place."""
    cover = cv2.convertScaleAbs(mask, alpha=255)
    high, wide = cover.shape
    both = _levels(photo, cover)
    fg, bg = np.empty((high, wide, 3), np.uint8), np.empty((high, wide, 3), np.uint8)
    for first, strip in _at_size(photo, cover, both, wide, high):
        fg[first:first + STRIP] = np.rint(strip[..., :3] * 255)
        bg[first:first + STRIP] = np.rint(strip[..., 3:] * 255)
    np.copyto(fg, photo[..., :3], where=((cover == 255) | (photo[..., 3] < 255))[..., None])
    np.copyto(bg, photo[..., :3], where=((cover == 0) | (photo[..., 3] < 255))[..., None])
    return fg, bg


@kept
def own_colors(photo, mask):
    """The thing on clear ground, RGBA. `photo` and `mask` are cut to the thing's place. A pixel that is all thing stays as it is."""
    cover = cv2.convertScaleAbs(mask, alpha=255)
    colors = _thing_alone(photo, cover)
    # A pixel that came see-through holds no old ground: its color is the thing's own.
    np.copyto(colors, photo[..., :3], where=((cover == 255) | (photo[..., 3] < 255))[..., None])
    return np.dstack([colors, np.minimum(cover, photo[..., 3])])


def _doubt(mask, radius):
    """2 the thing, 0 the ground, 1 the narrow band between them that is worked out again."""
    radius, band = _round(radius * _scale(mask)), np.ones(mask.shape, np.uint8)
    band[cv2.erode((mask >= 0.95).astype(np.uint8), radius) > 0] = 2
    band[cv2.dilate((mask > 0.05).astype(np.uint8), radius) == 0] = 0
    return band


def _pulls(photo, band, inside):
    """How the covers of the pixels `inside` lean on each other, as a matrix, and on the pixels that are settled, as one number each: Levin's matting Laplacian, from each window of nine pixels."""
    high, wide = band.shape
    ys, xs = np.nonzero(cv2.dilate((band == 1).astype(np.uint8), np.ones((3, 3), np.uint8)))
    inner = (ys > 0) & (ys < high - 1) & (xs > 0) & (xs < wide - 1)
    middle, around = (ys * wide + xs)[inner], np.array([dy * wide + dx for dy in (-1, 0, 1) for dx in (-1, 0, 1)])
    leans, settled = sparse.csc_matrix((inside.size,) * 2), np.zeros(inside.size)
    for start in range(0, middle.size, WINDOWS):
        nine = middle[start:start + WINDOWS, None] + around
        colors = photo.reshape(-1, photo.shape[2])[nine][..., :3].astype(np.float64) / 255
        colors -= colors.mean(1, keepdims=True)
        spread = np.einsum('nki,nkj->nij', colors, colors) / 9 + 1e-6 / 9 * np.eye(3)
        share = np.eye(9) - (1 + np.einsum('nki,nij,nlj->nkl', colors, np.linalg.inv(spread), colors, optimize=True)) / 9
        kinds = band.ravel()[nine]
        number = np.where(kinds == 1, np.searchsorted(inside, nine), -1).astype(np.int32)
        rows, columns, known = np.repeat(number, 9, 1).ravel(), np.tile(number, 9).ravel(), np.tile(kinds, 9).ravel()
        is_ours, is_free = rows >= 0, columns >= 0
        both, other, values = is_ours & is_free, is_ours & ~is_free, share.ravel()
        settled += np.bincount(rows[other], values[other] * known[other] / 2, inside.size)
        leans += sparse.csc_matrix((values[both], (rows[both], columns[both])), (inside.size,) * 2)
    return leans, settled


@kept
def fine_mask(photo, mask):
    """Closed-form matting (Levin and others, 2008) in a narrow band at the rim, or None where it finds no answer."""
    band = _doubt(mask, 3)
    inside = np.flatnonzero(band == 1)
    if not inside.size:
        return mask
    if inside.size > MOST_IN_DOUBT:
        return None
    leans, settled = _pulls(photo, band, inside)
    try:
        answer = splu(leans, 'MMD_AT_PLUS_A', options={'SymmetricMode': True}, diag_pivot_thresh=0).solve(-settled)
    except RuntimeError:
        return None
    if not np.isfinite(answer).all():
        return None
    made = band.astype(np.float32) / 2
    made.ravel()[inside] = np.clip(answer, 0, 1)
    return made
