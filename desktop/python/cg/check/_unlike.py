"""What a filled place shows and the ground near it shows nowhere: an edge along its rim, a straight one right through it, an even field, marks across its grain, a soft cloud in a calm part.
Each is read in the same way on the bare ground, with the same line or shape laid there at random many times over. What the ground has anywhere itself is no fault."""
import cv2
import numpy as np

from ._pixels import box_of

PAIRS = np.array([[0, 0, 0, 0, -2, -2, 2, 2, 0, 0, 0, 0], [-1, -1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, -1, -1, 0, 0, 1, 1]], np.float32) / 4
"""How far two pixels lie from the two before them, and by how much the light runs on over as far on the one side and on the other. What both sides have of that is a slope and no step; a line on one side alone is neither."""
PIECE, SEEN, LEAST = 5, 0.6, 3
"""A line is read in pieces of so many pixels, each evened; a piece counts where such a share of it is seen, and a line where such a share of its pieces is. A step below `LEAST` of 255 is no edge on any ground."""
TRIES, NEAR, ENOUGH, FEWEST, ON_GROUND, WIDER = 1000, 60, 60, 30, 0.9, (1, 2, 4)
"""The same line is laid at so many places, half as far again as it is long, `NEAR` pixels at the least. It counts where such a share of it lies on bare ground, and is laid farther out where fewer than `ENOUGH` do. With less than `FEWEST` nothing is said."""
ALONG, LONG, LONGER, FLAWED, HOP = 0.12, (30, 120), 160, 0.35, 4
"""The rim is looked at in such shares of its length, of 30 to 120 pixels, and where it is longer than that in longer ones, too: a window every `HOP` pixels. Of its pieces such a share may have less."""
BESIDE, FAINT = (*range(-16, -3, 2), *range(5, 18, 2)), 1.2
"""The same window so many pixels farther in and farther out has hardly a step where the rim itself is what shows. Nobody sees less than `FAINT` of 255 there."""
OUTSIDE, ALIKE = 6, 20
"""An arc in the sky is held against the sky and not against the mountain: a line on the ground counts where the color so far to one side of it is no more than that from the color outside of the rim."""
STANDS_OUT, SHARPER, SHARP, ONE, PLAINEST = 2, 1.3, 4, 12, 2.0
"""The rim shows where it has so many times the step of the lines beside it, so many times that of any like it on the same ground, and both together come to `SHARP`. At `ONE` that counts as much as any other fault, and up to twice as much where it is plainer."""
SOFT, SOFTLY = 4, 10
"""A rim that was laid softly takes 16 pixels for its step, and none of them shows one. On a copy so many times smaller that is an edge like any other; there it is told from so much on, for what is not sharp is often the ground's own."""
THROUGH, PARTS, STRAIGHT, GAPS = 0.5, 12, 7, 0.25
"""A row or column of the place from rim to rim, at least so long beside all of it, in so many parts. All but such a share of them have to have one step in common, and so many times that of any like it on the ground: a pole, a shelf or a far shore may well have lain there."""
BENT, ASIDE, GOES_ON, LOOKS, MOST = (-0.24, -0.12, 0, 0.12, 0.24), 3, (0.5, 0.4), 5, 30
"""An edge may go on beyond its end bent by so much, or up to `ASIDE` pixels beside itself. One that has such a share of its step there is an edge of the ground: the first for the rim, the other for one through the place. Of each outline so many are looked at, and `MOST` in all."""
BLOCK, SQUARE, EVEN, MOSTLY, WEAK, ROOM = 4, 6, 1.5, 0.75, 1.0, 0.7
"""Pattern is how far the blocks of 4 pixels in a square of 6 by 6 lie from one even slope. A place is an even field where the ground has so many times its pattern wherever its shape is laid; `MOSTLY`: most of its squares have no more.
Nobody misses less than `WEAK` of 255. The shape may hang over the ground by 1 - `ROOM`."""
FLECK, POINTS, SIZES, TOPS, MARKED, STEADY, UNSEEN = 2000, 600, (1, 2, 4), (0.9, 0.98), 1.4, 1.25, 0.6
"""Marks are looked for in places of so many pixels and more, at so many of these: the steps on copies so many times smaller, in four directions, where a tenth and where a fiftieth of them has more.
They show where that is `MARKED` times the most that the shape has anywhere on the ground, if the ground has much the same everywhere, as wood, cloth or ribs: its most no more than `STEADY` times its middle.
Who has a thing and its rim beside the place cannot say what does not belong there. Nobody sees less than `UNSEEN` of 255."""
CELLS, CALM, END, AGREE, PART, ALL, MUCH, OFF, FARTHER, FEW_LAID = 56, 2.2, 3, 16, 0.15, 0.9, 0.9, 8, 1.5, 4
"""A calm ground, as a sky or a wall, goes over from the one end of a row or a column of the place into the other. The place is read in so many cells at most; one is calm with less grain than `CALM` of 255, and an end is the mean of `END` cells beyond the rim.
Ends farther apart than `AGREE` are no one ground. How far a place is from that says the cell that `MUCH` of those which can be read are nearer than, where at least `PART` of all can.
A cloud lies in the place where that is more than `OFF`, for hardly anybody sees less, and so many times farther than the same shape is anywhere near by, laid at `FEW_LAID` places or more.
Where no less than `ALL` of it can be read and no cell is farther off than `OFF`, the place is as clear as its ground."""
DIRECTIONS = np.array([[1, 0, 0], [0.5, 1, 0.5], [0, 0, 1], [0.5, -1, 0.5]], np.float32)
"""The steps across and down, each squared, and their product in the middle: what of them goes across, down, and the two ways aslant."""


def _read(steps, seen, long, flawed, in_common=False):
    """What all but the share `flawed` of the pieces of a line have of a step: whichever way, or of the one that they have in common. 0 where too little of it is seen. Any number of lines at once; the last axes are its points and the colors."""
    many = steps.shape[-2] // long
    shape = (*steps.shape[:-2], many, long)
    seen = seen[..., :many * long].reshape(shape)
    much = seen.sum(axis=-1)
    mean = (steps[..., :many * long, :].reshape(*shape, 3) * seen[..., None]).sum(axis=-2) / np.maximum(much, 1)[..., None]
    ok = much >= SEEN * long
    if in_common:
        whole = (mean * ok[..., None]).sum(axis=-2)
        size = (mean @ (whole / np.maximum(np.linalg.norm(whole, axis=-1), 1e-6)[..., None])[..., None])[..., 0]
    else:
        size = np.linalg.norm(mean, axis=-1)
    count = ok.sum(axis=-1)
    at = np.rint(flawed * np.maximum(count - 1, 0)).astype(int)
    low = np.take_along_axis(np.sort(np.where(ok, size, np.inf), axis=-1), at[..., None], axis=-1)[..., 0]
    return np.where(count >= SEEN * many, low, 0) / np.sqrt(3)


def _steps(light, shape, anchor):
    step, one, other = (cv2.filter2D(light, -1, taps.reshape(shape), anchor=anchor, borderType=cv2.BORDER_REPLICATE) for taps in PAIRS)
    return step - np.where(one * other > 0, np.copysign(np.minimum(np.abs(one), np.abs(other)), one), 0)


class _Ground:
    """How a picture steps from pixel to pixel, and where its bare ground is. A line goes between the pixels, with the way across it at each of its points."""

    def __init__(self, img, rim):
        light, self.high, self.wide = img[..., :3].astype(np.float32), *rim.shape
        self.soft = cv2.blur(light, (OUTSIDE + 1, OUTSIDE + 1))
        self.across, self.down = (_steps(light, shape, anchor) for shape, anchor in (((1, 12), (6, 0)), ((12, 1), (0, 6))))
        self.rim, self.is_bare = rim, cv2.dilate(rim, np.ones((13, 13), np.uint8)) == 0
        self.dice = np.random.default_rng(7)

    def at(self, plane, points, room=0):
        """What that plane has at those points, False outside of it."""
        x, y = np.rint(points[..., 0]).astype(int), np.rint(points[..., 1]).astype(int)
        ok = (x >= room) & (y >= room) & (x < self.wide - room) & (y < self.high - room)
        return ok & (plane[y.clip(0, self.high - 1), x.clip(0, self.wide - 1)] > 0)

    def steps(self, line, out):
        x, y = np.rint(line[..., 0] + 0.5).astype(int), np.rint(line[..., 1] + 0.5).astype(int)
        ok = (x >= 2) & (y >= 2) & (x < self.wide - 1) & (y < self.high - 1)
        x, y = x.clip(0, self.wide - 1), y.clip(0, self.high - 1)
        return out[..., :1] * self.across[y, x] + out[..., 1:] * self.down[y, x], ok

    def color(self, line, out):
        """The mean color of the ground a little to that side of a line, for any number of lines at once."""
        x, y = (np.rint(line[..., axis] + out[..., axis] * OUTSIDE).astype(int) for axis in (0, 1))
        ok = (x >= 0) & (y >= 0) & (x < self.wide) & (y < self.high)
        x, y = x.clip(0, self.wide - 1), y.clip(0, self.high - 1)
        ok &= self.rim[y, x] == 0
        return (self.soft[y, x] * ok[..., None]).sum(axis=-2) / np.maximum(ok.sum(axis=-1), 1)[..., None]

    def elsewhere(self, line, out, way, *how, color=None):
        """The most that the same line has anywhere on the bare ground near by: along its own way, where a joint or a shore would go on, and all around. With a color: where the ground has that on one side of it.
        None where too little of that is to be had."""
        most, turned = 0.0, np.array([way, (-way[1], way[0])])
        for is_along in (True, False):
            count = 0
            for wider in WIDER:
                by, far = self.dice.uniform(-1, 1, (TRIES, 1, 2)), max(NEAR, 1.5 * len(line)) * wider
                laid = line + (by * (far, ASIDE) @ turned if is_along else by * far)
                is_bare = self.at(self.is_bare, laid, 6)
                on = is_bare.mean(axis=1) >= ON_GROUND
                if color is not None and on.any():
                    off = np.minimum(*(np.linalg.norm(self.color(laid[on], side) - color, axis=-1) for side in (out, -out)))
                    on[on] = off < ALIKE
                if on.any():
                    steps, ok = self.steps(laid[on], out)
                    most, count = max(most, float(_read(steps, ok & is_bare[on], *how).max())), count + int(on.sum())
                if count >= ENOUGH:
                    break
        return most if count >= FEWEST else None

    def beyond(self, line, out, way, step, many, long, fewest=1):
        """The most that a line has of its step in so many pieces right beyond its ends, or in as many as there is bare ground for. None where it is not enough for the fewest."""
        far, most, aside = np.arange(2, 2 + max(NEAR, 4 * many * long))[:, None], None, np.array([-way[1], way[0]])
        # Across the line and as the step was read, whichever hand that is.
        aside = aside if aside @ out > 0 else -aside
        size = max(float(np.linalg.norm(step)), 1e-6)
        for end, ahead in (line[-1], way), (line[0], -way):
            for bent in BENT:
                for off in range(-ASIDE, ASIDE + 1):
                    there = end + (ahead + aside * bent) * far + aside * off
                    steps, ok = self.steps(there, aside)
                    steps = steps[ok & self.at(self.is_bare, there)][:many * long]
                    some = len(steps) // long
                    if some >= fewest:
                        share = np.sort(steps[:some * long].reshape(some, long, 3).mean(axis=1) @ step) / size
                        most = max(most or 0.0, float(share[round(GAPS * (some - 1))]) / np.sqrt(3))
        return most


def _outlines(rim):
    """The outline of each part, evened, with the way out at each point."""
    for one in cv2.findContours(rim, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0]:
        if len(one) >= LONG[0]:
            line = cv2.blur(np.concatenate([one[-3:], one, one[:3]])[:, 0].astype(np.float32), (1, 7))[3:-3].astype(np.float64)
            along = np.roll(line, -2, axis=0) - np.roll(line, 2, axis=0)
            # Outlines run so that the place lies always at the same hand.
            yield line, np.stack([-along[:, 1], along[:, 0]], axis=1) / np.maximum(np.hypot(*along.T), 1e-6)[:, None]


def _along(ground):
    """The edge along the rim that shows most: how much, from `SHARP` on, and its box."""
    found, best = [], (0.0, None)
    for line, out in _outlines(ground.rim):
        # Where two parts of the place lie side by side, or a tip of it, no ground is met.
        is_open = ~ground.at(ground.rim, line + 6 * out) & ground.at(ground.rim, line - 5 * out)
        sides, beside = [ground.steps(line + out * off, out) for off in (-0.5, 0.5, 1.5)], []
        for off in BESIDE:
            there = line + out * (off + 0.5)
            steps, ok = ground.steps(there, out)
            beside.append((steps, ok & (ground.at(ground.rim, there) == (off < 0))))
        for size in (int(np.clip(ALONG * len(line), *LONG)) // PIECE * PIECE, LONGER):
            if len(line) >= 1.2 * size:
                found += _windows(line, out, size, [(steps, ok & is_open) for steps, ok in sides], beside)
    for near, line, out, steps, own in sorted(found, key=lambda one: -one[0])[:MOST]:
        sharper = _sharper(ground, line, out, steps, own)
        if sharper > SHARPER:
            best = max(best, (near * sharper, _around(line)), key=lambda one: one[0])
    return best


def _windows(line, out, size, sides, beside):
    """Of the windows of that size on one outline the few that stand out most from the lines beside them: by how much, where they lie, and their steps."""
    first, some = np.arange(0, len(line), HOP), []
    windows = (first[:, None] + np.arange(size)) % len(line)
    much, most = (np.stack([_read(steps[windows], ok[windows], PIECE, FLAWED) for steps, ok in lines]) for lines in (sides, beside))
    own = much.max(axis=0)
    stands_out = own / np.maximum(FAINT, most.max(axis=0))
    for _ in range(LOOKS):
        n = int(stands_out.argmax())
        near, at = float(stands_out[n]), windows[n]
        if near <= STANDS_OUT:
            break
        away = np.abs(first - first[n])
        stands_out[np.minimum(away, len(line) - away) <= size // 2] = 0
        steps, ok = sides[int(much[:, n].argmax())]
        some.append((near, line[at], out[at], steps[at] * ok[at][:, None], own[n]))
    return some


def _sharper(ground, line, out, steps, own):
    """How many times the step of any like it on the same ground that stretch of the rim has; 0 where it goes on beyond it, or where nothing can be said."""
    pieces = steps.reshape(-1, PIECE, 3).mean(axis=1)
    has = np.repeat(np.linalg.norm(pieces, axis=-1) / np.sqrt(3) >= own / 2, PIECE)
    its, middle = line[has], line[has].mean(axis=0)
    # The rim may leave a joint of the ground that it runs along: the way is that of the joint.
    way = np.linalg.svd(its - middle, full_matrices=False)[2][0]
    way = way if way @ (line[-1] - line[0]) >= 0 else -way
    along, off = (its - middle) @ way, (its - middle) @ (-way[1], way[0])
    aside = out[has].mean(axis=0)
    ends = middle + aside / 2 + way * np.array([[along.min()], [along.max()]])
    beyond = ground.beyond(ends, aside, way, steps[has].mean(axis=0), max(4, len(line) // 2 // PIECE), PIECE) or 0
    far = ground.elsewhere(line + out / 2, out, way, PIECE, FLAWED, color=ground.color(line, out)) if beyond < GOES_ON[0] * own else None
    return 0.0 if far is None else float(own / max(FAINT, far, beyond))


def _through(ground):
    """The sharpest straight edge through the place from rim to rim, as `_along`."""
    best = 0.0, None
    for plane, rim, is_row in (ground.down, ground.rim, True), (ground.across.transpose(1, 0, 2), np.ascontiguousarray(ground.rim.T), False):
        sums = np.concatenate([np.zeros((len(rim), 1, 3)), np.cumsum(plane, axis=1, dtype=np.float64)], axis=1)
        _, parts, facts, _ = cv2.connectedComponentsWithStats(rim, connectivity=8)
        for part in range(1, len(facts)):
            _, top, wide, high, _ = facts[part]
            is_on = parts[top:top + high] == part
            first, last = is_on.argmax(axis=1), is_on.shape[1] - is_on[:, ::-1].argmax(axis=1)
            rows = np.flatnonzero(last - first >= max(LONG[0], THROUGH * wide))
            cut = first[rows, None] + (last - first)[rows, None] * np.arange(PARTS + 1) // PARTS
            mean = np.diff(sums[top + rows[:, None], cut], axis=1) / np.diff(cut)[..., None]
            much = _read(mean, np.ones(mean.shape[:2], bool), 1, GAPS, True)
            for _ in range(LOOKS if much.size else 0):
                n = int(much.argmax())
                own, a, b = float(much[n]), cut[n, 0], cut[n, -1]
                if own <= STRAIGHT * LEAST:
                    break
                much[max(0, n - 6):n + 7] = 0
                line, out = np.stack([np.arange(a, b), np.full(b - a, top + rows[n] - 0.5)], axis=1), np.array([0.0, 1.0])
                if not is_row:
                    line, out = line[:, ::-1], out[::-1]
                beyond = ground.beyond(line, out, out[::-1], mean[n].mean(axis=0), 4, (b - a) // PARTS, fewest=4)
                most = ground.elsewhere(line, out, out[::-1], (b - a) // PARTS, GAPS, True) if beyond is not None and beyond < GOES_ON[1] * own else None
                if most is not None:
                    best = max(best, (own / max(LEAST, most), _around(line)), key=lambda one: one[0])
    return best


def _around(line):
    """The box of a line."""
    (x0, y0), (x1, y1) = np.floor(line.min(axis=0)).astype(int), np.ceil(line.max(axis=0)).astype(int)
    return int(x0), int(y0), int(x1) + 1, int(y1) + 1


def _smaller(img, rim):
    size = tuple(max(1, round(side / SOFT)) for side in rim.shape[::-1])
    img, share = (cv2.resize(one, size, interpolation=cv2.INTER_AREA) for one in (img, rim.astype(np.float32)))
    return _Ground(img, (share >= 0.5).astype(np.uint8))


def edges(img, rim):
    """What the filled place shows and the ground near it has nowhere: an edge along its rim, as how strong it is, up to 2, and its box; and the box of a straight one through it. None for each that is not there."""
    ground = _Ground(img, rim)
    (along, one), (softly, wide), (through, other) = _along(ground), _along(_smaller(img, rim)), _through(ground)
    if softly > max(SOFTLY, along):
        along, one = softly, tuple(SOFT * side for side in wide)
    return (min(PLAINEST, along / ONE), one) if along > SHARP else None, other if through > STRAIGHT else None


def _in_blocks(plane):
    high, wide = (side // BLOCK for side in plane.shape)
    return plane[:high * BLOCK, :wide * BLOCK].reshape(high, BLOCK, wide, BLOCK)


def _pattern(light):
    """How far the blocks of each square lie from one even slope, by its first block."""
    blocks, way, ones = _in_blocks(light).mean(axis=(1, 3), dtype=np.float64), np.arange(SQUARE) - (SQUARE - 1) / 2, np.ones(SQUARE)

    def over(values, across, down):
        return cv2.sepFilter2D(values, cv2.CV_64F, across, down, anchor=(0, 0), borderType=cv2.BORDER_REPLICATE) / SQUARE ** 2
    slope = (over(blocks, way, ones) ** 2 + over(blocks, ones, way) ** 2) / (way ** 2).mean()
    return np.sqrt(np.maximum(over(blocks * blocks, ones, ones) - over(blocks, ones, ones) ** 2 - slope, 0))


def _laid(y, x, is_bare, far, dice):
    """Those points laid elsewhere, at random and wherever enough of them fall on bare ground, and which of them do: the rows, the columns and that. So far away, and farther out where that is too seldom."""
    count, (high, wide) = 0, is_bare.shape
    for wider in WIDER:
        down, across = dice.integers(-int(far * wider), int(far * wider) + 1, (2, TRIES, 1))
        v, u = y + down, x + across
        ok = (v >= 0) & (u >= 0) & (v < high) & (u < wide)
        ok[ok] = is_bare[v[ok], u[ok]]
        on = ok.mean(axis=1) >= ROOM
        count += np.count_nonzero(on)
        if on.any():
            yield v[on].clip(0, high - 1), u[on].clip(0, wide - 1), ok[on]
        if count >= ENOUGH:
            return


def even_field(img, rim):
    """The box of a filled place that is a more even field than its shape has anywhere on the ground near by; None where there is none, or nothing to hold it against."""
    if min(rim.shape) < SQUARE * BLOCK:
        return None
    pattern = _pattern(img[..., :3].mean(axis=-1, dtype=np.float32))

    def whole(is_on):
        """The squares that lie in it with every block."""
        return cv2.erode(_in_blocks(is_on.astype(np.uint8)).min(axis=(1, 3)), np.ones((SQUARE, SQUARE), np.uint8), anchor=(0, 0), borderType=cv2.BORDER_CONSTANT, borderValue=0) > 0
    inside = whole(cv2.erode(rim, np.ones((5, 5), np.uint8)))
    is_bare, (high, wide), dice = whole(cv2.dilate(rim, np.ones((9, 9), np.uint8)) == 0), pattern.shape, np.random.default_rng(7)
    _, parts, facts, _ = cv2.connectedComponentsWithStats(rim, connectivity=8)
    for part in np.argsort(-facts[1:, cv2.CC_STAT_AREA], kind='stable')[:LOOKS] + 1:
        y, x = np.nonzero(inside & (parts[:high * BLOCK:BLOCK, :wide * BLOCK:BLOCK] == part))
        if len(y) < 4:
            continue
        some = np.linspace(0, len(y) - 1, min(len(y), 300)).astype(int)
        y, x, found = y[some], x[some], np.zeros(0)
        own = max(WEAK, float(np.quantile(pattern[y, x], MOSTLY)))
        for v, u, ok in _laid(y, x, is_bare, max(NEAR, 1.5 * max(facts[part, 2:4])) / BLOCK, dice):
            found = np.concatenate([found, np.nanquantile(np.where(ok, pattern[v, u], np.nan), MOSTLY, axis=1)])
        if len(found) >= FEWEST and found.min() > EVEN * own:
            return box_of(parts == part)
    return None


def _tops(steps, ok):
    """What the strongest tenth and the strongest fiftieth of the points have at least, of those that count, in each row of them."""
    line = np.sort(np.where(ok, steps, -1), axis=-1)
    last, many = steps.shape[-1] - 1, np.count_nonzero(ok, axis=-1)
    at = last - np.rint((1 - np.array(TOPS)) * (many[..., None] - 1)).astype(int)
    return np.sqrt(np.take_along_axis(line, at, axis=-1))


def marks(img, rim):
    """The box of what runs through a filled place and through no ground near by: marks across the grain of wood, a weave drawn another way, the ends of a joint that breaks off. None where there is none, or nothing to hold it against."""
    y, x = np.nonzero(cv2.erode(rim, np.ones((7, 7), np.uint8)))
    if np.count_nonzero(rim) < FLECK or len(y) < POINTS:
        return None
    some, box = np.linspace(0, len(y) - 1, POINTS).astype(int), box_of(rim)
    y, x = y[some], x[some]
    laid = list(_laid(y, x, cv2.dilate(rim, np.ones((17, 17), np.uint8)) == 0, max(NEAR, 1.5 * max(box[2] - box[0], box[3] - box[1])), np.random.default_rng(7)))
    v, u, ok = (np.concatenate(one) for one in zip(*laid)) if laid else (np.zeros((0, 1), int),) * 3
    if len(v) < FEWEST:
        return None
    light, most_of_all, found = img[..., :3].mean(axis=-1, dtype=np.float32), 1.0, None
    for by in SIZES:
        high, wide = (max(1, side // by) for side in rim.shape)
        soft = cv2.GaussianBlur(cv2.resize(light, (wide, high), interpolation=cv2.INTER_AREA), (0, 0), 1)
        across, down = cv2.Sobel(soft, cv2.CV_32F, 1, 0, ksize=1), cv2.Sobel(soft, cv2.CV_32F, 0, 1, ksize=1)
        steps = cv2.GaussianBlur(cv2.merge([across * across, across * down, down * down]), (0, 0), 2)
        at, there = (steps[(rows // by).clip(0, high - 1), (columns // by).clip(0, wide - 1)] for rows, columns in ((y, x), (v, u)))
        for way in DIRECTIONS:
            own, others = _tops(at @ way, np.ones(len(y), bool)), np.maximum(_tops(there @ way, ok), UNSEEN)
            most = others.max(axis=0)
            over = np.where(most < STEADY * np.median(others, axis=0), own / most, 0)
            best = int(np.argmax(over))
            if over[best] > max(MARKED, most_of_all):
                shows = cv2.resize((steps @ way > most[best] ** 2).view(np.uint8), rim.shape[::-1], interpolation=cv2.INTER_NEAREST)
                most_of_all, found = over[best], box_of(shows & rim)
    return found


def _off(color, calm, ends, y, x, ok):
    """How far a shape lies from what goes over from the one end of each of its rows into the other, at any number of places where it is laid: see `MUCH`, infinite where too little of it is calm; and how far each of its cells is."""
    first = np.flatnonzero(np.r_[True, (np.diff(y[0]) != 0) | (np.diff(x[0]) != 1)])
    many = np.diff(np.r_[first, y.shape[1]])
    # A row counts if all of it is calm, and some of the ground beyond both of its ends.
    is_read, sides, aside = np.logical_and.reduceat(ok & calm[y, x], first, axis=1), [], END // 2 + 1
    seen = cv2.blur(ends.astype(np.float32), (END, 1), borderType=cv2.BORDER_CONSTANT)
    soft = cv2.blur(color * ends[..., None], (END, 1), borderType=cv2.BORDER_CONSTANT) / np.maximum(seen, 1e-6)[..., None]
    for at, by in (first, -aside), (first + many - 1, aside):
        v, u = y[:, at], x[:, at] + by
        fits = (u >= 0) & (u < color.shape[1])
        u = u.clip(0, color.shape[1] - 1)
        is_read &= fits & (seen[v, u] > 1e-3)
        sides.append(soft[v, u])
    is_read &= np.abs(sides[0] - sides[1]).max(axis=-1) < AGREE
    one, other = (np.repeat(side, many, axis=1) for side in sides)
    along = ((np.arange(y.shape[1]) - np.repeat(first, many) + 1) / np.repeat(many + 1, many))[:, None]
    off = np.where(np.repeat(is_read, many, axis=1), np.abs(color[y, x] - one * (1 - along) - other * along).max(axis=-1), np.nan)
    says = np.isfinite(off).mean(axis=1) >= PART
    much = np.full(len(off), np.inf)
    if says.any():
        much[says] = np.nanquantile(off[says], MUCH, axis=1)
    return much, off


class _Calm:
    """One part of a filled place, in cells, on the calm ground around it: that goes over from the one end of each row, or of each column, into the other."""

    def __init__(self, img, rim, part):
        long = max(cv2.boundingRect(part)[2:])
        self.by = by = max(2, int(np.ceil(long / CELLS)))
        size = tuple(side // by for side in rim.shape[::-1])
        self.y = self.x = np.zeros(0, int)
        if min(size) < END:
            return

        def small(plane):
            return cv2.resize(plane[:size[1] * by, :size[0] * by].astype(np.float32), size, interpolation=cv2.INTER_AREA)
        light = img[..., :3].mean(axis=-1, dtype=np.float32)
        self.color, self.filled, self.far = small(img[..., :3]), small(rim) > 0, max(NEAR, 1.5 * long) / by
        self.calm = cv2.blur(small((light - cv2.GaussianBlur(light, (0, 0), max(1.5, by / 2))) ** 2), (3, 3)) < CALM ** 2
        self.y, self.x = np.nonzero(small(part) > 0)
        self.down = np.lexsort((self.y, self.x))

    def own(self):
        """How far the place lies from that by rows, and by columns: see `_off`."""
        return [(much[0], off[0]) for much, off in self._both(self.y[None], self.x[None], np.ones((1, len(self.y)), bool), self.calm & ~self.filled)]

    def elsewhere(self):
        """How far the same shape lies from it at any place near by, by the nearer of both."""
        is_bare = cv2.dilate(self.filled.astype(np.uint8), np.ones((3, 3), np.uint8)) == 0
        found = [np.minimum(*(much for much, _ in self._both(y[:ENOUGH], x[:ENOUGH], ok[:ENOUGH], self.calm & is_bare))) for y, x, ok in _laid(self.y, self.x, is_bare, self.far, np.random.default_rng(7))]
        found = np.concatenate([np.zeros(0), *found])
        return found[np.isfinite(found)]

    def _both(self, y, x, ok, ends):
        rows, back = _off(self.color, self.calm, ends, y, x, ok), np.argsort(self.down)
        much, off = _off(self.color.transpose(1, 0, 2), self.calm.T, ends.T, x[:, self.down], y[:, self.down], ok[:, self.down])
        return rows, (much, off[:, back])


def _parts_of(rim):
    _, parts, facts, _ = cv2.connectedComponentsWithStats(rim, connectivity=8)
    return [(parts == part).astype(np.uint8) for part in np.argsort(-facts[1:, cv2.CC_STAT_AREA], kind='stable')[:LOOKS] + 1]


def cloud(img, rim):
    """A soft cloud or glow in the calm part of a filled place, where the ground near by goes on without one: how far it is from that, of 255, and its box. 0 and None where there is none, or nothing to hold it against."""
    for part in _parts_of(rim):
        place = _Calm(img, rim, part)
        if len(place.y) < CELLS:
            continue
        own, off = min(place.own(), key=lambda one: one[0])
        if not OFF < own < np.inf:
            continue
        found = place.elsewhere()
        if len(found) >= FEW_LAID and own > FARTHER * found.max():
            shows = np.nan_to_num(off) > own / 2
            x, y, by = place.x[shows], place.y[shows], place.by
            return float(own), (int(x.min()) * by, int(y.min()) * by, int(x.max() + 1) * by, int(y.max() + 1) * by)
    return 0, None


def is_clear(img, rim):
    """Whether a filled place is as smooth as the calm ground on both sides of it, and goes over from the one into the other in all of its rows, or in all of its columns. That is a clear sky or a plain wall and no smear, however much pattern the ground has elsewhere."""
    return all(len(place.y) and any(np.isfinite(off).mean() >= ALL and np.nanmax(off) <= OFF for _, off in place.own()) for place in (_Calm(img, rim, part) for part in _parts_of(rim)))
