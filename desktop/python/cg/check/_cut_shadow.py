"""A shadow that ends in a straight line: its finished picture was cropped beside the thing, or the layer that held it ended there."""
import cv2
import numpy as np

from ._pixels import on_gray, picture
from ._result import Fault, at, result

LONG = 1600
"""The longer side at which it is looked for."""
SEEN, SHORTEST, MOST, TRIED = 3.0, 16, 3, 8
"""So many levels of 255 a cut is at least deep, more than the blocks of a JPEG part by, and so many pixels long; so many places are told, and so many on each side are looked at for a thing."""
BARE, NEAR, DEEP, WALK = (18, 25), 6, 24, 160
"""So much of the ground beside the line is even, across and down. So near to it a shadow is smooth, whatever stands behind it, and for so far it does not get lighter; farther than the last nobody looks."""
OFF, HUE, DARKEST, FLAT = 12, 9, 0.3, 6
"""So many levels a thing is at least off its ground. A shade keeps the ground's hue to so many, and is no darker than that share of it. What varies by no more than the last has one color."""
LUMA = np.array([0.3, 0.6, 0.1], np.float32)
SIDES = ("right of", "below", "left of", "above")
"""Where the ground is bare, seen from the line, after so many quarter turns."""


def _mean(values, across, down):
    return cv2.blur(values, (across, down), borderType=cv2.BORDER_REPLICATE)


def _square(by):
    return np.ones((by, by), np.uint8)


def _lines(gray):
    """Upright lines (x, from, to) at which an even ground on the right is at once lighter than what lies on the left."""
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


def _is_bar(lost):
    """Whether the line is a side of a bar, which has two: its shade stays the same from here to the other side, and is gone there at once."""
    shade = _mean(lost, 3, 7)
    first, wide = shade[:, 1:4].mean(1), lost.shape[1]
    is_same = np.abs(shade - first[:, None]) <= 1 + 0.1 * first[:, None]
    after = np.where(is_same.all(1), wide, is_same.argmin(1)) + 5
    is_gone = np.abs(shade[np.arange(len(after)), np.minimum(after, wide - 1)]) < 0.5 + 0.2 * first
    return bool(np.convolve(np.bincount(after[is_gone], minlength=1), np.ones(5)).max() > 0.15 * len(after))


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
    inward = (page[y0:y1] @ LUMA)[:, None] - rgb[y0:y1, :x - 1][:, ::-1] @ LUMA
    if _is_bar(inward[soft[y0:y1] >= max(2.5, 0.25 * deep)]):
        return None
    # Toward its thing a shadow gets darker. That of a card, which lies above its ground, only gets lighter.
    inward = inward[strong - y0, :WALK].mean(0)
    there = inward[:3].mean()
    inward = _mean(inward[None], 5, 1)[0]
    fades = int(np.flatnonzero(inward < 0.9 * there).min(initial=len(inward)))
    if fades < DEEP and inward[:fades].max(initial=0) < there + max(1, 0.08 * there):
        return None
    return deep, x, y0, y1


def _lies_at_a_thing(rgb, deep, x, y0, y1):
    """Whether the dark place beside the line reaches a thing: something that is no soft shade of the ground, is large beside the line, and stands out of the dark place into the light or fills it.
    Letters are many of one size and have one color each, and a mark lies in the middle of its panel."""
    long, part = y1 - y0, cv2.blur(rgb[:, :x - 1], (3, 3))
    page = _mean(rgb[y0:y1, x + 1:x + 1 + NEAR].mean(1), 1, 3)
    ground = page[np.clip(np.arange(len(part)) - y0, 0, long - 1)][:, None]
    light, gray = ground @ LUMA, part @ LUMA
    share = gray / np.maximum(1, light)
    is_shade = (np.abs(part - ground * share[..., None]).max(2) <= HUE) & (share >= DARKEST) | (np.abs(part - ground).max(2) <= OFF)
    is_edge = cv2.morphologyEx(gray, cv2.MORPH_GRADIENT, _square(3)) > max(3.5, 0.2 * deep)
    other = (~is_shade | is_edge).astype(np.uint8)
    cv2.drawContours(other, cv2.findContours(other, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], -1, 1, -1)
    is_near = cv2.dilate(other, _square(3)) > 0
    lost = np.where(is_near, deep, light - gray)
    _, places = cv2.connectedComponents((lost >= 0.6 * deep).astype(np.uint8), connectivity=4)
    own = np.unique(places[y0:y1, -5:-2])
    is_dark, is_bare = (cv2.dilate(one.astype(np.uint8), _square(17)) > 0 for one in (np.isin(places, own[own > 0]) & ~is_near, lost < 0.5 * deep))
    _, names, sizes, _ = cv2.connectedComponentsWithStats(other, connectivity=8)
    is_rim = other > cv2.erode(other, _square(3))
    rim, at_dark, at_bare = (np.bincount(names[is_rim & one], minlength=len(sizes)) for one in (True, is_dark, is_bare))
    wide, high, area = sizes[:, cv2.CC_STAT_WIDTH], sizes[:, cv2.CC_STAT_HEIGHT], sizes[:, cv2.CC_STAT_AREA]
    is_body = ~is_shade & ~is_edge
    many, total, squares = (np.bincount(names[is_body], weigh, len(sizes)) for weigh in (None, gray[is_body], gray[is_body] ** 2))
    is_flat = squares * many - total ** 2 <= (FLAT * many) ** 2
    touches = at_dark > 0
    fourth = np.sort(np.append(area[touches & is_flat], (0, 0, 0, 0)))[-4]
    stands_out = (wide >= 8) & (high >= max(SHORTEST, 0.25 * long)) & (at_bare > 0.25 * rim)
    fills = (high >= 1.2 * long) & (area >= 0.5 * long ** 2)
    return bool((touches & (~is_flat | (area > 4 * fourth)) & (stands_out | fills)).any())


def cut_shadow(img):
    """Whether a shadow in a finished picture ends in a straight upright or level line, with bare ground beside it. Needs the result alone.
    Returns a fault of the kind 'cut shadow' for each, the deepest first."""
    img = picture(img, "img")
    size = img.shape[1::-1]
    scale, found = min(1.0, LONG / max(1, *size)), []
    if scale * min(size) >= 3 * DEEP:
        small = on_gray(img if scale == 1 else cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA))[..., :3]
        for turns, side in enumerate(SIDES):
            rgb = np.ascontiguousarray(np.rot90(small, turns)).astype(np.float32)
            high, wide = rgb.shape[:2]
            cuts = [cut for cut in (_cut(rgb, *one) for one in _lines(rgb @ LUMA)) if cut]
            for deep, x, y0, y1 in sorted(cuts, reverse=True)[:TRIED]:
                if _lies_at_a_thing(rgb, deep, x, y0, y1):
                    box = ((x - 16, y0, x + 16, y1), (high - y1, x - 16, high - y0, x + 16), (wide - x - 16, high - y1, wide - x + 16, high - y0), (y0, wide - x - 16, y1, wide - x + 16))[turns]
                    found.append((deep, side, tuple(int(min(max(0, round(v / scale)), size[n % 2])) for n, v in enumerate(box))))
    found.sort(key=lambda one: -one[0])
    faults = [Fault("cut shadow", f"A shadow is cut off in a straight line{at(box)}, {side} which the ground is bare: lay the thing and its shadow on the page itself, "
                                  "as cg.shadow(cut, ground=page, at=(x, y)) does, and do not crop the finished picture.", box, min(1.0, deep / 20)) for deep, side, box in found[:MOST]]
    return result(faults, "No shadow is cut off in a straight line.", {"cuts": len(found), "deepest": round(found[0][0], 1) if found else 0.0})
