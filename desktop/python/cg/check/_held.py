"""A result held against its photo with the mask of its thing, on copies with a long side of 640."""
import math

import cv2
import numpy as np

from ._pixels import Parts, cover_of, luma, on_gray, picture, rounded, scaled, shrunk, sized, squares_alike, steps_to
from ._result import Fault, at, result

EDGE, SOLID, TURNED, LOST, SOFTER, BESIDE, LEFT = 640, 230, 14, 0.0009, 0.62, 26, 0.1
WIPED, LEFT_OF, TRACED, TELLS, SHOWS = 0.3, 0.5, 0.05, 100, 0.2
VISIBLE, WORTH, WIPED_PART = 8, 150, 0.03
LIKE_GROUND, RUNS_ON = 24, 0.6
BORDER, FREE = 24, 200
NEAR, KEPT, FLAT, LEAST = 16, 3, 6, 0.0004
PATCH, PATCH_LEAST, TONES, ROUNDED, ENDS, MOST_PIECES = 45, 0.0015, 16, 3, (25, 45), 8
FOOT_EDGE, FOOT, ASIDE = 400, 0.05, 0.15


def _rim(img):
    ring = np.ones((48, 48), bool)
    ring[2:-2, 2:-2] = False
    colors = sized(img, 48, 48)[ring][:, :3].astype(np.int64)
    middle = np.sort(colors, axis=0)[len(colors) >> 1]
    return middle, np.count_nonzero((np.abs(colors - middle) <= 12).all(axis=1)) >= len(colors) * 0.85


def _place_of(marked):
    """Where most of what is marked lies, with some room, in shares of the picture."""
    height, width = marked.shape
    ys, xs = np.nonzero(marked)
    best = int(np.argmax(np.bincount(ys * 12 // height * 12 + xs * 12 // width, minlength=144)))
    x, y = best % 12, best // 12
    return max(0, (x - 1) / 12), max(0, (y - 1) / 12), min(1, (x + 2) / 12), min(1, (y + 2) / 12)


class _Held:
    def __init__(self, photo, after, mask):
        self.photo, self.result = on_gray(picture(photo, "before")), on_gray(picture(after, "after"))
        cover = cover_of(mask, self.photo)
        h, w = self.photo.shape[:2]
        rh, rw = self.result.shape[:2]
        self.faults = []
        if abs(np.log((w * rh) / (h * rw))) > 0.01:
            self.faults.append(Fault("shape", f"The picture has another shape, {rw} by {rh}, than its photo with {w} by {h}: make it in the photo's shape."))
        elif max(rw, rh) < max(w, h) * 0.98:
            self.faults.append(Fault("smaller", f"The picture is smaller, {rw} by {rh}, than its photo with {w} by {h}: work at the photo's own size."))
        self.color, self.is_even = _rim(scaled(self.result, EDGE))
        self.before = scaled(self.photo, EDGE)
        self.height, self.width = self.before.shape[:2]
        self.after = sized(self.result, self.width, self.height)
        self.cover = shrunk(cover, EDGE)
        self.a, self.b = self.before[..., :3].astype(np.int32), self.after[..., :3].astype(np.int32)
        self.off = np.abs(self.a - self.b).max(axis=2)

    def box(self, shares):
        h, w = self.result.shape[:2]
        return rounded(shares[0] * w), rounded(shares[1] * h), rounded(shares[2] * w), rounded(shares[3] * h)

    def ground_beside(self):
        """The color around the edge of the picture where the thing does not reach it, and whether it is the same nearly everywhere."""
        free = self.cover == 0
        free[BORDER:-BORDER, BORDER:-BORDER] = False
        colors = self.b[free]
        if len(colors) < FREE:
            return self.color, False
        middle = np.sort(colors, axis=0)[len(colors) >> 1]
        return middle, np.count_nonzero((np.abs(colors - middle) <= 12).all(axis=1)) >= len(colors) * 0.85

    def fault(self, kind, marked, why):
        box = self.box(_place_of(marked))
        return Fault(kind, why.format(at=at(box)), box)


def _patch(a, b, deep, count, keeps_color):
    """The largest piece of the thing that did not change as all else of the same tone did; None where there is none. A new light or a new color changes each tone in one way, a thing laid on it, or a hole, does not.
    Where the color was to change a pattern may have been asked for, so there only a piece without any of the photo's folds and grain counts."""
    tones, diff, off = a.sum(axis=2) * TONES // 766, b - a, np.zeros(deep.shape, np.int32)
    deep_tones, deep_diff = tones[deep], diff[deep]
    if deep_tones.size:
        deep_off = np.zeros(deep_tones.size, np.int32)
        for tone in range(TONES):
            of = deep_tones == tone
            change = deep_diff[of]
            n = len(change)
            if n:
                ordered = np.sort(change, axis=0)
                mid = n >> 1
                med = ordered[mid] if n & 1 else (ordered[mid - 1] + ordered[mid]) / 2.0
                deep_off[of] = np.abs(change - med).max(axis=1)
        off[deep] = deep_off
    odd = deep & (off > PATCH)
    if not keeps_color:
        light, was = b.sum(axis=2), a.sum(axis=2)
        flat = np.zeros_like(deep)
        mid = np.s_[1:-1, 1:-1]
        sides = (np.s_[:-2, 1:-1], np.s_[2:, 1:-1], np.s_[1:-1, :-2], np.s_[1:-1, 2:])
        flat[mid] = np.max([np.abs(light[mid] - light[one]) for one in sides], axis=0) == 0
        # What the photo itself has as flat as that, such as a drawn label, has no grain to lose.
        smooth = np.zeros_like(deep)
        smooth[mid] = np.max([np.abs(was[mid] - was[one]) for one in sides], axis=0) == 0
        odd &= flat & (was > 0) & ~smooth
    # A thin line along an edge is the sizing of the picture.
    kernel = np.ones((ROUNDED, ROUNDED), np.uint8)
    pieces = Parts(cv2.morphologyEx(odd.astype(np.uint8), cv2.MORPH_OPEN, kernel) > 0, 4)
    # What was laid on ends at an edge. A shine or a lamp fades out.
    step = np.zeros(deep.shape, np.int32)
    step[3:-3, 3:-3] = np.maximum(np.abs(diff[3:-3, 6:] - diff[3:-3, :-6]).max(axis=2), np.abs(diff[6:, 3:-3] - diff[:-6, 3:-3]).max(axis=2))
    for most in np.argsort(-pieces.pixels)[:MOST_PIECES] if pieces.count else ():
        if pieces.pixels[most] <= count * PATCH_LEAST:
            break
        patch = pieces.labels == 1 + int(most)
        # In a new color only what is flat counts, and no shine is.
        if not keeps_color:
            return patch
        around = patch.astype(np.uint8)
        # Where it is nearly of the color of the thing only a part of its edge is found.
        if (np.percentile(step[cv2.dilate(around, np.ones((5, 5), np.uint8)) > cv2.erode(around, kernel)], (50, 75)) > ENDS).any():
            return patch
    return None


def thing(before, after, mask, keeps_color=True):
    """Whether the thing itself is as in the photo: whole, with nothing over it, in its color and light, and as sharp.
    `mask`: the thing in the photo; the result has it at the same place. `keeps_color=False` where its color was to change: dark colors have fainter detail, so only how fine it is counts then.
    Numbers: `gone`, the share of the picture that shows the new ground in it; `turned`, of 255; `sharp`, its fine detail against the photo's."""
    held = _Held(before, after, mask)
    a, b, cover = held.a, held.b, held.cover
    solid = cover >= SOLID
    deep = np.zeros_like(solid)
    deep[3:-3, 3:-3] = solid[3:-3, 3:-3] & solid[3:-3, :-6] & solid[3:-3, 6:] & solid[:-6, 3:-3] & solid[6:, 3:-3]
    count = np.count_nonzero(deep)

    def fine(of):
        green = of[..., 1]
        ys, xs = np.nonzero(deep)
        return int((np.abs(green[ys, xs] - green[ys, xs + 1]) + np.abs(green[ys, xs] - green[ys + 1, xs])).sum())

    def detail(of):
        """From one pixel to the next, how the light bends there, and from three pixels before to three after."""
        light = of.sum(axis=2).astype(np.int64)
        ys, xs = np.nonzero(deep)
        mid, right, left, below, above = light[ys, xs], light[ys, xs + 1], light[ys, xs - 1], light[ys + 1, xs], light[ys - 1, xs]
        return (np.concatenate([mid - right, mid - below]), np.concatenate([2 * mid - left - right, 2 * mid - above - below]),
                np.concatenate([light[ys, xs + 3] - light[ys, xs - 3], light[ys + 3, xs] - light[ys - 3, xs]]))

    def fineness(steps, bends, wide):
        steps, bends, wide = (int(np.abs(one).sum()) for one in (steps, bends, wide))
        return bends * bends / (steps * wide) if steps and wide else 0.0

    def kept(one, other):
        """How much of the photo's own detail of a size is left in the new color."""
        both, was, now = (int((x * y).sum()) for x, y in ((one, other), (one, one), (other, other)))
        return both / was if both > TRACED * math.sqrt(was) * math.sqrt(now) else 0.0
    if keeps_color:
        was, now = fine(a), fine(b)
        is_soft = count and now < was * SOFTER
    else:
        one, other = detail(a), detail(b)
        was, now, large = fineness(*one), fineness(*other), kept(one[2], other[2])
        is_soft = count >= TELLS and now < was * WIPED and (not large or kept(one[1], other[1]) < large * LEFT_OF)
    color, is_even = (held.color, True) if held.is_even else held.ground_beside()
    from_ground = np.abs(b - color).max(axis=2)
    lost = deep & (from_ground < 10) & is_even & (held.off > (24 if keeps_color else VISIBLE))
    bare = np.zeros_like(lost)
    # Where the folds and the grain of the photo are still to be seen, the new color itself came near to that of the ground. In a bite there is nothing of them.
    if not keeps_color and count:
        shows, much = squares_alike(a.sum(axis=2), b.sum(axis=2), deep, SHOWS)
        # Of a new color that is far from the ground's what has that color is a bite, for it ends at an edge. A narrow one at the rim lies in the same squares as the rest of the thing.
        beside = np.zeros_like(lost)
        beside[3:-3, 3:-3] = lost[3:-3, :-6] | lost[3:-3, 6:] | lost[:-6, 3:-3] | lost[6:, 3:-3]
        off = from_ground[beside & deep & (from_ground >= 10)]
        is_far = np.sort(from_ground[deep])[count >> 1] >= LIKE_GROUND and np.count_nonzero(off < LIKE_GROUND) <= np.count_nonzero(off >= LIKE_GROUND) * RUNS_ON
        bare = deep & ~shows & ~lost & (much > WORTH)
        if not is_far:
            lost &= ~shows
    gone = np.count_nonzero(lost)
    some = np.sort(held.off[deep][4::5])
    turned = int(some[some.size >> 1]) if some.size else 0
    faults = list(held.faults)
    if gone > cover.size * LOST:
        faults.append(held.fault("part gone", lost, "A part of the thing is gone and the new ground shows there{at}: put it back into the mask."))
    if keeps_color and turned > TURNED:
        faults.append(Fault("other color", "All of the thing has another color or light than in its photo: take its pixels from the photo unchanged."))
    if is_soft:
        faults.append(Fault("softer", "All of the thing is softer than in its photo: take its pixels from the photo, and size it once only."))
    elif bare.any() and (pieces := Parts(bare, 4)).pixels.max() > count * WIPED_PART:
        bare = pieces.labels == 1 + int(np.argmax(pieces.pixels))
        faults.append(held.fault("wiped", bare, "A part of the thing has lost its folds and its grain{at}: it was painted over there. Lay the new color on with the light of the photo."))
    # A blur carries colors over edges, and that is no thing laid on it.
    if not any(one.kind in ('part gone', 'wiped', 'softer') for one in faults) and (patch := _patch(a, b, deep, count, keeps_color)) is not None:
        faults.append(held.fault('patch', patch, 'Something lies over the thing{at} that its photo does not show. It is right if it was laid, written or printed there on purpose; if not, the thing is spoiled there.'))
    return result(faults, "The thing is as in its photo.", {"gone": gone / cover.size, "turned": turned, "sharp": now / was if was else 1.0})


def untouched(before, after, mask):
    """Whether everything beside the thing is as in the photo.
    `mask`: what was meant to change. Not ok when something changed away from it.
    Numbers: `changed`, the share of the picture that changed there."""
    held = _Held(before, after, mask)
    beside = (steps_to(held.cover > 25, 9) >= 8) & (held.off > BESIDE)
    count = np.count_nonzero(beside)
    faults = list(held.faults)
    if count > held.cover.size * LOST * 2:
        faults.append(held.fault("beside", beside, "Something beside the thing has changed{at}, though it was to stay: keep the change inside the mask."))
    return result(faults, "Beside the thing everything is as in the photo.", {"changed": count / held.cover.size})


def _old_ground(held):
    """The middle of the largest flat patch in the old ground's color, in percent; None where there is none."""
    old, _ = _rim(held.before)
    laid, is_even = _rim(held.after)
    if not is_even or (np.abs(laid - old) <= NEAR).all():
        return None
    a = held.a
    is_old = np.zeros(held.cover.shape, bool)
    mid = np.s_[2:-2, 2:-2]
    ok = (np.abs(a - held.b)[mid] <= KEPT).all(axis=2) & (np.abs(a - old)[mid] <= NEAR).all(axis=2)
    for other in (a[2:-2, :-4], a[2:-2, 4:], a[:-4, 2:-2], a[4:, 2:-2]):
        ok &= (np.abs(a[mid] - other) <= FLAT).all(axis=2)
    is_old[mid] = ok
    parts = Parts(is_old, 4)
    if not parts.count:
        return None
    most = int(np.argmax(parts.pixels))
    if parts.pixels[most] < is_old.size * LEAST:
        return None
    spots = np.flatnonzero(parts.labels.ravel() == most + 1)
    p = int(spots[spots.size >> 1])
    return rounded(p % held.width * 100 / held.width), rounded(p // held.width * 100 / held.height)


def ground(before, after, mask):
    """Whether a new ground is one even color with nothing of the old one left.
    `mask`: the thing in the photo; the result has it at the same place.
    Numbers: `color`, None where it is not even; `shade`, how dark the shadow by the thing is, 0 to 1; `left`, how much of the thing's rim still has old ground beside it."""
    held = _Held(before, after, mask)
    faults, numbers = list(held.faults), {"color": None, "shade": None, "left": 0.0}
    good = "The ground is one even color, and nothing of the old one is left."
    if not held.is_even:
        faults.append(Fault("uneven", "The new ground is not one even color all around the edge of the picture: lay one color there."))
        return result(faults, good, numbers)
    b, cover, h, w = held.b, held.cover, held.height, held.width
    dark = float(luma(held.color))
    near = np.zeros(cover.shape, bool)
    half = cover > 128
    if h > 16 and w > 16:
        near[8:-8, 8:-8] = (cover[8:-8, 8:-8] <= 12) & (half[8:-8, 1:-15] | half[8:-8, 15:-1] | half[1:-15, 8:-8] | half[15:-1, 8:-8])
    k = luma(b) / max(1, dark)
    is_shade = (k <= 1.02) & (np.abs(b - held.color * k[..., None]) < 9).all(axis=2)
    rest = near & ~is_shade & (held.off < 10)
    all_near, left = np.count_nonzero(near), np.count_nonzero(rest)
    if all_near and left > all_near * LEFT:
        faults.append(held.fault("old edge", rest, "Something of the old picture is left at the thing's edge{at}: draw the mask closer there."))
    by = steps_to(cover > 25, 27)
    ring = (by >= 6) & (by < 26)
    ring[:3], ring[-3:], ring[:, :3], ring[:, -3:] = False, False, False, False
    darker = np.sort(np.maximum(0, 1 - luma(b[ring]) / max(1, dark)))[::-1]
    shade = float(darker[int(darker.size * 0.06)]) if darker.size else 0.0
    old = _old_ground(held)
    if old and cover[min(h - 1, rounded(old[1] * h / 100)), min(w - 1, rounded(old[0] * w / 100))] < 200:
        box = held.box((max(0, old[0] / 100 - 0.1), max(0, old[1] / 100 - 0.1), min(1, old[0] / 100 + 0.1), min(1, old[1] / 100 + 0.1)))
        faults.append(Fault("old patch", f"A flat patch still has the color of the old ground{at(box)}: it belongs to the ground, so take it out of the mask.", box))
    numbers.update(color=tuple(int(v) for v in held.color), shade=shade, left=left / all_near if all_near else 0.0)
    return result(faults, good, numbers)


def whole(img, mask):
    """Whether a thing can be set on a new ground: all of it is in the photo, and it stands over its own foot.
    `mask`: the thing in the photo. Not ok when the photo cuts it off at the bottom, or its weight lies well beside its foot.
    Numbers: `aside`, how far beside the foot the middle of its weight lies, in shares of its width; `frame`, the share of the picture it fills."""
    img = picture(img)
    full = cover_of(mask, img)
    cover = shrunk(full, FOOT_EDGE) >= 128
    good = "All of the thing is in the photo, and it stands over its foot."
    if not cover.any():
        return result([Fault("nothing", "The mask is empty: there is no thing in it.")], good, {"aside": 0.0, "frame": 0.0})
    h, w = cover.shape
    ys, xs = np.nonzero(cover)
    top, bottom, frame = int(ys.min()), int(ys.max()), xs.size / cover.size
    by_x, by_y = img.shape[1] / w, img.shape[0] / h
    if bottom >= h - 1:
        on = np.flatnonzero(cover[-1])
        box = rounded(on[0] * by_x), rounded((h - 1) * by_y), rounded((on[-1] + 1) * by_x), img.shape[0]
        return result([Fault("cut off", f"The photo cuts the thing off at the bottom{at(box)}: let it stand at the lower edge of the new picture too, and give it no shadow all around.", box)], good, {"aside": 0.0, "frame": frame})
    columns = np.flatnonzero(cover.any(axis=0))
    lowest = h - 1 - np.argmax(cover[::-1], axis=0)
    foot = columns[lowest[columns] >= bottom - max(1, (bottom - top) * FOOT)]
    wide, middle = columns[-1] - columns[0] + 1, xs.sum() / xs.size
    aside = float(max(foot[0] - middle, middle - foot[-1]) / wide)
    faults = []
    if aside > ASIDE:
        box = rounded(foot[0] * by_x), rounded(top * by_y), rounded((foot[-1] + 1) * by_x), rounded((bottom + 1) * by_y)
        faults.append(Fault("aside", f"The thing stands on feet at two heights, and only the lower one{at(box)} touches the ground line: lay a shadow under each foot.", box))
    return result(faults, good, {"aside": aside, "frame": frame})
