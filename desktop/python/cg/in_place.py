"""A print in the place of an old one: how wide and high that was, where its middle lay, how it leaned, and how it bowed on a round thing. All of it is read from the mask of the old letters."""
from dataclasses import dataclass

import cv2
import numpy as np

from .pictures import mask as held
from .told import WrongCall

FAR = 30_000
SPECK = 0.1
"""A piece of the mask with less than such a share of the largest one is a speck of the ground that was caught with the letters."""
POINTS, ROWS = 1000, 96
"""So many pixels of the mask tell how its lines lie, and they are counted in so many rows."""
SLANTS, BOWS, UPRIGHTS = np.linspace(-0.6, 0.6, 61), np.linspace(-0.16, 0.16, 33), np.linspace(-0.4, 0.4, 41)
"""The lines go down by such a share of the way across; their ends lie lower than their middle by such a share of the width; and the letters lean by such a share of their height."""
CLEARER, LETTERS, LONG = 1.06, 3, 3
"""A slant or a bow is believed where the lines stand out so much more from the gaps with it than without, and only for so many pieces, or one that is so many times longer than high: a single round logo has no lines."""
ROOM = 1.3
"""The place is given so many times larger than the print, for the app keeps a rim of each face free."""


@dataclass
class Old:
    """`middle` of the photo; `wide` and `high` along its lines; `slant`, `bow` and `upright` as above."""
    middle: tuple
    wide: float
    high: float
    slant: float
    bow: float
    upright: float

    def __str__(self):
        return f'{round(self.wide)} pixels wide, its middle at ({round(self.middle[0])}, {round(self.middle[1])})'


def _clear(along):
    """How clearly rows or columns part into full and empty ones, and how close together they lie: that counts more, for the letters of a word that bows lie thick in its middle rows, too."""
    span = np.ptp(along, axis=-1, keepdims=True) + 1e-6
    at = np.minimum((along - along.min(-1, keepdims=True)) / span * ROWS, ROWS - 1).astype(int)
    return np.array([(np.bincount(one, minlength=ROWS).astype(float) ** 2).sum() for one in at]) / span[:, 0] ** 3


def _best(values, scores, usual):
    """The value that is clearest, or the usual one where it is hardly less clear."""
    return values[scores.argmax()] if scores.max() > CLEARER * scores[usual] else values[usual]


def old_print(mask, size):
    """What the mask tells of it, or None where nothing is in it."""
    on = (held(mask, size) >= 0.5).astype(np.uint8)
    many, pieces, stats, _ = cv2.connectedComponentsWithStats(on, connectivity=8)
    if many < 2:
        return None
    large = stats[:, 4] >= SPECK * stats[1:, 4].max()
    large[0] = False
    ys, xs = np.nonzero(large[pieces])
    left, right = xs.min(), xs.max() + 1
    all_x, half = xs + 0.5 - (left + right) / 2, (right - left) / 2
    all_y = ys + 0.5
    some = np.linspace(0, len(xs) - 1, min(len(xs), POINTS), dtype=int)
    x, y = all_x[some], all_y[some]
    slant = bow = upright = 0.0
    has_lines = np.count_nonzero(large) >= LETTERS or 2 * half > LONG * np.ptp(ys)
    if has_lines:
        ends = BOWS[:, None] * 2 * half * (x / half) ** 2
        lines = np.array([(one, other) for one in SLANTS for other in BOWS])
        slant, bow = _best(lines, np.concatenate([_clear(y - one * x - ends) for one in SLANTS]), len(lines) // 2)
    flat = all_y - slant * all_x - bow * 2 * half * (all_x / half) ** 2
    middle = (flat.min() + flat.max()) / 2
    if has_lines:
        upright = _best(UPRIGHTS, _clear(x - np.outer(UPRIGHTS, flat[some] - middle)), len(UPRIGHTS) // 2)
    across = all_x - upright * (flat - middle)
    aside = (across.min() + across.max()) / 2
    return Old(((left + right) / 2 + aside, middle + slant * aside), float(np.ptp(across)) + 1, float(np.ptp(flat)) + 1, float(slant), float(bow), float(upright))


def laid_as(old, mark, width=None, at=None):
    """The mark with the bow of the old print, the four corners of a place around it, and how wide it gets: as large as the old one was, or `width`."""
    x, y, wide, high = cv2.boundingRect((mark[..., 3] > 8).astype(np.uint8))
    if not wide or not high:
        x, y, wide, high = cv2.boundingRect((mark[..., 3] > 0).astype(np.uint8))
    if not wide or not high:
        raise WrongCall('mark is empty: nothing in it is painted.')
    mark = np.ascontiguousarray(mark[y:y + high, x:x + wide])
    by = width / wide if width else min(old.wide / wide, old.high / high)
    if wide * by < 1:
        raise WrongCall('The print would be too small to see there. Give it more size.')
    # A narrower print has less of the bow.
    deep = float(np.clip(old.bow * old.wide * (wide * by / old.wide) ** 2 / by, -0.45 * wide, 0.45 * wide))
    more = int(np.ceil(abs(deep)))
    if more:
        across = np.linspace(-1, 1, wide, dtype=np.float32) ** 2 * deep + max(0, -deep)
        # Weighed by what covers, or the color of clear pixels shows at the rim of each letter.
        part = np.pad(mark, ((0, more), (0, 0), (0, 0))).astype(np.float32)
        part[..., :3] *= part[..., 3:] / 255
        rows, columns = np.mgrid[0:high + more, 0:wide].astype(np.float32)
        part = cv2.remap(part, columns, rows - across, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
        part[..., :3] /= np.maximum(part[..., 3:], 1e-3) / 255
        mark = np.rint(part.clip(0, 255)).astype(np.uint8)
    middle = np.array(at or old.middle, float) + (0, deep * by / 2)
    along, down = np.array([1, old.slant]) * wide * by * ROOM / 2, np.array([old.upright, 1 + old.slant * old.upright]) * (high + more) * by * ROOM / 2
    corners = [[float(one) for one in middle + a * along + b * down] for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    if not (np.abs(corners) <= FAR).all():
        raise WrongCall('That face lies outside of the picture.')
    return mark, corners, wide * by
