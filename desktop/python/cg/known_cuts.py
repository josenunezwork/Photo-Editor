"""The cut-outs that the desk made and whose rim it found good, known again after a program mirrored or turned them, cropped them, made them smaller or laid them on a clear page.
They come back as plain arrays then, and the photo whose edges could tell of their rim is not there any more. One whose rim is in doubt is not among them, or it would vouch for itself."""
import hashlib

import cv2
import numpy as np

from .edges import box_of
from .told import WrongCall

MOST, LONG = 32, 256
"""So many are remembered, the newest, and so large on their long side."""
AS_KNOWN = 75
"""At its rim a cut-out that is one of them is nearer to it than this, 0 to 255. Set on six photos, each in two sizes: ours are at 54 at most, made smaller or larger."""
RESIZED = 0.03
"""Nobody makes a cut-out smaller or larger by less than this. One of nearly the same size was cut out with another mask, a little narrower or wider."""
BESIDE, OWN_COLOR = 0.06, 30
"""Over this share of the long side of a cut-out the colors on both sides of its rim are compared. Nearer to each other than this it is the thing's own on both. Set on the same photos in four sizes: ours are at 20 at most, photos at 42 and more."""
PIECE, MOST_THINGS = 0.01, 12
"""What is smaller than this share of a page is no thing of its own; and with more things than this it takes too long to look for each."""
_known, _masks = [], []


def remember(cut):
    """One that is as large as its photo."""
    box = box_of(cut[..., 3] >= 128)
    if box is None:
        raise WrongCall('what the mask holds is clear in the photo, so there is nothing to cut out. Take a mask that lies on what is painted there, or a photo with a ground.')
    _known.append((_shown(cut, box), (box[2] - box[0], box[3] - box[1]), box[3] == cut.shape[0]))
    del _known[:-MOST]


def remember_mask(mask):
    """One that the cut-out models drew."""
    _masks.append(_print(mask))
    del _masks[:-MOST]


def is_own_mask(mask):
    """Whether a program gives back a mask that the cut-out models drew, as it does for the same photo in another light."""
    return _print(mask) in _masks


def _print(mask):
    return mask.shape, hashlib.blake2b(np.rint(mask * 255).astype(np.uint8)).digest()


def is_known(picture):
    """Whether all that lies on this clear page was cut out by the desk."""
    solid = (picture[..., 3] >= 128).astype(np.uint8)
    box = box_of(solid)
    if box is None or not _known:
        return False
    if _is_one(picture, box):
        return True
    _, _, things, _ = cv2.connectedComponentsWithStats(solid)
    boxes = [(x, y, x + wide, y + high) for x, y, wide, high, many in things[1:].tolist() if many > solid.sum() * PIECE]
    return 1 < len(boxes) <= MOST_THINGS and all(_is_one(picture, one) for one in boxes)


def is_cut_off(picture):
    """Whether its photo ends at the foot of this cut-out, so that the foot is not seen."""
    box = box_of(picture[..., 3] >= 128)
    return box is not None and any(_alike(picture, box))


def _shown(picture, box):
    """The thing in that place alone, small, with its colors as they show."""
    part = np.ascontiguousarray(picture[box[1]:box[3], box[0]:box[2]])
    much = LONG / max(part.shape[:2])
    if much < 1:
        part = cv2.resize(part, _size(part, much), interpolation=cv2.INTER_AREA)
    part = part.astype(np.float32)
    part[..., :3] *= part[..., 3:] / 255
    return part


def _size(part, much):
    return max(1, round(part.shape[1] * much)), max(1, round(part.shape[0] * much))


def _is_one(picture, box):
    return next(_alike(picture, box), None) is not None and not _has_its_photo(picture, box)


def _alike(picture, box):
    """For each of them that looks like the thing in this place, the newest first: whether its photo ended at its foot."""
    seen, size = _shown(picture, box), (box[2] - box[0], box[3] - box[1])
    for one, its, ends in reversed(_known):
        for turns in range(4):
            own = its if turns % 2 == 0 else its[::-1]
            much = max(size) / max(own)
            # A pixel more or less on each side is rounding.
            if any(abs(was * much - now) > 2 + 0.03 * now for was, now in zip(own, size)) or size != own and abs(much - 1) < RESIZED:
                continue
            turned = np.ascontiguousarray(np.rot90(one, turns))
            if any(_is_same(turned, np.ascontiguousarray(way)) for way in (seen, seen[:, ::-1])):
                yield ends and not turns
                break


def _is_same(one, other):
    high, wide = other.shape[:2]
    one = cv2.resize(one, (wide, high), interpolation=cv2.INTER_AREA if one.shape[0] > high else cv2.INTER_LINEAR)
    on = np.pad((one[..., 3] >= 128).astype(np.uint8), 1)
    rim = (cv2.dilate(on, np.ones((3, 3), np.uint8)) > cv2.erode(on, np.ones((3, 3), np.uint8)))[1:-1, 1:-1]
    # A piece that a program cut off or put on is thicker than what rounding does to a rim.
    is_changed = (np.abs(one[..., 3] - other[..., 3]) > 128).astype(np.uint8)
    return float(np.abs(one - other).max(-1)[rim].mean()) < AS_KNOWN and not cv2.erode(is_changed, np.ones((3, 3), np.uint8)).any()


def _has_its_photo(picture, box):
    """Whether its photo still lies under what is clear, as in a cut-out that was made by hand. Under the clear pixels of ours lies the thing's own color, so that it can be made smaller without a rim."""
    across = max(5, round(max(box[2] - box[0], box[3] - box[1]) * BESIDE) | 1)
    part = picture[max(0, box[1] - across):box[3] + across, max(0, box[0] - across):box[2] + across]
    colors, alpha = part[..., :3].astype(np.float32), part[..., 3]
    sides = [side.astype(np.float32) for side in (alpha == 255, (alpha == 0) & colors.any(-1))]
    shares = [cv2.blur(side, (across, across)) for side in sides]
    # What was never painted holds no photo, nor do the few odd pixels that making it smaller leaves there.
    both = (np.minimum(*shares) > 0.02) & (alpha > 0) & (shares[1] > 0.5 * cv2.blur((alpha == 0).astype(np.float32), (across, across)))
    means = [cv2.blur(colors * side[..., None], (across, across))[both] / share[both][:, None] for side, share in zip(sides, shares)]
    return bool(both.any()) and float(np.median(np.abs(means[0] - means[1]).max(-1))) > OWN_COLOR
