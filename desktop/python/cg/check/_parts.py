import cv2
import numpy as np

from ._pixels import HALF, box_of, cover_of, picture
from ._result import Fault, at, percent, result, side_of

EDGE, ROOM, ROOM_LEAST = 360, 0.45, 8
"""The thing's place with this much room is looked at on a copy of this long side. Every length below is in pixels of that copy, every color distance in CIELAB."""
FRAME, LEAST_JUMP, LEAST_GROUND = 0.07, 4, 500
LEAST_OFF, OFF, DARKEST = 3.5, 4, 0.3
PLAIN, VERY_PLAIN, LIVELY = 0.78, 0.85, 6
LEAST, THIN, THIN_LEAST, LEAST_SEEN = 0.008, 0.02, 3, 0.003
LIKE, SHARP, SHARE_SHARP, SOME_SHARP, ENCLOSED = 10, 0.6, 0.5, 0.15, 0.12
ONE_PIECE, SOME_PIECE, STRETCH, SEAMLESS, AT_FRAME, NO_EDGE, STRANGE = 0.5, 0.35, 0.15, 0.3, 0.02, 3, 5
ROUNDS, LEAST_LIVELY, STRETCH_LIVELY, LEAST_SURE, COMMON = 3, 0.01, 0.08, 50, 0.2


def _disc(radius):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1, 2 * radius + 1))


def _lab(rgb):
    return cv2.cvtColor(rgb.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)


def _where_wall_meets_floor(lab, band):
    """The row at which the left and the right side of the picture change together, or None."""
    height = lab.shape[0]
    sides, reach = np.hstack([lab[:, :band].mean(axis=1), lab[:, -band:].mean(axis=1)]), max(3, height // 40)
    if height <= 2 * reach + 1:
        return None
    sums, rows = np.vstack([np.zeros((1, 6)), np.cumsum(sides, axis=0)]), np.arange(reach, height - reach)
    jump = (sums[rows + reach] - 2 * sums[rows] + sums[rows - reach]) / reach
    both = np.minimum(np.linalg.norm(jump[:, :3], axis=1), np.linalg.norm(jump[:, 3:], axis=1))
    return int(rows[both.argmax()]) if both.max() > LEAST_JUMP else None


def _ground(lab, is_free, is_frame, band):
    """The ground as it would be without the thing: colors that change slowly, over a wall and a floor each their own. With it how much the ground wavers, and how much of what is free is like it."""
    height, width = is_free.shape
    y, x = np.mgrid[0:height, 0:width].astype(np.float32)
    y, x = y / height * 2 - 1, x / width * 2 - 1
    planes = [np.ones_like(x), x, y, x * y, x * x, y * y]
    row = _where_wall_meets_floor(lab, band)
    if row is not None:
        below = 1 / (1 + np.exp(-np.clip((np.arange(height, dtype=np.float32) - row) / 1.2, -30, 30)))[:, None] * np.ones_like(x)
        planes += [below, below * x]
    planes = np.stack(planes, axis=-1).astype(np.float32)
    some = np.flatnonzero(is_free)[::7]
    known, colors, on_frame = planes.reshape(-1, planes.shape[2])[some], lab.reshape(-1, 3)[some], is_frame.ravel()[some]
    middle = np.median(colors[on_frame] if np.count_nonzero(on_frame) > 50 else colors, axis=0)
    weight, wavers, off = (np.abs(colors - middle).sum(axis=1) < 30) + np.float32(1e-3), 1.0, None
    for _ in range(8):
        by = np.linalg.lstsq(known * weight[:, None], colors * weight[:, None], rcond=None)[0]
        off = np.linalg.norm(colors - known @ by, axis=1)
        counts = off[weight > 0.5]
        wavers = max(1.0, 1.4826 * float(np.median(counts))) if counts.size else 1.0
        weight = np.where(off < 3 * wavers + 1, 1, 1e-3).astype(np.float32)
    return planes @ by, wavers, float((off < max(4, 4 * wavers)).mean())


def _off_shade(lab, ground):
    """How far a color lies from every darker shade of the ground, as a shadow would make it."""
    def light(of):
        return np.maximum(cv2.cvtColor(of.astype(np.float32), cv2.COLOR_LAB2RGB), 0) ** 2.2
    here, there = light(lab), light(ground)
    shade = np.clip((here * there).sum(axis=2) / np.maximum((there * there).sum(axis=2), 1e-6), DARKEST, 1.03)
    return np.linalg.norm(lab - cv2.cvtColor((there * shade[..., None]) ** (1 / 2.2), cv2.COLOR_RGB2LAB), axis=2)


def _colors_near(lab, is_on):
    summed = cv2.blur(np.dstack([lab * is_on[..., None], is_on]).astype(np.float32), (7, 7))
    return summed[..., :3] / np.maximum(summed[..., 3:], 1e-6), summed[..., 3] > 0.05


class _Seen:
    """The thing's place on a small copy."""

    def __init__(self, img, cover, box):
        height, width = cover.shape
        room = int(ROOM * max(box[2] - box[0], box[3] - box[1])) + ROOM_LEAST
        self.left, self.top = max(0, box[0] - room), max(0, box[1] - room)
        place = np.s_[self.top:min(height, box[3] + room), self.left:min(width, box[2] + room)]
        part, mask = img[place], cover[place]
        by = min(1, EDGE / max(mask.shape))
        size = max(1, round(mask.shape[1] * by)), max(1, round(mask.shape[0] * by))
        self.by_x, self.by_y = mask.shape[1] / size[0], mask.shape[0] / size[1]
        self.lab = cv2.GaussianBlur(_lab(cv2.resize(part, size, interpolation=cv2.INTER_AREA)[..., :3]), (0, 0), 0.8)
        self.is_thing = cv2.resize(mask, size, interpolation=cv2.INTER_AREA) >= HALF
        self.pixels = max(1, np.count_nonzero(self.is_thing))
        self.from_thing = cv2.distanceTransform((~self.is_thing).astype(np.uint8), cv2.DIST_L2, 3)
        band = max(4, int(FRAME * max(size)))
        self.is_frame = np.ones(self.is_thing.shape, bool)
        self.is_frame[band:-band, band:-band] = False
        self.is_free = self.from_thing > 3
        self.has_ground = np.count_nonzero(self.is_free) >= LEAST_GROUND
        if not self.has_ground:
            return
        self.ground, self.wavers, self.like_ground = _ground(self.lab, self.is_free, self.is_frame, band)
        self.is_plain = self.like_ground > PLAIN and self.wavers <= LIVELY
        self.least_off = max(LEAST_OFF, OFF * self.wavers)
        self.own_colors, self.has_own = _colors_near(self.lab, self.is_thing)

    def pieces(self, is_on, reach):
        """Each connected piece beside the thing that is large and thick enough, with its share of the thing, its line along it, and how much of that line has the thing's own color on both sides."""
        many, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.morphologyEx(is_on.astype(np.uint8), cv2.MORPH_OPEN, _disc(1)), connectivity=4)
        beside = ~self.is_thing & (self.from_thing < reach)
        for number in np.unique(labels[beside]):
            share = stats[number, cv2.CC_STAT_AREA] / self.pixels
            if not number or share < LEAST:
                continue
            x, y, w, h = (int(v) for v in stats[number, :4])
            is_piece = labels == number
            if cv2.distanceTransform(np.pad(is_piece[y:y + h, x:x + w], 1).astype(np.uint8), cv2.DIST_L2, 3).max() < THIN * self.pixels ** 0.5:
                continue
            line = is_piece & beside & self.has_own
            colors, _ = _colors_near(self.lab, is_piece)
            is_like = np.linalg.norm(colors[line] - self.own_colors[line], axis=1) < LIKE
            yield is_piece, share, (x, y, x + w, y + h), is_like

    def off_ground(self, off, needs_edge_only):
        """Pieces in another color than the ground that end at an edge: a shadow fades out. Where the thing's own color runs on into the piece less of an edge will do."""
        high, low, around = cv2.dilate(off, _disc(2)), cv2.erode(off, _disc(2)), cv2.dilate(off, _disc(7))
        near = self.from_thing < 4.5
        for is_piece, share, box, is_like in self.pieces((off > self.least_off) & (self.from_thing > 1.5), 4.5):
            rim = is_piece & (cv2.erode(is_piece.astype(np.uint8), np.ones((3, 3), np.uint8), borderValue=1) == 0)
            outer, alike = rim & ~near, float(is_like.mean()) if is_like.size else 0.0
            is_enclosed = np.count_nonzero(outer) < ENCLOSED * np.count_nonzero(rim)
            sharp = 1.0 if is_enclosed else float(((high - low)[outer] > SHARP * around[outer]).mean())
            is_thick = cv2.distanceTransform(is_piece.astype(np.uint8), cv2.DIST_L2, 3).max() > THIN_LEAST
            is_odd = needs_edge_only and is_thick and self.like_ground > VERY_PLAIN and sharp > SHARE_SHARP
            runs_on = sharp > SOME_SHARP and alike > SOME_PIECE if self.is_plain else sharp > SHARE_SHARP and alike > ONE_PIECE
            if is_odd or runs_on:
                yield share, box, runs_on

    def seamless(self, off):
        """Pieces that no edge parts from the thing, and an edge from all that reaches the frame."""
        calm, change = cv2.GaussianBlur(self.lab, (0, 0), 1.2), np.zeros(self.is_thing.shape, np.float32)
        change[:, 1:-1] += ((calm[:, 2:] - calm[:, :-2]) ** 2).sum(axis=2)
        change[1:-1] += ((calm[2:] - calm[:-2]) ** 2).sum(axis=2)
        change = np.sqrt(change)
        edge = max(NO_EDGE, NO_EDGE * float(np.median(change[self.is_free])))
        for is_piece, share, box, is_like in self.pieces((change < edge) & (self.from_thing > 1), 4.5):
            # The line beside the thing is about three pixels wide.
            is_long = np.count_nonzero(is_like) / 3 > STRETCH * self.pixels ** 0.5
            if is_long and (self.is_plain or not self.is_color_of_ground(is_piece)) and is_like.mean() > (SEAMLESS if self.is_plain else ONE_PIECE) and self.is_frame[is_piece].mean() < AT_FRAME and np.median(off[is_piece]) > (self.least_off if self.is_plain else STRANGE):
                yield share, box, True

    def is_color_of_ground(self, is_piece):
        """Whether much of the picture's frame has the same color: then nothing tells the piece from a patch of ground."""
        frame = self.lab[self.is_frame & ~self.is_thing]
        return float((np.linalg.norm(frame - np.median(self.lab[is_piece], axis=0), axis=1) < LIKE).mean()) > COMMON

    def cut_again(self):
        """Pieces that a second cut by color and edges alone (GrabCut), started from the mask, gives to the thing, and into which its own color runs on. For a lively ground, which no even colors describe."""
        ways = np.full(self.is_thing.shape, cv2.GC_PR_BGD, np.uint8)
        ways[self.is_thing] = cv2.GC_PR_FGD
        ways[cv2.erode(self.is_thing.astype(np.uint8), _disc(2)) > 0] = cv2.GC_FGD
        ways[self.is_frame & ~self.is_thing] = cv2.GC_BGD
        if np.count_nonzero(ways == cv2.GC_FGD) < LEAST_SURE or np.count_nonzero(ways == cv2.GC_BGD) < LEAST_SURE:
            return
        cv2.setRNGSeed(1)
        rgb = np.rint(np.clip(cv2.cvtColor(self.lab, cv2.COLOR_LAB2RGB), 0, 1) * 255).astype(np.uint8)
        cv2.grabCut(rgb, ways, None, np.zeros((1, 65)), np.zeros((1, 65)), ROUNDS, cv2.GC_INIT_WITH_MASK)
        is_more = ((ways == cv2.GC_FGD) | (ways == cv2.GC_PR_FGD)) & ~self.is_thing & (self.from_thing > 1.5)
        for is_piece, share, box, is_like in self.pieces(is_more, 4.5):
            is_long = np.count_nonzero(is_like) / 3 > STRETCH_LIVELY * self.pixels ** 0.5
            if share > LEAST_LIVELY and is_long and is_like.mean() > ONE_PIECE and self.is_frame[is_piece].mean() < AT_FRAME and not self.is_color_of_ground(is_piece):
                yield share, box, True

    def box(self, small):
        x0, y0, x1, y1 = small
        return round(self.left + x0 * self.by_x), round(self.top + y0 * self.by_y), round(self.left + x1 * self.by_x), round(self.top + y1 * self.by_y)


def parts(img, mask):
    """Whether a part of the thing was left out of its mask: beside it lies something that is not the ground and belongs to the thing.
    `img`: the photo; `mask`: the thing in it, or its cut-out. A shadow is no part. Something else that touches the thing may be taken for one.
    Numbers: `missing`, how large the largest such piece is, as a share of the thing; `plain`, how much around the thing is like an even ground, and under 0.78 less is seen."""
    img = picture(img)
    cover = cover_of(mask, img)
    good, box = "Nothing beside the mask looks like a part of the thing.", box_of(cover >= HALF)
    if box is None:
        return result([Fault("nothing", "The mask is empty: there is no thing in it.")], good, {"missing": 0.0, "plain": 0.0})
    seen = _Seen(img, cover, box)
    if not seen.has_ground:
        return result([], "The thing fills its photo, so there is no ground to hold it against.", {"missing": 0.0, "plain": 0.0})
    numbers = {"missing": 0.0, "plain": seen.like_ground}
    off = np.linalg.norm(seen.lab - seen.ground, axis=2)
    found = [*seen.seamless(off)]
    if seen.wavers <= LIVELY:
        found += [*seen.off_ground(_off_shade(seen.lab, seen.ground), True), *seen.off_ground(off, False)]
    if not seen.is_plain:
        found += seen.cut_again()
    if not found:
        return result([], good, numbers)
    share, small, runs_on = max(found, key=lambda one: one[0])
    place, numbers["missing"] = seen.box(small), float(share)
    reason = "the thing's own color runs on there past the edge of the mask" if runs_on else "something that is neither ground nor shadow touches it there"
    return result([Fault("part missing", f"A part of the thing seems to be left out of the mask {side_of(place, box)}{at(place)}, about {percent(share)} of its size: {reason}. Look there, and take it into the mask if it belongs to the thing.", place)], good, numbers)
