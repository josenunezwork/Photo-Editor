"""Whether a small picture is one that is kept here, made smaller. It is made smaller again in each of the usual ways, so that what is left to differ is rounding, and a word written on it is seen."""
from math import ceil, gcd

import cv2
import numpy as np
from PIL import Image

from .edges import own_colors
from .smaller import STRIP

SAME, UNLIKE = 2, 12
"""Of 255: no pixel may differ by more; and where a picture differs by more on the whole, the other ways are not tried."""


def _cv(way):
    return lambda picture, size: cv2.resize(picture, size, interpolation=way)


def _pil(way):
    return lambda picture, size: np.asarray(Image.fromarray(picture).resize(size, way))


WAYS = ((_cv(cv2.INTER_AREA), lambda by: by), (_cv(cv2.INTER_LINEAR), lambda by: 2), (_cv(cv2.INTER_CUBIC), lambda by: 3), (_cv(cv2.INTER_LANCZOS4), lambda by: 5), (_cv(cv2.INTER_NEAREST), lambda by: 1),
        (_pil(Image.Resampling.LANCZOS), lambda by: 3 * by + 1), (_pil(Image.Resampling.BICUBIC), lambda by: 2 * by + 1), (_pil(Image.Resampling.BILINEAR), lambda by: by + 1), (_pil(Image.Resampling.BOX), lambda by: by))
"""Each with how far it reaches from the middle of a new pixel, in old ones, where `by` old ones make one new."""


def is_made_smaller(small, size):
    """Whether a picture of that size, high and wide, gives this one when its sides are made smaller alike."""
    high, wide = small.shape[:2]
    return high < size[0] and abs(wide - size[1] * high / size[0]) <= 1


def photo_is(small, its):
    """Whether this is the photo of which `its` tells, where its thing stands."""
    part, mask, spot, size = its
    frame = _Frame(small, spot, size)
    full = frame.laid(part)
    full[..., 3] = 255
    held = cv2.resize(frame.laid((mask > 0.02).astype(np.uint8) * 255), frame.to, interpolation=cv2.INTER_AREA) > 0
    if not held.any():
        return False
    for n, (way, reach) in enumerate(WAYS):
        # Beside its place nothing is known of the photo, so there nothing is proven either.
        if (held & ~frame.known(reach)).any():
            continue
        far = cv2.absdiff(way(full, frame.to)[..., :3], frame.small[..., :3])[held]
        if far.max() <= SAME:
            return True
        if n == 0 and far.mean() > UNLIKE:
            return False
    return False


def cut_is(small, its):
    """Whether this has the outline of the cut-out of which `its` tells, and whether its colors, too."""
    part, mask, spot, size = its
    frame = _Frame(small, spot, size)
    full, has_outline = frame.laid(own_colors(part, mask)), False
    beside = small[..., 3] > SAME
    beside[frame.into] = False
    if beside.any():
        return False, False
    for n, (way, _) in enumerate(WAYS):
        made = way(full, frame.to)
        far = cv2.absdiff(made[..., 3], frame.small[..., 3])
        if far.max() <= SAME:
            has_outline = True
            if _looks_same(made, frame.small):
                return True, True
        elif n == 0 and far.mean() > UNLIKE:
            break
    return has_outline, False


def _looks_same(one, other):
    """A color counts as much as it covers. Strip by strip, for as floats a large picture takes much memory."""
    strips = (np.s_[y:y + STRIP] for y in range(0, len(one), STRIP))
    return all(np.abs(_as_seen(one[strip]) - _as_seen(other[strip])).max() <= SAME for strip in strips)


def _as_seen(picture):
    return picture[..., :3].astype(np.float32) * (picture[..., 3:].astype(np.float32) / 255)


class _Frame:
    """The place of the thing in the large picture with some room, and the same place in the small one. It begins and ends where pixels of both do, so that what comes of it is what comes of the whole."""

    def __init__(self, small, spot, size):
        self.spot, self.size, self.by = spot, size, [old / new for old, new in zip(size, small.shape)]
        self.old, new = [], []
        for side, old, now, by in zip(spot, size, small.shape, self.by):
            shared = gcd(old, now)
            step, room = old // shared, ceil(4 * by) + 5
            first, last = max(0, side.start - room) // step, min(shared, -(-(side.stop + room) // step))
            self.old.append((first * step, last * step))
            new.append(slice(first * (now // shared), last * (now // shared)))
        self.into = tuple(new)
        self.small = np.ascontiguousarray(small[self.into])
        self.to = self.small.shape[1::-1]

    def laid(self, part):
        out = np.zeros((*(last - first for first, last in self.old), *part.shape[2:]), np.uint8)
        out[tuple(slice(side.start - first, side.stop - first) for side, (first, _) in zip(self.spot, self.old))] = part
        return out

    def known(self, reach):
        """Where a new pixel is made of nothing but pixels of this place."""
        on = []
        for side, size, by, (first, _), many in zip(self.spot, self.size, self.by, self.old, self.small.shape):
            middle = first + (np.arange(many) + 0.5) * by
            on.append(((middle - reach(by) >= side.start) | (side.start == 0)) & ((middle + reach(by) <= side.stop) | (side.stop == size)))
        return on[0][:, None] & on[1]
