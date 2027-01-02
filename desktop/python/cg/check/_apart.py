"""What lies apart from a thing on its ground and is like nothing else there: a loose bead beside a ring, the end of a flag that the cut has lost."""
import math

import cv2
import numpy as np

from ._pixels import HALF, Parts, box_of, cover_of, on_gray, picture, rounded
from ._result import Fault, at, result

EDGE, NEAR, WINDOW, LEAST_THING, LEAST_GROUND = 900, 3, 0.45, 200, 0.08
"""It is looked for on a copy of this long side, more than so many of its pixels away from the thing. The ground's own color at a place is the middle one of so wide a window. Lengths are shares of the thing's size, the root of its pixels."""
OFF, WAVERS, RESTLESS, LIVELY = 9, 3, 12, 0.13
"""A spot is so far from the ground's own color, in CIELAB, and so many times as far as that wavers. Where this makes more than `RESTLESS`, or spots cover more than `LIVELY` of the ground, it is a landscape or a pattern, and nothing is told."""
THICK, LARGE, ROUND, RING, SHARP, CORNER = 0.03, 0.06, 0.33, 0.66, 0.45, 0.22
"""No thinner than this, with no more than this share of the thing's pixels, no line and no rag, with an edge, and not in a corner of the photo, where marks stand. A bead with a hole has to be this round with the hole closed: a tangle of grass has openings, too."""
ALIKE, AS_THICK, FEW, MOST_TOLD = 16, 0.8, 5, 3
"""A spot of the same color, within so much, that is about as thick or thicker, is of the same kind. The ground has many of a kind, a thing few loose parts."""


def _lab(rgb):
    return cv2.cvtColor(rgb.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)


def _ground(lab, is_free, size):
    """The ground's own color at each place, under the thing as it is beside it."""
    height, width = is_free.shape
    half, fade = (max(1, width // 2), max(1, height // 2)), size * 0.075 + 2
    weight = cv2.resize(is_free.astype(np.float32), half, interpolation=cv2.INTER_AREA)
    color = cv2.resize(lab * is_free[..., None], half, interpolation=cv2.INTER_AREA)
    near, beside = cv2.GaussianBlur(weight, (0, 0), fade), cv2.GaussianBlur(color, (0, 0), fade)
    beside = np.where((near < 0.02)[..., None], np.median(lab[is_free][::7], axis=0), beside / np.maximum(near, 1e-3)[..., None])
    # So wide a middle is to be had of bytes alone.
    scale, shift = np.float32([2.55, 1, 1]), np.float32([0, 128, 128])
    known = np.rint((color + beside * (1 - weight)[..., None]) * scale + shift).clip(0, 255).astype(np.uint8)
    middle = cv2.medianBlur(known, int(np.clip(WINDOW * size, 31, 181)) // 2 | 1)
    return (cv2.resize(middle, (width, height), interpolation=cv2.INTER_LINEAR).astype(np.float32) - shift) / scale


class _Spots:
    """All that is not the ground's own color, apart from the thing. `pixels` and `thick` are with the openings closed; what is less than `least` wide or high has no thickness."""

    def __init__(self, lab, off, is_on, least):
        self.lab, self.off, self.parts = lab, off, Parts(is_on)
        self.labels, self.pixels = self.parts.labels, self.parts.pixels.copy()
        self.thick, self.is_compact = np.zeros(self.parts.count, np.float32), np.zeros(self.parts.count, bool)
        x0, y0, x1, y1 = self.parts.boxes.T
        for n in np.flatnonzero(np.minimum(x1 - x0, y1 - y0) >= least):
            its = np.pad((self.labels[self.place(n)] == n + 1).astype(np.uint8), 1)
            closed = cv2.drawContours(np.zeros_like(its), cv2.findContours(its, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], -1, 1, cv2.FILLED)
            (band, _), (self.thick[n], self.pixels[n]) = ((2 * cv2.distanceTransform(one, cv2.DIST_L2, 5).max(), np.count_nonzero(one)) for one in (its, closed))
            self.is_compact[n] = math.pi / 4 * band ** 2 >= ROUND * self.parts.pixels[n] or math.pi / 4 * self.thick[n] ** 2 >= RING * self.pixels[n]
        across, down = (cv2.Sobel(lab, cv2.CV_32F, x, 1 - x, ksize=3) / 8 for x in (1, 0))
        self.step = np.sqrt((across ** 2 + down ** 2).sum(axis=2))

    def place(self, n, room=0):
        x0, y0, x1, y1 = (int(v) for v in self.parts.boxes[n])
        return np.s_[max(0, y0 - room):y1 + room, max(0, x0 - room):x1 + room]

    def color(self, n):
        place = self.place(n)
        return np.median(self.lab[place][self.labels[place] == n + 1], axis=0)

    def has_edge(self, n):
        """Whether the color changes at its rim within a pixel or two, and does not fade as a shadow does."""
        place, square = self.place(n, 2), np.ones((3, 3), np.uint8)
        its = (self.labels[place] == n + 1).astype(np.uint8)
        rim = cv2.morphologyEx(its, cv2.MORPH_GRADIENT, square) > 0
        return 2 * np.median(cv2.dilate(self.step[place], square)[rim]) >= SHARP * np.median(self.off[place][its > 0])


def _loose(spots, near, size, pixels):
    """The spots that may be loose parts, the largest first."""
    parts, thick = spots.parts, spots.thick
    height, width = near.shape
    touching = np.unique(spots.labels[cv2.dilate(near.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0])
    counts = np.flatnonzero(thick >= AS_THICK * THICK * size)
    colors, out = np.array([spots.color(n) for n in counts]).reshape(-1, 3), []
    for n, color in zip(counts, colors):
        x0, y0, x1, y1 = parts.boxes[n]
        u, v = (x0 + x1) / 2 / width, (y0 + y1) / 2 / height
        is_whole = n + 1 not in touching and x0 > 1 and y0 > 1 and x1 < width - 1 and y1 < height - 1
        is_formed = thick[n] >= THICK * size and spots.pixels[n] <= LARGE * pixels and spots.is_compact[n]
        is_in_corner = min(u, 1 - u) < CORNER and min(v, 1 - v) < CORNER
        if not is_whole or not is_formed or is_in_corner:
            continue
        kind = (np.linalg.norm(colors - color, axis=1) < ALIKE) & (thick[counts] >= AS_THICK * thick[n])
        if np.count_nonzero(kind) <= FEW and spots.has_edge(n):
            out.append(n)
    return sorted(out, key=lambda n: -spots.pixels[n])


def apart(img, mask, box=None):
    """Whether something lies apart from the thing that may be a loose part of it: of a color and a size that nothing else on the ground has.
    `img`: the photo; `mask`: the thing in it, or its cut-out; `box`: where to look, or else in all of the photo. On a restless ground it tells nothing, and where the ground has such spots itself it cannot know.
    Number: `apart`, how many such pieces there are."""
    img = picture(img)
    cover, good, none = cover_of(mask, img), "Nothing that lies apart from the mask looks like a part of the thing.", {"apart": 0}
    height, width = cover.shape
    by = min(1, EDGE / max(height, width))
    to = max(1, rounded(width * by)), max(1, rounded(height * by))
    small, seen = cv2.resize(cover, to, interpolation=cv2.INTER_AREA), on_gray(cv2.resize(img, to, interpolation=cv2.INTER_AREA))
    pixels = int(np.count_nonzero(small >= HALF))
    near = cv2.dilate((small > 12).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * NEAR + 1, 2 * NEAR + 1))) > 0
    if pixels < LEAST_THING or np.count_nonzero(~near) < LEAST_GROUND * near.size:
        return result([], "The thing is too small in its photo, or fills it: there is no telling what lies apart from it.", none)
    size, lab = math.sqrt(pixels), cv2.GaussianBlur(_lab(seen[..., :3]), (0, 0), 0.7)
    off = np.linalg.norm(lab - _ground(lab, ~near, size), axis=2)
    least = max(OFF, WAVERS * 1.4826 * float(np.median(off[~near])))
    is_on = (off > least) & ~near
    if least > RESTLESS or np.count_nonzero(is_on) > LIVELY * np.count_nonzero(~near):
        return result([], "The ground is too restless to tell what lies apart from the thing on it.", none)
    spots = _Spots(lab, off, is_on, AS_THICK * THICK * size)
    found = []
    for n in _loose(spots, near, size, pixels):
        x0, y0, x1, y1 = (int(v) for v in spots.parts.boxes[n])
        # Room for its own rim: with this box it can be cut out by itself.
        room = 2 + max(x1 - x0, y1 - y0) // 10
        place = max(0, round((x0 - room) / by)), max(0, round((y0 - room) / by)), min(width, round((x1 + room) / by)), min(height, round((y1 + room) / by))
        if box is None or (place[0] < box[2] and box[0] < place[2] and place[1] < box[3] and box[1] < place[3]):
            found.append(place)
    if not found:
        return result([], good, none)
    its = box_of(cover >= HALF)
    both = tuple(pick(one[side] for one in (its, *found)) for side, pick in enumerate((min, min, max, max)))
    named = " and".join(at(one) for one in found[:MOST_TOLD]) + (f" and {len(found) - MOST_TOLD} more" if len(found) > MOST_TOLD else "")
    return result([Fault("apart", f"Something lies apart from it{named} and is not in the cut: nothing else on the ground has that color and size, so it may be a loose part of it, as a bead or a tag. Look there. "
                         "If it belongs to the thing, cut it out by its own place, part = cg.cutout(img, box=...), and take both: cg.cutout(img, mask=np.maximum(cut.mask, part.mask)).", both)], good, {"apart": len(found)})
