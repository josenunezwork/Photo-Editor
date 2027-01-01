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
SIDE, LEAST, LARGEST = 0.04, 20, 0.3
"""Words are this large against the shorter side of the thing; what is smaller is a speck. A part has so many pixels, and is not more than so much of the thing."""
REACH, ALIKE, FAR, BOTH = 6, 3, 0.3, 0.5
EDGED, MISSED, KNOWN = 0.95, 0.08, 0.3
"""So many pixels around a spot are looked at. Another letter is not larger than so many times the largest sure one. The ground of a print is read FAR of its height around it. Where BOTH of a print lies as much of the other kind, it is relief. A print is whole when EDGED of its border is steep and less than MISSED of it lies beside it, unfound."""
SHARE, GAIN, NEARLY, SHADE = (0.004, 0.3), 0.08, 0.75, 0.6
"""A print is so much of the thing. It is laid back where it then stands off by GAIN more, and it had less than NEARLY of that. A spot with more than SHADE of the color of the thing itself is its shine or its shade."""
SEEN, GONE = 0.08, 0.45
"""In the photo a print stands off by SEEN; with less than GONE of that left it is told as lost."""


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


def _part(light, on, points, box, other=None):
    """The spot as a part of a print, or None. other: what is known to lie beside it of the same print; by that no spot is told, and so the limits for it are wider."""
    least, whole, grain = (STEEP, WHOLE, OVER_GRAIN) if other is None else NEXT
    height, width = on.shape
    x, y, w, h = box
    x0, y0, x1, y1 = max(0, x - REACH), max(0, y - REACH), min(width, x + w + REACH), min(height, y + h + REACH)
    here, inside = light[y0:y1, x0:x1], on[y0:y1, x0:x1]
    spot = np.zeros(here.shape, np.uint8)
    spot[points[:, 1] - y0, points[:, 0] - x0] = 1
    wide, wider = cv2.dilate(spot, _box(1)) > 0, cv2.dilate(spot, _box(2)) > 0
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
    return light - near(light * use) / np.maximum(near(use), 1e-3)


def _spots(light, on, most):
    """Each spot that keeps its outline over several steps of light."""
    smooth = cv2.medianBlur(light, 3)
    finder = cv2.MSER_create(delta=3, min_area=LEAST, max_area=max(2 * LEAST, int(most)), max_variation=0.5, min_diversity=0.3)
    for plane in (smooth, _flat(smooth, on, np.zeros_like(on), min(on.shape) / 10)):
        low, high = np.percentile(plane[on], (0.1, 99.9))
        steps = np.clip((plane - low) / max(0.25, high - low) * 254, 0, 254).astype(np.uint8)
        steps[~on] = np.uint8(np.median(steps[on]))
        yield from zip(*finder.detectRegions(steps))


def _parts(light, on):
    """All parts of a print on the thing, light ones and dark ones."""
    side, seen, found = min(on.shape), set(), []
    for points, box in _spots(light, on, on.sum() * LARGEST):
        box = tuple(int(one) for one in box)
        key = (*box, int(np.log(len(points)) * 12))
        if key in seen or max(box[2:]) < SIDE * side or on[points[:, 1], points[:, 0]].mean() < 0.97:
            continue
        seen.add(key)
        part = _part(light, on, points, box)
        if part:
            found.append(part)
    return found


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
        small = _light(img if share == 1 else cv2.resize(img, size, interpolation=cv2.INTER_AREA))
        inside = on if share == 1 else cv2.resize(on.astype(np.float32), size, interpolation=cv2.INTER_AREA) > 0.98
        if inside.sum() < 400:
            continue
        parts = _parts(small, inside)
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
            own, other = int(one.sum()), int(marks[-sign][y:y + h, x:x + w].sum())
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
    some = cv2.GaussianBlur(on.astype(np.float32), (0, 0), far)
    planes = np.where(on if planes.ndim == 2 else on[..., None], planes, 0).astype(np.float32)
    return cv2.GaussianBlur(planes, (0, 0), far) / np.maximum(some if planes.ndim == 2 else some[..., None], 1e-4)


def drawn(img, one, on, others):
    """How much of each pixel around a print is print, and whether all of it was found: a gleam that runs into it or a letter that is missing would show in a dark color."""
    at = _room(one, on.shape)
    light, mark, inside = _light(img[at]), one.mark[at], on[at]
    _, _, stats, _ = cv2.connectedComponentsWithStats(mark.astype(np.uint8), connectivity=8)
    far = max(4.0, FAR * float(np.median(stats[1:, cv2.CC_STAT_HEIGHT])))
    some = mark
    for _ in range(3):
        flat = one.sign * _flat(light, inside, cv2.dilate((mark | some | others[at]).astype(np.uint8), _box(2)) > 0, far)
        core = cv2.erode(mark.astype(np.uint8), _box(1), borderValue=0) > 0
        off = float(np.median(flat[core if core.any() else mark]))
        if off < CLEAR / 2:
            return at, None, False
        rest = inside & ~(cv2.dilate((mark | others[at]).astype(np.uint8), _box(3)) > 0)
        uneven = float(np.median(np.abs(flat[rest]))) / 0.6745 if rest.any() else 0
        full = np.maximum(_smooth(flat, core if core.any() else mark, far * 2), off / 2)
        part = np.where(inside, flat / full, 0).astype(np.float32)
        faint = min(1.2, 8 * uneven / off)
        part = cv2.GaussianBlur(part, (0, 0), faint) if faint > 0.3 else part
        near = _near(mark)
        some = (part > 0.35) & near
        mark = _joined(_without_burrs((part > 0.5) & near, faint), mark)
        if not mark.any():
            return at, None, False
    wide, deep = cv2.dilate(mark.astype(np.uint8), _box(1)) > 0, cv2.erode(mark.astype(np.uint8), _box(1), borderValue=0) > 0
    steps = cv2.dilate(part, _box(2)) - cv2.erode(part, _box(2))
    edge = mark & ~deep
    left = (part > 0.6) & ~(cv2.dilate(mark.astype(np.uint8), _box(2)) > 0) & inside
    x0, y0, w, h = cv2.boundingRect(mark.astype(np.uint8))
    is_whole = float((steps[edge] > 0.5).mean()) > EDGED and left[y0:y0 + h, x0:x0 + w].sum() < MISSED * mark.sum()
    share = np.where(deep, 1, np.where(wide, np.clip((part - 0.5) * 1.4 + 0.5, 0, 1), 0)).astype(np.float32)
    return at, share, is_whole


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
    out, taken = img.copy(), []
    for one in prints:
        at, share, is_whole = drawn(img, one, on, every)
        if not is_whole:
            continue
        light = np.float32(LINEAR)[img[at][..., :3]]
        rest = on[at] & ~(cv2.dilate(((share > 0) | every[at]).astype(np.uint8), _box(2)) > 0)
        far = max(4.0, FAR * (one.box[3] - one.box[1]) / 2)
        under, ink = _smooth(light, rest, far), _smooth(light, share > 0.95, far)
        share = share[..., None]
        part = out[at]
        part[..., :3] = np.where(share > 0, _shown(light - share * (ink - under)), part[..., :3])
        taken.append((one, at, share, light, under))
    return out, taken


def laid(img, taken):
    """The prints back on the thing in its new color, in the color and light they have in the photo."""
    for _, at, share, light, under in taken:
        part = img[at]
        new = np.float32(LINEAR)[part[..., :3]]
        part[..., :3] = np.where(share > 0, _shown((1 - share) * (new - under) + light), part[..., :3])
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
    """What came of the prints: the photo without those that are laid back and that in the new color, for the checks; the picture with them; and the boxes of the lost ones."""

    def __init__(self, img, plain, out, lost):
        self.img, self.plain, self.out, self.lost = img, plain, out, lost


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
    every, whole, back, lost = np.any([one.mark for one in prints], 0), on.sum(), [], []
    for one in prints:
        if not SHARE[0] <= one.mark.sum() / whole <= SHARE[1]:
            continue
        (_, photo), (light, now) = stands_off(here, one, on, every), stands_off(there, one, on, every)
        if _is_shade(here, one, on, every):
            continue
        if one.sign > 0 and _is_better_back(here, there, one, on, every, light):
            back.append(one)
        elif photo >= SEEN and now < GONE * photo:
            lost.append(one)
    clean, taken = lifted(here, back, on, every)
    laid_back = {id(one) for one, *_ in taken}
    lost += [one for one in back if id(one) not in laid_back]
    boxes = [(one.box[0] + x, one.box[1] + y, one.box[2] + x, one.box[3] + y) for one in lost]
    if not taken:
        return Kept(img, out, out, boxes)
    without = img.copy()
    without[at] = clean
    plain = again(without)
    done = plain.copy()
    done[at] = laid(plain[at].copy(), taken)
    return Kept(without, plain, done, boxes)


def said(boxes):
    """Words for the prints that are lost."""
    if not boxes:
        return ''
    places = ', '.join(str(one) for one in boxes)
    return f'The print at {places} can hardly be read in the new color, or not at all. Another color is the way, or leave the print out of the mask; say so in the note.'
