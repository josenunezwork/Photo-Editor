"""The edge of a cut-out: the thing's own colors at its rim, whether that rim is soft, and laying it on a new ground.

At its rim a photo holds a mix of the thing and of the ground it stood on. `own_colors` takes the two apart again and leaves the mask as it is."""
import hashlib
from collections import OrderedDict
from numbers import Real

import cv2
import numpy as np
from scipy import sparse
from scipy.sparse.linalg import splu

from .pictures import picture
from .told import WrongCall, told

SOFT_FROM = 10
"""Partly covered pixels for each pixel of outline, from which on an edge is soft. A clean line has 1 to 4. It was set on seven photos, one of them of fur."""
SOFT_SHARE = 0.02
"""So much of the outline must be soft for the thing to count as soft."""
LEAST_SCALE = 0.5
"""A thing under 800 pixels is counted as if it had 800: in a small picture a clean line, too, is a pixel or two wide."""
AROUND = 40
"""Pixels of the old ground that are looked at around the thing."""
MOST_KEPT = 400_000_000
"""Bytes. The pixels are kept in this process alone: working them out again takes no longer than reading them from a disk."""
MOST_IN_DOUBT = 400_000
"""Pixels of a rim that are worked out hair by hair. Fur in a photo of 12 megapixels has about half as many; far more would take the memory of the cell."""

_kept = OrderedDict()


def kept(work):
    """The same pixels and values give the answer that is there already."""
    def called(*given):
        made = hashlib.sha256(work.__name__.encode())
        for one in given:
            made.update(f'{one.shape} {one.dtype}'.encode())
            made.update(memoryview(np.ascontiguousarray(one)).cast('B'))
        key = made.digest()
        if key not in _kept:
            _kept[key] = work(*given)
            while len(_kept) > 1 and sum(getattr(one, 'nbytes', 0) for one in _kept.values()) > MOST_KEPT:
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


@kept
def soft_share(mask):
    """How much of the outline is soft, 0 to 1. `mask` is cut to the thing's place."""
    inside = (mask > 0.5).astype(np.uint8)
    outline = (inside - cv2.erode(inside, _round(1))).astype(np.float32)
    partly = ((mask > 0.03) & (mask < 0.97)).astype(np.float32)
    scale = _scale(mask)
    lines, parts = (cv2.GaussianBlur(one, (0, 0), 24 * scale) for one in (outline, partly))
    middle = (mask > 0.4) & (mask < 0.6) & (lines > 0.008)
    return float((parts[middle] / (lines[middle] + 0.004) / max(scale, LEAST_SCALE) > SOFT_FROM).mean()) if middle.any() else 0.0


def _swept(image, alpha, both, at, turns):
    """The thing's color and the ground's, six values a pixel, at the pixels `at`, in place: each pulled towards the photo's mix and towards its four neighbors.
    The pixels are taken like the fields of a chessboard, first those of one color and then the other."""
    high, wide = alpha.shape
    cover, colors, flat = alpha.ravel(), image.reshape(-1, 3), both.reshape(-1, 6)
    at = at.astype(np.int32)
    ys, xs = np.divmod(at, np.int32(wide))
    fields = []
    for field in (0, 1):
        mine = (ys + xs) % 2 == field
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


def _thing_alone(image, alpha):
    """Fast multi-level foreground estimation (Germer and others, 2020), as PyMatting has it: from one pixel up to full size, each size starting from the one before.
    At the large sizes only the rim is worked out; elsewhere a pixel is all thing or all ground."""
    high, wide = alpha.shape
    both = np.concatenate([image[which].mean(0) if which.any() else np.zeros(3) for which in (alpha > 0.9, alpha < 0.1)]).astype(np.float32).reshape(1, 1, 6)
    levels = max(1, int(np.ceil(np.log2(max(wide, high)))))
    for level in range(levels + 1):
        size = round(wide ** (level / levels)), round(high ** (level / levels))
        part, cover, both = (cv2.resize(one, size, interpolation=cv2.INTER_NEAREST).reshape(size[1], size[0], -1) for one in (image, alpha, both))
        cover = cover[..., 0]
        is_small = max(size) <= 32
        if is_small:
            at = np.arange(cover.size)
        else:
            # Wide enough that no pixel of the rim looks at one outside of it that still has the color of a smaller size.
            at = np.flatnonzero(cv2.dilate(((cover > 0) & (cover < 1)).astype(np.uint8), np.ones((9, 9), np.uint8)))
            flat, a, colors = both.reshape(-1, 6), cover.ravel()[at], part.reshape(-1, 3)[at]
            starts = flat[at]
            starts[a >= 1, :3], starts[a <= 0, 3:] = colors[a >= 1], colors[a <= 0]
            flat[at] = starts
        _swept(part, cover, both, at, 10 if is_small else 2)
    return both[..., :3]


@kept
def own_colors(photo, mask):
    """The thing on clear ground, RGBA. `photo` and `mask` are cut to the thing's place. A pixel that is all thing stays as it is."""
    cover = np.rint(mask * 255).astype(np.uint8)
    colors = np.rint(_thing_alone(photo[..., :3].astype(np.float32) / 255, cover.astype(np.float32) / 255) * 255).astype(np.uint8)
    # A pixel that came see-through holds no old ground: its color is the thing's own.
    stays = (cover == 255) | (photo[..., 3] < 255)
    colors[stays] = photo[stays][:, :3]
    return np.dstack([colors, np.minimum(cover, photo[..., 3])])


def _doubt(mask, radius):
    """1 the thing, 0 the ground, 0.5 the narrow band between them that is worked out again."""
    radius *= _scale(mask)
    band = np.full(mask.shape, 0.5)
    band[cv2.erode((mask >= 0.95).astype(np.uint8), _round(radius)) > 0] = 1
    band[cv2.dilate((mask > 0.05).astype(np.uint8), _round(radius)) == 0] = 0
    return band


@kept
def fine_mask(photo, mask):
    """Closed-form matting (Levin and others, 2008) in a narrow band at the rim, or None where it finds no answer."""
    band = _doubt(mask, 3)
    unknown = band == 0.5
    if not unknown.any():
        return mask
    if np.count_nonzero(unknown) > MOST_IN_DOUBT:
        return None
    high, wide = band.shape
    image = photo[..., :3].astype(np.float64) / 255
    ys, xs = np.nonzero(cv2.dilate(unknown.astype(np.uint8), np.ones((3, 3), np.uint8)))
    inner = (ys > 0) & (ys < high - 1) & (xs > 0) & (xs < wide - 1)
    middle = (ys * wide + xs)[inner]
    nine = middle.astype(np.int32)[:, None] + np.array([dy * wide + dx for dy in (-1, 0, 1) for dx in (-1, 0, 1)], np.int32)
    colors = image.reshape(-1, 3)[nine]
    colors -= colors.mean(1, keepdims=True)
    spread = np.einsum('nki,nkj->nij', colors, colors) / 9 + 1e-6 / 9 * np.eye(3)
    share = np.eye(9) - (1 + np.einsum('nki,nij,nlj->nkl', colors, np.linalg.inv(spread), colors, optimize=True)) / 9
    number = np.full(high * wide, -1, np.int32)
    inside = np.flatnonzero(unknown)
    number[inside] = np.arange(inside.size)
    rows, columns = number[np.repeat(nine, 9, 1).ravel()], np.tile(nine, 9).ravel()
    ours = rows >= 0
    rows, columns, values = rows[ours], columns[ours], share.ravel()[ours]
    free = number[columns] >= 0
    pulled = np.bincount(rows[~free], values[~free] * band.ravel()[columns[~free]], inside.size)
    try:
        answer = splu(sparse.csc_matrix((values[free], (rows[free], number[columns[free]])), (inside.size,) * 2), 'MMD_AT_PLUS_A', options={'SymmetricMode': True}, diag_pivot_thresh=0).solve(-pulled)
    except RuntimeError:
        return None
    if not np.isfinite(answer).all():
        return None
    made = band.ravel()
    made[inside] = np.clip(answer, 0, 1)
    return made.reshape(high, wide).astype(np.float32)


def _mixed(thing, ground):
    """The thing over the ground, each weighed by how much it covers, with values from 0 to 1. `thing` is weighed already."""
    through = 1 - thing[..., 3:]
    ground_covers = ground[..., 3:] * through
    covers = thing[..., 3:] + ground_covers
    colors = (thing[..., :3] + ground[..., :3] * ground_covers) / np.maximum(covers, 1e-6)
    return np.rint(np.clip(np.dstack([colors, covers]), 0, 1) * 255).astype(np.uint8)


@told
def lay(cut, ground, at=None, scale=1):
    """cg.lay(cut, ground) -> the picture of the cut-out thing on a new ground, without a rim of its old one.
    cut is what cg.cutout gave, or a picture on clear ground such as cut.rgba after a change of its colors; ground is a picture.
    Without at, the thing stays where it stood in its photo, and the ground must be as large as that photo.
    at=(x, y) is where the upper left corner of the thing's box comes to lie on the ground; scale=0.5 makes the thing half as large.
    What reaches over the ground is cut off. It casts no shadow."""
    thing = getattr(cut, 'rgba', cut)
    if thing is None or isinstance(thing, np.ndarray) and thing.ndim == 2:
        raise WrongCall('this is only a mask and has no colors. Take cut = cg.cutout(img, mask=mask) and lay that.')
    thing, ground = picture(thing, 'cut'), picture(ground, 'ground')
    if thing[..., 3].min() == 255:
        raise WrongCall('cut has no clear part: it is a whole picture. Lay what cg.cutout gave.')
    if isinstance(scale, bool) or not isinstance(scale, Real) or not 0 < scale <= 64:
        raise WrongCall(f'scale must be a number from 0 to 64, not {scale!r}.')
    box = box_of(thing[..., 3] / np.float32(255))
    if not box:
        raise WrongCall('cut is empty: nothing in it covers.')
    if at is None:
        if thing.shape != ground.shape:
            raise WrongCall(f'the ground is {ground.shape[1]} wide and {ground.shape[0]} high, the photo of the thing {thing.shape[1]} and {thing.shape[0]}. Say at=(x, y).')
        if scale != 1:
            raise WrongCall('with a scale, say at=(x, y), too.')
        at = box[:2]
    try:
        x, y = (int(round(float(one))) for one in at)
    except (TypeError, ValueError, OverflowError):
        raise WrongCall(f'at must be (x, y) in pixels of the ground, not {at!r}.') from None
    left, top, wide, high = cv2.boundingRect((thing[..., 3] > 0).astype(np.uint8))
    part = cv2.copyMakeBorder(thing[top:top + high, left:left + wide], 2, 2, 2, 2, cv2.BORDER_CONSTANT).astype(np.float32) / 255
    left, top = left - 2, top - 2
    part[..., :3] *= part[..., 3:]
    if scale != 1:
        size = max(1, round(part.shape[1] * scale)), max(1, round(part.shape[0] * scale))
        if size[0] * size[1] > 100_000_000:
            raise WrongCall(f'at this scale the thing would be {size[0]} wide and {size[1]} high, which is too large.')
        part = np.clip(cv2.resize(part, size, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC), 0, 1)
        part[..., :3] = np.minimum(part[..., :3], part[..., 3:])
    x0, y0 = x + round((left - box[0]) * scale), y + round((top - box[1]) * scale)
    x1, y1 = min(ground.shape[1], x0 + part.shape[1]), min(ground.shape[0], y0 + part.shape[0])
    if x1 <= max(0, x0) or y1 <= max(0, y0):
        raise WrongCall(f'at={tuple(at)} lays the thing outside the ground, which is {ground.shape[1]} wide and {ground.shape[0]} high.')
    seen = part[max(0, -y0):y1 - y0, max(0, -x0):x1 - x0]
    made, spot = ground.copy(), (slice(max(0, y0), y1), slice(max(0, x0), x1))
    under = ground[spot]
    made[spot] = np.where(seen[..., 3:] > 0, _mixed(seen, under.astype(np.float32) / 255), under)
    return made
