"""What sets one photo apart from the others of its set and can be said without comparing cut-outs: a drawing among photos, a much darker or lighter one, a much smaller file, unlike things in one photo, a ground of another color."""
import cv2
import numpy as np

MUCH, BESIDE = np.log(2), 3
"""A photo is much darker or lighter at twice the light of the middle one, and three times as far from it as three in four of the others are."""
SMALLER, OTHER_GROUND = 0.5, 12
"""In Lab: nobody calls two grounds that are nearer than this two colors."""
DRAWN, COLORS, BUCKETS = 0.8, 0.9, 5
"""So much of what is not ground lies in flat color, and in so few colors. Smooth things on a plain page come to half of it."""
LARGE, UNLIKE, LEAST_THING = 0.35, 22, 0.01
"""A second piece is a thing of its own at this share of the largest; and as unlike as this in Lab their colors must be: two shoes of a pair are not."""

_seen = {}


def _is_drawing(img):
    shown = img[..., 3] > 127
    if not shown.any():
        return False
    c = img[..., :3]
    step = (cv2.dilate(c, np.ones((3, 3))).astype(np.int16) - cv2.erode(c, np.ones((3, 3)))).max(2)
    bucket = (c >> 4).astype(np.int32) @ np.array([256, 16, 1])
    count = np.bincount(bucket[shown], minlength=4096)
    # On clear ground all that is shown is the drawing; else the commonest color is its page.
    rest = shown if img[..., 3].min() < 128 else shown & (bucket != count.argmax())
    if rest.sum() < LEAST_THING * shown.sum():
        return False
    of_rest = np.sort(np.bincount(bucket[rest], minlength=4096))[::-1]
    return bool((step[rest] <= 2).mean() >= DRAWN and of_rest[:BUCKETS].sum() >= COLORS * rest.sum())


def is_drawing(photo):
    """Whether it is a drawing of flat colors, such as a logo."""
    if photo._path not in _seen:
        _seen[photo._path] = _is_drawing(photo.img)
    return _seen[photo._path]


def drawings(photos):
    """The drawings among photos. Where they are not the few, they are the set."""
    drawn = [one for one in photos if is_drawing(one)]
    return drawn if len(photos) >= 3 and len(drawn) * 2 < len(photos) else []


def _pieces(photo):
    """The large pieces of its cut-out, each with its middle color in Lab."""
    mask = (photo.mask() >= 0.5).astype(np.uint8)
    count, label, stats, _ = cv2.connectedComponentsWithStats(mask)
    areas = stats[1:, cv2.CC_STAT_AREA]
    if not len(areas) or areas.max() < LEAST_THING * mask.size:
        return []
    lab = cv2.cvtColor(photo.img[..., :3].astype(np.float32) / 255, cv2.COLOR_RGB2LAB)
    return [np.median(lab[label == n + 1], axis=0) for n in np.flatnonzero(areas >= LARGE * areas.max())]


def _has_unlike_things(photo):
    if not photo._row['box'] or photo.img[..., 3].min() < 255:
        return False
    some = _pieces(photo)
    return any(np.linalg.norm(a - b) >= UNLIKE for n, a in enumerate(some) for b in some[:n])


def _is_far(off, n, least):
    """Against how far the others lie apart themselves: in a loose set a fixed step would call good ones odd."""
    return off[n] >= max(least, BESIDE * np.quantile(np.delete(off, n), 0.75))


def _by_ground(photos, without):
    """Only where a ground is one color can it be compared, and by how much the light of the others varies on it counts, too."""
    at = [n for n, one in enumerate(photos) if n not in without and one.ground and one.kind in ('plain', 'soft')]
    if len(at) < 4 or len(at) < 0.75 * len(photos):
        return {}
    rgb = np.array([[[int(photos[n].ground[k:k + 2], 16) / 255 for k in (1, 3, 5)] for n in at]], np.float32)
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)[0]
    off = np.linalg.norm(lab - np.median(lab, axis=0), axis=1)
    usual = '#' + ''.join(f'{int(round(float(one) * 255)):02x}' for one in np.median(rgb[0], axis=0))
    # Where three in four are not of one color themselves there is no usual ground.
    if np.quantile(off, 0.75) > OTHER_GROUND / 2:
        return {}
    return {n: f'it has another ground than the others ({photos[n].ground}, and {usual} is usual)' for k, n in enumerate(at) if _is_far(off, k, OTHER_GROUND)}


def _by_color(photos, dark):
    """Of the much darker or lighter ones those whose ground has another color also in the light of the others: the same paper in less light has not."""
    plain = {n: np.array([int(one.ground[k:k + 2], 16) / 255 for k in (1, 3, 5)], np.float32) for n, one in enumerate(photos) if one.ground and one.kind in ('plain', 'soft')}
    others = [rgb for n, rgb in plain.items() if n not in dark]
    if len(others) < 4 or len(plain) < 0.75 * len(photos):
        return {}
    usual, light = np.median(others, axis=0), np.array([0.2126, 0.7152, 0.0722])

    def color(rgb):
        """Its a and b in Lab in the light of the usual ground."""
        linear = rgb ** 2.2
        here = np.clip(linear * float(usual ** 2.2 @ light) / max(1e-4, float(linear @ light)), 0, 1) ** (1 / 2.2)
        return cv2.cvtColor(here.astype(np.float32).reshape(1, 1, 3), cv2.COLOR_RGB2LAB)[0, 0, 1:]

    def is_other(rgb): return np.linalg.norm(color(rgb) - color(usual)) > OTHER_GROUND
    if np.mean([np.linalg.norm(color(one) - color(usual)) > OTHER_GROUND / 2 for one in others]) > 0.25:
        return {}
    hexed = '#' + ''.join(f'{round(float(one) * 255):02x}' for one in usual)
    # Close to black a file holds no color that could be told.
    return {n: f'it has another ground than the others ({photos[n].ground}, and {hexed} is usual)' for n in dark if n in plain and plain[n].max() > 0.15 and is_other(plain[n])}


def _by_light(photos):
    """{n: why}. In a set whose photos are all of unlike light none stands apart."""
    if len(photos) < 4:
        return {}
    light = np.log(np.maximum([one.light for one in photos], 0.01))
    off = light - np.median(light)
    out = {}
    for n, by in enumerate(off):
        if _is_far(np.abs(off), n, MUCH):
            out[n] = f'it is much {"darker" if by < 0 else "lighter"} than the others (its light is {photos[n].light:.2f}, and {float(np.exp(np.median(light))):.2f} is usual)'
    return out


def _by_file(photos):
    if len(photos) < 4:
        return {}
    long = np.array([max(one.size) for one in photos])
    usual = float(np.median(long))
    small = {n: f'its file is much smaller than the others ({photos[n].size[0]} x {photos[n].size[1]} pixels)' for n in np.flatnonzero(long < SMALLER * usual)}
    return small if len(small) * 4 <= len(photos) else {}


def standing_apart(photos):
    """{n: why} and the numbers of those whose other measures follow from it, so that they are no reasons of their own."""
    dark, small = _by_light(photos), _by_file(photos)
    grounds = _by_ground(photos, dark)
    # A dark blue paper makes a dark photo, and what a person sees is the blue.
    colored = _by_color(photos, dark)
    dark = {n: why for n, why in dark.items() if n not in colored}
    grounds |= colored
    why = {n: [says[n] for says in (dark, small, grounds) if n in says] for n in range(len(photos))}
    for n, one in enumerate(photos):
        if _has_unlike_things(one):
            why[n].append('look at this one: more than one thing seems to stand in it, and they are not alike')
    return {n: '; '.join(said) for n, said in why.items() if said}, {*dark, *colored}
