"""The shadow that a thing throws on the ground beside it: where it lies, what the ground looks like with its light back, and whether ground that was lit had lain in one.

A spot near the thing is held against the ground far off on its own line, in four directions. What is darker than all of them is no board and no horizon, for those go on in
one. What is found has to lie along the foot of the thing and to end within its reach, and with its light back it has to look more like other ground than before."""
from dataclasses import dataclass

import cv2
import numpy as np

CELLS, ROOM, REACH, TURNS = 300, 1.15, 0.8, (0, 45, 90, 135)
"""The part around the thing is so many cells long and reaches so far past it, in lengths of the thing. A shadow reaches no farther than `REACH`."""
DARK, OPEN = 0.05, 0.012
"""Missing light as a logarithm: from `DARK` on something is a shadow, and it goes out to where less than `OPEN` is missing."""
CLEAR_OF, ALONG, THICK, LEAST = 2.5, 0.3, 0.02, 0.02
"""It is so many times darker than the ground varies on its surest line; lies along so much of the thing's width; is so thick, in lengths of the thing; and has such a share of its area."""
ROUNDS, EVEN, GRAINS, ROUGHLY = 12, 0.025, 4, 3
"""So often the light is evened at each size, from the coarsest to the finest. A shadow is smooth over such a share of the thing's length, but for edges that stand out of the ground's own pattern so many times."""
GRID, PATCH, SPOTS = 150, 5, 4000
"""Ground is held against other ground in patches of cells, on a coarser grid."""
UNLIKE, MORE_LIKE, MUCH_MORE, AS_USUAL, PLAIN = 1.1, 0.88, 0.6, 1.12, 0.35
"""With its light back it is so much less unlike other ground than before, and no more than ground is by itself; where it was not even `UNLIKE` that before, `MUCH_MORE` is asked. `PLAIN`: nobody can doubt that it was a shadow."""
STAYS, MUCH = 0.5, 0.15
"""A shadow still stands where over such a share of its place more than half of the light is still missing."""
LIT, DARKER, LESS_UNLIKE = 0.2, 0.16, 0.92
"""Ground that lay in a soft shadow all round is lit over so much of a ring around the thing, and hardly anywhere made darker."""


@dataclass
class Shade:
    """`lit`: the photo with the light given back; `place`: where; `box`: that, left, top, right, bottom; `is_plain`: nobody can doubt it."""
    lit: np.ndarray
    place: np.ndarray
    box: tuple
    is_plain: bool


@dataclass
class _Dark:
    part: tuple
    cover: np.ndarray
    by: float
    long: float
    is_free: np.ndarray
    near: np.ndarray
    light: np.ndarray
    least: np.ndarray
    surest: np.ndarray
    found: np.ndarray
    rough: float
    even: float


def _part_around(mask):
    ys, xs = np.nonzero(mask > 0.15)
    if not ys.size:
        return None
    x0, y0, x1, y1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
    long = max(x1 - x0, y1 - y0)
    room = int(long * ROOM) + 16
    return np.s_[max(0, y0 - room):y1 + room, max(0, x0 - room):x1 + room], long


def _on_lines(light, is_free, far, near, turn):
    """What the far ground on both sides of the thing says of the light on each line; 1 where both sides were seen, a half where one was; how much it varies there."""
    high, wide = light.shape
    if turn in (45, 135):
        side = int(np.ceil(np.hypot(high, wide))) + 2
        there = cv2.getRotationMatrix2D(((wide - 1) / 2, (high - 1) / 2), turn, 1)
        there[:, 2] += [(side - wide) / 2, (side - high) / 2]
        back = cv2.invertAffineTransform(there)

        def turned(plane):
            return cv2.warpAffine(plane, there, (side, side))

        def home(plane):
            return cv2.warpAffine(plane, back, (wide, high))
    else:
        def turned(plane):
            return np.ascontiguousarray(plane.T) if turn == 90 else plane.copy()
        home = turned
    free = is_free.astype(np.float32)
    share = turned(free)
    rows = np.where(share > 0.6, turned(light * free) / np.maximum(share, 1e-6), 0)
    is_far, is_near = turned((is_free & far).astype(np.float32)) > 0.6, turned(near.astype(np.float32)) > 0.3
    says, seen, varies = np.zeros_like(rows), np.zeros_like(rows), np.zeros_like(rows)
    x, most = np.arange(rows.shape[1], dtype=np.float32), max(8, int(0.3 * rows.shape[1]))
    for y in np.flatnonzero(is_near.any(axis=1)):
        at = np.flatnonzero(is_near[y])
        sides = []
        for first, last in ((max(0, at[0] - most), at[0]), (at[-1] + 1, at[-1] + 1 + most)):
            some = np.flatnonzero(is_far[y, first:last]) + first
            if some.size >= 5:
                middle = np.median(rows[y, some])
                sides.append((some.mean(), middle, np.median(np.abs(rows[y, some] - middle)) * 1.5))
        if len(sides) == 2:
            (x0, one, rough), (x1, other, rougher) = sides
            says[y], seen[y], varies[y] = one + (other - one) * np.clip((x - x0) / max(1.0, x1 - x0), 0, 1), 1, max(rough, rougher)
        elif sides:
            says[y], seen[y], varies[y] = sides[0][1], 0.5, sides[0][2] + 0.02
    return home(says), home(seen), home(varies)


def _dark_beside(img, mask):
    """How much light is missing beside the thing, in cells, and which of them may be its shadow."""
    around = _part_around(mask)
    if not around:
        return None
    part, long = around
    cover = cv2.dilate((mask[part] > 0.02).astype(np.uint8), np.ones((3, 3), np.uint8), iterations=max(1, round(0.006 * long)))
    by = max(1.0, max(cover.shape) / CELLS)
    size = max(8, round(cover.shape[1] / by)), max(8, round(cover.shape[0] / by))
    free = cv2.resize(1 - cover.astype(np.float32), size, interpolation=cv2.INTER_AREA)
    color = cv2.resize(img[part][..., :3].astype(np.float32) * (1 - cover[..., None]), size, interpolation=cv2.INTER_AREA) / np.maximum(free, 1e-3)[..., None]
    is_free = free > 0.5
    smooth = 0, 0, max(0.8, 0.01 * long / by)
    light = cv2.GaussianBlur(np.log(color + 4).mean(axis=-1) * is_free, smooth[:2], smooth[2]) / np.maximum(cv2.GaussianBlur(is_free.astype(np.float32), smooth[:2], smooth[2]), 1e-3)
    light = np.where(is_free, light, 0).astype(np.float32)
    away = cv2.distanceTransform(is_free.astype(np.uint8), cv2.DIST_L2, 5)
    reach = REACH * long / by
    near = is_free & (away <= reach)
    says, seen, varies = (np.stack(one) for one in zip(*(_on_lines(light, is_free, away > reach, away <= reach, turn) for turn in TURNS)))
    # A line that ends at the rim of the photo saw one side alone: it counts where no other does.
    both = seen > 0.9
    counts = np.where(both.any(axis=0), both, seen > 0.4)
    dark = says - light
    least = np.where(counts, dark, np.inf).min(axis=0)
    least = np.where(np.isfinite(least) & near, least, 0)
    varies = np.where(counts, varies, np.inf)
    ys, xs = np.ogrid[:light.shape[0], :light.shape[1]]
    best = varies.argmin(axis=0)
    weight = np.where(counts, 1 / (varies + 0.01) ** 2, 0)
    surest = np.clip(np.where(near, (dark * weight).sum(axis=0) / np.maximum(weight.sum(axis=0), 1e-9), 0), least, least * 1.25 + 0.02)
    stands_out = dark[best, ys, xs] > CLEAR_OF * varies[best, ys, xs]
    even, ground = max(1.5, EVEN * long / by), is_free & ~near
    rough = float(np.median(np.abs(light - cv2.GaussianBlur(light, (0, 0), even))[ground])) if ground.any() else 0.0
    dark_from = max(DARK, ROUGHLY * rough)
    # A shadow is no line: boards and joints are.
    thick = max(1, round(THICK * long / by))
    disc = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * thick + 1, 2 * thick + 1))
    is_dark = (least > dark_from) & stands_out
    solid = (cv2.morphologyEx((is_dark | ~is_free).astype(np.uint8), cv2.MORPH_OPEN, disc) > 0) & is_dark
    own, rim = cover.sum() / by / by, near & (away <= 3 + thick)
    _, pieces = cv2.connectedComponents(solid.astype(np.uint8), connectivity=8)
    _, loose = cv2.connectedComponents((least > dark_from).astype(np.uint8), connectivity=8)
    out_of_sight = set(np.unique(loose[near & (away > 0.93 * reach) & (least > dark_from)]))
    found = np.zeros_like(solid)
    for one in np.unique(pieces[rim & solid & (least > 2 * dark_from)]):
        on = pieces == one
        if np.count_nonzero(on & rim) >= ALONG * np.sqrt(own) * (1 + thick) and np.count_nonzero(on) >= LEAST * own and not out_of_sight & set(np.unique(loose[on])):
            found |= on
    return _Dark(part, cover, by, long, is_free, near, light, least, surest, found, rough, even)


def _unlike(before, after, cover, changed):
    """How unlike other ground the changed ground was and is, and how unlike other ground any ground is; None where too little is to be seen."""
    by = GRID / max(cover.shape)
    wide, high = size = max(8, round(cover.shape[1] * by)), max(8, round(cover.shape[0] * by))
    is_free, n = cover == 0, PATCH
    share = cv2.resize(is_free.astype(np.float32), size, interpolation=cv2.INTER_AREA)

    def cells(img):
        return (cv2.resize(img[..., :3].astype(np.float32) * is_free[..., None], size, interpolation=cv2.INTER_AREA) / np.maximum(share, 1e-3)[..., None]).reshape(-1, 3)

    def over_patches(plane):
        out = np.zeros((high, wide), np.float32)
        out[:high - n + 1, :wide - n + 1] = cv2.boxFilter(plane.astype(np.float32), -1, (n, n), anchor=(0, 0), borderType=cv2.BORDER_CONSTANT)[:high - n + 1, :wide - n + 1]
        return out
    is_whole, inside = over_patches(share > 0.5) > 1 - 1e-3, over_patches(cv2.resize(changed.astype(np.float32), size, interpolation=cv2.INTER_AREA))
    ground, ours = np.flatnonzero(is_whole & (inside < 0.02)), np.flatnonzero(is_whole & (inside > 0.5))
    if ground.size < 40 or ours.size < 6:
        return None
    was, now = cells(before), cells(after)
    spread = (np.arange(n)[:, None] * wide + np.arange(n)).ravel()

    def rows(of, at):
        return of[at[:, None] + spread].reshape(at.size, -1)
    some = ground[::max(1, ground.size // SPOTS)]
    bases = rows(was, some)
    squares = (bases ** 2).sum(axis=1)

    def nearest(mine, on=slice(None)):
        return np.sqrt(np.maximum(((mine ** 2).sum(axis=1)[:, None] + squares[on] - 2 * mine @ bases[on].T).min(axis=1), 0) / (n * n * 3))
    ours = ours[::max(1, ours.size // 800)]
    usual = []
    for spot in ground[::max(1, ground.size // 100)]:
        elsewhere = (np.abs(some // wide - spot // wide) > 2 * n) | (np.abs(some % wide - spot % wide) > 2 * n)
        if np.count_nonzero(elsewhere) > 20:
            usual.append(nearest(rows(was, np.array([spot])), elsewhere)[0])
    return float(np.median(nearest(rows(was, ours)))), float(np.median(nearest(rows(now, ours)))), float(np.median(usual)) if usual else 0.0


def _run_through(light, is_known):
    """The light as it runs through from rim to rim, with no step at either."""
    levels, one, known = [], np.where(is_known, light, 0).astype(np.float32), is_known.astype(np.float32)
    while min(one.shape) > 3:
        levels.append((one, known))
        size = (one.shape[1] + 1) // 2, (one.shape[0] + 1) // 2
        share = cv2.resize(known, size, interpolation=cv2.INTER_AREA)
        one, known = np.where(share > 0, cv2.resize(one * known, size, interpolation=cv2.INTER_AREA) / np.maximum(share, 1e-6), 0), (share > 0).astype(np.float32)
    out = np.where(known > 0, one, one[known > 0].mean() if known.any() else 0)
    for one, known in reversed(levels):
        out = np.where(known > 0, one, cv2.resize(out, one.shape[::-1], interpolation=cv2.INTER_LINEAR))
        for _ in range(ROUNDS):
            out = np.where(known > 0, one, cv2.blur(out, (3, 3), borderType=cv2.BORDER_REPLICATE))
    return out


def _lit_by(colors, much):
    """Those colors with so much light more, as a logarithm; where it is none they stay as they are."""
    out, on = colors.copy(), much > 0
    out[on] = np.clip(np.rint((colors[on].astype(np.float32) + 4) * np.exp(much[on])[:, None] - 4), 0, 255)
    return out


def find(img, mask):
    """The shadow of what the mask holds, as a Shade, or None where there is none that proves itself."""
    seen = _dark_beside(img, mask)
    if not seen or not seen.found.any():
        return None
    # Out to where nothing is missing any more, or its rim would stay; on rough ground, to where no more is missing than it varies by itself.
    least = max(OPEN, seen.rough)
    _, pieces = cv2.connectedComponents((seen.near & (seen.least > least)).astype(np.uint8), connectivity=8)
    beside = cv2.distanceTransform(1 - seen.found.astype(np.uint8), cv2.DIST_L2, 5) < max(3, 0.12 * seen.long / seen.by)
    weight = np.clip((seen.least - least) / 0.045, 0, 1)
    weight = weight * weight * (3 - 2 * weight) * (np.isin(pieces, np.unique(pieces[seen.found])) & beside)
    was, best = img[seen.part], None
    small, covered = cv2.resize(was[..., :3], seen.is_free.shape[::-1], interpolation=cv2.INTER_AREA), (~seen.is_free).astype(np.uint8)
    share = cv2.GaussianBlur(seen.is_free.astype(np.float32), (0, 0), 2)
    place = cv2.dilate((weight > 0).astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    through = _run_through(seen.light, seen.is_free & ~place) - seen.light
    # What all lines agree on, what the surest of them say, and the light that runs through from rim to rim, as on a wall: that with which the ground looks more like ground.
    for dark in (seen.least * weight, seen.surest * weight, through * place):
        # Only what is smooth about it was the shadow; the rest is the ground's own pattern and has to stay.
        much = cv2.bilateralFilter(np.where(seen.is_free, np.clip(dark, 0, None), 0).astype(np.float32), -1, max(0.03, GRAINS * seen.rough), seen.even)
        says = _unlike(small, _lit_by(small, much), covered, much > 0.02)
        if says and (best is None or says[1] < best[0][1]):
            best = says, much
    if best is None:
        return None
    (before, after, usual), much = best
    if after >= (MORE_LIKE if before >= UNLIKE * usual else MUCH_MORE) * before or after >= AS_USUAL * max(usual, 0.6):
        return None
    # Under the rim of the thing it goes on as beside it.
    much = np.where(seen.is_free, much, np.where(share > 0.02, cv2.GaussianBlur(much, (0, 0), 2) / np.maximum(share, 1e-3), 0)).astype(np.float32)
    much = cv2.resize(much, was.shape[1::-1], interpolation=cv2.INTER_CUBIC)
    much[(much < 0.004) | (seen.cover > 0)] = 0
    out, place = img.copy(), np.zeros(mask.shape, bool)
    out[seen.part][..., :3], place[seen.part] = _lit_by(was[..., :3], much), much > 0
    x, y, wide, high = cv2.boundingRect(place.astype(np.uint8))
    return Shade(out, place, (x, y, x + wide, y + high), after < PLAIN * before)


def still_in(shade, img, out, filled):
    """Where that shadow of the photo still stands in what was made of it, left, top, right, bottom, or None. What was filled is not looked at."""
    left, top, right, bottom = shade.box
    part, by = np.s_[top:bottom, left:right], max(1.0, max(right - left, bottom - top) / CELLS)
    size = max(1, round((right - left) / by)), max(1, round((bottom - top) / by))
    was, now, lit = (cv2.GaussianBlur(np.log(cv2.resize(one[part][..., :3], size, interpolation=cv2.INTER_AREA).astype(np.float32) + 4).mean(axis=-1), (0, 0), 1.5) for one in (img, out, shade.lit))
    on = (cv2.resize((shade.place[part] & (filled[part] == 0)).astype(np.float32), size, interpolation=cv2.INTER_AREA) > 0.5) & (lit - was > OPEN)
    dark = on & (lit - now > STAYS * (lit - was))
    if not on.any() or np.count_nonzero(dark) < MUCH * np.count_nonzero(on):
        return None
    x, y, wide, high = cv2.boundingRect(dark.astype(np.uint8))
    return int(left + x * by), int(top + y * by), int(left + (x + wide) * by) + 1, int(top + (y + high) * by) + 1


def was_missing(img, lit, mask):
    """Whether ground beside the thing that was lit had lain in its shadow: it got lighter all round, and looks more like other ground now."""
    around = _part_around(mask)
    if not around:
        return False
    part, _ = around
    held = mask[part] > 0.15
    away = cv2.distanceTransform((~held).astype(np.uint8), cv2.DIST_L1, 3)
    more = lit[part][..., :3].astype(np.int16) - img[part][..., :3]
    changed = (np.abs(more).max(axis=-1) > 1) & (away > 4)
    ring = (away > 5) & (away <= 5 + np.sqrt(np.count_nonzero(held)) / 4)
    if not ring.any() or np.count_nonzero(ring & (more.min(axis=-1) >= 0) & (more.max(axis=-1) >= 2)) < LIT * np.count_nonzero(ring):
        return False
    if np.count_nonzero(changed & (more.sum(axis=-1) < -3)) > DARKER * np.count_nonzero(changed):
        return False
    says = _unlike(img[part], lit[part], (away <= 4).astype(np.uint8), changed)
    return says is not None and says[1] < LESS_UNLIKE * says[0]
