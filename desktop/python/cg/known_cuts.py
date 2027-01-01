"""The cut-outs that the desk made, known again after a program mirrored them, cropped them, made them smaller or laid them on a clear page. They come back as plain arrays then.
Their rim was checked when they were cut out, and the photo whose edges could tell of it is not there any more."""
import cv2
import numpy as np

from .edges import box_of

MOST, LONG = 32, 256
"""So many are remembered, the newest, and so large on their long side."""
AS_KNOWN = 75
"""At its rim a cut-out that is one of them is nearer to it than this, 0 to 255. Set on six photos, each in two sizes: ours, made smaller or larger, are at 54 at most, and what was cut out with a mask that is off at 101 and more."""
BESIDE, OWN_COLOR = 0.06, 30
"""Over this share of the long side of a cut-out the colors on both sides of its rim are compared. Nearer to each other than this it is the thing's own on both. Set on the same photos in four sizes: ours are at 20 at most, photos at 42 and more."""
PIECE, MOST_THINGS = 0.01, 12
"""What is smaller than this share of a page is no thing of its own; and with more things than this it takes too long to look for each."""
_known = []


def remember(cut):
    _known.append(_shown(cut, box_of(cut[..., 3] >= 128)))
    del _known[:-MOST]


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
    seen = _shown(picture, box)
    high, wide = seen.shape[:2]
    for one in reversed(_known):
        # A pixel more or less on each side is rounding.
        across, down = _size(one, max(high, wide) / max(one.shape[:2]))
        if abs(across - wide) > 2 + 0.03 * wide or abs(down - high) > 2 + 0.03 * high:
            continue
        same = cv2.resize(one, (wide, high), interpolation=cv2.INTER_AREA if one.shape[0] > high else cv2.INTER_LINEAR)
        on = np.pad((same[..., 3] >= 128).astype(np.uint8), 1)
        rim = (cv2.dilate(on, np.ones((3, 3), np.uint8)) > cv2.erode(on, np.ones((3, 3), np.uint8)))[1:-1, 1:-1]
        if any(_is_same(same, way, rim) for way in (seen, seen[:, ::-1])):
            return not _has_its_photo(picture, box)
    return False


def _is_same(one, other, rim):
    # A piece that a program cut off or put on is thicker than what rounding does to a rim.
    is_changed = (np.abs(one[..., 3] - other[..., 3]) > 128).astype(np.uint8)
    return float(np.abs(one - other).max(-1)[rim].mean()) < AS_KNOWN and not cv2.erode(is_changed, np.ones((3, 3), np.uint8)).any()


def _has_its_photo(picture, box):
    """Whether its photo still lies under what is clear, as in a cut-out that was made by hand. Under the clear pixels of ours lies the thing's own color, so that it can be made smaller without a rim."""
    across = max(5, round(max(box[2] - box[0], box[3] - box[1]) * BESIDE) | 1)
    part = picture[max(0, box[1] - across):box[3] + across, max(0, box[0] - across):box[2] + across]
    colors, alpha = part[..., :3].astype(np.float32), part[..., 3]
    # What was never painted holds no photo.
    sides = [side.astype(np.float32) for side in (alpha == 255, (alpha == 0) & colors.any(-1))]
    shares = [cv2.blur(side, (across, across)) for side in sides]
    both = (np.minimum(*shares) > 0.02) & (alpha > 0)
    means = [cv2.blur(colors * side[..., None], (across, across))[both] / share[both][:, None] for side, share in zip(sides, shares)]
    return bool(both.any()) and float(np.median(np.abs(means[0] - means[1]).max(-1))) > OWN_COLOR
