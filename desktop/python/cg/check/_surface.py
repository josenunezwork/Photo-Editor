"""A changed place and the ground around it, in cells, as the checks after a recolor and after a clearing read them."""
import math
from dataclasses import dataclass

import cv2
import numpy as np

from ._pixels import LINEAR, means_of, oklab, squares_alike
from ._result import Fault

CELLS, SPOTS, ROOM = 400, 3, 0.18
HUE = 1.6
EVEN, EDGE, TIMES = 0.06, 0.1, 2
PIECE, LEAST, ANOTHER = 0.004, 12, 0.6
MOST = 4


@dataclass
class Look:
    """`was`, `now`: Oklab for each cell, laid out flat; `cover`, `kept`: 0 to 1."""
    by: int
    left: int
    top: int
    width: int
    height: int
    was: np.ndarray
    now: np.ndarray
    cover: np.ndarray
    kept: np.ndarray

    def box(self, x0, y0, x1, y1):
        return int(self.left + x0 * self.by), int(self.top + y0 * self.by), int(self.left + x1 * self.by), int(self.top + y1 * self.by)


def look_at(before, after, cover, kept, box):
    height, width = before.shape[:2]
    room = math.ceil(max(box[2] - box[0], box[3] - box[1]) * ROOM) + 4
    l, t, r, b = max(0, box[0] - room), max(0, box[1] - room), min(width, box[2] + room), min(height, box[3] + room)
    by = max(1, math.ceil(max(r - l, b - t) / CELLS))
    w, h = max(1, (r - l) // by), max(1, (b - t) // by)
    hop = max(1, by // SPOTS)
    spots = np.arange(0, by, hop)
    each = len(spots)
    rows, cols = (t + np.arange(h)[:, None] * by + spots).ravel(), (l + np.arange(w)[:, None] * by + spots).ravel()

    def taken(img):
        return img[t:b, l:r][np.ix_(rows - t, cols - l)]

    def lab(img):
        light = means_of(cv2.LUT(taken(img)[..., :3].copy(), LINEAR), each)
        return oklab(light[..., 0], light[..., 1], light[..., 2]).reshape(-1, 3).astype(np.float32).astype(np.float64)

    def share(mask):
        return (means_of(taken(mask).astype(np.float64), each) / 255).ravel().astype(np.float32).astype(np.float64)
    was = lab(before)
    return Look(by, l, t, w, h, was, was if after is before else lab(after), share(cover), share(kept) if kept is not None else np.zeros(w * h))


def apart(one, other):
    """A hue counts for more than light, for a thing has its shade."""
    off = one - other
    return np.sqrt(off[..., 0] ** 2 + (off[..., 1] * HUE) ** 2 + (off[..., 2] * HUE) ** 2)


def step_on(was, near, far, step):
    """The largest step of the photo on the way from each `near` to its `far`."""
    most = np.zeros(near.size)
    many = (far - near) // step
    for n in range(1, int(many.max(initial=0)) + 1):
        on = many >= n
        most[on] = np.maximum(most[on], apart(was[near[on]], was[near[on] + step * n]))
    return most


def middle(values):
    """The middle one, as 32 bits hold it."""
    values = np.asarray(values, np.float32)
    n = values.size
    return float(np.partition(values, n >> 1)[n >> 1]) if n else 0.0


CHANGED_GROUND, STILL_SEEN, GROUND = 0.04, 0.2, 40


def is_other_ground(look):
    """Whether the ground beside the mask is another one than before: most of it changed, and next to nothing of its own light and dark is still to be seen. Then nothing can be told of what was done in the mask."""
    on = look.cover < 0.02
    if np.count_nonzero(on) < GROUND or middle(apart(look.was, look.now)[on]) <= CHANGED_GROUND:
        return False
    shape = look.height, look.width
    return bool(squares_alike(look.was[:, 0].reshape(shape), look.now[:, 0].reshape(shape), on.reshape(shape))[0].ravel()[on].mean() < STILL_SEEN)


def inside(one, other):
    """So much of the first box lies in the other."""
    both = max(0, min(one[2], other[2]) - max(one[0], other[0])) * max(0, min(one[3], other[3]) - max(one[1], other[1]))
    return both / max(1, (one[2] - one[0]) * (one[3] - one[1]))


def told(faults):
    """The surest first, and one place once."""
    out: list[Fault] = []
    for one in sorted(faults, key=lambda f: (-f.sure, -f.strong)):
        if len(out) < MOST and not any(other.kind == one.kind and inside(one.box, other.box) > 0.6 for other in out):
            out.append(one)
    return out


def mostly_in(box, kept):
    """Whether most of a place is what was named to stay."""
    if kept is None:
        return False
    part = kept[box[1]:box[3]:2, box[0]:box[2]:2]
    return np.count_nonzero(part > 127) > part.size / 2

