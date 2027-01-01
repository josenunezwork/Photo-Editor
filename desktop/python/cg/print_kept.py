"""The print of a thing in a new color: words, a label or a pattern keep the color they have in the photo, or it is told which are lost."""
import cv2
import numpy as np

from .check._pixels import LINEAR, oklab

LONG, SOFT = 1600, 0.5
"""The thing is looked at with its longer side at most so long, and once more at half of that, for in a large photo the edge of a print is soft."""
CLEAR, STEEP, WHOLE, ROUND = 0.045, 0.78, 0.5, 0.8
"""A print stands off from what is round it by CLEAR in the logarithm of its light. STEEP of that is there within three pixels; a gleam, a fold and dirt go over softly. All round it has at least WHOLE of it, and so much of its border lies within the thing."""
OVER_GRAIN, OVER_OWN = 4, 3
"""So many times the unevenness of what is round it, and its own; cloth and ribs are as uneven as their spots stand off."""
NEXT = 0.55, 0.2, 2
"""STEEP, WHOLE and OVER_GRAIN for the other letters, once some are sure."""
SIDE, LEAST, LARGEST = 0.04, 20, 0.45
"""Words are this large against the shorter side of the thing; what is smaller is a speck. A part has so many pixels, and is not more than so much of the thing."""
REACH, ALIKE, FAR, EDGE, BOTH = 6, 3, 0.3, 0.03, 0.5
EDGED, MISSED, KNOWN = 0.95, 0.08, 0.3
"""So many pixels around a spot are looked at. Another letter is not larger than so many times the largest sure one. The ground of a print is read FAR of its height around it, and at the edge of a large label no farther than EDGE of the thing, or folds count as its edge. Where right beside a print lies BOTH of it of the other kind, it is relief. A print is whole when EDGED of its border is steep and less than MISSED of it lies beside it, unfound."""
SHARE, GAIN, NEARLY, SHADE = (0.004, 0.45), 0.08, 0.75, 0.6
"""A print is so much of the thing. It is laid back where it then stands off by GAIN more, and it had less than NEARLY of that. A spot with more than SHADE of the color of the thing itself is its shine or its shade."""
TINTED, QUIET, MIXED = 0.015, 0.2, 0.12
THING, PATCH, MOSTLY, SPECKLED = 0.4, 20, 0.02, 0.0015
"""PATCH pixels of a print with less than THING of the color of its ink are the thing, and do not come back with it. Are they more than MOSTLY of it, the print is told. So is one with more than SPECKLED of the thing beside it in strong specks: on a speckled mug that was 0.003 and more, on linen, boxes and labels 0."""
"""Ink and thing differ by TINTED in their color, light left out, or the color says nothing; nor where it is more uneven than QUIET of that. With less than MIXED of a mark in a color of its own, all of it is one. It was 0.25 until 1 January 2027: a word on linen, on pink and on mint cloth was often a fifth of its mark, the rest weave, and was lost without a word."""
SEEN, GONE, OTHER = 0.08, 0.45, 0.08
"""In the photo a print stands off by SEEN; with less than GONE of that left it is told as lost. What lies in a hole of it and is OTHER than the thing, in OKLab, is print as well."""


def _box(r):
    return np.ones((2 * r + 1, 2 * r + 1), np.uint8)


def _mean(values, on, r):
    size = (2 * r + 1,) * 2
    some = cv2.blur(on.astype(np.float32), size, borderType=cv2.BORDER_CONSTANT)
    return cv2.blur(np.where(on, values, 0).astype(np.float32), size, borderType=cv2.BORDER_CONSTANT) / np.maximum(some, 1e-4), some > 1e-4


class _Part:
    """A spot with an edge: how far it stands off from what is round it, above 0 where it is the lighter."""

    def __init__(self, at, box, off):
        self.at, self.box, self.off = at, box, off


def _part(light, on, points, box, other=None, is_label=False):
    """The spot as a part of a print, or None. is_label: what lies in its holes is words on it, and only its outer border counts. other: what is known to lie beside it of the same print; by that no spot is told, and so the limits for it are wider."""
    least, whole, grain = (STEEP, WHOLE, OVER_GRAIN) if other is None else NEXT
    height, width = on.shape
    x, y, w, h = box
    x0, y0, x1, y1 = max(0, x - REACH), max(0, y - REACH), min(width, x + w + REACH), min(height, y + h + REACH)
    here, inside = light[y0:y1, x0:x1], on[y0:y1, x0:x1]
    spot = np.zeros(here.shape, np.uint8)
    spot[points[:, 1] - y0, points[:, 0] - x0] = 1
    outer = spot
    if is_label:
        outer = cv2.drawContours(np.zeros_like(spot), cv2.findContours(spot, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], -1, 1, -1)
        if spot.sum() > 0.97 * outer.sum() or spot.sum() < WHOLE * outer.sum():
            return None
        inside = inside & ((spot > 0) | (outer == 0))
    wide, wider = cv2.dilate(outer, _box(1)) > 0, cv2.dilate(outer, _box(2)) > 0
    if other is not None:
        inside = inside & (wide | (cv2.dilate((other[y0:y1, x0:x1] & (spot == 0)).astype(np.uint8), _box(1)) == 0))
    ring = wider & ~wide
    if (ring & on[y0:y1, x0:x1]).sum() < max(12, ROUND * ring.sum()):
        return None
    ring &= inside
    core, rest = cv2.erode(spot, _box(1), borderValue=0) > 0, inside & ~wide
    if core.sum() < 4:
        core = spot > 0
    (own, has_own), (around, has_around) = _mean(here, core, REACH - 1), _mean(here, rest, REACH - 1)
    ring &= has_own & has_around
    if ring.sum() < 8:
        return None
    off = (own - around)[ring]
    middle = float(np.median(off))
    if abs(middle) < CLEAR or np.percentile(off * np.sign(middle), 10) < whole * abs(middle):
        return None
    (near, has_near), (beside, has_beside) = _mean(here, spot > 0, 3), _mean(here, (spot == 0) & inside, 3)
    rim = wide & (spot == 0) & inside & has_near & has_beside
    if not rim.any() or np.median((near - beside)[rim]) / middle < least:
        return None
    uneven = [float(np.median(np.abs((here - mean)[where]))) / 0.6745 for mean, where in ((around, rest), (own, core))]
    return _Part((points[:, 1], points[:, 0]), box, middle) if abs(middle) > grain * uneven[0] and abs(middle) > OVER_OWN * uneven[1] else None


def _flat(light, on, without, far):
    """The light less that of the thing around each place."""
    use = (on & ~without).astype(np.float32)
    small = (max(1, on.shape[1] // 4), max(1, on.shape[0] // 4))

    def near(plane):
        return cv2.resize(cv2.GaussianBlur(cv2.resize(plane, small, interpolation=cv2.INTER_AREA), (0, 0), max(1, far / 4)), on.shape[::-1])
    return light - _also_wide(near(light * use), near(use), light * use, use, far)


def _also_wide(sums, some, planes, use, far):
    """The mean around each place. In the middle of a large label nothing of the thing is near: there what lies farther off counts."""
    weight = 1.0
    for more in (3, 9):
        weight *= 0.003
        size = tuple(max(8, int(side / max(1, far * more / 4))) for side in use.shape[::-1])

        def wide(plane, size=size):
            return cv2.resize(cv2.GaussianBlur(cv2.resize(plane, size, interpolation=cv2.INTER_AREA), (0, 0), 4), use.shape[::-1])
        sums, some = sums + weight * wide(planes), some + weight * wide(use)
    return sums / np.maximum(some if sums.ndim == 2 else some[..., None], 1e-9)


def _spots(plane, on, most):
    """Each spot that keeps its outline over several steps."""
    low, high = np.percentile(plane[on], (0.1, 99.9))
    steps = np.clip((plane - low) / max(0.25, high - low) * 254, 0, 254).astype(np.uint8)
    steps[~on] = np.uint8(np.median(steps[on]))
    finder = cv2.MSER_create(delta=3, min_area=LEAST, max_area=max(2 * LEAST, int(most)), max_variation=0.5, min_diversity=0.3)
    yield from zip(*finder.detectRegions(steps))


def _parts(light, on, tints):
    """All parts of a print on the thing, light ones and dark ones."""
    side, seen, found, smooth = min(on.shape), set(), [], cv2.medianBlur(light, 3)
    planes = [(smooth, False), (_flat(smooth, on, np.zeros_like(on), side / 10), False)]
    # Folds run into a white label on sand by their light, and not by their color; and on linen a letter has an edge by its color only.
    away = np.sqrt(((tints - np.median(tints[on], 0)) ** 2).sum(-1)) * np.float32(CLEAR / TINTED)
    if np.percentile(away[on], 99) > CLEAR:
        planes.append((cv2.medianBlur(away, 3), True))
    for plane, is_color in planes:
        for points, box in _spots(plane, on, on.sum() * LARGEST):
            box = tuple(int(one) for one in box)
            key = (*box, int(np.log(len(points)) * 12))
            if key in seen or max(box[2:]) < SIDE * side or on[points[:, 1], points[:, 0]].mean() < 0.97:
                continue
            seen.add(key)
            part = _part(light, on, points, box) or _part(light, on, points, box, is_label=True) or is_color and _lighter(light, on, _part(away, on, points, box) or _part(away, on, points, box, is_label=True))
            if part:
                found.append(part)
    return found


def _lighter(light, on, part):
    """A part that was found by its color, if it is the lighter, too. A dark one is a tag, a zip or a shade as often as a print."""
    if not part or part.off < 0:
        return None
    x, y, w, h = part.box
    near = np.s_[max(0, y - REACH):y + h + REACH, max(0, x - REACH):x + w + REACH]
    spot = np.zeros(on.shape, np.uint8)
    spot[part.at] = 1
    around = on[near] & (cv2.dilate(spot[near], _box(1)) == 0)
    off = float(np.median(light[part.at]) - np.median(light[near][around])) if around.any() else 0
    return _Part(part.at, part.box, off) if off > CLEAR else None


def _with_the_rest(light, on, parts):
    """The print with its other letters: what stands off alike near the sure ones, once it is known by how much."""
    mark = np.zeros(on.shape, bool)
    for part in parts:
        mark[part.at] = True
    sign, largest = np.sign(parts[0].off), max(len(part.at[0]) for part in parts)
    high = float(np.median([part.box[3] for part in parts]))
    alike = mark
    for turn in range(4):
        flat = _flat(light, on, cv2.dilate((mark | alike).astype(np.uint8), _box(2)) > 0, max(4, FAR * high)) * sign
        off = float(np.median(flat[mark]))
        alike = (flat > off * 0.4) & on & _near(mark)
        beside, was = alike | mark, int(mark.sum())
        count, labels, stats, _ = cv2.connectedComponentsWithStats(alike.astype(np.uint8), connectivity=8)
        for n in range(1, count):
            x, y, w, h, many = (int(one) for one in stats[n])
            if many < LEAST / 2 or many > ALIKE * largest:
                continue
            rows, columns = np.nonzero(labels[y:y + h, x:x + w] == n)
            known = mark[rows + y, columns + x].mean()
            if known > 0.95:
                continue
            if known > 0.5:
                mark[rows + y, columns + x] = True
                continue
            part = _part(light, on, np.stack([columns + x, rows + y], 1), (x, y, w, h), beside)
            if part and part.off * sign > 0 and 0.5 < abs(part.off) / off < 2:
                mark[part.at] = True
        if turn and mark.sum() == was:
            break
    return mark


def _near(mark):
    """Where the next letter of a word and the next line may stand: as far from what is known as that is high."""
    _, _, stats, _ = cv2.connectedComponentsWithStats(mark.astype(np.uint8), connectivity=8)
    high = int(np.median(stats[1:, cv2.CC_STAT_HEIGHT])) + 2
    return cv2.dilate(mark.astype(np.uint8), np.ones((2 * high + 1, 4 * high + 1), np.uint8)) > 0


def _light(img):
    linear = np.float32(LINEAR)
    return np.log(np.cbrt(linear[img[..., 0]] * np.float32(0.2126) + linear[img[..., 1]] * np.float32(0.7152) + linear[img[..., 2]] * np.float32(0.0722)) + np.float32(0.03))


def find(img, on):
    """The prints on a thing: for lighter ones and for darker ones where they are, as masks of the size of img."""
    height, width = on.shape
    marks = {1: np.zeros(on.shape, np.float32), -1: np.zeros(on.shape, np.float32)}
    first = min(1, LONG / max(height, width))
    for share in (first, first * SOFT):
        size = max(1, round(width * share)), max(1, round(height * share))
        if min(size) < 24:
            continue
        of = img if share == 1 else cv2.resize(img, size, interpolation=cv2.INTER_AREA)
        small = _light(of)
        inside = on if share == 1 else cv2.resize(on.astype(np.float32), size, interpolation=cv2.INTER_AREA) > 0.98
        if inside.sum() < 400:
            continue
        parts = _parts(small, inside, _tints(of))
        for sign, mark in marks.items():
            mine = [part for part in parts if part.off * sign > 0]
            if mine:
                np.maximum(mark, cv2.resize(_with_the_rest(small, inside, mine).astype(np.float32), (width, height), interpolation=cv2.INTER_LINEAR), out=mark)
    return {sign: mark > 0.5 for sign, mark in marks.items()}


class Print:
    """One print, a word or some lines of it: where it is, and how far it stands off in the photo, lighter above 0."""

    def __init__(self, sign, box, mark):
        self.sign, self.box, self.mark = sign, box, mark


def _groups(marks, on):
    """What stands together, as one print each. A light edge beside a dark one is relief or a rib, and a gap in a word is no print of its own."""
    out = []
    for sign, mark in marks.items():
        if not mark.any():
            continue
        count, labels = cv2.connectedComponents((_near(mark) & on).astype(np.uint8), connectivity=8)
        labels[~mark] = 0
        for n in range(1, count):
            one = labels == n
            if not one.any():
                continue
            x, y, w, h = cv2.boundingRect(one.astype(np.uint8))
            near = np.s_[max(0, y - REACH):y + h + REACH, max(0, x - REACH):x + w + REACH]
            own, other = int(one.sum()), int((marks[-sign][near] & (cv2.dilate(one[near].astype(np.uint8), _box(REACH)) > 0)).sum())
            if max(w, h) >= SIDE * min(on.shape) and other < BOTH * own:
                out.append(Print(sign, (x, y, x + w, y + h), one))
    return out


def _lab(img):
    light = np.float32(LINEAR)[img[..., :3]]
    return oklab(light[..., 0], light[..., 1], light[..., 2]).astype(np.float32)


def _room(one, shape):
    x0, y0, x1, y1 = one.box
    room = (y1 - y0) // 4 + 12
    return np.s_[max(0, y0 - room):min(shape[0], y1 + room), max(0, x0 - room):min(shape[1], x1 + room)]


def stands_off(img, one, on, others):
    """How far a print stands off from what is round it: by its light, and by light and color, both in OKLab."""
    at = _room(one, on.shape)
    lab, mark = _lab(img[at]), one.mark[at]
    rest = on[at] & ~(cv2.dilate(others[at].astype(np.uint8), _box(2)) > 0)
    far = max(4.0, FAR * (one.box[3] - one.box[1]) / 2)
    off = (_smooth(lab, mark, far) - _smooth(lab, rest, far))[mark]
    return float(np.median(off[:, 0])), float(np.median(np.sqrt((off ** 2).sum(1))))


def _smooth(planes, on, far):
    use = on.astype(np.float32)
    planes = np.where(on if planes.ndim == 2 else on[..., None], planes, 0).astype(np.float32)
    return _also_wide(cv2.GaussianBlur(planes, (0, 0), far), cv2.GaussianBlur(use, (0, 0), far), planes, use, far)


def _tints(img):
    """Color without its light."""
    lab = _lab(img)
    return cv2.GaussianBlur(lab[..., 1:] / np.maximum(lab[..., :1], 0.15), (0, 0), 0.7)


def _own_tint(img, one, on):
    """A mark of white words on sand can hold folds of the sand, too, for those are light as well. Where a good part of it has a color of its own, the rest is no print."""
    at = _room(one, on.shape)
    tints, mark = _tints(img[at]), one.mark[at]
    away = np.sqrt(((tints - np.median(tints[on[at] & ~mark], 0)) ** 2).sum(-1)) if (on[at] & ~mark).any() else np.zeros(mark.shape, np.float32)
    far = float(np.percentile(away[mark], 90))
    own = mark & (away > far / 2)
    if far < TINTED or own.sum() < MIXED * mark.sum() or own.sum() > 0.97 * mark.sum():
        return one
    # Navy words on a white label have a color of their own, too, and are darker: there the label is the print, and they belong to it.
    light = _light(img[at])
    if np.median(light[own]) < np.median(light[mark & ~own]):
        return one
    own = cv2.morphologyEx(own.astype(np.uint8), cv2.MORPH_OPEN, _box(1))
    if own.sum() < LEAST:
        return one
    whole = np.zeros(on.shape, bool)
    whole[at] = own > 0
    x, y, w, h = cv2.boundingRect(whole.astype(np.uint8))
    return Print(one.sign, (x, y, x + w, y + h), whole)


def _filled(mark):
    """A mark with what lies in its holes."""
    return cv2.drawContours(np.zeros(mark.shape, np.uint8), cv2.findContours(mark.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], -1, 1, -1) > 0


def _by_tint(tints, core, rest, far):
    """How much of each pixel is print by its color, and how uneven that is; None where ink and thing have one color."""
    if not rest.any():
        return None
    under = _smooth(tints, rest, far * 2)
    step = np.median((tints - under)[core], 0)
    size = float(step @ step)
    if size < TINTED ** 2:
        return None
    part = ((tints - under) @ step / size).astype(np.float32)
    uneven = float(np.median(np.abs(part[rest] - np.median(part[rest])))) / 0.6745
    return (part, uneven) if uneven < QUIET else None


def drawn(img, one, on, others):
    """How much of each pixel around a print is print, and whether all of it was found: a gleam that runs into it or a letter that is missing would show in a dark color."""
    at, share, is_whole = _drawn(img, one, on, others, True)
    return (at, share, is_whole) if is_whole or share is None else _drawn(img, one, on, others, False)


def _drawn(img, one, on, others, with_tint):
    at = _room(one, on.shape)
    light, mark, inside = _light(img[at]), one.mark[at], on[at]
    tints = _tints(img[at])
    _, _, stats, _ = cv2.connectedComponentsWithStats(mark.astype(np.uint8), connectivity=8)
    far = max(4.0, min(FAR * float(np.median(stats[1:, cv2.CC_STAT_HEIGHT])), EDGE * min(on.shape)))
    some = mark
    for _ in range(3):
        flat = one.sign * _flat(light, inside, cv2.dilate((_filled(mark) | some | others[at]).astype(np.uint8), _box(2)) > 0, far)
        core = cv2.erode(mark.astype(np.uint8), _box(1), borderValue=0) > 0
        core = core if core.any() else mark
        off = float(np.median(flat[core]))
        if off < CLEAR / 2:
            return at, None, False
        rest = inside & ~(cv2.dilate((_filled(mark) | others[at]).astype(np.uint8), _box(3)) > 0)
        uneven = float(np.median(np.abs(flat[rest]))) / 0.6745 / off if rest.any() else 0
        part = np.where(inside, flat / np.maximum(_smooth(flat, core, far * 2), off / 2), 0).astype(np.float32)
        tinted = _by_tint(tints, core, rest, far)
        if tinted and with_tint:
            # Light and color are both asked, and the quieter one counts for more: on linen the weave has the light of a print, and not its color.
            by_light, by_color = 1 / (uneven + 0.02) ** 2, 1 / (tinted[1] + 0.02) ** 2
            part = np.where(inside, (part * by_light + tinted[0] * by_color) / (by_light + by_color), 0).astype(np.float32)
            uneven = min(uneven, tinted[1])
        faint = min(1.2, 8 * uneven)
        part = cv2.GaussianBlur(part, (0, 0), faint) if faint > 0.3 else part
        near = _near(mark)
        some = (part > 0.35) & near
        mark = _joined(_without_burrs((part > 0.5) & near, faint), mark)
        if tinted:
            mark = _of_ink(mark, tinted[0])
        if not mark.any():
            return at, None, False
    wide, deep = cv2.dilate(mark.astype(np.uint8), _box(1)) > 0, cv2.erode(mark.astype(np.uint8), _box(1), borderValue=0) > 0
    steps = cv2.dilate(part, _box(2)) - cv2.erode(part, _box(2))
    edge = mark & ~deep
    left = (part > 0.6) & ~(cv2.dilate(mark.astype(np.uint8), _box(2)) > 0) & inside
    x0, y0, w, h = cv2.boundingRect(mark.astype(np.uint8))
    is_whole = float((steps[edge] > 0.5).mean()) > EDGED and left[y0:y0 + h, x0:x0 + w].sum() < MISSED * mark.sum()
    share = np.where(deep, 1, np.where(wide, np.clip((part - 0.5) * 1.4 + 0.5, 0, 1), 0)).astype(np.float32)
    foreign = _of_the_thing(tints, share, inside & ~(cv2.dilate((_filled(mark) | others[at]).astype(np.uint8), _box(3)) > 0), far)
    return at, np.where(foreign, 0, share).astype(np.float32), is_whole and foreign.sum() < MOSTLY * mark.sum()


def _is_speckled(tints, share, rest, far):
    """Whether the thing beside a print has specks that differ from it in color as strongly as the ink does: then pieces of the thing can hang on the letters, and no measure tells all of them."""
    core = share > 0.95
    near = rest & (cv2.dilate((share > 0.5).astype(np.uint8), _box(20)) > 0)
    if not core.any() or not near.any():
        return False
    soft = cv2.GaussianBlur(tints, (0, 0), 1.3)
    away = soft - _smooth(soft, rest, far * 2)
    size = float(np.linalg.norm(np.median(away[core], 0)))
    return size > TINTED and float((np.linalg.norm(away[near], axis=-1) > 0.6 * size).mean()) > SPECKLED


def _of_the_thing(tints, share, rest, far):
    """Places of a print that have the color of the thing and not that of the ink: a pale ring around a speck of the glaze is as light as white words, and would be laid on the navy mug in beige."""
    core = share > 0.95
    nothing = np.zeros(share.shape, bool)
    if not core.any() or not rest.any():
        return nothing
    soft = cv2.GaussianBlur(tints, (0, 0), 1.3)
    under = _smooth(soft, rest, far * 2)
    step = np.median((soft - under)[core], 0)
    size = float(step @ step)
    if size < TINTED ** 2:
        return nothing
    # The rim of each letter is a mixture, and only a pixel or two wide: no such place.
    pale = cv2.morphologyEx(((share > 0) & ((soft - under) @ step / size < THING)).astype(np.uint8), cv2.MORPH_OPEN, _box(1))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(pale, connectivity=8)
    large = stats[:, cv2.CC_STAT_AREA] >= PATCH
    large[0] = False
    return large[labels]


def _of_ink(mark, by_color):
    """The pieces that have the color of the ink, and not that of the thing."""
    count, labels = cv2.connectedComponents(mark.astype(np.uint8), connectivity=8)
    many = np.maximum(np.bincount(labels.ravel(), minlength=count), 1)
    holds = np.bincount(labels.ravel(), np.clip(by_color, 0, 1).ravel(), minlength=count) / many > 0.5
    holds[0] = False
    return holds[labels]


def _joined(found, known):
    """Of what is found, the pieces that hang on what is known."""
    count, labels, stats, _ = cv2.connectedComponentsWithStats(found.astype(np.uint8), connectivity=8)
    holds = np.bincount(labels[known], minlength=count) > KNOWN * stats[:, cv2.CC_STAT_AREA]
    holds[0] = False
    return holds[labels]


def _without_burrs(mark, faint):
    """In a noisy photo the edge of a faint print has burrs; of a clear one every thin line counts."""
    if faint < 0.8:
        return mark
    solid = cv2.medianBlur(mark.astype(np.uint8), 5)
    return solid > 0


def lifted(img, prints, on, every):
    """The thing with these prints gone, and what puts each back: where it is, how much of each pixel is print, and the thing under it. Only whole ones."""
    out, taken, speckled = img.copy(), [], []
    for one in prints:
        at, share, is_whole = drawn(img, one, on, every)
        if not is_whole:
            continue
        light = np.float32(LINEAR)[img[at][..., :3]]
        rest = on[at] & ~(cv2.dilate(((share > 0) | every[at]).astype(np.uint8), _box(2)) > 0)
        far = max(4.0, FAR * (one.box[3] - one.box[1]) / 2)
        share = _with_its_words(_lab(img[at]), share, rest, far)
        rest &= cv2.dilate((share > 0).astype(np.uint8), _box(2)) == 0
        under = _smooth(light, rest, far)
        if _is_speckled(_tints(img[at]), share, rest & ~_filled(share > 0), far):
            speckled.append(one)
        ink = _smooth(light, share > 0.95, far)
        share = share[..., None]
        part = out[at]
        part[..., :3] = np.where(share > 0, _shown(light - share * (ink - under)), part[..., :3])
        # At the rim nothing of the photo is laid back but the color of the ink beside it, or a thread of the old cloth would show.
        deep = cv2.erode((share[..., 0] >= 1).astype(np.uint8), _box(1), borderValue=0) > 0
        full = np.where(deep[..., None], light, _smooth(light, deep if deep.any() else share[..., 0] >= 0.5, 1.5))
        taken.append((one, at, share, full))
    return out, taken, speckled


def _with_its_words(lab, share, rest, far):
    """Words on a label come back with it. Where the thing itself shows through its holes they get the new color, as in a letter O."""
    sure = share > 0.5
    holes = (_filled(sure) & ~sure).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(holes, connectivity=8)
    if count == 1:
        return share
    # The thing is read outside of the label only: read in its holes, too, a word would be held against itself.
    outside = rest & ~_filled(sure)
    away = np.sqrt(((lab - _smooth(lab, outside if outside.any() else rest, far)) ** 2).sum(-1))
    share = share.copy()
    for n in range(1, count):
        x, y, w, h, _ = (int(value) for value in stats[n])
        at = np.s_[max(0, y - 2):y + h + 2, max(0, x - 2):x + w + 2]
        hole = (labels[at] == n).astype(np.uint8)
        core = cv2.erode(hole, _box(1)) > 0
        if np.median(away[at][core if core.any() else hole > 0]) > OTHER:
            share[at][cv2.dilate(hole, _box(2)) > 0] = 1
    return share


def laid(img, taken):
    """The prints back on the thing in its new color, in the color and light they have in the photo."""
    for _, at, share, full in taken:
        part = img[at]
        new = np.float32(LINEAR)[part[..., :3]]
        part[..., :3] = np.where(share > 0, _shown((1 - share) * new + share * full), part[..., :3])
    return img


def _shown(light):
    light = np.clip(light, 0, 1)
    return np.rint(np.where(light <= 0.0031308, light * 12.92, 1.055 * light ** (1 / 2.4) - 0.055) * 255).astype(np.uint8)


def _is_better_back(img, out, one, on, every, was):
    """Whether a light print would stand off clearly more in its own color than it does now."""
    at = _room(one, on.shape)
    mark, rest = one.mark[at], on[at] & ~(cv2.dilate(every[at].astype(np.uint8), _box(2)) > 0)
    far = max(4.0, FAR * (one.box[3] - one.box[1]) / 2)
    would = float(np.median((_lab(img[at]) - _smooth(_lab(out[at]), rest, far))[mark][:, 0]))
    return would > was + GAIN and was < NEARLY * would


def _is_shade(img, one, on, every):
    at = _room(one, on.shape)
    lab, mark, rest = _lab(img[at]), one.mark[at], on[at] & ~every[at]
    own, thing = np.median(lab[mark], 0)[1:], np.median(_smooth(lab, rest, max(4.0, FAR * (one.box[3] - one.box[1]) / 2))[mark], 0)[1:]
    strong = float(thing @ thing)
    return strong > 0.03 ** 2 and float(own @ thing) / strong > SHADE


class Kept:
    """What came of the prints: the photo without those that are laid back and that in the new color, for the checks; the picture with them; the boxes of the lost ones, and of those laid back on a speckled thing."""

    def __init__(self, img, plain, out, lost, speckled=()):
        self.img, self.plain, self.out, self.lost, self.speckled = img, plain, out, lost, speckled


def keep(img, mask, out, again):
    """out is img with what the mask holds in a new color, and again(photo) does the same to another photo. A dark print is never laid back: a hole, a seam and a shade look just like one."""
    on = cv2.erode((mask > 0.9).astype(np.uint8), _box(1), borderValue=0) > 0
    x, y, w, h = cv2.boundingRect(on.astype(np.uint8))
    if min(w, h) < 24:
        return Kept(img, out, out, [])
    at = np.s_[y:y + h, x:x + w]
    here, there, on = np.ascontiguousarray(img[at]), np.ascontiguousarray(out[at]), on[at]
    prints = _groups(find(here, on), on)
    if not prints:
        return Kept(img, out, out, [])
    prints = [_own_tint(here, one, on) if one.sign > 0 else one for one in prints]
    dark = np.any([one.mark for one in prints if one.sign < 0] or [np.zeros(on.shape, bool)], 0)
    every, back, lost = np.any([one.mark for one in prints], 0), [], []
    prints = [one for one in prints if SHARE[0] <= one.mark.sum() / on.sum() <= SHARE[1] and not _is_shade(here, one, on, every)]
    for one in prints:
        if one.sign > 0 and _is_better_back(here, there, one, on, every, stands_off(there, one, on, every)[0]):
            back.append(one)
    clean, taken, speckled = lifted(here, back, on, every)
    laid_back = {id(one) for one, *_ in taken}
    lost = [one for one in back if id(one) not in laid_back]
    done = out
    if taken:
        without = img.copy()
        without[at] = clean
        plain = again(without)
        done = plain.copy()
        done[at] = laid(plain[at].copy(), taken)
    for one in prints:
        if one in back:
            continue
        # Dark words on a label stand off from the label, which may be back by now.
        others = every if one.sign > 0 else dark
        if stands_off(here, one, on, others)[1] >= SEEN and stands_off(done[at], one, on, others)[1] < GONE * stands_off(here, one, on, others)[1]:
            lost.append(one)
    def boxes(of):
        return [(one.box[0] + x, one.box[1] + y, one.box[2] + x, one.box[3] + y) for one in of]
    return Kept(without, plain, done, boxes(lost), boxes(speckled)) if taken else Kept(img, out, out, boxes(lost))


def said(lost, speckled=()):
    """Words for the prints that are lost, and for those that may have come back with pieces of the thing."""
    words = []
    if lost:
        words.append(f'The print at {", ".join(map(str, lost))} can hardly be read in the new color, or not at all. Another color is the way, or leave the print out of the mask; say so in the note.')
    if speckled:
        words.append(f'The print at {", ".join(map(str, speckled))} is back in its own color, but the thing is speckled there, and small pieces of its old color can hang on the letters: look at it enlarged.')
    return ' '.join(words)
