"""Where on a picture words or a badge can go: free of what is to be kept, and where the least is going on."""
import math
from dataclasses import dataclass

import cv2
import numpy as np

from .asked import number
from .check._pixels import js_round
from .edges import box_of
from .masks import each_of, is_place
from .pictures import mask as held
from .pictures import picture, place
from .seeing import NothingFound
from .told import WrongCall, told

CELLS, SAMPLES = 160, 5
"""The longer side of a picture is looked at in so many cells, each by so many of its pixels across and down."""
LEAST_ROUGH, PLAIN_SHARE, STANDS_FROM = 0.025, 0.55, 1.5
"""Fur, carpet and wood are ground, too: only what is so many times rougher than most of the picture is something to be seen."""
UNEVEN, STANDS_OUT, BUSY = 0.32, 3.2, 0.1
"""How much a change of the light and a thing count beside what is rough; and what is half way from calm to busy."""
AS_CALM = 0.005
"""Two places that differ by less are as calm as each other to the eye."""
MARGIN = 0.05
GROUNDS = np.array([(255, 255, 255), (0, 0, 0), (128, 128, 128), (0, 190, 0), (220, 0, 220)])
SOME = 20_000


@dataclass
class Room:
    box: tuple
    busy: float
    why: str


def margin_of(size):
    """How many pixels are left free around a place where nobody says it. `size`: height and width."""
    return math.floor(min(size) * MARGIN + 0.5)


def _cell_of(size):
    return max(1, max(size) / CELLS)


def _on_plain(img):
    """What is see-through counts as empty, whatever color lies hidden there: it is laid on the plain ground that is least like anything in the picture."""
    if img[..., 3].min() == 255:
        return img[..., :3]
    every = max(1, img[..., 3].size // SOME)
    # In steps of whole rows only a few columns would be looked at.
    some = img.reshape(-1, 4)[::every + (every % img.shape[1] == 0)]
    some = some[some[:, 3] > 127, :3].astype(np.float64)
    if not len(some):
        return np.zeros_like(img[..., :3])
    nearest = [np.sort(np.linalg.norm(some - one, axis=1))[int(len(some) * 0.02)] for one in GROUNDS]
    cover = img[..., 3:].astype(np.float32) / 255
    return np.rint(img[..., :3] * cover + GROUNDS[int(np.argmax(nearest))] * (1 - cover)).astype(np.uint8)


class _Calm:
    """How restless each part of a picture is, summed up so that every place of it is answered at once."""

    def __init__(self, img):
        height, width = img.shape[:2]
        self.cell = _cell_of((height, width))
        self.across, self.down = (max(1, math.floor(side / self.cell)) for side in (width, height))
        ys, xs = self._samples(self.down, height), self._samples(self.across, width)
        seen = _on_plain(img)[ys.ravel()[:, None], xs.ravel()] @ np.array([0.299, 0.587, 0.114]) / 255
        seen = seen.reshape(*ys.shape, *xs.shape).swapaxes(1, 2)
        light = seen.mean((2, 3))
        rough = np.sqrt(np.maximum(0, (seen ** 2).mean((2, 3)) - light ** 2))
        rough[:, 1:] += np.abs(np.diff(light, axis=1))
        rough[1:] += np.abs(np.diff(light, axis=0))
        usual = max(LEAST_ROUGH, np.sort(rough, axis=None)[int(rough.size * PLAIN_SHARE)] * STANDS_FROM)
        self.sums = [np.pad(one.cumsum(0).cumsum(1), ((1, 0), (1, 0))) for one in (rough, light, light ** 2, np.maximum(0, rough - usual))]

    def _samples(self, many, side):
        """For each cell the pixels that are looked at. A cell under five pixels is looked at whole."""
        each = SAMPLES if self.cell >= SAMPLES else math.ceil(self.cell - 0.01)
        steps = np.full((many, each - 1), max(1, self.cell / SAMPLES))
        return np.minimum(side - 1, np.add.accumulate(np.column_stack([np.arange(many) * self.cell, steps]), axis=1).astype(np.intp))

    def at(self, left, top, right, bottom):
        """What makes places restless, each as a share that adds up to how busy they are: rough ground, light that changes, things that stand there."""
        def cells(low, high, most):
            low = np.minimum(np.clip(js_round(low / self.cell), 0, most), most - 1)
            return low, np.maximum(low + 1, np.clip(js_round(high / self.cell), 0, most))
        (l, r), (t, b) = cells(left, right, self.across), cells(top, bottom, self.down)
        rough, light, squares, stands = ((one[b, r] - one[t, r] - one[b, l] + one[t, l]) / ((r - l) * (b - t)) for one in self.sums)
        return rough, UNEVEN * np.sqrt(np.maximum(0, squares - light ** 2)), STANDS_OUT * stands


def _kept(keep, size):
    """How much is to be kept above and to the left of each pixel."""
    all_of_it = np.zeros(size, np.uint8)
    for one in [] if keep is None else each_of(keep):
        if is_place(one):
            x0, y0, x1, y1 = place(one, size, 'keep')
            all_of_it[y0:y1, x0:x1] = 1
        else:
            np.maximum(all_of_it, held(one, size, 'keep') >= 0.5, out=all_of_it)
    return cv2.integral(all_of_it)


def _free(kept, wide, high, room, corners):
    """Every place of a size with `room` around it that touches nothing of what is kept, from the top left in rows, as x0, y0, x1, y1."""
    size = height, width = kept.shape[0] - 1, kept.shape[1] - 1
    ends = width - room - wide, height - room - high
    if min(ends) < room:
        return np.zeros((0, 4), np.intp)

    def steps(last):
        if corners:
            return np.unique([room, last])
        by = _cell_of(size)
        many = np.add.accumulate(np.r_[float(room), np.full(math.ceil((last - room) / by) + 1, by)])
        return np.unique(np.r_[js_round(many[many < last]), last])
    top, left = (one.ravel() for one in np.meshgrid(steps(ends[1]), steps(ends[0]), indexing='ij'))
    x0, y0, x1, y1 = left - room, top - room, left + wide + room, top + high + room
    is_free = kept[y1, x1] - kept[y0, x1] - kept[y1, x0] + kept[y0, x0] == 0
    return np.column_stack([left, top, left + wide, top + high])[is_free]


def _calmest(going):
    """The first of those that are as calm as the calmest."""
    best, least = 0, math.inf
    for n, one in enumerate(going.tolist()):
        if one < least - AS_CALM:
            best, least = n, one
    return best


A_LITTLE = ('the ground is a little rough', 'the light changes a little across it', 'something small is to be seen there')
MUCH = ('the ground is rough', 'the light changes much across it', 'something is to be seen there')


def _said(box, busy, parts, size):
    """Where in the picture a place lies, and what makes it restless most."""
    spare = [size[1 - n] - (box[n + 2] - box[n]) for n in (0, 1)]
    across, down = (1 if spare[n] <= 0 else min(2, 3 * box[n] // spare[n]) for n in (0, 1))
    where = ' '.join(word for word in (('top', '', 'bottom')[down], ('left', '', 'right')[across]) if word) or 'middle'
    most = int(np.argmax(parts))
    return f'At the {where}, ' + ('on an even ground.' if busy < 0.2 else f'nearly calm: {A_LITTLE[most]}.' if busy < 0.4 else f'restless: {MUCH[most]}. Words need a plate there.')


def _size(value):
    """In whole pixels; of a picture how large the thing in it is."""
    try:
        if isinstance(value, np.ndarray) and value.ndim == 3:
            x0, y0, x1, y1 = box_of(picture(value, 'size')[..., 3] / np.float32(255))
            return x1 - x0, y1 - y0
        wide, high = (int(round(float(one))) for one in value)
        return wide, high
    except (TypeError, ValueError, OverflowError):
        raise WrongCall(f'size must be (width, height) in pixels, or a picture, not {value!r}.') from None


@told
def free_room(img, keep=None, size=None, many=5, corners=False, margin=None):
    """cg.free_room(img, keep=None, size=(300, 100), many=5, corners=False, margin=None) -> the calmest free places of that size, best first, each with .box and .busy. size is needed, (width, height). keep: masks or places that none may touch.

    .box is (x0, y0, x1, y1), and .why says where it lies. .busy: near 0.1 for a bare wall, 0.35 for a carpet, over 0.5 where leaves, print or a thing are to be seen.
    size: (width, height) in pixels, or the picture that is to be laid there; cg.text_size tells it of words.
    corners=True tries the four corners alone, as for a badge. margin: pixels left free around a place, else 5 % of the shorter side of img.
    Where nothing of that size is free it raises cg.NothingFound and says how large a place there is."""
    img = picture(img)
    (height, width), (wide, high) = img.shape[:2], _size(size)
    if not (1 <= wide <= width and 1 <= high <= height):
        raise WrongCall(f'size {wide} by {high} does not fit into a picture {width} wide and {height} high.')
    many = int(number(many, 1, 50, 'many'))
    room = margin_of((height, width)) if margin is None else int(number(margin, 0, min(width, height) / 2, 'margin'))
    kept = _kept(keep, (height, width))
    places, found = _free(kept, wide, high, room, corners), []
    if not len(places):
        low, least = 0, 1
        for _ in range(12):
            share = (low + least) / 2
            low, least = (share, least) if len(_free(kept, max(1, int(wide * share)), max(1, int(high * share)), room, corners)) else (low, share)
        largest = f'One of {int(wide * low)} by {int(high * low)} would be.' if low * min(wide, high) >= 8 else 'Nor is a much smaller one.'
        raise NothingFound(f'No {"corner" if corners else "place"} of {wide} by {high} pixels, with {room} around it, is free of what is to be kept. {largest}')
    parts = np.column_stack(_Calm(img).at(*places.T))
    while len(places) and len(found) < many:
        going = parts.sum(1)
        best = _calmest(going)
        box, busy = tuple(int(one) for one in places[best]), float(going[best] / (going[best] + BUSY))
        found.append(Room(box, round(busy, 3), _said(box, busy, parts[best], (height, width))))
        # The next one lies beside it, so that both could be taken.
        apart = (places[:, 0] >= box[2] + room) | (places[:, 2] + room <= box[0]) | (places[:, 1] >= box[3] + room) | (places[:, 3] + room <= box[1])
        places, parts = places[apart], parts[apart]
    return found
