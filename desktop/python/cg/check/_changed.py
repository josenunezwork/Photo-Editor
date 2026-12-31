import cv2
import numpy as np

from ._pixels import most_apart, picture
from ._result import Fault, result

OTHER, SEEN, AREAS, MOVED = 24, 0.0002, 24, 3.5
CELL, TOGETHER = 4, 40
EMPTY, LESS, SAME, EACH, CLEAR = 0.997, 0.02, 6, 5, 4096


def _together(other):
    """The most other pixels in a square of 8 by 8, on a net of 4 by 4."""
    height, width = other.shape
    net = np.zeros((-(-height // CELL) + 1, -(-width // CELL) + 1), np.int32)
    ys, xs = np.nonzero(other)
    np.add.at(net, (ys // CELL, xs // CELL), 1)
    four = net[:-1, :-1] + net[1:, :-1] + net[:-1, 1:] + net[1:, 1:]
    return int(np.where(net[:-1, :-1] > 0, four, 0).max(initial=0))


def changed(before, after):
    """Whether anything that a person sees was changed at all.
    Needs the photo and the result. Not ok when the result is the photo as it was.
    Numbers: `other`, the share of pixels that are other ones; `moved`, the most that an area went to one side, of 255;
    `together`, the most other pixels in one square of 64: from 40 on it is a change, however small, such as a pin that is gone."""
    before, after = picture(before, "before"), picture(after, "after")
    if before.shape != after.shape:
        return result([], "The picture has another size than the photo, so it was changed.", {"other": 1.0, "moved": 255.0, "together": 64})
    height, width = after.shape[:2]
    others = cv2.threshold(most_apart(before, after), OTHER, 255, cv2.THRESH_BINARY)[1]
    other = cv2.countNonZero(others)
    # Where many are other ones the picture is changed whatever lies together, and counting would only cost time.
    together = _together(others) if other < SEEN * width * height else TOGETHER
    ys = [np.searchsorted(np.arange(height) * AREAS // height, n) for n in range(AREAS + 1)]
    xs = [np.searchsorted(np.arange(width) * AREAS // width, n) for n in range(AREAS + 1)]
    moved = 0.0
    for y0, y1 in zip(ys, ys[1:]):
        for x0, x1 in zip(xs, xs[1:]):
            if y1 > y0 and x1 > x0:
                one, two = cv2.sumElems(before[y0:y1, x0:x1]), cv2.sumElems(after[y0:y1, x0:x1])
                moved = max(moved, max(abs(a - b) for a, b in zip(one, two)) / ((y1 - y0) * (x1 - x0)))
    share = other / (width * height)
    same = other < SEEN * width * height and moved <= MOVED and together < TOGETHER
    fault = [Fault("unchanged", "The picture is the photo as it was: nothing that a person sees was changed, anywhere in it.")] if same else []
    return result(fault, "The picture is another one than the photo.", {"other": share, "moved": moved, "together": together})


def _even_share(img):
    some = img.reshape(-1, 4)[::EACH]
    bins = (some[:, 0].astype(np.int32) >> 4) << 8 | (some[:, 1].astype(np.int32) >> 4) << 4 | some[:, 2] >> 4
    clear = some[:, 3] < 8
    bins[clear] = CLEAR
    most = int(np.argmax(np.bincount(bins, minlength=CLEAR + 1)))
    if most == CLEAR:
        return np.count_nonzero(clear) / max(1, len(some))
    colors = some[:, :3].astype(np.float64)
    middle = colors[bins == most].mean(axis=0)
    return np.count_nonzero(np.abs(colors - middle).max(axis=1) <= SAME) / max(1, len(some))


def not_empty(after, *photos):
    """Whether something is left in the picture, where its photos show something.
    Needs the result and the photos it came from. Not ok when nothing but an even ground is left.
    Numbers: `even`, the share of the result in one color; `was`, the same of the evenest photo."""
    now, was = _even_share(picture(after, "after")), [_even_share(picture(one, "the photo")) for one in photos]
    empty = bool(was) and now > EMPTY and all(one < EMPTY - LESS for one in was)
    fault = [Fault("empty", "Nothing but an empty ground is left, in all of the picture: the step took away what was to stay.")] if empty else []
    return result(fault, "Something is left in the picture.", {"even": now, "was": max(was, default=0.0)})
