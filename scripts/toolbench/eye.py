"""How far a picture is from the right one, as an eye would say it: one number from 0 (ruined) to 100 (nobody sees a difference).
The difference is taken in Lab and smoothed with its sign, so that noise cancels itself while a rim, a patch or a soft cast does not. Three sizes of place each have their own limit, as a wide
place is seen at a smaller difference. An edge a pixel beside the right one is no fault, so a color counts only where the other picture has none like it near. What counts is how much lies over the limit, by its logarithm: ten times as much is twenty points less."""
import cv2
import numpy as np

# Smoothing and least area in pixels of a picture with a long side of 1600, and the limit in steps of Lab.
SCALES = ((1.2, 5.0, 14), (4.0, 2.6, 60), (14.0, 1.3, 900))
FLECK = 150
RIGHT = 70
"""From here on a result counts as right. Set on 31 pairs that were laid beside each other and looked at enlarged (bench.ts --keep): the 17 that an eye calls wrong have 15 to 67, the 11 that it calls right 74 or more.
Three lie between, and all three have less than 70: a wire with ground between its strands (56), a ball with one corner rounded off (65), a mug without a few rows of its rim (59)."""


def _lab(img, page):
    a = img[..., 3:].astype(np.float32) / 255
    return cv2.cvtColor(img[..., :3].astype(np.float32) / 255 * a + np.float32(page) * (1 - a), cv2.COLOR_RGB2Lab)


def _beyond(img, like, reach):
    """By how much each color lies past all that the other picture has within so many pixels of it."""
    near = np.ones((2 * reach + 1,) * 2, np.uint8)
    return img - np.clip(img, cv2.erode(like, near), cv2.dilate(like, near))


def over_limit(right, made, where=None, reach=1):
    """`reach`: an edge may lie so many pixels beside the right one. The weight of all that an eye sees, in pixels of a picture with a long side of 1600, and the place of the strongest."""
    h, w = right.shape[:2]
    # A small picture is not looked at as large as the screen.
    k = max(0.5, max(h, w) / 1600)
    pages = ((1.0,) * 3,) if right[..., 3].min() == 255 == made[..., 3].min() else ((0.97, 0.97, 0.95), (0.10, 0.16, 0.22))
    most, place = 0.0, None
    for page in pages:
        one, other = _lab(right, page), _lab(made, page)
        # What is there and should not be, and what should be there and is not, as a wire that got lost.
        for apart, (sigma, limit, least) in ((apart, scale) for apart in (_beyond(other, one, reach), _beyond(one, other, reach)) for scale in SCALES):
            if where is not None:
                apart = apart * where[..., None]
            f = max(1, int(sigma * k / 3))
            small = cv2.resize(apart, (max(1, w // f), max(1, h // f)), interpolation=cv2.INTER_AREA) if f > 1 else apart
            strong = np.sqrt((cv2.GaussianBlur(small, (0, 0), max(0.3, sigma * k / f), borderType=cv2.BORDER_REPLICATE) ** 2).sum(2))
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


def filled(right, other, made, hole):
    """For a place that was filled. Nobody knows which board lay there, so another piece of the same ground is as right as the true one: what an eye sees between those two does not count.
    And the filling has as much grain as the ground: a smooth patch is seen though its tone is right."""
    usual, _ = over_limit(right, np.where(hole[..., None], other, right))
    weight, place = over_limit(right, made)
    fine = lambda p: np.abs(p[..., :3].astype(np.float32).mean(2) - cv2.GaussianBlur(p[..., :3].astype(np.float32).mean(2), (0, 0), 2))[hole].mean()
    share = fine(made) / max(0.3, fine(other)) if hole.any() else 1
    number = 100 - 20 * np.log10(1 + max(0, weight - usual) / FLECK) - 100 * max(0, 0.7 - share)
    return float(np.clip(number, 0, 100)), place, float(share)


def tone(right, made):
    """For light and tint alone: 100 less four for each step of Lab that the two are apart, in a picture of 24 by 24 fields."""
    one, two = (cv2.cvtColor(cv2.resize(p[..., :3], (24, 24), interpolation=cv2.INTER_AREA).astype(np.float32) / 255, cv2.COLOR_RGB2Lab) for p in (right, made))
    return float(np.clip(100 - 4 * np.sqrt(((one - two) ** 2).sum(2)).mean(), 0, 100))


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
