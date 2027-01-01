"""A shadow that ends in a straight line: its finished picture was cropped beside the thing, or the layer that held it ended there."""
import cv2
import numpy as np

from ._pixels import on_gray, picture
from ._result import Fault, at, result

LONG = 1600
"""The longer side at which it is looked for."""
SEEN, SHORTEST, MOST = 3.0, 16, 3
"""So many levels of 255 a cut is at least deep, more than the blocks of a JPEG part by, and so many pixels long; so many places are told."""
BARE, NEAR, DEEP, WALK = (18, 25), 6, 24, 160
"""So much of the ground beside the line is even, across and down. So near to it a shadow is smooth, whatever stands behind it, and for so far it does not get lighter; farther than the last nobody looks."""
LUMA = np.array([0.3, 0.6, 0.1], np.float32)
SIDES = ("right of", "below", "left of", "above")
"""Where the ground is bare, seen from the line, after so many quarter turns."""


def _mean(values, across, down):
    return cv2.blur(values, (across, down), borderType=cv2.BORDER_REPLICATE)


def _lines(gray):
    """Upright lines (x, from, to) at which an even ground on the right is at once lighter than what lies on the left."""
    if min(gray.shape) < 3 * DEEP:
        return []
    across, down = BARE
    three, block = _mean(gray, 3, 9), np.ones((down, across), np.uint8)
    varies = cv2.dilate(three, block, anchor=(0, down // 2)) - cv2.erode(three, block, anchor=(0, down // 2))
    first, last = NEAR + 2, gray.shape[1] - across - 3
    bare, page, dark, farther = (one[:, first + by:last + by] for one, by in ((varies, 2), (three, 2), (three, -3), (three, -7)))
    step = page - dark
    is_on = ((step >= 0.6 * SEEN) & (bare <= np.minimum(3, 1 + 0.15 * step)) & (cv2.absdiff(dark, farther) <= 0.44 * step)).astype(np.uint8)
    is_on = cv2.morphologyEx(cv2.morphologyEx(is_on, cv2.MORPH_CLOSE, block[:7, :1]), cv2.MORPH_OPEN, block[:SHORTEST, :1])
    many, parts, stats, _ = cv2.connectedComponentsWithStats(is_on, connectivity=8)
    found = []
    for n in range(1, many):
        x, y, wide, high, _ = stats[n]
        here = slice(y, y + high), slice(x, x + wide)
        found.append((first + int(x + np.where(parts[here] == n, step[here], 0).sum(0).argmax()), int(y), int(y + high)))
    return found


def _dies_out(line, y0, y1, deep):
    """Whether the step comes to nothing little by little at both its ends. That of a panel, a card or a table ends at once, goes on, or turns round where the shadow in it is gone.
    A few levels may be left: beside such a cut nobody sees a panel in them."""
    far, left = max(DEEP, (y1 - y0) // 2), min(3.5, max(1.5, 0.2 * deep))
    for one, end in ((line, y1), (line[::-1], len(line) - y0)):
        if len(one) < end + 14 or _mean(one[end:end + far, None], 1, 9).min() < -left:
            return False
        near = one[max(0, end - 18):end + 18]
        steep = np.abs(near[4:] - near[:-4])
        if (steep[6:-6] - 1.5 * np.maximum(steep[:-12], steep[12:])).max() > left:
            return False
    return True


def _is_straight(rgb, x, rows):
    """A cut is as straight as a ruler. The side of a thing leans or bends, be it ever so little."""
    places = []
    for part in np.array_split(rows, min(4, max(2, len(rows) // 12))):
        across = (rgb[part, x - NEAR:x + NEAR] @ LUMA).mean(0)
        places.append(int((across[2:] - across[:-2]).argmax()))
    return max(places) - min(places) < 2


def _cut(rgb, x, start, stop):
    """How deep a shadow is where such a line cuts it, and the line from where to where; None where it is the edge of something else."""
    page = _mean(rgb[:, x + 1:x + 1 + NEAR].mean(1), 1, 3)
    dark = rgb[:, x - 1 - NEAR:x - 1][:, ::-1]
    lost = (page @ LUMA)[:, None] - dark @ LUMA
    soft = _mean(lost[:, :3].mean(1)[:, None], 1, 7)[:, 0]
    middle = start + int(soft[start:stop].argmax())
    deep = float(soft[middle])
    if deep < SEEN:
        return None
    ends = np.flatnonzero(soft <= max(1.5, 0.06 * deep))
    y0, y1 = int(ends[ends < middle].max(initial=-1)) + 1, int(ends[ends > middle].min(initial=len(soft)))
    strong = y0 + np.flatnonzero(soft[y0:y1] > 0.5 * deep)
    if not _dies_out(_mean(lost.mean(1)[:, None], 1, 3)[:, 0], y0, y1, deep) or not _is_straight(rgb, x, strong):
        return None
    light, its = page[strong], dark[strong].mean(1)
    share = lost[strong].mean(1) / np.maximum(1, light @ LUMA)
    if share.max() > 0.5 or np.abs(light * (1 - share[:, None]) - its).max(1).mean() > 1.5 + 0.05 * deep:
        return None
    field = _mean(lost[max(0, y0 - 6):y1 + 6], 3, 5)
    if max(np.abs(field[:, 4:] - field[:, :-4]).max(), np.abs(field[6:] - field[:-6]).max()) > 0.6 + 0.75 * deep:
        return None
    # Toward its thing a shadow gets darker. That of a card, which lies above its ground, only gets lighter.
    inward = ((light @ LUMA)[:, None] - rgb[strong, max(0, x - 1 - WALK):x - 1] @ LUMA).mean(0)[::-1]
    there = inward[:3].mean()
    inward = _mean(inward[None], 5, 1)[0]
    fades = int(np.flatnonzero(inward < 0.9 * there).min(initial=len(inward)))
    if fades < DEEP and inward[:fades].max(initial=0) < there + max(1, 0.08 * there):
        return None
    return deep, x, y0, y1


def cut_shadow(img):
    """Whether a shadow in a finished picture ends in a straight upright or level line, with bare ground beside it. Needs the result alone.
    Returns a fault of the kind 'cut shadow' for each, the deepest first."""
    img = on_gray(picture(img, "img"))
    scale = min(1.0, LONG / max(img.shape[:2]))
    small = img[..., :3] if scale == 1 else cv2.resize(img[..., :3], None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    found = []
    for turns, side in enumerate(SIDES):
        rgb = np.ascontiguousarray(np.rot90(small, turns)).astype(np.float32)
        high, wide = rgb.shape[:2]
        for cut in (_cut(rgb, *one) for one in _lines(rgb @ LUMA)):
            if cut:
                deep, x, y0, y1 = cut
                box = ((x - 16, y0, x + 16, y1), (high - y1, x - 16, high - y0, x + 16), (wide - x - 16, high - y1, wide - x + 16, high - y0), (y0, wide - x - 16, y1, wide - x + 16))[turns]
                found.append((deep, side, tuple(int(min(max(0, round(v / scale)), img.shape[1 - n % 2])) for n, v in enumerate(box))))
    found.sort(key=lambda one: -one[0])
    faults = [Fault("cut shadow", f"A shadow is cut off in a straight line{at(box)}, {side} which the ground is bare: lay the thing and its shadow on the page itself, "
                                  "as cg.shadow(cut, ground=page, at=(x, y)) does, and do not crop the finished picture.", box, min(1.0, deep / 20)) for deep, side, box in found[:MOST]]
    return result(faults, "No shadow is cut off in a straight line.", {"cuts": len(found), "deepest": round(found[0][0], 1) if found else 0.0})
