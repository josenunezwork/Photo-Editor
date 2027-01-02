"""Whether the shadow of a thing stands beside its place, and whether ground that was lit had lain in one.

This only looks. What is dark beside a thing may be somebody's phone, so nothing that is seen here changes a pixel: it says what is there, and whoever marked the thing marks the shadow, too, or leaves it.

A spot near the thing is held against the ground far off on its own line, in four directions. What is darker than all of them is no board and no horizon, for those go on in
one. A shadow takes the same share of all three colors, lies along the foot of the thing and ends within its reach."""
import cv2
import numpy as np

from .check._pixels import strips
from .edges import kept

CELLS, ROOM, REACH, TURNS = 300, 1.15, 0.8, (0, 45, 90, 135)
"""The part around the thing is so many cells long and reaches so far past it, in lengths of the thing. A shadow reaches no farther than `REACH`."""
DARK, CLEAR_OF, ROUGHLY, EVEN = 0.05, 2.5, 3, 0.025
"""Missing light as a logarithm, from which on a spot is dark: so many times more than the ground varies on its surest line, and than its light varies over such a share of the thing's length."""
ALIKE, MORE, BLACK = 0.06, 0.3, 1.0
"""The losses of the three colors differ by no more than that and such a share of them. What has lost more than `BLACK` is a dark thing."""
SMALL, ALONG, THICK, LEAST = 24, 0.6, 0.02, 0.02
"""Of a thing under so many pixels nobody sees a shadow. It lies along so much of the thing's width; is so thick, in lengths of the thing; and has such a share of its area."""
LOSS, SHARE, DEEP = (0.1, 0.7), (0.04, 0.8), 0.18
"""What a shadow is on the whole: how much of its light is missing in the middle of it, its area beside that of the thing, and how dark its darkest quarter is at least. Fainter ones nobody sees."""
STAYS, MUCH = 0.3, 0.045
"""A piece of it was left where more than a third of its light is still missing, and over such a share of its place."""
GRID, PATCH, SPOTS = 150, 5, 4000
"""Ground is held against other ground in patches of cells, on a coarser grid."""
LIT, DARKER, LESS_UNLIKE = 0.2, 0.16, 0.92
"""Ground that lay in a soft shadow all round is lit over so much of a ring around the thing, hardly anywhere made darker, and so much less unlike other ground than before."""
HARD, HARDER, A_THING = 0.14, 4, 0.004
"""An edge is hard from such a step of its colors on, as a logarithm, and from so many times the usual step of the ground; what it closes off is a thing from such a share of the first thing's area on."""


def _part_around(mask):
    x, y, wide, high = cv2.boundingRect((mask > 0.15).astype(np.uint8))
    long = max(wide, high)
    if not long:
        return None
    room = int(long * ROOM) + 16
    return np.s_[max(0, y - room):y + high + room, max(0, x - room):x + wide + room], long


def _means(img, is_free, size):
    """The colors of what is free, in cells, what is not free counted as black. One color at a time: all of a large photo as floats is a gigabyte."""
    return np.dstack([cv2.resize((img[..., c] * is_free).astype(np.float32), size, interpolation=cv2.INTER_AREA) for c in range(3)])


def _in_cells(img, cover, by):
    """The logarithms of the colors in cells, and how much of each cell is free."""
    size = max(8, round(cover.shape[1] / by)), max(8, round(cover.shape[0] / by))
    free = cv2.resize((cover == 0).astype(np.float32), size, interpolation=cv2.INTER_AREA)
    return np.log(_means(img, cover == 0, size) / np.maximum(free, 1e-3)[..., None] + 4), free > 0.5


def _median(values):
    n = values.shape[0]
    ordered = np.sort(values, axis=0)
    mid = n >> 1
    return ordered[mid] if n & 1 else (ordered[mid - 1] + ordered[mid]) * np.float32(0.5)


def _on_lines(colors, is_free, far, near, turn):
    """What the far ground on both sides of the thing says of the colors on each line; 1 where both sides were seen, a half where one was; how much their light varies there."""
    high, wide = is_free.shape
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
            return np.ascontiguousarray(plane.swapaxes(0, 1)) if turn == 90 else plane.copy()
        home = turned
    free = is_free.astype(np.float32)
    share = turned(free)
    rows = np.where(share[..., None] > 0.6, turned(colors * free[..., None]) / np.maximum(share, 1e-6)[..., None], 0)
    lights = rows.mean(axis=-1)
    is_far, is_near = turned((is_free & far).astype(np.float32)) > 0.6, turned(near.astype(np.float32)) > 0.3
    says, seen, varies = np.zeros_like(rows), np.zeros(share.shape, np.float32), np.zeros(share.shape, np.float32)
    cols = rows.shape[1]
    x, most = np.arange(cols, dtype=np.float32)[:, None], max(8, int(0.3 * cols))
    active = np.flatnonzero(is_near.any(axis=1))
    if active.size:
        near_rows = is_near[active]
        starts = near_rows.argmax(axis=1)
        ends = cols - 1 - near_rows[:, ::-1].argmax(axis=1)
        for y, a0, a1 in zip(active.tolist(), starts.tolist(), ends.tolist()):
            far_row = is_far[y]
            sides = []
            for first, last in ((max(0, a0 - most), a0), (a1 + 1, min(cols, a1 + 1 + most))):
                if last - first < 5:
                    continue
                some = np.flatnonzero(far_row[first:last])
                if some.size >= 5:
                    idx = some + first
                    med_light = _median(lights[y, idx])
                    sides.append((float(idx.mean()), _median(rows[y, idx]), float(_median(np.abs(lights[y, idx] - med_light))) * 1.5))
            if len(sides) == 2:
                (x0, one, rough), (x1, other, rougher) = sides
                says[y] = one + (other - one) * np.clip((x - x0) / max(1.0, x1 - x0), 0, 1)
                seen[y], varies[y] = 1, max(rough, rougher)
            elif sides:
                says[y], seen[y], varies[y] = sides[0][1], 0.5, sides[0][2] + 0.02
    return home(says), home(seen), home(varies)


@kept
def _shadow_of(img, mask):
    """In cells: where the shadow lies, nowhere if there is none, and how much light is missing in each; then where that part begins, and pixels to a cell. None for so small a thing."""
    around = _part_around(mask)
    if not around or around[1] < SMALL:
        return None
    part, long = around
    cover = cv2.dilate((mask[part] > 0.02).astype(np.uint8), np.ones((3, 3), np.uint8), iterations=max(1, round(0.006 * long)))
    by = max(1.0, max(cover.shape) / CELLS)
    colors, is_free = _in_cells(img[part], cover, by)
    smooth = 0, 0, max(0.8, 0.01 * long / by)
    colors = cv2.GaussianBlur(colors * is_free[..., None], smooth[:2], smooth[2]) / np.maximum(cv2.GaussianBlur(is_free.astype(np.float32), smooth[:2], smooth[2]), 1e-3)[..., None]
    colors = np.where(is_free[..., None], colors, 0).astype(np.float32)
    away, reach = cv2.distanceTransform(is_free.astype(np.uint8), cv2.DIST_L2, 5), REACH * long / by
    near = is_free & (away <= reach)
    says, seen, varies = (np.stack(one) for one in zip(*(_on_lines(colors, is_free, away > reach, away <= reach, turn) for turn in TURNS)))
    # A line that ends at the rim of the photo saw one side alone: it counts where no other does.
    both = seen > 0.9
    counts = np.where(both.any(axis=0), both, seen > 0.4)
    lost = says - colors
    dark = lost.mean(axis=-1)
    least = np.where(counts, dark, np.inf).min(axis=0)
    least = np.where(np.isfinite(least) & near, least, 0)
    varies = np.where(counts, varies, np.inf)
    ys, xs = np.ogrid[:least.shape[0], :least.shape[1]]
    best = varies.argmin(axis=0)
    surest, light = lost[best, ys, xs], colors.mean(axis=-1)
    loss = surest.mean(axis=-1)
    is_shade = (np.ptp(surest, axis=-1) < ALIKE + MORE * np.maximum(loss, 0)) & (loss < BLACK)
    ground = is_free & ~near
    rough = float(np.median(np.abs(light - cv2.GaussianBlur(light, (0, 0), max(1.5, EVEN * long / by)))[ground])) if ground.any() else 0.0
    from_here = max(DARK, ROUGHLY * rough)
    is_dark = (least > from_here) & is_shade
    # It is no line: boards and joints are.
    thick = max(1, round(THICK * long / by))
    disc = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * thick + 1, 2 * thick + 1))
    solid = (cv2.morphologyEx((is_dark | ~is_free).astype(np.uint8), cv2.MORPH_OPEN, disc) > 0) & is_dark & (loss > CLEAR_OF * varies[best, ys, xs])
    own, rim = cover.sum() / by / by, near & (away <= 3 + thick)
    _, pieces = cv2.connectedComponents(solid.astype(np.uint8), connectivity=8)
    runs_on, found = np.unique(pieces[solid & (away > 0.93 * reach)]), np.zeros_like(solid)
    for one in np.unique(pieces[rim & solid & (least > 2 * from_here)]):
        on = pieces == one
        if np.count_nonzero(on & rim) >= ALONG * np.sqrt(own) * (1 + thick) and np.count_nonzero(on) >= LEAST * own and one not in runs_on:
            found |= on
    share = np.count_nonzero(found) / max(own, 1)
    if not SHARE[0] <= share <= SHARE[1] or not LOSS[0] <= np.median(loss[found]) <= LOSS[1] or np.percentile(least[found], 75) < DEEP:
        found[:] = False
    return found, least, (part[1].start, part[0].start), by


def beside(img, mask, before):
    """What of a thing that went from the photo `before` is still to be seen beside its place in `img`, and where: ('shadow', box) for its shadow, ('part', box) for a piece of what was dark around it, which the mask left out.
    That piece may be of its shadow or of the thing itself, as a hand: this cannot tell. None where nothing is left. A thing of another color that stands in the shadow is no part of the box."""
    now = _shadow_of(img, mask)
    if not now:
        return None
    stands, missing, (left, top), by = now
    what = 'shadow' if stands.any() else 'part'
    if what == 'part':
        was, lost, _, _ = _shadow_of(before, mask)
        stands = cv2.morphologyEx((was & (missing > np.maximum(DEEP / 2, STAYS * lost))).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0
        if not stands.any() or np.count_nonzero(stands) < MUCH * np.count_nonzero(was):
            return None
    x, y, wide, high = cv2.boundingRect(stands.astype(np.uint8))
    return what, (int(left + x * by), int(top + y * by), int(min(mask.shape[1], left + (x + wide) * by + 1)), int(min(mask.shape[0], top + (y + high) * by + 1)))


def _unlike(before, after, cover, changed):
    """How unlike other ground the changed ground was and is; None where too little is to be seen."""
    by = GRID / max(cover.shape)
    wide, high = size = max(8, round(cover.shape[1] * by)), max(8, round(cover.shape[0] * by))
    is_free, n = cover == 0, PATCH
    share = cv2.resize(is_free.astype(np.float32), size, interpolation=cv2.INTER_AREA)

    def cells(img):
        return (_means(img, is_free, size) / np.maximum(share, 1e-3)[..., None]).reshape(-1, 3)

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
    bases = rows(was, ground[::max(1, ground.size // SPOTS)])
    squares = (bases ** 2).sum(axis=1)

    def nearest(mine):
        return float(np.median(np.sqrt(np.maximum(((mine ** 2).sum(axis=1)[:, None] + squares - 2 * mine @ bases.T).min(axis=1), 0) / (n * n * 3))))
    ours = ours[::max(1, ours.size // 800)]
    return nearest(rows(was, ours)), nearest(rows(now, ours))


def things_beside(img, mask):
    """What stands near the thing and is closed off by a hard edge of its own from the ground farther off, as somebody's phone or cup: True for each of its pixels and a little around them."""
    out, around = np.zeros(mask.shape, bool), _part_around(mask)
    if not around:
        return out
    part, long = around
    cover = cv2.dilate((mask[part] > 0.02).astype(np.uint8), np.ones((3, 3), np.uint8), iterations=max(1, round(0.006 * long)))
    by = max(1.0, max(cover.shape) / CELLS)
    colors, is_free = _in_cells(img[part], cover, by)
    away = cv2.distanceTransform(is_free.astype(np.uint8), cv2.DIST_L2, 5)
    near = is_free & (away <= REACH * long / by)
    far = is_free & ~near
    if not far.any():
        return out
    edge = np.zeros(is_free.shape, np.float32)
    edge[:, 1:-1] = np.abs(colors[:, 2:] - colors[:, :-2]).max(axis=-1) * (is_free[:, 2:] & is_free[:, :-2])
    edge[1:-1] = np.maximum(edge[1:-1], np.abs(colors[2:] - colors[:-2]).max(axis=-1) * (is_free[2:] & is_free[:-2]))
    # Ground runs on out of the part; a thing that stands there does not.
    passes = is_free & (edge < max(HARD, HARDER * float(np.median(edge[far])))) & (away > 2)
    passes[[0, -1]], passes[:, [0, -1]] = is_free[[0, -1]], is_free[:, [0, -1]]
    _, grounds = cv2.connectedComponents(passes.astype(np.uint8), connectivity=4)
    runs_on = np.unique(np.concatenate([grounds[0], grounds[-1], grounds[:, 0], grounds[:, -1]]))
    closed = is_free & ~np.isin(grounds, runs_on[runs_on > 0])
    _, pieces, facts, _ = cv2.connectedComponentsWithStats(cv2.morphologyEx(closed.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)), connectivity=4)
    large = [one for one in range(1, len(facts)) if facts[one, cv2.CC_STAT_AREA] >= A_THING * cover.sum() / by / by]
    held = cv2.dilate(np.isin(pieces, large).astype(np.uint8), np.ones((5, 5), np.uint8))
    out[part] = cv2.resize(held, cover.shape[::-1], interpolation=cv2.INTER_NEAREST) > 0
    return out


def was_missing(img, lit, mask):
    """Whether ground beside the thing that was lit had lain in its soft shadow: it got lighter all round and looks more like other ground now."""
    around = _part_around(mask)
    if not around:
        return False
    part, _ = around
    held = mask[part] > 0.15
    away = cv2.distanceTransform((~held).astype(np.uint8), cv2.DIST_L1, 3)
    changed, ring, lighter, darker = away > 4, (away > 5) & (away <= 5 + np.sqrt(np.count_nonzero(held)) / 4), 0, 0
    for first, end in strips(len(away)):
        rows = np.s_[first:end]
        more = lit[part][rows, :, :3].astype(np.int16) - img[part][rows, :, :3]
        changed[rows] &= np.abs(more).max(axis=-1) > 1
        lighter += np.count_nonzero(ring[rows] & (more.min(axis=-1) >= 0) & (more.max(axis=-1) >= 2))
        darker += np.count_nonzero(changed[rows] & (more.sum(axis=-1) < -3))
    if not ring.any() or lighter < LIT * np.count_nonzero(ring) or darker > DARKER * np.count_nonzero(changed):
        return False
    says = _unlike(img[part], lit[part], (away <= 4).astype(np.uint8), changed)
    return says is not None and says[1] < LESS_UNLIKE * says[0]
