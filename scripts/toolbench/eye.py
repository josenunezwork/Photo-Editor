"""How far a picture is from the right one, as an eye would say it: one number from 0 (ruined) to 100 (nobody sees a difference).
The difference is taken in Lab and smoothed with its sign, so that noise cancels itself while a rim, a patch or a soft cast does not. Four sizes of place each have their own limit, as a wide
place with an edge is seen at a smaller difference. An edge a pixel beside the right one is no fault, so a color counts only where the other picture has none like it near. What counts is how much lies over the limit, by its logarithm: ten times as much is twenty points less."""
import itertools

import cv2
import numpy as np

# Smoothing and least area in pixels of a picture with a long side of 1600, and the limit in steps of Lab.
# The fourth number takes the still wider part away: what begins slowly over a wide place is hardly seen, and has a limit of its own, the last.
SCALES = ((1.2, 5.0, 14, 0), (4.0, 2.6, 60, 0), (14.0, 1.3, 900, 50.0), (50.0, 4.0, 6000, 0))
FLECK = 150
RIGHT = 70
"""From here on a result counts as right. Set on 31 pairs that were laid beside each other and looked at enlarged (bench.ts --keep): the 17 that an eye calls wrong have less than 70, the nearest of them a mug with a small hole in its foot (69.6); the 11 that it calls right have 74 or more.
Three lie between, and all three have less than 70: a wire with ground between its strands (56), a ball with one corner rounded off (67), a mug without a few rows of its rim (67.5)."""


def _lab(img, page):
    a = img[..., 3:].astype(np.float32) / 255
    return cv2.cvtColor(img[..., :3].astype(np.float32) / 255 * a + np.float32(page) * (1 - a), cv2.COLOR_RGB2Lab)


def _beyond(img, like, reach):
    """By how much each color lies past all that the other picture has within so many pixels of it."""
    near = np.ones((2 * reach + 1,) * 2, np.uint8)
    return img - np.clip(img, cv2.erode(like, near), cv2.dilate(like, near))


def _smooth(apart, sigma, f, shape):
    small = cv2.resize(apart, shape, interpolation=cv2.INTER_AREA) if f > 1 else apart
    return cv2.GaussianBlur(small, (0, 0), max(0.3, sigma / f), borderType=cv2.BORDER_REPLICATE)


def strong_maps(apart, k):
    """For each scale how strong a difference is in each place, in a copy that is `f` times smaller."""
    h, w = apart.shape[:2]
    for sigma, limit, least, wider in SCALES:
        f = max(1, int(sigma * k / 3))
        shape = max(1, w // f), max(1, h // f)
        seen = _smooth(apart, sigma * k, f, shape)
        if wider:
            seen = seen - _smooth(apart, wider * k, f, shape)
        yield f, limit, least, np.sqrt((seen ** 2).sum(2))


def over_limit(right, made, where=None, reach=1, allow=None):
    """`reach`: an edge may lie so many pixels beside the right one. The weight of all that an eye sees, in pixels of a picture with a long side of 1600, and the place of the strongest.
    `allow`: for each scale the limit to take where that is higher than the usual one."""
    h, w = right.shape[:2]
    # A small picture is not looked at as large as the screen.
    k = max(0.5, max(h, w) / 1600)
    pages = ((1.0,) * 3,) if right[..., 3].min() == 255 == made[..., 3].min() else ((0.97, 0.97, 0.95), (0.10, 0.16, 0.22))
    most, place = 0.0, None
    for page in pages:
        one, other = _lab(right, page), _lab(made, page)
        # What is there and should not be, and what should be there and is not, as a wire that got lost.
        for n_scale, (f, limit, least, strong) in ((n, one) for apart in (_beyond(other, one, reach), _beyond(one, other, reach)) for n, one in enumerate(strong_maps(apart if where is None else apart * where[..., None], k))):
            limit = limit if allow is None else max(limit, allow[n_scale])
            many, parts, stats, _ = cv2.connectedComponentsWithStats((strong > limit).astype(np.uint8), connectivity=8)
            weights = np.bincount(parts.ravel(), (strong / limit).ravel(), many) * f * f / k / k
            big = [n for n in range(1, many) if stats[n, 4] * f * f / k / k >= least and weights[n] >= FLECK]
            weight = float(sum(weights[n] for n in big))
            if weight > most:
                first = max(big, key=lambda n: weights[n])
                most, place = weight, tuple(int(v * f) for v in (stats[first, 0], stats[first, 1], stats[first, 0] + stats[first, 2], stats[first, 1] + stats[first, 3]))
    return most, place


def eye(right, made, where=None, reach=1):
    """-> (0 to 100, the place that is worst or None)"""
    if right.shape != made.shape:
        return 0.0, None
    weight, place = over_limit(right, made, where, reach)
    return float(np.clip(100 - 20 * np.log10(1 + weight / FLECK), 0, 100)), place


def usual_between(right, others, place):
    """For each scale how strong the differences are that lie between pieces of one ground, in the place that may have been filled."""
    k, most = max(0.5, max(right.shape[:2]) / 1600), [0.0] * len(SCALES)
    for one, other in itertools.combinations((right, *others), 2):
        for n, (_, _, _, strong) in enumerate(strong_maps(_beyond(_lab(other, (1,) * 3), _lab(one, (1,) * 3), 1) * place[..., None], k)):
            most[n] = max(most[n], float(strong.max()))
    # A few pieces do not show all that may lie between two.
    return [1.3 * one for one in most]


def remains(photo, right, made, cover):
    """How much of what was to go is still there, 0 to 1: how far its colors, and its outline and marks, go along with what is left. What is still there shows in both; ground that was made anew may be like it in one by chance."""
    there = cv2.dilate((cover > 0.02).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0

    def share(part):
        thing, left = (part(one[..., :3].astype(np.float32) - right[..., :3])[there] for one in (photo, made))
        return float((thing * left).sum() / max(1.0, (thing * thing).sum()))
    return min(share(lambda p: p), share(lambda p: p - cv2.GaussianBlur(p, (0, 0), 12)))


def seam(picture, mask):
    """How hard a line runs along the border of a mask, in steps of Lab: the two sides of the border held against each other, piece by piece. Ground that goes on over it has next to none."""
    lab, sigma = _lab(picture, (1,) * 3), 3 * max(0.5, max(mask.shape) / 1600)
    inside = mask.astype(np.float32)
    far = cv2.distanceTransform(mask.astype(np.uint8), cv2.DIST_L2, 3) + cv2.distanceTransform(1 - mask.astype(np.uint8), cv2.DIST_L2, 3)
    near = (far < sigma * 2.5).astype(np.float32)
    sides = []
    for side in (inside * near, (1 - inside) * near):
        sides.append(cv2.GaussianBlur(lab * side[..., None], (0, 0), sigma) / np.maximum(1e-3, cv2.GaussianBlur(side, (0, 0), sigma))[..., None])
    line = (far <= 1.5) & (far > 0)
    steps = (sides[0] - sides[1])[line]
    return float(np.sqrt((steps ** 2).sum(1)).mean()) if len(steps) else 0.0


def broken(made, pieces, hole):
    """Which share of what every piece of this ground has in the same place, as the joints between boards, is missing in the filling or lies beside its place. None where they have no such lines; a fine weave that is a little aside is not seen."""
    def fine(p):
        gray = np.asarray(p, np.float32)[..., :3].mean(2)
        return gray - cv2.GaussianBlur(gray, (0, 0), 8)
    shared = fine(np.mean(pieces, 0))
    much = cv2.GaussianBlur(shared * shared, (0, 0), 6)
    there = hole & (much > 120)
    if there.sum() < 200:
        return None
    gone = cv2.GaussianBlur(shared * fine(made), (0, 0), 6) < 0.5 * much
    return float(much[there & gone].sum() / much[there].sum())


def marks(made, right, hole):
    """How much harder the hardest edges in the filling are than those of the ground, the worse of both directions: pieces that were laid beside each other, or what is left of a wire across the grain of wood."""
    def hardest(p, way):
        return np.percentile(np.abs(cv2.Sobel(cv2.GaussianBlur(p[..., :3].astype(np.float32).mean(2), (0, 0), 2), cv2.CV_32F, *way))[hole], 98)
    return float(max(hardest(made, way) / max(0.5, hardest(right, way)) for way in ((1, 0), (0, 1))))


GHOST, SEAM, BROKEN, MARKS = 0.07, 1.3, 0.15, 1.5
"""More of the old thing than this is seen; so is a border this many times as hard as any in the ground itself, so much of a joint gone, and edges in it so many times as hard as those of the ground."""


def filled(photo, right, others, made, hole, cover, asked, known):
    """For a place that was filled. `others`: of a ground of which another piece is as good as the true one, some such pieces. In and near the hole a difference from the true ground then counts only where it is stronger than any between those;
    everywhere else the photo has to stay. Whatever the ground, nothing may be left of the thing, no border of the mask may show, no joint may break and no marks may run through it, and the filling has as much grain as the ground.
    `known`: an empty dictionary that keeps what holds for all fillings of this hole. Gives the number, the worst place, the share of the grain, and what is wrong in words."""
    if others:
        near = cv2.dilate(hole.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (81, 81))) > 0
        if 'usual' not in known:
            known['usual'] = usual_between(right, others, near)
        weight, place = max((over_limit(right, made, near, allow=known['usual']), over_limit(right, made, ~near)), key=lambda one: one[0])
    else:
        weight, place = over_limit(right, made)
    fine = lambda p: np.abs(p[..., :3].astype(np.float32).mean(2) - cv2.GaussianBlur(p[..., :3].astype(np.float32).mean(2), (0, 0), 2))[hole].mean()
    share = fine(made) / max(0.3, fine(right)) if hole.any() else 1
    number, said = 100 - 20 * np.log10(1 + weight / FLECK), []
    if share < 0.7:
        number = min(number, RIGHT - 5 - 100 * (0.7 - share))
        said.append('it is softer than the ground')
    left = remains(photo, right, made, cover)
    if left > GHOST:
        number = min(number, RIGHT - 5 - 100 * (left - GHOST))
        said.append(f'{left:.0%} of the thing is still there')
    for by in (0, 2, 5):
        line = cv2.dilate(asked.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=by) > 0
        if by not in known:
            known[by] = max(seam(one, line) for one in (right, *others))
        hard, usual = seam(made, line), known[by]
        if hard > usual * SEAM and hard > usual + 0.4:
            number = min(number, RIGHT - 5 - 5 * (hard - usual))
            said.append(f'the border of the mask shows, {hard:.1f} where the ground has {usual:.1f}')
            break
    gone = broken(made, (right, *others), hole) if others else None
    if gone is not None and gone > BROKEN:
        number = min(number, RIGHT - 5 - 50 * (gone - BROKEN))
        said.append(f'{gone:.0%} of the joints are broken')
    # A few pixels are too little to say so.
    hard = marks(made, right, hole) if others and hole.sum() > 2000 else 0
    if hard > MARKS:
        number = min(number, RIGHT - 5 - 20 * (hard - MARKS))
        said.append(f'marks run through it, {hard:.1f} times as hard as the ground has them')
    return float(np.clip(number, 0, 100)), place, float(share), said


CAST, LIGHT = 12, 3


def tone(right, made, light=True, part=None):
    """For light and tint alone, in fields of 24 by 24, those of one part of the picture where `part` is given. An eye sees a cast much sooner than a little more light: a cast of two and a half steps of Lab, or ten of light, is no longer right."""
    part = np.ones(right.shape[:2], np.float32) if part is None else part
    share = cv2.resize(part, (24, 24), interpolation=cv2.INTER_AREA)
    one, two = (cv2.cvtColor(np.clip(cv2.resize(p[..., :3] * part[..., None], (24, 24), interpolation=cv2.INTER_AREA) / np.maximum(1e-3, share)[..., None] / 255, 0, 1).astype(np.float32), cv2.COLOR_RGB2Lab) for p in (right, made))
    apart, much = two - one, share * (share > 0.2)
    mean = lambda v: float((v * much).sum() / max(1e-3, much.sum()))
    return float(np.clip(100 - CAST * mean(np.hypot(apart[..., 1], apart[..., 2])) - (LIGHT * mean(np.abs(apart[..., 0])) if light else 0), 0, 100))


def lay_beside(s, made, name):
    """For a person: photo, truth and result, and under them truth and result at the place that is worst, enlarged."""
    page, truth = (0.55, 0.75, 0.55), s.__dict__.get('truth')
    flat = [over_page(one, page) for one in (s.__dict__.get('img'), truth, made) if one is not None]

    def sized_to(img, side):
        by = side / max(img.shape[:2])
        return cv2.resize(img, None, fx=by, fy=by, interpolation=cv2.INTER_AREA if by < 1 else cv2.INTER_NEAREST)

    def row(some):
        high = max(one.shape[0] for one in some)
        return np.hstack([np.pad(one, ((0, high - one.shape[0]), (0, 8), (0, 0))) for one in some])
    rows = [row([sized_to(one, 560) for one in flat])]
    if truth is not None and truth.shape == made.shape:
        _, place = eye(truth, made)
        if place:
            (x0, y0, x1, y1), (h, w) = place, made.shape[:2]
            side = int(min(max(90, 1.3 * max(x1 - x0, y1 - y0)), max(h, w) / 3, h, w))
            apart = cv2.GaussianBlur(np.abs(over_page(made, page).astype(np.float32) - over_page(truth, page)).sum(2), (0, 0), 3)[y0:y1, x0:x1]
            py, px = np.unravel_index(apart.argmax(), apart.shape)
            left, top = int(np.clip(x0 + px - side / 2, 0, w - side)), int(np.clip(y0 + py - side / 2, 0, h - side))
            rows.append(row([sized_to(over_page(one, page)[top:top + side, left:left + side], 560) for one in (truth, made)]))
    wide = max(one.shape[1] for one in rows)
    cg.save(np.vstack([np.pad(one, ((0, 8), (0, wide - one.shape[1]), (0, 0))) for one in rows]), name)
