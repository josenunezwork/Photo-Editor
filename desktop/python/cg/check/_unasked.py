import math
import re

import numpy as np

from ._pixels import Parts, box_of, cover_of, on_gray, picture, rounded, scaled
from ._result import Fault, at, result

_PLACE = re.compile(
    r"\d{3}|\b(?:siz\w+|large\w*|big\w*|small\w*|tall\w*|wid(?:e|er|th)|high\w*|height|fill\w*|full|fram(?:e|ing)|crop\w*|trim\w*|cent(?:er|re)\w*|middle|left|right|top|bottom"
    r"|upper|lower|corner|edge|mov(?:e|es|ing)|clos(?:e|er|eup)|zoom\w*|nearer|square|round|circle|upright|portrait|landscape|vertical|horizontal|banner|cover|story|stories|post|reel"
    r"|instagram|facebook|pinterest|etsy|amazon|ebay|shopify|listing|catalog\w*|shop|print\w*|poster|flyer|card|icon|thumb\w*|format|ratio|straight\w*|level|crooked|turn\w*|rotat\w*"
    r"|flip\w*|mirror\w*|tilt\w*|angle|front|together|next to|beside|side by side|collage|set|row|grid|arrang\w*|transparent|cut ?-?out|sticker|look|style|like (?:the|this|in))\b", re.I | re.A)
_HEX = re.compile(r"#[\da-f]{6}\b", re.I | re.A)
SIZE, PLACE, SHAPE, FITS, ALIKE, COPY = 0.06, 0.03, 0.02, 0.02, 0.7, 16
TEXTURE, FAR, NOISE, FINE = 0.7, 6, 4, 1
COLOR, CELLS, LEAST, AROUND, WITHIN, PART = 20, 64, 4, 0.06, 0.8, 0.2


def names_a_place(wish):
    """Whether the words of a wish ask for another size, place or frame."""
    return bool(_PLACE.search(_HEX.sub("", wish)))


def _light(img):
    img = img.astype(np.float64)
    return img[..., 0] * 0.3 + img[..., 1] * 0.59 + img[..., 2] * 0.11


def _alike(thing, there):
    one, other = scaled(thing, COPY), scaled(there, COPY)
    if one.shape != other.shape:
        return False
    on = one[..., 3] > 200
    a, b = _light(one)[on], _light(other)[on]
    if a.size <= 8:
        return False
    a, b = a - a.mean(), b - b.mean()
    aa = float(a @ a)
    return aa / a.size < 9 or float(a @ b) >= ALIKE * math.sqrt(aa * float(b @ b))


def _place_now(cut, box, after, laid):
    for now in laid:
        wide, high = now[2] - now[0], now[3] - now[1]
        x, y = wide / (box[2] - box[0]), high / (box[3] - box[1])
        if abs(x / y - 1) <= FITS + 1 / min(wide, high) and _alike(cut, after[now[1]:now[3], now[0]:now[2]]):
            return now
    return None


def _texture(img, cover, box):
    x0, y0, x1, y1 = box
    if x1 - x0 <= 2 * FAR or y1 - y0 <= 2 * FAR:
        return 0.0, 0.0
    light = _light(img[y0:y1, x0:x1])
    full = cover[y0:y1, x0:x1] == 255
    inner = np.s_[FAR:-FAR, FAR:-FAR]

    def around(of, by):
        return [of[FAR + v:(v - FAR) or None, FAR + u:(u - FAR) or None] for v, u in ((0, -by), (0, by), (-by, 0), (by, 0))]
    on = full[inner]
    for one in around(full, FAR):
        on = on & one
    count = np.count_nonzero(on)

    def steps(by):
        a, b, c, d = around(light, by)
        return float(np.maximum(0, np.abs(4 * light[inner] - a - b - c - d) - NOISE)[on].sum())
    fine, coarse = steps(1), steps(FAR)
    return fine / max(1, count), fine / max(1, coarse)


def _color_elsewhere(before, after, things):
    height, width = before.shape[:2]
    long = max(width, height)
    side = max(1, long / CELLS)
    wide, high = math.ceil(width / side), math.ceil(height / side)
    was, now = before.reshape(-1, 4), after.reshape(-1, 4)

    def by(p):
        a, b = was[p].astype(np.int32), now[p].astype(np.int32)
        return (b[:, 0] - b[:, 1]) - (a[:, 0] - a[:, 1]), (b[:, 2] - b[:, 1]) - (a[:, 2] - a[:, 1])
    near = np.zeros((high, wide), bool)
    own = many = 0
    for _, cover, (x0, y0, x1, y1) in things:
        p = np.arange(0, (x1 - x0) * (y1 - y0), 7)
        ys, xs = y0 + p // (x1 - x0), x0 + p % (x1 - x0)
        on = cover[ys, xs] > 250
        red, blue = by(ys[on] * width + xs[on])
        own += int(np.maximum(np.abs(red), np.abs(blue)).sum())
        many += np.count_nonzero(on)
        far = long * AROUND
        near[max(0, math.floor((y0 - far) / side)):max(0, math.ceil(min(high, (y1 + far) / side))),
             max(0, math.floor((x0 - far) / side)):max(0, math.ceil(min(wide, (x1 + far) / side)))] = True
    if own < many * COLOR:
        return None
    p = np.arange(0, width * height, 7)
    cell = (np.floor((p // width) / side).astype(np.int64) * wide + np.floor((p % width) / side).astype(np.int64))
    size = wide * high
    count = np.bincount(cell, minlength=size)
    red, blue = (np.abs(np.bincount(cell, weights=one, minlength=size)) for one in by(p))
    parts = Parts((~near) & (np.maximum(red, blue) > COLOR * count).reshape(high, wide), 4)
    if not parts.count:
        return None
    most = int(np.argmax(parts.pixels))
    if parts.pixels[most] < LEAST:
        return None
    x0, y0, x1, y1 = parts.boxes[most]
    return rounded(x0 * side), rounded(y0 * side), min(width, rounded(x1 * side)), min(height, rounded(y1 * side))


def _is_itself(place, box):
    both = max(0, min(place[2], box[2]) - max(place[0], box[0])) * max(0, min(place[3], box[3]) - max(place[1], box[1]))
    return both >= WITHIN * (place[2] - place[0]) * (place[3] - place[1]) and both >= PART * (box[2] - box[0]) * (box[3] - box[1])


def unasked(before, after, things, wish="", laid=(), known=(), drawn=False):
    """What changed though nobody asked: another shape, a thing moved, resized or softer, a color elsewhere.
    `things`: {"the mug": mask}, masks of the photo; `laid`: the places a thing was set at; `known`: places of other things found in the photo;
    `drawn`: an image model had a hand in it. A `wish` that names a size or a place is not held against the result.
    Returns a fault for each, with its place."""
    before, after = on_gray(picture(before, "before")), on_gray(picture(after, "after"))
    all_things = []
    for words, mask in dict(things).items():
        cover = cover_of(mask, before, words)
        box = box_of(cover > 0)
        if box:
            all_things.append((words, cover, box))
    good = "Nothing changed that was not asked for."
    if not all_things or names_a_place(wish):
        return result([], good, {"things": len(all_things)})
    faults, numbers = [], {"things": len(all_things)}
    (h0, w0), (h1, w1) = before.shape[:2], after.shape[:2]
    shape = (w1 / h1) / (w0 / h0)
    is_other = abs(shape - 1) > SHAPE
    if is_other:
        faults.append(Fault("shape", f"The picture is {w1} by {h1}, another shape than the photo with {w0} by {h0}, though nobody asked for it: make it in the photo's shape."))
    is_moved = False
    for words, cover, box in all_things if len(laid) else ():
        x0, y0, x1, y1 = box
        cut = before[y0:y1, x0:x1].copy()
        cut[..., 3] = cover[y0:y1, x0:x1]
        now = _place_now(cut, box, after, [tuple(int(v) for v in one) for one in laid])
        if now is None:
            continue
        was_long, now_long = max(w0, h0), max(w1, h1)
        by = (now[3] - now[1]) / now_long / ((y1 - y0) / was_long)
        off = 0 if is_other else math.hypot((now[0] + now[2]) / 2 / now_long - (x0 + x1) / 2 / was_long, (now[1] + now[3]) / 2 / now_long - (y0 + y1) / 2 / was_long)
        numbers[words] = {"size": by, "off": off}
        if abs(by - 1) <= SIZE and off <= PLACE:
            continue
        is_moved = True
        if abs(by - 1) > SIZE:
            faults.append(Fault("size", f"{words} is {rounded(abs(by - 1) * 100)} % {'larger' if by > 1 else 'smaller'} than in the photo{at(now)}, though nobody asked for that: set it in its old size.", now))
        if off > PLACE:
            faults.append(Fault("place", f"{words} lies at another place than in the photo{at(now)}, though nobody asked for that: set it at {box}.", now))
    if before.shape == after.shape and not is_moved:
        for words, cover, box in all_things:
            fine, share = _texture(before, cover, box)
            now = _texture(after, cover, box)[1]
            numbers.setdefault(words, {})["texture"] = now / share if share else 1.0
            if fine > FINE and now < share * TEXTURE:
                faults.append(Fault("softer", f"{words} is softer than in the photo{at(box)}, its fine texture is gone: take its pixels from the photo.", box))
        elsewhere = None if drawn else _color_elsewhere(before, after, all_things)
        if elsewhere and not any(_is_itself(elsewhere, one) for one in known):
            faults.append(Fault("color elsewhere", f"Something else changed its color too{at(elsewhere)}, though nobody asked for it: keep the change inside the mask.", elsewhere))
    return result(faults, good, numbers)
